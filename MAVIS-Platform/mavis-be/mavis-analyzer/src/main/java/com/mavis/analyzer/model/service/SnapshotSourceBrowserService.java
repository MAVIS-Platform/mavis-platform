package com.mavis.analyzer.model.service;

import com.mavis.analyzer.runtime.util.SecretRedactor;
import com.mavis.common.entity.ModelVersion;
import com.mavis.common.entity.SourceSnapshot;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

@Service
public class SnapshotSourceBrowserService {

    static final int MAX_FILES = 2000;
    static final int MAX_FILE_BYTES = 512 * 1024;
    private static final int BINARY_SNIFF_BYTES = 4096;

    private static final Set<String> SKIPPED_DIRS = Set.of(
            ".git", "node_modules", "target", "build", "bin", "obj",
            ".gradle", ".idea", ".next", "dist", "__pycache__", ".vs",
            ".venv", "vendor", "coverage", "__macosx"
    );

    private static final Set<String> SKIPPED_FILENAMES = Set.of(".ds_store");

    private static final Set<String> BINARY_EXTENSIONS = Set.of(
            ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf",
            ".jar", ".war", ".class", ".exe", ".dll", ".so", ".dylib",
            ".zip", ".gz", ".tar", ".woff", ".woff2", ".ttf", ".eot",
            ".mp4", ".mp3", ".wav", ".pyc"
    );

    public record SourceFileEntry(String path, long size, boolean binary) {}

    public record SourceTreeResponse(
            UUID modelVersionId,
            UUID snapshotId,
            String repositoryUrl,
            String rootLabel,
            List<SourceFileEntry> files,
            boolean truncated
    ) {}

    public record SourceFileResponse(
            UUID modelVersionId,
            String path,
            String language,
            long size,
            boolean truncated,
            boolean redacted,
            String content
    ) {}

    private record RawEntry(String rawPath, long size) {}

    public SourceTreeResponse listFiles(ModelVersion model) {
        SourceSnapshot snapshot = requireSnapshot(model);
        Path storagePath = requireStoragePath(snapshot);
        String repoUrl = model.getProject() != null ? model.getProject().getRepositoryUrl() : null;

        List<RawEntry> rawEntries = isZipFile(storagePath)
                ? readZipEntries(storagePath)
                : readDirectoryEntries(storagePath);

        String stripPrefix = detectSingleRootPrefix(rawEntries);
        List<SourceFileEntry> entries = new ArrayList<>();
        boolean truncated = false;

        for (RawEntry raw : rawEntries) {
            String rel = stripPrefix(raw.rawPath(), stripPrefix);
            if (rel.isEmpty() || shouldSkipPath(rel)) {
                continue;
            }
            if (entries.size() >= MAX_FILES) {
                truncated = true;
                break;
            }
            entries.add(new SourceFileEntry(rel, raw.size(), isBinaryExtension(rel)));
        }

        entries.sort(Comparator.comparing(e -> e.path().toLowerCase(Locale.ROOT)));
        String rootLabel = !stripPrefix.isEmpty()
                ? stripPrefix.replaceAll("/+$", "")
                : deriveRootLabel(repoUrl, storagePath);

        return new SourceTreeResponse(
                model.getId(),
                snapshot.getId(),
                repoUrl,
                rootLabel,
                entries,
                truncated
        );
    }

