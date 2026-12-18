package com.mavis.analyzer.upload.service.impl;

import com.mavis.analyzer.storage.service.StorageService;
import com.mavis.analyzer.upload.dto.GitHubImportRequest;
import com.mavis.analyzer.upload.dto.IngestionResponseDTO;
import com.mavis.analyzer.upload.service.SourceIngestionService;
import com.mavis.common.contract.AnalyzeRequestEvent;
import com.mavis.common.entity.Job;
import com.mavis.common.entity.Project;
import com.mavis.common.entity.SourceSnapshot;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.repository.JobRepository;
import com.mavis.common.repository.ProjectRepository;
import com.mavis.common.repository.SourceSnapshotRepository;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.utils.HashUtils;
import com.mavis.common.utils.GitHubRepositoryUrls;
import com.mavis.common.utils.SecurityUtils;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Paths;
import java.time.Duration;
import java.util.UUID;

@Service
@RequiredArgsConstructor
@Slf4j
public class SourceIngestionServiceImpl implements SourceIngestionService {
    private final com.mavis.common.config.PlatformRuntimeSettings settings;

    private final StorageService storageService;
    private final ApplicationEventPublisher eventPublisher;
    private final ProjectRepository projectRepository;
    private final SourceSnapshotRepository sourceSnapshotRepository;
    private final JobRepository jobRepository;
    private final AccessPolicyService accessPolicy;