    public SourceFileResponse readFile(ModelVersion model, String requestedPath) {
        String normalizedPath = validateAndNormalizeRequestedPath(requestedPath);
        if (isBinaryExtension(normalizedPath)) {
            throw new BusinessException(
                    ErrorCode.BAD_REQUEST,
                    "BINARY_FILE_UNSUPPORTED",
                    "Binary files cannot be displayed as text"
            );
        }

        SourceSnapshot snapshot = requireSnapshot(model);
        Path storagePath = requireStoragePath(snapshot);

        byte[] bytes;
        long totalSize;
        boolean truncated;

        if (isZipFile(storagePath)) {
            List<RawEntry> rawEntries = readZipEntries(storagePath);
            String stripPrefix = detectSingleRootPrefix(rawEntries);
            String targetZipName = stripPrefix + normalizedPath;
            try (ZipFile zip = new ZipFile(storagePath.toFile())) {
                ZipEntry entry = findZipEntry(zip, targetZipName, normalizedPath);
                if (entry == null || entry.isDirectory()) {
                    throw new BusinessException(
                            ErrorCode.NOT_FOUND,
                            "SOURCE_FILE_NOT_FOUND",
                            "File not found in source snapshot"
                    );
                }
                totalSize = entry.getSize();
                try (InputStream in = zip.getInputStream(entry)) {
                    byte[] raw = readCapped(in, MAX_FILE_BYTES + 1);
                    truncated = raw.length > MAX_FILE_BYTES;
                    bytes = truncated ? slice(raw, MAX_FILE_BYTES) : raw;
                    if (totalSize < 0) {
                        totalSize = bytes.length;
                    }
                }
            } catch (BusinessException ex) {
                throw ex;
            } catch (IOException ex) {
                throw new BusinessException(
                        ErrorCode.NOT_FOUND,
                        "SOURCE_ARCHIVE_UNAVAILABLE",
                        "Source archive is no longer available on server"
                );
            }
        } else {
            Path root = storagePath.toAbsolutePath().normalize();
            Path resolved = root.resolve(normalizedPath).normalize();
            if (!resolved.startsWith(root)) {
                throw new BusinessException(
                        ErrorCode.BAD_REQUEST,
                        "INVALID_PATH",
                        "Invalid source file path"
                );
            }
            if (!Files.exists(resolved) || !Files.isRegularFile(resolved)) {
                throw new BusinessException(
                        ErrorCode.NOT_FOUND,
                        "SOURCE_FILE_NOT_FOUND",
                        "File not found in source snapshot"
                );
            }
            try (InputStream in = Files.newInputStream(resolved)) {
                totalSize = Files.size(resolved);
                byte[] raw = readCapped(in, MAX_FILE_BYTES + 1);
                truncated = raw.length > MAX_FILE_BYTES;
                bytes = truncated ? slice(raw, MAX_FILE_BYTES) : raw;
            } catch (IOException ex) {
                throw new BusinessException(
                        ErrorCode.NOT_FOUND,
                        "SOURCE_FILE_NOT_FOUND",
                        "File not found in source snapshot"
                );
            }
        }

        if (containsNulByte(bytes)) {
            throw new BusinessException(
                    ErrorCode.BAD_REQUEST,
                    "BINARY_FILE_UNSUPPORTED",
                    "Binary files cannot be displayed as text"
            );
        }

        String rawContent = new String(bytes, StandardCharsets.UTF_8);
        String redactedContent = SecretRedactor.redactString(rawContent);
        boolean redacted = !redactedContent.equals(rawContent);
        String language = detectLanguage(normalizedPath);

        return new SourceFileResponse(
                model.getId(),
                normalizedPath,
                language,
                totalSize,
                truncated,
                redacted,
                redactedContent
        );
    }

    private static SourceSnapshot requireSnapshot(ModelVersion model) {
        if (model == null || model.getSourceSnapshot() == null) {
            throw new BusinessException(
                    ErrorCode.NOT_FOUND,
                    "SOURCE_ARCHIVE_UNAVAILABLE",
                    "Source archive is no longer available on server"
            );
        }
        return model.getSourceSnapshot();
    }

    private static Path requireStoragePath(SourceSnapshot snapshot) {
        String storagePath = snapshot.getStoragePath();
        if (storagePath == null || storagePath.isBlank()) {
            throw new BusinessException(
                    ErrorCode.NOT_FOUND,
                    "SOURCE_ARCHIVE_UNAVAILABLE",
                    "Source archive is no longer available on server"
            );
        }
        Path path = Path.of(storagePath);
        if (!Files.exists(path)) {
            throw new BusinessException(
                    ErrorCode.NOT_FOUND,
                    "SOURCE_ARCHIVE_UNAVAILABLE",
                    "Source archive is no longer available on server"
            );
        }
        return path;
    }

    private static boolean isZipFile(Path path) {
        return Files.isRegularFile(path)
                && path.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".zip");
    }

    private static List<RawEntry> readZipEntries(Path zipPath) {
        List<RawEntry> list = new ArrayList<>();
        try (ZipFile zip = new ZipFile(zipPath.toFile())) {
            Enumeration<? extends ZipEntry> enumeration = zip.entries();
            while (enumeration.hasMoreElements()) {
                ZipEntry entry = enumeration.nextElement();
                if (entry.isDirectory()) {
                    continue;
                }
                String normalized = normalizeEntryPath(entry.getName());
                if (normalized.isEmpty()) {
                    continue;
                }
                list.add(new RawEntry(normalized, Math.max(0L, entry.getSize())));
            }
        } catch (IOException ex) {
            throw new BusinessException(
                    ErrorCode.NOT_FOUND,
                    "SOURCE_ARCHIVE_UNAVAILABLE",
                    "Source archive is no longer available on server"
            );
        }
        return list;
    }

    private static List<RawEntry> readDirectoryEntries(Path rootDir) {
        Path normalizedRoot = rootDir.toAbsolutePath().normalize();
        List<RawEntry> list = new ArrayList<>();
        try {
            Files.walkFileTree(normalizedRoot, new SimpleFileVisitor<>() {
                @Override
                public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) {
                    if (!dir.equals(normalizedRoot)) {
                        String name = dir.getFileName().toString().toLowerCase(Locale.ROOT);
                        if (SKIPPED_DIRS.contains(name)) {
                            return FileVisitResult.SKIP_SUBTREE;
                        }
                    }
                    return FileVisitResult.CONTINUE;
                }

                @Override
                public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) {
                    if (attrs.isRegularFile() && !attrs.isSymbolicLink()) {
                        String rel = normalizeEntryPath(normalizedRoot.relativize(file).toString());
                        if (!rel.isEmpty()) {
                            list.add(new RawEntry(rel, Math.max(0L, attrs.size())));
                        }
                    }
                    return FileVisitResult.CONTINUE;
                }
            });
        } catch (IOException ex) {
            throw new BusinessException(
                    ErrorCode.NOT_FOUND,
                    "SOURCE_ARCHIVE_UNAVAILABLE",
                    "Source archive is no longer available on server"
            );
        }
        return list;
    }

    private static String normalizeEntryPath(String raw) {
        if (raw == null) return "";
        String normalized = raw.replace('\\', '/').trim();
        while (normalized.startsWith("./")) {
            normalized = normalized.substring(2);
        }
        while (normalized.startsWith("/")) {
            normalized = normalized.substring(1);
        }
        return normalized;
    }

    static String detectSingleRootPrefix(List<RawEntry> entries) {
        Set<String> topSegments = new HashSet<>();
        boolean allHaveSlash = true;
        for (RawEntry entry : entries) {
            String path = entry.rawPath();
            if (path.startsWith("__MACOSX/") || path.equals(".DS_Store")) {
                continue;
            }
            int slash = path.indexOf('/');
            if (slash <= 0) {
                allHaveSlash = false;
                break;
            }
            topSegments.add(path.substring(0, slash));
            if (topSegments.size() > 1) {
                break;
            }
        }
        if (allHaveSlash && topSegments.size() == 1) {
            return topSegments.iterator().next() + "/";
        }
        return "";
    }

    private static String stripPrefix(String path, String prefix) {
        if (prefix != null && !prefix.isEmpty() && path.startsWith(prefix)) {
            return path.substring(prefix.length());
        }
        return path;
    }

    static boolean shouldSkipPath(String relPath) {
        String[] segments = relPath.split("/");
        for (int i = 0; i < segments.length; i++) {
            String segLower = segments[i].toLowerCase(Locale.ROOT);
            if (i < segments.length - 1) {
                if (SKIPPED_DIRS.contains(segLower)) {
                    return true;
                }
            } else {
                if (SKIPPED_FILENAMES.contains(segLower)) {
                    return true;
                }
            }
        }
        return false;
    }

    static String validateAndNormalizeRequestedPath(String requestedPath) {
        if (requestedPath == null || requestedPath.isBlank() || requestedPath.indexOf('\0') >= 0) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "INVALID_PATH", "Invalid source file path");
        }
        String normalized = requestedPath.replace('\\', '/').trim();
        if (normalized.startsWith("/") || normalized.matches("^[A-Za-z]:.*")) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "INVALID_PATH", "Invalid source file path");
        }
        String[] parts = normalized.split("/", -1);
        List<String> clean = new ArrayList<>(parts.length);
        for (String part : parts) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part)) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "INVALID_PATH", "Invalid source file path");
            }
            clean.add(part);
        }
        return String.join("/", clean);
    }

    private static ZipEntry findZipEntry(ZipFile zip, String preferredName, String fallbackName) {
        ZipEntry exact = zip.getEntry(preferredName);
        if (exact != null) return exact;
        if (!preferredName.equals(fallbackName)) {
            ZipEntry fallback = zip.getEntry(fallbackName);
            if (fallback != null) return fallback;
        }
        Enumeration<? extends ZipEntry> enumeration = zip.entries();
        while (enumeration.hasMoreElements()) {
            ZipEntry candidate = enumeration.nextElement();
            if (candidate.isDirectory()) continue;
            String normalized = normalizeEntryPath(candidate.getName());
            if (normalized.equals(preferredName) || normalized.equals(fallbackName)) {
                return candidate;
            }
        }
        return null;
    }

    private static byte[] readCapped(InputStream in, int maxBytes) throws IOException {
        byte[] buffer = new byte[8192];
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        int remaining = maxBytes;
        while (remaining > 0) {
            int read = in.read(buffer, 0, Math.min(buffer.length, remaining));
            if (read == -1) break;
            out.write(buffer, 0, read);
            remaining -= read;
        }
        return out.toByteArray();
    }

    private static byte[] slice(byte[] data, int length) {
        byte[] result = new byte[length];
        System.arraycopy(data, 0, result, 0, length);
        return result;
    }

    private static boolean containsNulByte(byte[] bytes) {
        int limit = Math.min(bytes.length, BINARY_SNIFF_BYTES);
        for (int i = 0; i < limit; i++) {
            if (bytes[i] == 0) return true;
        }
        return false;
    }

    static boolean isBinaryExtension(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        int dot = lower.lastIndexOf('.');
        if (dot < 0) return false;
        int slash = lower.lastIndexOf('/');
        if (dot < slash) return false;
        return BINARY_EXTENSIONS.contains(lower.substring(dot));
    }

    static String detectLanguage(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        int slash = lower.lastIndexOf('/');
        String filename = slash >= 0 ? lower.substring(slash + 1) : lower;
        if (filename.equals("dockerfile") || filename.startsWith("dockerfile.")) return "dockerfile";
        if (filename.equals("makefile")) return "makefile";

        int dot = filename.lastIndexOf('.');
        String ext = dot >= 0 ? filename.substring(dot) : "";
        return switch (ext) {
            case ".java" -> "java";
            case ".cs" -> "csharp";
            case ".ts", ".tsx" -> "typescript";
            case ".js", ".jsx", ".mjs", ".cjs" -> "javascript";
            case ".yml", ".yaml" -> "yaml";
            case ".json" -> "json";
            case ".xml", ".csproj", ".sln" -> "xml";
            case ".md", ".markdown" -> "markdown";
            case ".sql" -> "sql";
            case ".sh", ".bash" -> "shell";
            case ".properties", ".env", ".ini", ".cfg" -> "properties";
            case ".py" -> "python";
            case ".go" -> "go";
            case ".kt", ".kts" -> "kotlin";
            case ".gradle" -> "groovy";
            case ".html", ".htm" -> "html";
            case ".css", ".scss" -> "css";
            default -> "plaintext";
        };
    }

    private static String deriveRootLabel(String repoUrl, Path storagePath) {
        if (repoUrl != null && !repoUrl.isBlank()) {
            String cleaned = repoUrl.trim().replaceAll("/+$", "").replaceAll("\\.git$", "");
            int slash = cleaned.lastIndexOf('/');
            if (slash >= 0 && slash + 1 < cleaned.length()) {
                return cleaned.substring(slash + 1);
            }
        }
        String fileName = storagePath.getFileName() != null ? storagePath.getFileName().toString() : "source";
        return fileName.replaceAll("\\.zip$", "");
    }
}