    private HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.ALWAYS)
            .build();

    public void setHttpClient(HttpClient httpClient) {
        this.httpClient = httpClient;
    }

    private void requireCourseReferenceEditor(Project project) {
        var workspace = project.getWorkspace();
        if (workspace == null || !workspace.isCourseMode()) {
            return;
        }
        if (!"TEACHER_REFERENCE".equals(project.getProjectType())
                || !Boolean.TRUE.equals(project.getIsReferenceTemplate())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "This Lab uses its published reference source");
        }
        accessPolicy.requireWorkspaceLecturer(workspace.getId());
    }

    private static final long MAX_ZIP_BYTES = 100L * 1024 * 1024;

    @Override
    @Transactional(rollbackFor = Exception.class)
    public IngestionResponseDTO ingestZipUpload(UUID projectId, MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "EMPTY_FILE", "File tải lên không được để trống");
        }

        String originalFilename = file.getOriginalFilename();
        if (originalFilename == null || !originalFilename.toLowerCase().endsWith(".zip")) {
            throw new BusinessException(
                    ErrorCode.UNSUPPORTED_MEDIA_TYPE,
                    "ZIP_INVALID_OR_CORRUPT",
                    "Only .zip archive files are supported.");
        }
        if (file.getSize() > MAX_ZIP_BYTES) {
            throw new BusinessException(ErrorCode.PAYLOAD_TOO_LARGE, "ZIP_TOO_LARGE",
                    "Uploaded ZIP archive exceeds the 100 MiB limit");
        }

        Project project = projectRepository.findLockedById(projectId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy dự án với ID: " + projectId));

        if ("DELETED".equalsIgnoreCase(project.getStatus())) throw new BusinessException(ErrorCode.NOT_FOUND,"Project not found");
        if (!project.getOwner().getId().equals(SecurityUtils.getCurrentUserId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "Bạn không có quyền tải lên cho dự án này");
        }
        requireCourseReferenceEditor(project);

        if (project.getRepositoryUrl() != null && !project.getRepositoryUrl().isBlank()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "This project is linked to GitHub. Import a branch or commit from its repository instead of uploading a ZIP.");
        }
        verifyZipMagicBytes(file);
        String storagePath = storageService.store(file);
        String artifactHash = HashUtils.sha256Hex(Paths.get(storagePath));

        SourceSnapshot snapshot = SourceSnapshot.builder()
                .project(project)
                .sourceType("ZIP_UPLOAD")
                .artifactHash(artifactHash)
                .storagePath(storagePath)
                .createdBy(project.getOwner())
                .build();
        snapshot = sourceSnapshotRepository.save(snapshot);

        return IngestionResponseDTO.builder()
                .projectId(project.getId())
                .snapshotId(snapshot.getId())
                .sourceType(snapshot.getSourceType())
                .artifactHash(artifactHash)
                .storagePath(storagePath)
                .build();
    }

    private static void verifyZipMagicBytes(MultipartFile file) {
        try (InputStream stream = file.getInputStream()) {
            byte[] header = new byte[4];
            int read = stream.read(header);
            boolean isZipSignature = read >= 4 && header[0] == 0x50 && header[1] == 0x4B
                    && ((header[2] == 0x03 && header[3] == 0x04)
                    || (header[2] == 0x05 && header[3] == 0x06)
                    || (header[2] == 0x07 && header[3] == 0x08));
            if (!isZipSignature) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "ZIP_INVALID_OR_CORRUPT",
                        "Uploaded file does not have a valid ZIP archive header");
            }
        } catch (IOException ex) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ZIP_INVALID_OR_CORRUPT",
                    "Could not inspect uploaded ZIP archive");
        }
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public IngestionResponseDTO ingestFromGitHub(GitHubImportRequest request) {
        settings.requireIntegration("github");
        if (request == null || request.getProjectId() == null) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Thông tin import không hợp lệ: Project ID không được để trống");
        }
        if (request.getRepositoryUrl() == null || request.getRepositoryUrl().isBlank()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "GITHUB_URL", "Repository URL không được để trống");
        }

        Project project = projectRepository.findLockedById(request.getProjectId())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy dự án với ID: " + request.getProjectId()));

        if ("DELETED".equalsIgnoreCase(project.getStatus())) throw new BusinessException(ErrorCode.NOT_FOUND,"Project not found");
        if (!project.getOwner().getId().equals(SecurityUtils.getCurrentUserId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "Bạn không có quyền nạp mã nguồn cho dự án này");
        }
        requireCourseReferenceEditor(project);

        String cleanRepoUrl = GitHubRepositoryUrls.requireSame(project.getRepositoryUrl(), request.getRepositoryUrl());

        String commitShaOrBranch;
        if (request.getCommitSha() != null && !request.getCommitSha().isBlank()) {
            commitShaOrBranch = request.getCommitSha().trim();
        } else if (request.getBranchName() != null && !request.getBranchName().isBlank()) {
            commitShaOrBranch = request.getBranchName().trim();
        } else if (project.getDefaultBranch() != null && !project.getDefaultBranch().isBlank()) {
            commitShaOrBranch = project.getDefaultBranch().trim();
        } else {
            commitShaOrBranch = "main";
        }

        if (request.getCommitSha() != null && !request.getCommitSha().isBlank() && !commitShaOrBranch.matches("[a-fA-F0-9]{40}")) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "GITHUB_COMMIT", "Commit SHA must be 40 hexadecimal characters");
        }
        String archiveRef = java.util.Arrays.stream(commitShaOrBranch.split("/", -1))
                .map(seg -> java.net.URLEncoder.encode(seg, java.nio.charset.StandardCharsets.UTF_8).replace("+", "%20"))
                .collect(java.util.stream.Collectors.joining("/"));
        String downloadUrl = cleanRepoUrl + "/archive/" + archiveRef + ".zip";
        log.info("Bắt đầu tải archive GitHub từ URL: {}", downloadUrl);

        HttpRequest httpRequest = HttpRequest.newBuilder()
                .uri(URI.create(downloadUrl))
                .timeout(Duration.ofSeconds(30))
                .header("User-Agent", "MAVIS-Platform/1.0")
                .GET()
                .build();

        HttpResponse<InputStream> response;
        try {
            response = httpClient.send(httpRequest, HttpResponse.BodyHandlers.ofInputStream());
        } catch (IOException | InterruptedException e) {
            if (e instanceof InterruptedException) {
                Thread.currentThread().interrupt();
            }
            log.error("Lỗi kết nối khi tải mã nguồn từ GitHub: {}", downloadUrl, e);
            throw new BusinessException(ErrorCode.BAD_GATEWAY, "GITHUB_CONNECTION",
                    "Could not connect to GitHub to download repository archive");
        }

        int statusCode = response.statusCode();
        if (statusCode >= 400) {
            log.error("Không thể tải mã nguồn từ GitHub URL: {}, HTTP Status: {}", downloadUrl, statusCode);
            if (statusCode == 404) {
                boolean hasExplicitSha = request.getCommitSha() != null && !request.getCommitSha().isBlank();
                boolean hasExplicitBranch = request.getBranchName() != null && !request.getBranchName().isBlank();
                String code = hasExplicitSha ? "GITHUB_COMMIT_MISSING" : hasExplicitBranch ? "GITHUB_BRANCH" : "GITHUB_REPOSITORY";
                throw new BusinessException(ErrorCode.NOT_FOUND, code, "GitHub repository, branch, or commit not found");
            }
            if (statusCode == 403 || statusCode == 429) {
                throw new BusinessException(ErrorCode.TOO_MANY_REQUESTS, "GITHUB_LIMIT",
                        "GitHub rate limit reached while fetching repository archive");
            }
            if (statusCode >= 500) {
                throw new BusinessException(ErrorCode.BAD_GATEWAY, "GITHUB_CONNECTION",
                        "GitHub returned an upstream server error");
            }
            throw new BusinessException(ErrorCode.BAD_REQUEST, "GITHUB_IMPORT",
                    "Could not import archive from GitHub");
        }

        String filename = "github-" + commitShaOrBranch.replace("/", "_") + ".zip";
        String storagePath = storageService.store(response.body(), filename);
        String artifactHash = HashUtils.sha256Hex(Paths.get(storagePath));

        String branchName = (request.getBranchName() != null && !request.getBranchName().isBlank())
                ? request.getBranchName().trim()
                : "main";
        String commitSha = (request.getCommitSha() != null && !request.getCommitSha().isBlank())
                ? request.getCommitSha().trim()
                : null;

        if (project.getRepositoryUrl() == null || project.getRepositoryUrl().isBlank()) {
            project.setRepositoryUrl(cleanRepoUrl);
            project.setDefaultBranch(branchName);
            project.setUpdatedAt(java.time.OffsetDateTime.now());
            projectRepository.save(project);
        }

        SourceSnapshot snapshot = SourceSnapshot.builder()
                .project(project)
                .sourceType("GITHUB_COMMIT")
                .branchName(branchName)
                .commitSha(commitSha)
                .artifactHash(artifactHash)
                .storagePath(storagePath)
                .createdBy(project.getOwner())
                .build();
        snapshot = sourceSnapshotRepository.save(snapshot);

        return IngestionResponseDTO.builder()
                .projectId(project.getId())
                .snapshotId(snapshot.getId())
                .sourceType(snapshot.getSourceType())
                .artifactHash(artifactHash)
                .storagePath(storagePath)
                .build();
    }
}
