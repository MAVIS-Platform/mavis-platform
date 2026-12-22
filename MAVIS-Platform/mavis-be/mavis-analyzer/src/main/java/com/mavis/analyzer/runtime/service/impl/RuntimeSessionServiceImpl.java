package com.mavis.analyzer.runtime.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mavis.analyzer.runtime.dto.*;
import com.mavis.analyzer.runtime.dto.PreflightCheckResponseDTO.DatabaseCheckDTO;
import com.mavis.analyzer.runtime.dto.PreflightCheckResponseDTO.DetectedEndpointDTO;
import com.mavis.analyzer.runtime.dto.PreflightCheckResponseDTO.RequiredEnvVarDTO;
import com.mavis.analyzer.runtime.generator.ComposeOverrideGenerator;
import com.mavis.analyzer.runtime.security.RunnerServiceAuthGuard;
import com.mavis.analyzer.runtime.service.RuntimeSessionService;
import com.mavis.analyzer.runtime.util.SecretRedactor;
import com.mavis.analyzer.runtime.utils.CanonicalReceiptDigestUtils;
import com.mavis.analyzer.runtime.validator.ComposePreflightValidator;
import com.mavis.common.entity.Evidence;
import com.mavis.common.entity.ModelElement;
import com.mavis.common.entity.ModelRelationship;
import com.mavis.common.entity.ModelVersion;
import com.mavis.common.entity.Project;
import com.mavis.common.entity.RuntimeSession;
import com.mavis.common.entity.SourceSnapshot;
import com.mavis.common.entity.User;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.repository.*;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.security.CourseLabPolicy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

@Service
@RequiredArgsConstructor
@Slf4j
public class RuntimeSessionServiceImpl implements RuntimeSessionService {

    private static final Pattern RESOURCE_PROJECT_PATTERN = Pattern.compile("^mavisrun-[0-9a-f]{32}$");
    // MAVIS.Runner reads the run definition with UnmappedMemberHandling.Disallow; export only the members its records declare.
    private static final List<String> RUNNER_PROFILE_FIELDS = List.of("collectorImage", "instrumentationVolume", "applications",
            "memoryMiB", "cpus", "timeoutSeconds", "approvedForLocalPoc", "scenarioRunnerImage",
            "dotnetInstrumentationVersion", "javaInstrumentationVersion", "environmentBindings",
            // Required by the Runner to apply initially stopped blocks/connections and to
            // validate interactive Studio actions against the prepared topology.
            "studioTopology", "probeRps", "seedHook", "allowedEnvKeys", "alternateImages");
    private static final List<String> RUNNER_STEP_FIELDS = List.of("id", "service", "method", "path", "expectedStatus", "jsonBody",
            "headers", "secretHeaders", "extract", "environmentVariables", "bodyReference", "envHeaders", "allowClientError");
    private static final Pattern EXCERPT_MAPPING_PATTERN = Pattern.compile("@(GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping|RequestMapping)\\s*(?:\\(\\s*\"([^\"]*)\"\\s*\\))?");

    private final RuntimeSessionRepository runtimeSessionRepository;
    private final ProjectRepository projectRepository;
    private final SourceSnapshotRepository sourceSnapshotRepository;
    private final UserRepository userRepository;
    private final ComposePreflightValidator composePreflightValidator;
    private final ComposeOverrideGenerator composeOverrideGenerator;
    private final ModelVersionRepository modelVersionRepository;
    private final ModelElementRepository modelElementRepository;
    private final AccessPolicyService accessPolicyService;
    @Autowired
    private CourseLabPolicy courseLabPolicy;

    @Autowired
    private org.springframework.transaction.support.TransactionTemplate runtimeTransactions;
    private final RunnerServiceAuthGuard runnerServiceAuthGuard;
    private final ObjectMapper objectMapper;
    private final com.mavis.common.config.PlatformRuntimeSettings settings;

    @Value("${mavis.runner.state-root:}")
    private String runnerStateRoot;

    @Value("${mavis.runner.collector-image:otel/opentelemetry-collector-contrib@sha256:0000000000000000000000000000000000000000000000000000000000000001}")
    private String collectorImage;

    @Value("${mavis.runner.scenario-runner-image:mavis/scenario-runner@sha256:0000000000000000000000000000000000000000000000000000000000000001}")
    private String scenarioRunnerImage;

    private final ConcurrentHashMap<UUID, RuntimeProjectConfigDTO> projectConfigs = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<UUID, Map<String, String>> projectSecrets = new ConcurrentHashMap<>();

    @Autowired(required = false)
    private ModelRelationshipRepository modelRelationshipRepository;

    @Autowired(required = false)
    private EvidenceRepository evidenceRepository;

    @Autowired(required = false)
    private RuntimeConfigurationRepository runtimeConfigurationRepository;

    @Autowired(required = false)
    private com.mavis.common.repository.AssignmentRepository assignmentRepository;

    @Autowired(required = false)
    private com.mavis.common.repository.LabStudioExerciseRepository labStudioExercises;

    @Autowired(required = false)
    private com.mavis.analyzer.runtime.service.RuntimeSessionEnvironmentService runtimeSessionEnvironmentService;

    @Autowired(required = false)
    private com.mavis.analyzer.runtime.service.SandboxImageBuilderService sandboxImageBuilderService;

    @Autowired(required = false)
    @Lazy
    private RuntimeRunnerDispatcher runtimeRunnerDispatcher;

    @Autowired(required = false)
    @Lazy
    private RuntimeQueueCoordinator runtimeQueueCoordinator;

    @Autowired(required = false)
    @Lazy
    private com.mavis.analyzer.runtime.service.RuntimeStudioService runtimeStudioService;

    @Autowired(required = false)
    @Lazy
    private com.mavis.analyzer.runtime.service.StudioTelemetryHub telemetryHub;

    private static final Set<String> ACTIVE_REATTACH_STATUSES = Set.of(
            "QUEUED", "READY_FOR_DISPATCH", "ALLOCATED", "RUNNING", "CANCELLING");

    @Value("${mavis.runtime.user-start-cooldown-seconds:15}")
    private long userStartCooldownSeconds = 15L;

    @Override
    @Transactional(readOnly = true)
    public PreflightCheckResponseDTO runComposePreflight(UUID snapshotId) {
        log.info("Chạy Compose Preflight Check cho snapshotId: {}", snapshotId);

        SourceSnapshot snapshot = sourceSnapshotRepository.findById(snapshotId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy snapshot với ID: " + snapshotId));

        if (snapshot.getProject() != null) {
            runnerServiceAuthGuard.checkRunnerOrProjectReadAccess(snapshot.getProject());
        }

        String storagePathStr = snapshot.getStoragePath();
        if (storagePathStr == null || storagePathStr.isBlank()) {
            return PreflightCheckResponseDTO.builder()
                    .compatible(false)
                    .securityWarnings(List.of("Snapshot không có đường dẫn lưu trữ storagePath"))
                    .build();
        }

        Path path = Path.of(storagePathStr);
        Map<String, String> savedOverrides = new LinkedHashMap<>();
        try {
            if (runtimeConfigurationRepository != null && snapshot.getProject() != null && snapshot.getProject().getId() != null) {
                var savedCfg = runtimeConfigurationRepository.findById(snapshot.getProject().getId()).orElse(null);
                if (savedCfg != null && snapshotId.equals(savedCfg.getSourceSnapshotId())
                        && savedCfg.getProfile() != null && savedCfg.getProfile().path("serviceImageOverrides").isObject()) {
                    savedCfg.getProfile().path("serviceImageOverrides").fields().forEachRemaining(e -> {
                        String val = e.getValue().asText("").trim();
                        if (!val.isEmpty()) savedOverrides.put(e.getKey(), val);
                    });
                }
            }
        } catch (Exception ignored) {}

        PreflightCheckResponseDTO result = null;
        String rawYamlContent = null;
        String composeEntryDir = null;
        Map<String, String> envFiles = Map.of();

        if (Files.isRegularFile(path)) {
            String fileName = path.getFileName().toString().toLowerCase(Locale.ROOT);
            if (fileName.endsWith(".yml") || fileName.endsWith(".yaml")) {
                try {
                    rawYamlContent = Files.readString(path, StandardCharsets.UTF_8);
                    envFiles = composePreflightValidator.collectDirectoryEnvFiles(path.getParent());
                    result = composePreflightValidator.validate(rawYamlContent, savedOverrides, envFiles);
                } catch (Exception e) {
                    result = composePreflightValidator.validate(path);
                }
            } else if (fileName.endsWith(".zip")) {
                try (ZipFile zipFile = new ZipFile(path.toFile())) {
                    Enumeration<? extends ZipEntry> entries = zipFile.entries();
                    while (entries.hasMoreElements()) {
                        ZipEntry entry = entries.nextElement();
                        String rawEntryName = entry.getName().replace('\\', '/');
                        String entryName = rawEntryName.toLowerCase(Locale.ROOT);
                        String baseName = entryName.contains("/") ? entryName.substring(entryName.lastIndexOf('/') + 1) : entryName;
                        if (!entry.isDirectory() && (baseName.equals("docker-compose.yml") || baseName.equals("docker-compose.yaml")
                                || baseName.equals("compose.yml") || baseName.equals("compose.yaml"))) {
                            try (InputStream is = zipFile.getInputStream(entry)) {
                                rawYamlContent = new String(readBounded(is), StandardCharsets.UTF_8);
                                composeEntryDir = rawEntryName.contains("/") ? rawEntryName.substring(0, rawEntryName.lastIndexOf('/')) : "";
                                break;
                            }
                        }
                    }
                } catch (Exception e) {
                    log.error("Lỗi khi đọc file zip snapshot: {}", path, e);
                }
                envFiles = composePreflightValidator.collectSnapshotEnvFiles(path, composeEntryDir);
                if (rawYamlContent != null) {
                    result = composePreflightValidator.validate(rawYamlContent, savedOverrides, envFiles);
                } else {
                    result = PreflightCheckResponseDTO.builder()
                            .compatible(false)
                            .detectedServices(new ArrayList<>())
                            .securityWarnings(new ArrayList<>(List.of("Snapshot chưa có file docker-compose.yml; đang tổng hợp thông tin service từ Model tĩnh")))
                            .runnerIssues(new ArrayList<>(List.of("No docker-compose.yml was found in the snapshot; the sandbox runner needs a Compose file")))
                            .recommendedProfile("SPRING_BOOT_DOTNET_COMPOSE_V1")
                            .build();
                }
            }
        } else if (Files.isDirectory(path)) {
            Optional<Path> composePath = findComposeFileInDirectory(path);
            if (composePath.isPresent()) {
                try {
                    rawYamlContent = Files.readString(composePath.get(), StandardCharsets.UTF_8);
                    envFiles = composePreflightValidator.collectDirectoryEnvFiles(composePath.get().getParent());
                    result = composePreflightValidator.validate(rawYamlContent, savedOverrides, envFiles);
                } catch (Exception e) {
                    result = composePreflightValidator.validate(composePath.get());
                }
            } else {
                envFiles = composePreflightValidator.collectDirectoryEnvFiles(path);
                result = PreflightCheckResponseDTO.builder()
                        .compatible(false)
                        .detectedServices(new ArrayList<>())
                        .securityWarnings(new ArrayList<>(List.of("Thư mục snapshot chưa có file docker-compose.yml; đang tổng hợp thông tin service từ Model tĩnh")))
                        .runnerIssues(new ArrayList<>(List.of("No docker-compose.yml was found in the snapshot; the sandbox runner needs a Compose file")))
                        .recommendedProfile("SPRING_BOOT_DOTNET_COMPOSE_V1")
                        .build();
            }
        }

        // Nếu không tìm thấy file thực tế trên đĩa (VD: môi trường mock hoặc test)
        if (result == null) {
            result = composePreflightValidator.validate(path);
        }

        try {
            result.setLocalImageBuildAvailable(sandboxImageBuilderService != null && sandboxImageBuilderService.isLocalBuildAvailable());
            composePreflightValidator.inspectSnapshotSource(path, result);
            enrichPreflightFromModel(snapshot, result);
            if (result.isLocalImageBuildAvailable() && snapshot.getProject() != null && snapshot.getProject().getId() != null) {
                Set<String> candidates = new LinkedHashSet<>();
                if (result.getComposeServices() != null) candidates.addAll(result.getComposeServices());
                if (result.getDetectedServices() != null) candidates.addAll(result.getDetectedServices());
                sandboxImageBuilderService.discoverExistingBuiltImages(snapshot.getProject().getId(), snapshotId, candidates)
                        .forEach(savedOverrides::putIfAbsent);
            }
            composePreflightValidator.finalizeSandboxTopology(path, result, rawYamlContent, savedOverrides, envFiles);
            if (result.isLocalImageBuildAvailable() && rawYamlContent == null && snapshot.getProject() != null && snapshot.getProject().getId() != null
                    && result.getComposeServices() != null && !result.getComposeServices().isEmpty()) {
                Map<String, String> synthDiscovered = sandboxImageBuilderService.discoverExistingBuiltImages(
                        snapshot.getProject().getId(), snapshotId, result.getComposeServices());
                boolean added = false;
                for (Map.Entry<String, String> e : synthDiscovered.entrySet()) {
                    if (savedOverrides.putIfAbsent(e.getKey(), e.getValue()) == null) added = true;
                }
                if (added) {
                    composePreflightValidator.finalizeSandboxTopology(path, result, null, savedOverrides, envFiles);
                }
            }
            result.setServiceImageOverrides(new LinkedHashMap<>(savedOverrides));
            ComposePreflightValidator.assignEnvResolutions(result);
            refreshRecommendedMappingsForSynthesizedServices(result);
            if (!result.isCompatible() && result.getDetectedServices() != null && !result.getDetectedServices().isEmpty()
                    && result.getSecurityWarnings() != null
                    && result.getSecurityWarnings().stream().allMatch(w -> w.contains("chưa có file docker-compose.yml"))) {
                result.setCompatible(true);
            }
        } catch (Exception e) {
            log.warn("Không thể làm giàu thông tin preflight từ model cho snapshot {}: {}", snapshotId, e.getMessage());
        }

        return result;
    }

    private static void refreshRecommendedMappingsForSynthesizedServices(PreflightCheckResponseDTO dto) {
        if (dto == null || dto.getModelServiceNames() == null || dto.getModelServiceNames().isEmpty()
                || dto.getComposeServices() == null || dto.getComposeServices().isEmpty()) {
            return;
        }
        Set<String> infra = new HashSet<>(dto.getInfrastructureServices() != null ? dto.getInfrastructureServices() : List.of());
        List<String> appCompose = dto.getComposeServices().stream().filter(s -> !infra.contains(s)).toList();
        Map<String, String> mappings = dto.getRecommendedServiceMappings() != null
                ? new LinkedHashMap<>(dto.getRecommendedServiceMappings())
                : new LinkedHashMap<>();
        boolean singleFallback = appCompose.size() == 1 && dto.getModelServiceNames().size() == 1;
        for (String svc : appCompose) {
            if (mappings.containsKey(svc)) continue;
            for (Map.Entry<String, String> entry : dto.getModelServiceNames().entrySet()) {
                if (entry.getValue().equalsIgnoreCase(svc)
                        || ComposePreflightValidator.cleanServiceCandidate(entry.getValue()).equalsIgnoreCase(svc)
                        || ComposePreflightValidator.matchDetectedService(entry.getValue(), List.of(svc)) != null) {
                    mappings.put(svc, entry.getKey());
                    break;
                }
            }
            if (!mappings.containsKey(svc) && singleFallback) {
                mappings.put(svc, dto.getModelServiceNames().keySet().iterator().next());
            }
        }
        dto.setRecommendedServiceMappings(mappings);
    }

    private void enrichPreflightFromModel(SourceSnapshot snapshot, PreflightCheckResponseDTO dto) {
        if (snapshot == null || dto == null || modelVersionRepository == null || modelElementRepository == null) {
            return;
        }
        UUID projectId = snapshot.getProject() != null ? snapshot.getProject().getId() : null;
        if (projectId == null) return;

        List<ModelVersion> allModels = modelVersionRepository.findByProjectIdOrderByRevisionDesc(projectId);
        ModelVersion model = null;
        if (allModels != null && snapshot.getId() != null) {
            model = allModels.stream()
                    .filter(m -> m.getSourceSnapshot() != null && snapshot.getId().equals(m.getSourceSnapshot().getId()))
                    .findFirst()
                    .orElse(null);
        }
        if (model == null) {
            model = modelVersionRepository.findFirstByProjectIdAndIsLatestValidTrueOrderByRevisionDesc(projectId)
                    .orElse(allModels != null && !allModels.isEmpty() ? allModels.get(0) : null);
        }

        if (model == null || model.getId() == null) return;

        List<ModelElement> elements = modelElementRepository.findByModelVersionId(model.getId());
        if (elements == null || elements.isEmpty()) return;

        List<String> services = dto.getDetectedServices() != null ? new ArrayList<>(dto.getDetectedServices()) : new ArrayList<>();
        Map<String, Integer> ports = dto.getServicePorts() != null ? new HashMap<>(dto.getServicePorts()) : new HashMap<>();
        Map<String, String> stacks = dto.getServiceStacks() != null ? new HashMap<>(dto.getServiceStacks()) : new HashMap<>();
        List<DetectedEndpointDTO> endpoints = dto.getDetectedEndpoints() != null ? new ArrayList<>(dto.getDetectedEndpoints()) : new ArrayList<>();
        List<DatabaseCheckDTO> dbChecks = dto.getDatabaseChecks() != null ? new ArrayList<>(dto.getDatabaseChecks()) : new ArrayList<>();
        Map<String, RequiredEnvVarDTO> envMap = new LinkedHashMap<>();
        if (dto.getRequiredEnvVars() != null) {
            for (RequiredEnvVarDTO v : dto.getRequiredEnvVars()) {
                envMap.put(v.getName(), v);
            }
        }

        Set<String> endpointKeys = new HashSet<>();
        for (DetectedEndpointDTO ep : endpoints) {
            endpointKeys.add((ep.getService() + ":" + ep.getMethod() + ":" + ep.getPath()).toLowerCase(Locale.ROOT));
        }

        Map<UUID, ModelElement> elementById = new HashMap<>();
        for (ModelElement el : elements) {
            if (el.getId() != null) elementById.put(el.getId(), el);
            if ("SERVICE_CONTAINER".equalsIgnoreCase(el.getElementType()) && el.getName() != null) {
                String sName = ComposePreflightValidator.cleanServiceCandidate(el.getName());
                if (!sName.isBlank() && sName.matches("[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}")) {
                    boolean isFallbackContainer = "UNCERTAIN_MAPPING".equalsIgnoreCase(el.getStatus());
                    boolean exists = services.stream().anyMatch(s -> s.equalsIgnoreCase(sName));
                    if (!exists && (!isFallbackContainer || services.isEmpty()) && services.size() < 10) {
                        services.add(sName);
                    }
                    ports.putIfAbsent(sName, 8080);
                    String lang = el.getLanguageStack() != null ? el.getLanguageStack().toLowerCase(Locale.ROOT) : "";
                    stacks.putIfAbsent(sName, (lang.contains("csharp") || lang.contains("dotnet")) ? "dotnet" : "java");
                }
            } else if ("DATABASE".equalsIgnoreCase(el.getElementType()) && el.getName() != null) {
                String ownerSvc = el.getProperties() != null ? el.getProperties().path("ownerService").asText("database") : "database";
                String host = el.getProperties() != null ? el.getProperties().path("physicalHost").asText(el.getName()) : el.getName();
                String dbName = el.getProperties() != null ? el.getProperties().path("database").asText(el.getName()) : el.getName();
                String protocol = el.getProperties() != null ? el.getProperties().path("protocol").asText("SQL") : "SQL";
                boolean dbExists = dbChecks.stream().anyMatch(d -> d.getService().equalsIgnoreCase(ownerSvc) && !ComposePreflightValidator.isCacheOrBrokerType(d.getDbType()));
                if (!dbExists) {
                    if (envMap.values().stream().noneMatch(v -> "DB_SECRET".equals(v.getCategory()))) {
                        ComposePreflightValidator.registerEnvVar(envMap, "DB_CONNECTION_STRING", ownerSvc, null, "STATIC_MODEL");
                    }
                    dbChecks.add(DatabaseCheckDTO.builder()
                            .service(ownerSvc)
                            .dbType(protocol.toUpperCase(Locale.ROOT))
                            .configKey("model:DATABASE:" + el.getName())
                            .connectionUrl(host + "/" + dbName)
                            .requiredEnvVars(List.of("DB_CONNECTION_STRING"))
                            .status("DETECTED_IN_MODEL")
                            .build());
                }
            } else if (el.getName() != null) {
                String lowerEl = (el.getName() + " " + (el.getProperties() != null ? el.getProperties().toString() : "")).toLowerCase(Locale.ROOT);
                if (("EXTERNAL_SYSTEM".equalsIgnoreCase(el.getElementType()) || ComposePreflightValidator.containsAiIndicator(lowerEl))
                        && envMap.keySet().stream().noneMatch(k -> k.toUpperCase(Locale.ROOT).contains("API_KEY"))) {
                    ComposePreflightValidator.registerEnvVar(envMap, "API_KEY", el.getName(), null, "STATIC_MODEL");
                }
                if ((lowerEl.contains("repository") || lowerEl.contains("mapper") || lowerEl.contains("dao") || lowerEl.contains("datasource"))
                        && envMap.values().stream().noneMatch(v -> "DB_SECRET".equals(v.getCategory()))) {
                    String svcName = services.isEmpty() ? "default-service" : services.get(0);
                    ComposePreflightValidator.registerEnvVar(envMap, "DB_CONNECTION_STRING", svcName, null, "STATIC_MODEL");
                    if (dbChecks.stream().allMatch(d -> ComposePreflightValidator.isCacheOrBrokerType(d.getDbType()))) {
                        dbChecks.add(DatabaseCheckDTO.builder()
                                .service(svcName)
                                .dbType("SQL")
                                .configKey("model:DATA_ACCESS:" + el.getName())
                                .connectionUrl("Detected data access component " + el.getName())
                                .requiredEnvVars(List.of("DB_CONNECTION_STRING"))
                                .status("DETECTED_IN_MODEL")
                                .build());
                    }
                }
            }
        }

        boolean hadSourceEndpoints = !endpoints.isEmpty();

        if (modelRelationshipRepository != null) {
            List<ModelRelationship> rels = modelRelationshipRepository.findRawByModelVersionId(model.getId());
            if (rels == null || rels.isEmpty()) {
                rels = modelRelationshipRepository.findByModelVersionId(model.getId());
            }
            if (rels != null) {
                for (ModelRelationship rel : rels) {
                    if (!hadSourceEndpoints && ("SERVICE_HTTP_CALL".equalsIgnoreCase(rel.getRelationType()) || "GATEWAY_ROUTE".equalsIgnoreCase(rel.getRelationType()))) {
                        ModelElement rawTgt = rel.getTargetElement() != null && rel.getTargetElement().getId() != null
                                ? elementById.getOrDefault(rel.getTargetElement().getId(), rel.getTargetElement())
                                : rel.getTargetElement();
                        ModelElement tgt = resolveContainer(rawTgt, elementById);
                        if (tgt != null && tgt.getName() != null) {
                            String method = rel.getProperties() != null && rel.getProperties().hasNonNull("httpMethod")
                                    ? rel.getProperties().get("httpMethod").asText("GET").toUpperCase(Locale.ROOT)
                                    : "GET";
                            if (!Set.of("GET", "POST", "PUT", "PATCH", "DELETE").contains(method)) {
                                continue;
                            }
                            String rawPath = rel.getProperties() != null && rel.getProperties().hasNonNull("httpPath")
                                    ? rel.getProperties().get("httpPath").asText("").trim()
                                    : "";
                            if (rawPath.isBlank() || rawPath.contains("://") || rawPath.startsWith("lb:")) {
                                if (hadSourceEndpoints) continue;
                                rawPath = "/health";
                            }
                            String path = rawPath.startsWith("/") ? rawPath : "/" + rawPath;
                            String matchedTarget = ComposePreflightValidator.matchDetectedService(tgt.getName(), services);
                            String resolvedSvc = matchedTarget != null ? matchedTarget : ComposePreflightValidator.cleanServiceCandidate(tgt.getName());
                            String key = (resolvedSvc + ":" + method + ":" + path).toLowerCase(Locale.ROOT);
                            if (endpointKeys.add(key)) {
                                endpoints.add(DetectedEndpointDTO.builder()
                                        .service(resolvedSvc)
                                        .method(method)
                                        .path(path)
                                        .source("STATIC_MODEL_RELATIONSHIP")
                                        .build());
                            }
                        }
                    } else if ("DATABASE_ACCESS".equalsIgnoreCase(rel.getRelationType())) {
                        ModelElement src = resolveContainer(rel.getSourceElement(), elementById);
                        ModelElement tgt = rel.getTargetElement();
                        if (src != null && src.getName() != null) {
                            String matchedSrc = ComposePreflightValidator.matchDetectedService(src.getName(), services);
                            String svcName = matchedSrc != null ? matchedSrc : src.getName();
                            boolean dbExists = dbChecks.stream().anyMatch(d -> d.getService().equalsIgnoreCase(svcName) && !ComposePreflightValidator.isCacheOrBrokerType(d.getDbType()));
                            if (!dbExists) {
                                if (envMap.values().stream().noneMatch(v -> "DB_SECRET".equals(v.getCategory()))) {
                                    ComposePreflightValidator.registerEnvVar(envMap, "DB_CONNECTION_STRING", svcName, null, "STATIC_MODEL");
                                }
                                dbChecks.add(DatabaseCheckDTO.builder()
                                        .service(svcName)
                                        .dbType("SQL")
                                        .configKey("model:DATABASE_ACCESS")
                                        .connectionUrl(tgt != null && tgt.getName() != null ? tgt.getName() : "database")
                                        .requiredEnvVars(List.of("DB_CONNECTION_STRING"))
                                        .status("DETECTED_IN_MODEL")
                                        .build());
                            }
                        }
                    }
                }
            }
        }
        if (!hadSourceEndpoints && evidenceRepository != null) {
            List<Evidence> evidences = evidenceRepository.findByModelVersionId(model.getId());
            if (evidences != null) {
                for (Evidence ev : evidences) {
                    if (ev.getExcerpt() != null && ev.getElement() != null) {
                        Matcher m = EXCERPT_MAPPING_PATTERN.matcher(ev.getExcerpt());
                        if (m.find()) {
                            ModelElement owner = resolveContainer(ev.getElement(), elementById);
                            String svcName = owner != null && owner.getName() != null ? owner.getName() : (services.isEmpty() ? "default-service" : services.get(0));
                            String ann = m.group(1);
                            String method = switch (ann) {
                                case "PostMapping" -> "POST";
                                case "PutMapping" -> "PUT";
                                case "DeleteMapping" -> "DELETE";
                                case "PatchMapping" -> "PATCH";
                                default -> "GET";
                            };
                            String rawSub = m.group(2);
                            if (rawSub == null || rawSub.isBlank()) {
                                continue;
                            }
                            String path = rawSub.startsWith("/") ? rawSub : "/" + rawSub;
                            if (path.startsWith("/owners/*/")) path = path.replace("/owners/*/", "/owners/{ownerId}/");
                            if (path.contains("/*/")) path = path.replace("/*/", "/{id}/");
                            String locator = ev.getLocator() != null ? ev.getLocator().replaceAll("^.*?_source_extracted/", "") : "STATIC_CODE_EVIDENCE";
                            locator = ComposePreflightValidator.stripGitHubRootPrefix(locator);
                            String key = (svcName + ":" + method + ":" + path).toLowerCase(Locale.ROOT);
                            if (endpointKeys.add(key)) {
                                endpoints.add(DetectedEndpointDTO.builder()
                                        .service(svcName)
                                        .method(method)
                                        .path(path)
                                        .source(locator)
                                        .build());
                            }
                        }
                    }
                }
            }
        }

        if (!services.isEmpty()) {
            for (DetectedEndpointDTO ep : endpoints) {
                String cleanSvc = ComposePreflightValidator.cleanServiceCandidate(ep.getService());
                String matched = ComposePreflightValidator.matchDetectedService(cleanSvc, services);
                if (matched != null) {
                    ep.setService(matched);
                } else if (!cleanSvc.isBlank() && cleanSvc.matches("[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}") && services.size() < 15) {
                    services.add(cleanSvc);
                    ports.putIfAbsent(cleanSvc, 8080);
                    stacks.putIfAbsent(cleanSvc, "java");
                    ep.setService(cleanSvc);
                } else {
                    ep.setService(services.get(0));
                }
            }
        }

        if (endpoints.isEmpty()) {
            for (String svc : services) {
                endpoints.add(DetectedEndpointDTO.builder()
                        .service(svc)
                        .method("GET")
                        .path("/health")
                        .source("DEFAULT_READINESS_PROBE")
                        .build());
            }
        }

        dto.setDetectedServices(services);
        dto.setServicePorts(ports);
        dto.setServiceStacks(stacks);
        dto.setDetectedEndpoints(endpoints);
        ComposePreflightValidator.pruneSpeculativeConnectionString(envMap, dbChecks);
        dto.setDatabaseChecks(dbChecks);
        dto.setRequiredEnvVars(new ArrayList<>(envMap.values()));

        List<ModelElement> containerElements = elements.stream()
                .filter(e -> "SERVICE_CONTAINER".equalsIgnoreCase(e.getElementType()) && e.getId() != null && e.getName() != null)
                .toList();
        Map<String, String> modelServiceNames = new LinkedHashMap<>();
        for (ModelElement ce : containerElements) {
            modelServiceNames.put(ce.getId().toString(), ce.getName());
        }
        Set<String> infraSet = new HashSet<>(dto.getInfrastructureServices() != null ? dto.getInfrastructureServices() : List.of());
        List<String> appServices = services.stream().filter(s -> !infraSet.contains(s)).toList();
        Map<String, String> recommendedMappings = new LinkedHashMap<>();
        for (String svc : appServices) {
            ModelElement matched = matchContainerElement(svc, containerElements, appServices.size() == 1 && containerElements.size() == 1);
            if (matched != null) {
                recommendedMappings.put(svc, matched.getId().toString());
            }
        }
        dto.setModelServiceNames(modelServiceNames);
        dto.setRecommendedServiceMappings(recommendedMappings);
    }

    private static ModelElement matchContainerElement(String candidate, List<ModelElement> containers, boolean singleFallback) {
        if (candidate == null || candidate.isBlank() || containers == null || containers.isEmpty()) return null;
        for (ModelElement el : containers) {
            if (el.getId().toString().equalsIgnoreCase(candidate)
                    || el.getName().equalsIgnoreCase(candidate)
                    || ComposePreflightValidator.cleanServiceCandidate(el.getName()).equalsIgnoreCase(candidate)) {
                return el;
            }
        }
        for (ModelElement el : containers) {
            if (ComposePreflightValidator.matchDetectedService(el.getName(), List.of(candidate)) != null) {
                return el;
            }
        }
        return singleFallback ? containers.get(0) : null;
    }

    private ModelElement resolveContainer(ModelElement el, Map<UUID, ModelElement> elementById) {
        if (el == null) return null;
        ModelElement curr = el;
        Set<UUID> visited = new HashSet<>();
        while (curr != null && curr.getId() != null && visited.add(curr.getId())) {
            if ("SERVICE_CONTAINER".equalsIgnoreCase(curr.getElementType())) {
                return curr;
            }
            if (curr.getParentElement() != null && curr.getParentElement().getId() != null) {
                curr = elementById.getOrDefault(curr.getParentElement().getId(), curr.getParentElement());
            } else {
                break;
            }
        }
        return el;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public RuntimeSessionResponseDTO createRuntimeSession(RuntimeSessionCreateRequest request) {
        log.info("Tạo RuntimeSession mới cho projectId: {}, snapshotId: {}", request.getProjectId(), request.getSourceSnapshotId());

        Project project = projectRepository.findLockedById(request.getProjectId())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy dự án với ID: " + request.getProjectId()));

        accessPolicyService.requireProjectWriteAccess(project);
        requireCourseRuntime(project);

        SourceSnapshot snapshot = sourceSnapshotRepository.findById(request.getSourceSnapshotId())
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy snapshot với ID: " + request.getSourceSnapshotId()));

        settings.requireIntegration("otel-collector");
        var executionProfile=settings.requireProfile(request.getProfileName()==null ? "SPRING_BOOT_DOTNET_COMPOSE_V1" : request.getProfileName());

        // [WJ-01]: Kiểm tra chặt chẽ projectId và sourceSnapshotId thuộc cùng Project
        if (snapshot.getProject() != null && !snapshot.getProject().getId().equals(project.getId())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Snapshot không thuộc về dự án đã chọn");
        }

        // [CHẶNG 11]: Pin cứng ModelVersion ngay tại thời điểm tạo (tự động đồng bộ nếu lệch snapshot trong cùng Project)
        com.mavis.common.entity.ModelVersion pinnedModel = null;
        if (request.getModelVersionId() != null) {
            pinnedModel = modelVersionRepository.findById(request.getModelVersionId())
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy phiên bản mô hình với ID: " + request.getModelVersionId()));
            if (pinnedModel.getProject() != null && !pinnedModel.getProject().getId().equals(project.getId())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "Phiên bản mô hình không thuộc về dự án đã chọn");
            }
            if ("RUNTIME_ENRICHED".equalsIgnoreCase(pinnedModel.getOrigin()) && pinnedModel.getBaseModelVersion() != null) {
                pinnedModel = pinnedModel.getBaseModelVersion();
            }
            if (pinnedModel.getSourceSnapshot() != null && !snapshot.getId().equals(pinnedModel.getSourceSnapshot().getId())) {
                // Tự động đồng bộ sang SourceSnapshot của pinnedModel nếu thuộc cùng Project
                if (!isGuidedRuntime(project) && pinnedModel.getProject() != null && pinnedModel.getProject().getId().equals(project.getId())) {
                    snapshot = pinnedModel.getSourceSnapshot();
                } else {
                    throw new BusinessException(ErrorCode.BAD_REQUEST, "Pinned model must belong to the selected snapshot");
                }
            }
        } else {
            pinnedModel = modelVersionRepository.findFirstByProjectIdAndIsLatestValidTrueOrderByRevisionDesc(project.getId())
                    .orElseGet(() -> modelVersionRepository.findByProjectIdOrderByRevisionDesc(project.getId()).stream()
                            .filter(mv -> !"RUNTIME_ENRICHED".equalsIgnoreCase(mv.getOrigin()))
                            .findFirst()
                            .orElseThrow(() -> new BusinessException(ErrorCode.BAD_REQUEST, "Dự án chưa có ModelVersion hợp lệ. Vui lòng chạy phân tích tĩnh trước")));
            if ("RUNTIME_ENRICHED".equalsIgnoreCase(pinnedModel.getOrigin()) && pinnedModel.getBaseModelVersion() != null) {
                pinnedModel = pinnedModel.getBaseModelVersion();
            }

            if (pinnedModel.getSourceSnapshot() == null || !snapshot.getId().equals(pinnedModel.getSourceSnapshot().getId())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "Pinned model must belong to the selected snapshot");
            }
        }

        requireGuidedRuntimeSource(project, snapshot, pinnedModel);

        com.mavis.common.entity.Assignment assignment = null;
        UUID requestedAssignmentId = request.getAssignmentId();
        if (requestedAssignmentId != null) {
            if (assignmentRepository == null) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "Lab-scoped Runtime is not configured");
            }
            final UUID assignmentLookupId = requestedAssignmentId;
            assignment = assignmentRepository.findById(assignmentLookupId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy Lab với ID: " + assignmentLookupId));
            if (assignment.getWorkspace() == null || project.getWorkspace() == null
                    || !assignment.getWorkspace().getId().equals(project.getWorkspace().getId())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "Lab và project không thuộc cùng lớp");
            }
            if (assignment.getReferenceModel() == null && labStudioExercises == null) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "Lab chưa có reference model");
            }
            var exercise = labStudioExercises == null ? null
                    : labStudioExercises.findByAssignmentId(assignment.getId()).orElse(null);
            boolean runtimeSource = exercise != null && exercise.getRuntimeModelId() != null
                    && exercise.getRuntimeModelId().equals(pinnedModel.getId())
                    && exercise.getRuntimeSnapshotId() != null
                    && exercise.getRuntimeSnapshotId().equals(snapshot.getId());
            boolean studentWorking = "STUDENT_WORKING".equalsIgnoreCase(project.getProjectType())
                    && project.getAssignment() != null
                    && assignment.getId().equals(project.getAssignment().getId());
            if (studentWorking) {
                // A Studio Lab runs on the exercise runtime repository even when the Lab's
                // reference source (C1-C3) points at a different project.
                var referenceSnapshot = exercise != null && exercise.getRuntimeSnapshotId() != null
                        ? sourceSnapshotRepository.findById(exercise.getRuntimeSnapshotId()).orElse(null)
                        : assignment.getReferenceModel() == null ? null
                        : assignment.getReferenceModel().getSourceSnapshot();
                if (referenceSnapshot == null || snapshot.getArtifactHash() == null
                        || !snapshot.getArtifactHash().equals(referenceSnapshot.getArtifactHash())) {
                    throw new BusinessException(ErrorCode.BAD_REQUEST,
                            "Lab source snapshot không khớp snapshot đã chọn");
                }
            } else if (!runtimeSource) {
                if (assignment.getReferenceModel() == null
                        || !assignment.getReferenceModel().getId().equals(pinnedModel.getId())) {
                    throw new BusinessException(ErrorCode.BAD_REQUEST, "Lab reference model không khớp model đã chọn");
                }
                if (assignment.getReferenceModel().getSourceSnapshot() != null
                        && !assignment.getReferenceModel().getSourceSnapshot().getId().equals(snapshot.getId())) {
                    throw new BusinessException(ErrorCode.BAD_REQUEST, "Lab source snapshot không khớp snapshot đã chọn");
                }
            }
        }

        // [WJ-01 / Chặng 11]: Suy ra & chuẩn hóa confirmedServiceMappings sang UUID thật của model_elements thuộc pinnedModel
        List<com.mavis.common.entity.ModelElement> elements = modelElementRepository.findByModelVersionId(pinnedModel.getId());
        List<com.mavis.common.entity.ModelElement> containerEls = elements == null ? List.of() : elements.stream()
                .filter(el -> "SERVICE_CONTAINER".equalsIgnoreCase(el.getElementType()) && el.getId() != null && el.getName() != null)
                .toList();
        Map<String, String> serviceMappings = request.getConfirmedServiceMappings();
        if (serviceMappings != null && !serviceMappings.isEmpty()) {
            Map<String, String> normalized = new LinkedHashMap<>();
            boolean singleFallback = serviceMappings.size() == 1 && containerEls.size() == 1;
            for (Map.Entry<String, String> e : serviceMappings.entrySet()) {
                String svcKey = e.getKey();
                String rawVal = e.getValue() == null ? "" : e.getValue().trim();
                if (isUuid(rawVal)) {
                    normalized.put(svcKey, rawVal);
                } else {
                    ModelElement matched = matchContainerElement(rawVal.isEmpty() ? svcKey : rawVal, containerEls, singleFallback);
                    if (matched == null && !rawVal.isEmpty()) matched = matchContainerElement(svcKey, containerEls, singleFallback);
                    if (matched != null) normalized.put(svcKey, matched.getId().toString());
                    else if (!rawVal.isEmpty()) normalized.put(svcKey, rawVal);
                }
            }
            serviceMappings = normalized;
        } else {
            serviceMappings = new LinkedHashMap<>();
            JsonNode reqApps = request.getScenarioConfig() != null ? request.getScenarioConfig().path("profile").path("applications") : null;
            if (reqApps != null && reqApps.isObject() && !reqApps.isEmpty() && !containerEls.isEmpty()) {
                List<String> appKeys = new ArrayList<>();
                reqApps.fieldNames().forEachRemaining(appKeys::add);
                for (String appKey : appKeys) {
                    ModelElement matched = matchContainerElement(appKey, containerEls, appKeys.size() == 1 && containerEls.size() == 1);
                    if (matched != null) {
                        serviceMappings.put(appKey, matched.getId().toString());
                    }
                }
            }
            if (serviceMappings.isEmpty()) {
                for (com.mavis.common.entity.ModelElement el : containerEls) {
                    serviceMappings.put(el.getName(), el.getId().toString());
                }
            }
        }

        User triggeredBy = null;
        UUID authenticatedUserId = null;
        try {
            authenticatedUserId = com.mavis.common.utils.SecurityUtils.getCurrentUserId();
        } catch (RuntimeException ignored) {
            authenticatedUserId = null;
        }
        // Never allow non-admin callers to spoof triggeredById and bypass per-user session/cooldown limits.
        UUID triggerId = authenticatedUserId;
        if (triggerId == null) {
            triggerId = request.getTriggeredById();
        } else if (request.getTriggeredById() != null && !triggerId.equals(request.getTriggeredById())) {
            User currentActor = userRepository.findById(triggerId).orElse(null);
            if (currentActor != null && currentActor.getRole() != null
                    && "SYSTEM_ADMIN".equalsIgnoreCase(currentActor.getRole().getCode())) {
                triggerId = request.getTriggeredById();
            }
        }
        if (triggerId != null) {
            triggeredBy = userRepository.findById(triggerId).orElse(null);
        }

        JsonNode rawScenarioConfig = request.getScenarioConfig();
        boolean isInteractiveStudio = rawScenarioConfig != null && rawScenarioConfig.path("interactiveStudio").asBoolean(false);
        if (isInteractiveStudio && triggeredBy != null && triggeredBy.getId() != null) {
            UUID userId = triggeredBy.getId();
            boolean isAdmin = triggeredBy.getRole() != null
                    && "SYSTEM_ADMIN".equalsIgnoreCase(triggeredBy.getRole().getCode());
            // 1. Idempotent re-attach for the same user + assignment/project already active
            // Use scalar-only candidates: loading full RuntimeSession entities here pulled every receipt JSON
            // (tens of MB) inside the Studio start transaction and caused the >10s Hikari leak warning.
            List<Object[]> existingList = assignment != null
                    ? runtimeSessionRepository.findReattachCandidatesByAssignmentAndUser(assignment.getId(), userId)
                    : runtimeSessionRepository.findReattachCandidatesByProject(project.getId());
            if (existingList != null) {
                for (Object[] existing : existingList) {
                    if (existing == null || existing.length < 7) continue;
                    if (Boolean.TRUE.equals(existing[4]) || Boolean.TRUE.equals(existing[5])) continue;
                    String existingStatus = existing[1] == null ? "" : existing[1].toString().toUpperCase(Locale.ROOT);
                    if (!ACTIVE_REATTACH_STATUSES.contains(existingStatus)) continue;
                    UUID existingProjectId = (UUID) existing[2];
                    UUID existingUserId = (UUID) existing[3];
                    boolean sameUser = existingUserId != null && userId.equals(existingUserId);
                    boolean sameProject = existingProjectId != null && project.getId().equals(existingProjectId);
                    boolean simulated = "true".equalsIgnoreCase(String.valueOf(existing[6]));
                    if (sameUser && sameProject && !simulated) {
                        UUID existingId = (UUID) existing[0];
                        log.info("Idempotent Studio re-attach: returning active session {} for user {}", existingId, userId);
                        RuntimeSession existingEntity = runtimeSessionRepository.findById(existingId).orElse(null);
                        if (existingEntity != null) {
                            return redactIfStudentCaller(RuntimeSessionResponseDTO.fromEntity(existingEntity));
                        }
                    }
                }
            }
            // 2. Enforce max 1 active non-simulated session per non-admin user + cooldown + queue cap
            if (!isAdmin) {
                long activeByUser = runtimeSessionRepository.countActiveNonSimulatedByUser(userId, ACTIVE_REATTACH_STATUSES);
                if (activeByUser > 0) {
                    String activeSessionId = runtimeSessionRepository.findLatestActiveNonSimulatedSessionIdByUser(userId, ACTIVE_REATTACH_STATUSES);
                    BusinessException ex = new BusinessException(ErrorCode.CONFLICT, "USER_ACTIVE_SESSION_LIMIT",
                            "You already have an active Studio Live session running in another Lab. Stop or finish it before starting a new one.");
                    Map<String, Object> details = new LinkedHashMap<>();
                    if (activeSessionId != null && !activeSessionId.isBlank()) {
                        details.put("activeSessionId", activeSessionId);
                    }
                    details.put("activeUserSessions", activeByUser);
                    details.put("maxActiveUserSessions", 1);
                    if (runtimeQueueCoordinator != null) details.putAll(runtimeQueueCoordinator.capacityDetails());
                    ex = ex.withDetails(details);
                    throw ex;
                }
                if (userStartCooldownSeconds > 0) {
                    Long lastCreatedEpoch = runtimeSessionRepository.findLatestNonSimulatedCreatedEpochSecondsByUser(userId);
                    if (lastCreatedEpoch != null) {
                        long elapsed = java.time.Instant.now().getEpochSecond() - lastCreatedEpoch;
                        if (elapsed >= 0 && elapsed < userStartCooldownSeconds) {
                            long remaining = userStartCooldownSeconds - elapsed;
                            throw new BusinessException(ErrorCode.CONFLICT, "RUN_COOLDOWN_ACTIVE",
                                    "Please wait " + remaining + "s before starting another Studio Live session.")
                                    .withDetails(Map.of("retryAfterSeconds", remaining));
                        }
                    }
                }
            }
            if (runtimeQueueCoordinator != null) {
                int maxQueued = runtimeQueueCoordinator.getMaxQueuedStudioSessions();
                if (maxQueued > 0) {
                    long queuedSessions = runtimeQueueCoordinator.countQueuedSessions();
                    if (queuedSessions >= maxQueued) {
                        Map<String, Object> details = new LinkedHashMap<>();
                        details.put("queuedSessions", queuedSessions);
                        details.put("maxQueuedSessions", maxQueued);
                        details.putAll(runtimeQueueCoordinator.capacityDetails());
                        throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_QUEUE_FULL",
                                "The Studio Live queue is full (" + queuedSessions + " sessions waiting). Please retry in a few moments.")
                                .withDetails(details);
                    }
                }
            }
        }

        // [CHẶNG 11]: Tính 64-hex SHA-256 cho profileVersionId, runConfigurationVersionId, scenarioVersionId nếu không truyền hoặc là legacy string
        String profileVersionId = request.getProfileVersionId();
        if (profileVersionId == null || profileVersionId.isBlank() || "local-poc-profile/1.0".equals(profileVersionId)) {
            JsonNode profileNode = rawScenarioConfig != null && rawScenarioConfig.has("profile")
                    ? rawScenarioConfig.get("profile")
                    : (rawScenarioConfig != null ? rawScenarioConfig : objectMapper.createObjectNode());
            profileVersionId = CanonicalReceiptDigestUtils.computeDigest(profileNode);
        }

        String runConfigVersionId = request.getRunConfigurationVersionId();
        if (runConfigVersionId == null || runConfigVersionId.isBlank() || "run-config/1.0".equals(runConfigVersionId)) {
            JsonNode runConfigNode = rawScenarioConfig != null && rawScenarioConfig.has("runConfiguration")
                    ? rawScenarioConfig.get("runConfiguration")
                    : (rawScenarioConfig != null && rawScenarioConfig.has("runConfig")
                    ? rawScenarioConfig.get("runConfig")
                    : (rawScenarioConfig != null ? rawScenarioConfig : objectMapper.createObjectNode()));
            runConfigVersionId = CanonicalReceiptDigestUtils.computeDigest(runConfigNode);
        }

        String scenarioVersionId = request.getScenarioVersionId();
        if (scenarioVersionId == null || scenarioVersionId.isBlank() || "scenario/1.0".equals(scenarioVersionId)) {
            JsonNode scenarioNode = rawScenarioConfig != null && rawScenarioConfig.has("scenario")
                    ? rawScenarioConfig.get("scenario")
                    : (rawScenarioConfig != null ? rawScenarioConfig : objectMapper.createObjectNode());
            scenarioVersionId = CanonicalReceiptDigestUtils.computeDigest(scenarioNode);
        }

        // [CHẶNG 11]: Sinh resourceProject = "mavisrun-" + 32hex lowercase (41 ký tự)
        String resourceProject = "mavisrun-" + UUID.randomUUID().toString().replace("-", "").toLowerCase();

        // [BẢO MẬT & BR-41..45 / TASK RT-01]: Tự động dựng profileNode hợp lệ & scenario steps chuẩn
        ObjectNode bounded = rawScenarioConfig != null && rawScenarioConfig.isObject()
                ? (ObjectNode) rawScenarioConfig.deepCopy()
                : objectMapper.createObjectNode();

        ObjectNode profile = bounded.has("profile") && bounded.get("profile").isObject()
                ? (ObjectNode) bounded.get("profile")
                : bounded.putObject("profile");

        // Always enforce server-pinned collector, instrumentation volume, and scenario runner images (ignore client overrides).
        profile.put("collectorImage", collectorImage != null && !collectorImage.isBlank()
                ? collectorImage
                : "otel/opentelemetry-collector-contrib@sha256:0000000000000000000000000000000000000000000000000000000000000001");
        profile.put("instrumentationVolume", "mavis-agents-v1");
        profile.put("scenarioRunnerImage", scenarioRunnerImage != null && !scenarioRunnerImage.isBlank()
                ? scenarioRunnerImage
                : "mavis/scenario-runner@sha256:0000000000000000000000000000000000000000000000000000000000000001");
        profile.put("memoryMiB", executionProfile.memoryMiB());
        profile.put("cpus", executionProfile.cpus());
        profile.put("timeoutSeconds", executionProfile.timeoutSeconds());
        profile.put("administrativeProfileId", executionProfile.id());
        profile.put("administrativeRevision", executionProfile.revision());
        profile.put("approvedForLocalPoc", true);
        if (!profile.hasNonNull("javaInstrumentationVersion")) {
            profile.put("javaInstrumentationVersion", "2.32.0");
        }
        if (!profile.hasNonNull("dotnetInstrumentationVersion")) {
            profile.put("dotnetInstrumentationVersion", "1.17.0");
        }

        if (assignment != null && bounded.path("interactiveStudio").asBoolean()) {
            validateLabStudioCompose(snapshot, profile);
        }

        ObjectNode apps = profile.has("applications") && profile.get("applications").isObject()
                ? (ObjectNode) profile.get("applications")
                : profile.putObject("applications");

        if (!apps.isEmpty() && snapshot != null && snapshot.getId() != null) {
            boolean hasPassthrough = false;
            for (var it = apps.fields(); it.hasNext(); ) {
                if ("passthrough".equalsIgnoreCase(it.next().getValue().path("runtime").asText(""))) {
                    hasPassthrough = true;
                    break;
                }
            }
            if (hasPassthrough) {
                try {
                    PreflightCheckResponseDTO preflight = runComposePreflight(snapshot.getId());
                    Map<String, String> stacks = preflight != null ? preflight.getServiceStacks() : null;
                    if (stacks != null && !stacks.isEmpty()) {
                        for (var it = apps.fields(); it.hasNext(); ) {
                            var entry = it.next();
                            if (entry.getValue() instanceof ObjectNode appNode
                                    && "passthrough".equalsIgnoreCase(appNode.path("runtime").asText(""))) {
                                String detected = stacks.get(entry.getKey());
                                String lower = detected != null ? detected.trim().toLowerCase(Locale.ROOT) : "";
                                if (lower.contains("dotnet") || lower.contains("csharp") || lower.contains("aspnet") || lower.contains("net8")) {
                                    appNode.put("runtime", lower.contains("musl") ? "dotnet8-linux-x64-musl" : "dotnet8-linux-x64-glibc");
                                }
                            }
                        }
                    }
                } catch (Exception ignored) {}
            }
        }

        if (apps.isEmpty()) {
            PreflightCheckResponseDTO preflight = null;
            try {
                if (snapshot != null && snapshot.getId() != null) {
                    preflight = runComposePreflight(snapshot.getId());
                }
            } catch (Exception ignored) {}

            Set<String> infra = new HashSet<>(preflight != null && preflight.getInfrastructureServices() != null
                    ? preflight.getInfrastructureServices()
                    : List.of());
            List<String> composeList = preflight != null && preflight.getComposeServices() != null && !preflight.getComposeServices().isEmpty()
                    ? preflight.getComposeServices()
                    : (preflight != null && preflight.getDetectedServices() != null ? preflight.getDetectedServices() : List.of());
            List<String> runnableCompose = composeList.stream().filter(s -> s != null && !infra.contains(s)).toList();

            Set<String> sNames = new LinkedHashSet<>();
            if (!runnableCompose.isEmpty()) {
                sNames.addAll(runnableCompose);
                if (request.getConfirmedServiceMappings() == null || request.getConfirmedServiceMappings().isEmpty()) {
                    Map<String, String> rec = preflight.getRecommendedServiceMappings() != null
                            ? preflight.getRecommendedServiceMappings()
                            : Map.of();
                    Map<String, String> aligned = new LinkedHashMap<>();
                    for (String svc : runnableCompose) {
                        String mapped = serviceMappings.get(svc);
                        if (mapped == null || !isUuid(mapped)) {
                            String recId = rec.get(svc);
                            if (isUuid(recId)) {
                                mapped = recId;
                            } else if (!containerEls.isEmpty()) {
                                ModelElement matched = matchContainerElement(svc, containerEls, runnableCompose.size() == 1 && containerEls.size() == 1);
                                if (matched != null && matched.getId() != null) {
                                    mapped = matched.getId().toString();
                                }
                            }
                        }
                        if (mapped != null && !mapped.isBlank()) {
                            aligned.put(svc, mapped);
                        }
                    }
                    if (!aligned.isEmpty()) {
                        serviceMappings = aligned;
                    }
                }
            } else {
                sNames.addAll(serviceMappings.keySet());
            }
            if (sNames.isEmpty()) {
                sNames.add("gateway");
            }
            for (String sName : sNames) {
                ObjectNode appNode = apps.putObject(sName);
                String detectedStack = preflight != null && preflight.getServiceStacks() != null
                        ? preflight.getServiceStacks().get(sName)
                        : null;
                if (detectedStack == null || detectedStack.isBlank()) {
                    String elId = serviceMappings.get(sName);
                    if (elId != null) {
                        try {
                            var el = modelElementRepository.findById(UUID.fromString(elId)).orElse(null);
                            if (el != null && el.getLanguageStack() != null) {
                                detectedStack = el.getLanguageStack();
                            }
                        } catch (Exception ignored) {}
                    }
                }
                String lowerStack = detectedStack != null ? detectedStack.toLowerCase(Locale.ROOT) : "java";
                String runnerRuntime = (lowerStack.contains("dotnet") || lowerStack.contains("csharp") || lowerStack.contains("aspnet") || lowerStack.contains("net8"))
                        ? (lowerStack.contains("musl") ? "dotnet8-linux-x64-musl" : "dotnet8-linux-x64-glibc")
                        : ((lowerStack.contains("java") || lowerStack.contains("spring") || lowerStack.contains("kotlin"))
                                ? "java"
                                : "passthrough");
                int port = preflight != null && preflight.getServicePorts() != null && preflight.getServicePorts().get(sName) != null
                        ? preflight.getServicePorts().get(sName)
                        : 8080;
                String readinessPath = preflight != null && preflight.getServiceHealthPaths() != null && preflight.getServiceHealthPaths().get(sName) != null
                        ? preflight.getServiceHealthPaths().get(sName)
                        : "/health";
                appNode.put("runtime", runnerRuntime);
                appNode.put("containerPort", (port >= 1 && port <= 65535) ? port : 8080);
                appNode.put("readinessPath", readinessPath.startsWith("/") ? readinessPath : "/health");
                appNode.put("allowClientErrorReadiness", true);
            }
        }

        validateInfrastructureActions(bounded, apps);

        // Tự động dựng scenarioNode nếu thiếu hoặc rỗng
        ObjectNode scenarioNode = bounded.has("scenario") && bounded.get("scenario").isObject()
                ? (ObjectNode) bounded.get("scenario")
                : (bounded.has("steps") && bounded.get("steps").isArray() ? bounded : bounded.putObject("scenario"));

        if (!scenarioNode.has("steps") || !scenarioNode.get("steps").isArray() || scenarioNode.get("steps").isEmpty()) {
            ArrayNode stepsArr = scenarioNode.putArray("steps");
            String defaultAppService = apps.fieldNames().hasNext()
                    ? apps.fieldNames().next()
                    : serviceMappings.keySet().stream().findFirst().orElse("gateway");
            List<String> rawStringSteps = new ArrayList<>();
            if (rawScenarioConfig != null && rawScenarioConfig.has("steps") && rawScenarioConfig.get("steps").isArray()) {
                for (JsonNode sn : rawScenarioConfig.get("steps")) {
                    if (sn.isTextual()) rawStringSteps.add(sn.asText());
                }
            }
            if (!rawStringSteps.isEmpty()) {
                int stepIdx = 1;
                for (String raw : rawStringSteps) {
                    String method = "GET";
                    String path = "/health";
                    int expectedStatus = 200;
                    String targetService = defaultAppService;
                    String[] parts = raw.split("->");
                    if (parts.length > 1) {
                        try {
                            expectedStatus = Integer.parseInt(parts[1].trim().replaceAll("[^0-9]", ""));
                        } catch (Exception ignored) {}
                    }
                    String reqPart = parts[0].trim();
                    String[] reqTokens = reqPart.split("\\s+");
                    if (reqTokens.length >= 2) {
                        method = reqTokens[0].toUpperCase();
                        path = reqTokens[1];
                    } else if (reqTokens.length == 1) {
                        path = reqTokens[0];
                    }
                    ObjectNode stepItem = stepsArr.addObject();
                    stepItem.put("id", "step-" + stepIdx++);
                    stepItem.put("service", targetService);
                    stepItem.put("method", method);
                    stepItem.put("path", path);
                    stepItem.put("expectedStatus", expectedStatus);
                }
            } else {
                ObjectNode step1 = stepsArr.addObject();
                step1.put("id", "step-1");
                step1.put("service", defaultAppService);
                step1.put("method", "GET");
                step1.put("path", "/health");
                step1.put("expectedStatus", 200);
            }
        }
        if (!scenarioNode.has("timeoutSeconds")) {
            scenarioNode.put("timeoutSeconds", 60);
        }

        profileVersionId = CanonicalReceiptDigestUtils.computeDigest(profile);
        scenarioVersionId = CanonicalReceiptDigestUtils.computeDigest(scenarioNode);
        JsonNode redactedConfig = SecretRedactor.redactJson(bounded);

        RuntimeSession session = RuntimeSession.builder()
                .project(project)
                .sourceSnapshot(snapshot)
                .modelVersion(pinnedModel)
                .assignment(assignment)
                .triggeredBy(triggeredBy)
                .profileName(request.getProfileName() != null && !request.getProfileName().isBlank()
                        ? request.getProfileName()
                        : "SPRING_BOOT_DOTNET_COMPOSE_V1")
                .profileVersionId(profileVersionId)
                .runConfigurationVersionId(runConfigVersionId)
                .scenarioVersionId(scenarioVersionId)
                .confirmedServiceMappings(serviceMappings)
                .resourceProject(resourceProject)
                .scenarioName(request.getScenarioName())
                .scenarioConfig(redactedConfig)
                .scenarioStatus("PENDING")
                .executionStatus("NOT_STARTED")
                .evidenceStatus("UNAVAILABLE")
                .cleanupStatus("NOT_APPLICABLE")
                .traceQuality("UNAVAILABLE")
                .mappingStatus("UNAVAILABLE")
                .sandboxEnforcementConfirmed(false)
                .traceStatus("NONE")
                .publicationGateStatus("NONE")
                .imageSourceCorrespondence("UNVERIFIED")
                .profileAcceptance("UNVERIFIED")
                .build();

        RuntimeSession saved = runtimeSessionRepository.save(session);
        log.info("Đã tạo RuntimeSession thành công với ID: {}, resourceProject: {}, pinnedModelVersion: {}",
                saved.getId(), resourceProject, pinnedModel.getId());

        return redactIfStudentCaller(RuntimeSessionResponseDTO.fromEntity(saved));
    }

    private RuntimeSessionResponseDTO redactIfStudentCaller(RuntimeSessionResponseDTO dto) {
        return isStudentActor(currentActiveActorOrNull()) ? RuntimeSessionResponseDTO.redactForStudent(dto) : dto;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public RuntimeSessionResponseDTO approveAndStartSession(UUID sessionId) {
        log.info("Phê duyệt và chuẩn bị dispatch RuntimeSession ID: {}", sessionId);

        RuntimeSession session = runtimeSessionRepository.findLockedById(sessionId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy phiên thực nghiệm với ID: " + sessionId));

        accessPolicyService.requireProjectWriteAccess(session.getProject());

        String currentExec = session.getExecutionStatus() != null ? session.getExecutionStatus().toUpperCase(Locale.ROOT) : "";
        if (session.getReceiptDigest() != null || session.getRunnerReceiptJson() != null || session.getCompletedAt() != null
                || Set.of("ALLOCATED", "RUNNING", "CANCELLING", "COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT").contains(currentExec)) {
            log.info("Phiên thực nghiệm {} đã ở trạng thái {}, trả về idempotent khi approve", sessionId, currentExec);
            return redactIfStudentCaller(RuntimeSessionResponseDTO.fromEntity(session));
        }

        validateAdministrativeLimits(session);
        requireCourseRuntime(session.getProject());
        requireGuidedRuntimeSource(session.getProject(), session.getSourceSnapshot(), session.getModelVersion());
        // [CHẶNG 11]: Kiểm tra preflight (Hỗ trợ fallback từ SERVICE_CONTAINER của Model nếu snapshot không chứa file compose vật lý)
        PreflightCheckResponseDTO preflight = runComposePreflight(session.getSourceSnapshot().getId());
        List<String> serviceNames = preflight.getDetectedServices() != null
                ? new ArrayList<>(preflight.getDetectedServices())
                : new ArrayList<>();

        boolean hasHardSecurityViolation = preflight.getSecurityWarnings() != null
                && preflight.getSecurityWarnings().stream().anyMatch(w ->
                        w.contains("privileged") || w.contains("network_mode") || w.contains("docker.sock") || w.contains("mount"));

        if (!preflight.isCompatible()) {
            if (hasHardSecurityViolation) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "Compose preflight rejected: " + preflight.getSecurityWarnings());
            }
            if (serviceNames.isEmpty() && session.getConfirmedServiceMappings() != null && !session.getConfirmedServiceMappings().isEmpty()) {
                serviceNames.addAll(session.getConfirmedServiceMappings().keySet());
            }
            if (serviceNames.isEmpty() && session.getModelVersion() != null) {
                modelElementRepository.findByModelVersionId(session.getModelVersion().getId()).stream()
                        .filter(el -> "SERVICE_CONTAINER".equalsIgnoreCase(el.getElementType()) && el.getName() != null)
                        .map(ModelElement::getName)
                        .forEach(serviceNames::add);
            }
            if (serviceNames.isEmpty() && (runtimeRunnerDispatcher == null || !runtimeRunnerDispatcher.isAllowSimulatedFallback())) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "Compose preflight rejected: " + preflight.getSecurityWarnings());
            }
        }

        // [CHẶNG 11]: Đặt scenarioStatus = "APPROVED". Mọi phiên vào hàng đợi QUEUED và chỉ bộ drain (có khoá)
        // mới được đẩy lên READY_FOR_DISPATCH, để giới hạn slot không bị vượt khi nhiều người bấm Run cùng lúc.
        boolean shouldQueue = runtimeQueueCoordinator != null && runtimeQueueCoordinator.queueGatesDispatch();
        session.setScenarioStatus("APPROVED");
        session.setExecutionStatus(shouldQueue ? "QUEUED" : "READY_FOR_DISPATCH");

        UUID projId = session.getProject() != null ? session.getProject().getId() : null;
        RuntimeProjectConfigDTO cfg = projId != null ? projectConfigs.get(projId) : null;
        Map<String, String> envVars = cfg != null && cfg.getEnvironmentVariables() != null
                ? cfg.getEnvironmentVariables()
                : Collections.emptyMap();
        List<String> secretRefs = cfg != null && cfg.getSecretReferences() != null
                ? cfg.getSecretReferences()
                : Collections.emptyList();

        String overrideYaml = composeOverrideGenerator.generateOverrideYaml(serviceNames, envVars, secretRefs);

        RuntimeSession updated = runtimeSessionRepository.save(session);
        log.info("Phiên thực nghiệm ID: {} đã chuyển sang APPROVED / {} thành công", sessionId, updated.getExecutionStatus());

        Runnable afterCommitAction = null;
        if (shouldQueue && !runtimeQueueCoordinator.isRemoteWorkerMode()) {
            afterCommitAction = runtimeQueueCoordinator::drainQueueIfCapacityAvailable;
        } else if (!shouldQueue && runtimeRunnerDispatcher != null && runtimeRunnerDispatcher.isAutoDispatchEnabled()) {
            if (runtimeQueueCoordinator != null) runtimeQueueCoordinator.recordDispatched(sessionId);
            afterCommitAction = () -> runtimeRunnerDispatcher.dispatchSessionAsync(sessionId);
        }
        if (afterCommitAction != null) {
            Runnable action = afterCommitAction;
            if (TransactionSynchronizationManager.isSynchronizationActive()) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        action.run();
                    }
                });
            } else {
                action.run();
            }
        }

        RuntimeSessionResponseDTO response = RuntimeSessionResponseDTO.fromEntity(updated, overrideYaml);
        if (shouldQueue && runtimeQueueCoordinator != null) {
            response.setQueuePosition(runtimeQueueCoordinator.queuePosition(updated));
        }
        return redactIfStudentCaller(response);
    }

    private void renewRunnerLeaseIfNeeded(RuntimeSession session) {
        if (runtimeQueueCoordinator != null) runtimeQueueCoordinator.renewRunnerLeaseIfNeeded(session);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public RuntimeSessionLifecycleAckDTO acknowledgeLifecycle(UUID sessionId, RuntimeSessionLifecycleAckRequestDTO request) {
        runnerServiceAuthGuard.requireRunnerService();

        if (request == null) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Payload lifecycle-ack không được để trống");
        }

        RuntimeSession session = runtimeSessionRepository.findLockedById(sessionId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy phiên thực nghiệm với ID: " + sessionId));

        String resourceProject = request.getResourceProject();
        if (resourceProject == null || !RESOURCE_PROJECT_PATTERN.matcher(resourceProject).matches()
                || !resourceProject.equalsIgnoreCase(session.getResourceProject())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "ResourceProject không hợp lệ hoặc không khớp với phiên đã cấp phát: " + resourceProject);
        }

        if (!sessionId.equals(request.getSessionId())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Lifecycle session scope mismatch");
        }
        runnerServiceAuthGuard.requireRunnerLease(session);
        renewRunnerLeaseIfNeeded(session);
        String stage = request.getStage();
        if (!"ALLOCATED".equals(stage) && !"RUNNING".equals(stage)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Invalid lifecycle stage");
        }
        String current = session.getExecutionStatus();
        if (session.getCancelRequestedAt() != null || session.getRunnerReceiptJson() != null ||
                session.getCompletedAt() != null) {
            throw new BusinessException(ErrorCode.CONFLICT, "Session cannot accept lifecycle events after cancellation/completion");
        }
        boolean duplicate = stage.equals(current);
        if (!duplicate && !("ALLOCATED".equals(stage) && "READY_FOR_DISPATCH".equals(current)) &&
                !("RUNNING".equals(stage) && "ALLOCATED".equals(current))) {
            throw new BusinessException(ErrorCode.CONFLICT, "Out-of-order lifecycle transition");
        }
        OffsetDateTime observedAt = request.getObservedAt() != null ? request.getObservedAt() : OffsetDateTime.now();

        if (!duplicate && "ALLOCATED".equalsIgnoreCase(stage)) {
            session.setExecutionStatus("ALLOCATED");
            session.setAllocatedAt(observedAt);
        } else if (!duplicate && "RUNNING".equalsIgnoreCase(stage)) {
            session.setScenarioStatus("RUNNING");
            session.setExecutionStatus("RUNNING");
            session.setStartedAt(observedAt);
        }

        RuntimeSession saved = runtimeSessionRepository.save(session);
        if (!duplicate && runtimeStudioService != null) {
            runtimeStudioService.publishSessionState(saved);
        }
        log.info("Đã cập nhật lifecycle-ack cho session {}: stage={}, executionStatus={}, scenarioStatus={}",
                sessionId, stage, saved.getExecutionStatus(), saved.getScenarioStatus());

        return RuntimeSessionLifecycleAckDTO.builder()
                .sessionId(saved.getId())
                .resourceProject(saved.getResourceProject())
                .stage(stage.toUpperCase())
                .executionStatus(saved.getExecutionStatus())
                .scenarioStatus(saved.getScenarioStatus())
                .acknowledgedAt(OffsetDateTime.now())
                .build();
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public RuntimeSessionResponseDTO stopSession(UUID sessionId) {
        log.info("Dừng phiên thực nghiệm ID: {}", sessionId);

        RuntimeSession session = runtimeSessionRepository.findLockedById(sessionId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy phiên thực nghiệm với ID: " + sessionId));

        accessPolicyService.requireProjectWriteAccess(session.getProject());

        String executionStatus = session.getExecutionStatus() != null ? session.getExecutionStatus().toUpperCase(Locale.ROOT) : "NOT_STARTED";

        // Older Stop calls could reopen a TimedOut receipt; its confirmed result remains authoritative.
        if ("CANCELLING".equals(executionStatus) && session.getReceiptDigest() != null && session.getRunnerReceiptJson() != null) {
            JsonNode outcome = session.getRunnerReceiptJson().path("outcome");
            String recorded = outcome.path("executionStatus").asText("").toUpperCase(Locale.ROOT);
            if (Set.of("TIMEDOUT", "TIMEOUT").contains(recorded)) recorded = "TIMED_OUT";
            if (Set.of("COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT").contains(recorded)
                    && "Confirmed".equalsIgnoreCase(outcome.path("cleanupStatus").asText())) {
                session.setExecutionStatus(recorded);
                session.setCleanupStatus("CONFIRMED");
                if (session.getCompletedAt() == null) session.setCompletedAt(OffsetDateTime.now());
                RuntimeSession saved = runtimeSessionRepository.save(session);
                clearTelemetryAfterCommit(sessionId);
                return redactIfStudentCaller(RuntimeSessionResponseDTO.fromEntity(saved));
            }
        }

        // [CHẶNG 11] Nhánh 3: Stop-after-completion (đã kết thúc COMPLETED, FAILED, TIMED_OUT, TIMEOUT hoặc CANCELLED có receipt)
        if ("COMPLETED".equals(executionStatus) || "FAILED".equals(executionStatus)
                || "TIMED_OUT".equals(executionStatus) || "TIMEDOUT".equals(executionStatus) || "TIMEOUT".equals(executionStatus)
                || ("CANCELLED".equals(executionStatus) && session.getRunnerReceiptJson() != null)) {
            log.info("Phiên thực nghiệm {} đã kết thúc ở trạng thái {}. Trả về idempotent.", sessionId, executionStatus);
            clearTelemetryAfterCommit(sessionId);
            return redactIfStudentCaller(RuntimeSessionResponseDTO.fromEntity(session));
        }

        // Cleanup-authorized sessions have no active Runner lease left (expired/terminal/none). A cleanup fence
        // (including CLEANUP_PENDING set for queued/ready sessions) must not trap the user behind a receipt that
        // can never arrive: cancel finalizes the already orphaned session and leaves cleanup status explicit.
        var cleanupControl = session.getStudioControl();
        boolean cleanupAuthorized = cleanupControl != null && cleanupControl.path("cleanupAuthorization").isObject()
                && !cleanupControl.path("cleanupAuthorization").path("authorizedAt").asText("").isBlank();
        if ("CLEANUP_PENDING".equals(executionStatus) || cleanupAuthorized) {
            OffsetDateTime now = OffsetDateTime.now();
            session.setScenarioStatus("CANCELLED");
            session.setExecutionStatus("CANCELLED");
            session.setCleanupStatus("STOP_REQUESTED");
            if (session.getCancelRequestedAt() == null) session.setCancelRequestedAt(now);
            session.setCompletedAt(now);
            RuntimeSession updated = runtimeSessionRepository.save(session);
            clearTelemetryAfterCommit(sessionId);
            if (runtimeQueueCoordinator != null) {
                runtimeQueueCoordinator.clearSessionTracking(sessionId);
                if (TransactionSynchronizationManager.isSynchronizationActive()) {
                    TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                        @Override
                        public void afterCommit() {
                            runtimeQueueCoordinator.drainQueueIfCapacityAvailable();
                        }
                    });
                } else {
                    runtimeQueueCoordinator.drainQueueIfCapacityAvailable();
                }
            }
            log.info("Phiên thực nghiệm {} đang chờ cleanup được hủy không cần receipt Runner.", sessionId);
            return redactIfStudentCaller(RuntimeSessionResponseDTO.fromEntity(updated));
        }

        // [CHẶNG 11] Nhánh 1: Stop-before-start (NOT_STARTED, PENDING, APPROVED, QUEUED, READY_FOR_DISPATCH)
        if ("NOT_STARTED".equals(executionStatus) || "PENDING".equals(executionStatus)
                || "APPROVED".equals(executionStatus) || "QUEUED".equals(executionStatus)
                || "READY_FOR_DISPATCH".equals(executionStatus)) {
            session.setScenarioStatus("CANCELLED");
            session.setExecutionStatus("CANCELLED");
            session.setCleanupStatus("NOT_APPLICABLE");
            session.setCancelRequestedAt(OffsetDateTime.now());
            session.setCompletedAt(OffsetDateTime.now());

            RuntimeSession updated = runtimeSessionRepository.save(session);
            clearTelemetryAfterCommit(sessionId);
            if (runtimeQueueCoordinator != null) {
                runtimeQueueCoordinator.clearSessionTracking(sessionId);
                if (TransactionSynchronizationManager.isSynchronizationActive()) {
                    TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                        @Override
                        public void afterCommit() {
                            runtimeQueueCoordinator.drainQueueIfCapacityAvailable();
                        }
                    });
                } else {
                    runtimeQueueCoordinator.drainQueueIfCapacityAvailable();
                }
            }
            log.info("Phiên thực nghiệm {} dừng trước khi chạy (Stop-before-start). Đặt CANCELLED.", sessionId);
            return redactIfStudentCaller(RuntimeSessionResponseDTO.fromEntity(updated));
        }

        // [CHẶNG 11] Nhánh 2: Stop-while-running (ALLOCATED, RUNNING, CANCELLING)
        // Simulated sandboxes have no Runner to send a receipt; CANCELLING would hold a slot forever.
        if (session.getStudioControl() != null && session.getStudioControl().path("simulatedSandbox").asBoolean(false)) {
            session.setScenarioStatus("CANCELLED");
            session.setExecutionStatus("CANCELLED");
            session.setCleanupStatus("NOT_APPLICABLE");
            session.setCancelRequestedAt(OffsetDateTime.now());
            session.setCompletedAt(OffsetDateTime.now());
            RuntimeSession saved = runtimeSessionRepository.save(session);
            clearTelemetryAfterCommit(sessionId);
            return redactIfStudentCaller(RuntimeSessionResponseDTO.fromEntity(saved));
        }
        boolean interactiveStudio = session.getScenarioConfig() != null
                && session.getScenarioConfig().path("interactiveStudio").asBoolean(false);
        boolean remoteWorkerCapable = interactiveStudio
                || (runtimeQueueCoordinator != null && runtimeQueueCoordinator.isRemoteWorkerMode());
        if (runnerStateRoot == null || runnerStateRoot.isBlank()) {
            if (!remoteWorkerCapable) {
                throw new BusinessException(ErrorCode.INTERNAL_SERVER_ERROR, "Không thể ghi cancel.request tới state-root của Runner: runnerStateRoot chưa cấu hình");
            }
        } else {
            if (session.getResourceProject() == null || session.getResourceProject().isBlank()) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "Phiên chạy không có resourceProject để ghi cancel.request");
            }
            try {
                Path sessionDir = Path.of(runnerStateRoot, session.getResourceProject()).toAbsolutePath().normalize();
                Files.createDirectories(sessionDir);
                Path cancelMarker = sessionDir.resolve("cancel.request");
                Files.writeString(cancelMarker, OffsetDateTime.now().toString(), StandardCharsets.UTF_8);
                log.info("Đã tạo file cancel.request tại: {}", cancelMarker);
            } catch (Exception e) {
                if (!remoteWorkerCapable) {
                    log.error("Lỗi khi ghi cancel.request cho session: {}", sessionId, e);
                    throw new BusinessException(ErrorCode.INTERNAL_SERVER_ERROR, "Không thể ghi cancel.request tới state-root của Runner: " + e.getMessage());
                }
                log.warn("Không thể ghi local cancel.request cho phiên Studio/remote {}, sẽ dừng qua /studio/commands: {}", sessionId, e.getMessage());
            }
        }

        if (session.getCancelRequestedAt() == null) {
            session.setCancelRequestedAt(OffsetDateTime.now());
        }
        session.setExecutionStatus("CANCELLING");
        session.setCleanupStatus("STOP_REQUESTED");
        session.setCompletedAt(null); // Giữ null chờ Receipt xác nhận cleanup

        RuntimeSession updated = runtimeSessionRepository.save(session);
        log.info("Phiên thực nghiệm {} đang dừng (Stop-while-running), trạng thái CANCELLING, chờ Receipt cleanup.", sessionId);
        return redactIfStudentCaller(RuntimeSessionResponseDTO.fromEntity(updated));
    }

    private void validateLabStudioCompose(SourceSnapshot snapshot, ObjectNode profile) {
        var source = runComposePreflight(snapshot.getId());
        if (!source.isCompatible()) {
            throw new BusinessException(ErrorCode.UNPROCESSABLE_ENTITY, "PREFLIGHT_FAILED",
                    "The Lab source Compose was rejected.");
        }

        String prepared = profile.path("sandboxCompose").asText("");
        if (prepared.isBlank()) {
            if (source.getUnresolvableRunnerIssues() != null && !source.getUnresolvableRunnerIssues().isEmpty()) {
                throw new BusinessException(ErrorCode.UNPROCESSABLE_ENTITY, "PREFLIGHT_FAILED",
                        "The Lab source has unresolved Runner requirements.");
            }
            prepared = source.getSandboxComposeYaml();
        }
        var runnerCheck = prepared == null || prepared.isBlank()
                ? source
                : composePreflightValidator.validate(prepared, Map.of());
        if (!runnerCheck.isCompatible() || (runnerCheck.getRunnerIssues() != null && !runnerCheck.getRunnerIssues().isEmpty())) {
            throw new BusinessException(ErrorCode.UNPROCESSABLE_ENTITY, "PREFLIGHT_FAILED",
                    "The prepared Lab Compose is incompatible with the Runner.");
        }
        if (prepared != null && !prepared.isBlank()) {
            profile.put("sandboxCompose", prepared);
        } else {
            profile.remove("sandboxCompose");
        }
    }

    @Override
    @Transactional
    public RunnerDefinitionExportDTO exportRunDefinition(UUID sessionId) {
        RuntimeSession session = runtimeSessionRepository.findById(sessionId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy phiên thực nghiệm với ID: " + sessionId));

        runnerServiceAuthGuard.checkRunnerOrProjectWriteAccess(session.getProject());
        runnerServiceAuthGuard.requireRunnerLeaseIfRunnerTransport(session);
        if (runnerServiceAuthGuard.isRunnerServiceKeyValid()) renewRunnerLeaseIfNeeded(session);
        validateAdministrativeLimits(session);
        requireCourseRuntime(session.getProject());
        requireGuidedRuntimeSource(session.getProject(), session.getSourceSnapshot(), session.getModelVersion());

        SourceSnapshot snapshot = session.getSourceSnapshot();
        String composeYaml = "";
        if (snapshot != null && snapshot.getStoragePath() != null) {
            Path path = Path.of(snapshot.getStoragePath());
            if (Files.isRegularFile(path)) {
                String fileName = path.getFileName().toString().toLowerCase();
                if (fileName.endsWith(".yml") || fileName.endsWith(".yaml")) {
                    try {
                        composeYaml = Files.readString(path, StandardCharsets.UTF_8);
                    } catch (Exception ignored) {}
                } else if (fileName.endsWith(".zip")) {
                    try (ZipFile zipFile = new ZipFile(path.toFile())) {
                        Enumeration<? extends ZipEntry> entries = zipFile.entries();
                        while (entries.hasMoreElements()) {
                            ZipEntry entry = entries.nextElement();
                            String entryName = entry.getName().replace('\\', '/').toLowerCase();
                            String base = entryName.contains("/") ? entryName.substring(entryName.lastIndexOf('/') + 1) : entryName;
                            if (base.equals("docker-compose.yml") || base.equals("docker-compose.yaml")
                                    || base.equals("compose.yml") || base.equals("compose.yaml")) {
                                try (InputStream is = zipFile.getInputStream(entry)) {
                                    composeYaml = new String(readBounded(is), StandardCharsets.UTF_8);
                                    break;
                                }
                            }
                        }
                    } catch (Exception ignored) {}
                }
            } else if (Files.isDirectory(path)) {
                for (String candidate : List.of("docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml")) {
                    Path f = path.resolve(candidate);
                    if (Files.isRegularFile(f)) {
                        try {
                            composeYaml = Files.readString(f, StandardCharsets.UTF_8);
                            break;
                        } catch (Exception ignored) {}
                    }
                }
            }
        }

        JsonNode scenarioConfig = session.getScenarioConfig();
        JsonNode profileNode = scenarioConfig != null && scenarioConfig.has("profile")
                ? scenarioConfig.path("profile")
                : null;

        Map<String, String> overrides = new LinkedHashMap<>();
        if (profileNode != null && profileNode.path("serviceImageOverrides").isObject()) {
            profileNode.path("serviceImageOverrides").fields().forEachRemaining(e -> overrides.put(e.getKey(), e.getValue().asText("")));
        }

        PreflightCheckResponseDTO detectedPreflight = null;
        if (profileNode != null && profileNode.hasNonNull("sandboxCompose") && !profileNode.get("sandboxCompose").asText().isBlank()) {
            composeYaml = profileNode.get("sandboxCompose").asText();
            if (snapshot != null && snapshot.getId() != null && sourceSnapshotRepository.findById(snapshot.getId()).isPresent()
                    && !profileNode.hasNonNull("seedHook")) {
                try {
                    detectedPreflight = runComposePreflight(snapshot.getId());
                } catch (Exception ignored) {}
            }
        } else if (snapshot != null && snapshot.getId() != null && sourceSnapshotRepository.findById(snapshot.getId()).isPresent()) {
            PreflightCheckResponseDTO check = runComposePreflight(snapshot.getId());
            detectedPreflight = check;
            boolean needsRemediation = composeYaml.isBlank()
                    || !overrides.isEmpty()
                    || (check.getRunnerIssues() != null && !check.getRunnerIssues().isEmpty());
            String candidate = check.getSandboxComposeYaml();
            List<String> unresolved = check.getUnresolvableRunnerIssues();
            if (!overrides.isEmpty() && composePreflightValidator != null && candidate != null && !candidate.isBlank()) {
                var rem = composePreflightValidator.remediateCompose(candidate, overrides);
                if (!rem.yaml().isBlank()) {
                    candidate = rem.yaml();
                    unresolved = rem.unresolvableIssues();
                }
            }
            if (needsRemediation && (unresolved == null || unresolved.isEmpty()) && candidate != null && !candidate.isBlank()) {
                composeYaml = candidate;
            }
        } else if (!composeYaml.isBlank() && composePreflightValidator != null) {
            PreflightCheckResponseDTO check = composePreflightValidator.validate(composeYaml, overrides);
            if (check.getRunnerIssues() != null && !check.getRunnerIssues().isEmpty()
                    && (check.getUnresolvableRunnerIssues() == null || check.getUnresolvableRunnerIssues().isEmpty())
                    && check.getSandboxComposeYaml() != null && !check.getSandboxComposeYaml().isBlank()) {
                composeYaml = check.getSandboxComposeYaml();
            }
        }

        // Kiểm tra bắt buộc: composeYaml không rỗng
        if (composeYaml.isBlank()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "composeYaml không được để trống cho run-definition");
        }

        // Kiểm tra bắt buộc: profileNode là object hợp lệ có collectorImage, instrumentationVolume, applications không rỗng
        if (profileNode == null || !profileNode.isObject()
                || !profileNode.hasNonNull("collectorImage") || profileNode.get("collectorImage").asText().isBlank()
                || !profileNode.hasNonNull("instrumentationVolume") || profileNode.get("instrumentationVolume").asText().isBlank()
                || !profileNode.hasNonNull("applications") || !profileNode.get("applications").isObject() || profileNode.get("applications").isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "Cấu hình profile không hợp lệ: thiếu collectorImage, instrumentationVolume hoặc applications không rỗng");
        }

        JsonNode scenarioNode = scenarioConfig != null && scenarioConfig.has("scenario")
                ? scenarioConfig.path("scenario")
                : scenarioConfig;

        // Kiểm tra bắt buộc: scenarioNode là ObjectNode có mảng steps không rỗng
        if (scenarioNode == null || !scenarioNode.isObject()
                || !scenarioNode.has("steps") || !scenarioNode.get("steps").isArray() || scenarioNode.get("steps").isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Cấu hình scenario không hợp lệ: thiếu mảng steps không rỗng");
        }

        ObjectNode scenarioCopy = scenarioNode.deepCopy();
        scenarioCopy.retain("sessionId", "steps", "timeoutSeconds");
        scenarioCopy.get("steps").forEach(step -> {
            if (step instanceof ObjectNode s) {
                s.retain(RUNNER_STEP_FIELDS);
                if (s.get("envHeaders") instanceof ArrayNode hdrs) {
                    hdrs.forEach(h -> { if (h instanceof ObjectNode ho) ho.retain("name", "reference"); });
                }
            }
        });
        if (!scenarioCopy.hasNonNull("sessionId") || !scenarioCopy.get("sessionId").asText().equalsIgnoreCase(session.getId().toString())) {
            scenarioCopy.put("sessionId", session.getId().toString());
        }

        // Kiểm tra bắt buộc: confirmedServiceMappings không rỗng
        Map<String, String> rawMappings = session.getConfirmedServiceMappings();
        if (rawMappings == null || rawMappings.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "confirmedServiceMappings không được để trống");
        }
        Map<String, String> uuidOnlyMappings = new LinkedHashMap<>();
        rawMappings.forEach((k, v) -> {
            if (k != null && !ComposePreflightValidator.isInfrastructureService(k, "") && isUuid(v)) {
                uuidOnlyMappings.put(k, v);
            }
        });
        Map<String, String> mappings = uuidOnlyMappings.isEmpty() ? rawMappings : uuidOnlyMappings;

        // Lấy modelVersionId trực tiếp từ session.getModelVersion() đã pin cứng
        if (session.getModelVersion() == null) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Phiên thực nghiệm chưa được ghim ModelVersion");
        }
        String modelVersionIdStr = session.getModelVersion().getId().toString();

        var exportedProfile = profileNode.deepCopy();
        if (exportedProfile instanceof ObjectNode object) {
            object.retain(RUNNER_PROFILE_FIELDS);
            if (!object.hasNonNull("seedHook") && detectedPreflight != null && detectedPreflight.getSeedHook() != null) {
                object.set("seedHook", objectMapper.valueToTree(detectedPreflight.getSeedHook()));
            }
            String configuredRunnerImg = object.path("scenarioRunnerImage").asText("").trim();
            if (configuredRunnerImg.startsWith("mcr.microsoft.com/dotnet/aspnet")) {
                String builtId = RuntimeRunnerDispatcher.captureCommandStdout(
                        List.of("docker", "image", "inspect", "--format", "{{.Id}}", "mavis-poc-runner:5"), 5);
                if (builtId != null && builtId.matches("^sha256:[0-9a-f]{64}$")) {
                    object.put("scenarioRunnerImage", builtId);
                }
            }
            if (object.get("applications") instanceof ObjectNode applications) {
                List<String> appNames = new ArrayList<>();
                applications.fieldNames().forEachRemaining(appNames::add);
                for (String appName : appNames) {
                    if (ComposePreflightValidator.isInfrastructureService(appName, "") && applications.size() > 1) {
                        applications.remove(appName);
                    }
                }
                applications.elements().forEachRemaining(app -> {
                    if (app instanceof ObjectNode a) {
                        a.retain("runtime", "containerPort", "readinessPath", "allowClientErrorReadiness");
                    }
                });
            }
            if (object.get("environmentBindings") instanceof ObjectNode bindings) {
                bindings.elements().forEachRemaining(arr -> {
                    if (arr instanceof ArrayNode list) {
                        list.forEach(item -> { if (item instanceof ObjectNode bo) bo.retain("name", "reference"); });
                    }
                });
            }
        }
        return RunnerDefinitionExportDTO.builder()
                .interactiveStudio(scenarioConfig != null && scenarioConfig.path("interactiveStudio").asBoolean())
                .sessionId(session.getId().toString())
                .modelVersionId(modelVersionIdStr)
                .sourceSnapshotId(snapshot != null ? snapshot.getId().toString() : "")
                .profileVersionId(session.getProfileVersionId() != null ? session.getProfileVersionId() : "local-poc-profile/1.0")
                .runConfigurationVersionId(session.getRunConfigurationVersionId() != null ? session.getRunConfigurationVersionId() : "run-config/1.0")
                .scenarioVersionId(session.getScenarioVersionId() != null ? session.getScenarioVersionId() : "scenario/1.0")
                .resourceProject(session.getResourceProject())
                .composeYaml(composeYaml)
                .profile(exportedProfile)
                .scenario(scenarioCopy)
                .confirmedServiceMappings(mappings)
                .protectedEnvironmentAvailable(session.getEnvironmentCiphertext() != null)
                .infrastructureActions(readInfrastructureActions(scenarioConfig))
                .build();
    }

    private List<RuntimeInfrastructureActionDTO> readInfrastructureActions(JsonNode scenarioConfig) {
        if (scenarioConfig == null || !scenarioConfig.path("infrastructureActions").isArray()) return List.of();
        List<RuntimeInfrastructureActionDTO> actions = new ArrayList<>();
        for (JsonNode node : scenarioConfig.path("infrastructureActions")) {
            String type = node.path("action").asText("").trim().toUpperCase(Locale.ROOT);
            String service = node.path("service").asText("").trim();
            if (!Set.of("STOP", "START", "SCALE").contains(type) || service.isBlank()) continue;
            actions.add(RuntimeInfrastructureActionDTO.builder().action(type).service(service)
                    .replicas(node.has("replicas") ? node.path("replicas").asInt() : null).build());
        }
        return List.copyOf(actions);
    }

    private static boolean isUuid(String value) {
        if (value == null || value.length() != 36) return false;
        try {
            UUID.fromString(value);
            return true;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    @Override
    @Transactional(readOnly = true)
    public List<RuntimeSessionResponseDTO> getSessionsByProject(UUID projectId) {
        Project project = projectRepository.findById(projectId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy dự án với ID: " + projectId));
        accessPolicyService.requireProjectReadAccess(project);

        User actor = currentActiveActorOrNull();
        boolean studentOnly = isStudentActor(actor);
        List<RuntimeSession> sessions = runtimeSessionRepository.findByProjectIdOrderByCreatedAtDesc(projectId);
        List<RuntimeSession> visible = sessions.stream()
                .filter(s -> !studentOnly || (actor.getId() != null && s.getTriggeredBy() != null
                        && actor.getId().equals(s.getTriggeredBy().getId())))
                .toList();
        Map<UUID, UUID> enrichedModelIds = new HashMap<>();
        if (visible.size() > 1 && modelVersionRepository != null) {
            List<UUID> sessionIds = visible.stream()
                    .map(RuntimeSession::getId)
                    .filter(Objects::nonNull)
                    .toList();
            if (!sessionIds.isEmpty()) {
                List<com.mavis.common.entity.ModelVersion> models =
                        modelVersionRepository.findByRuntimeSessionIdInOrderByRevisionDesc(sessionIds);
                if (models != null) {
                    for (com.mavis.common.entity.ModelVersion mv : models) {
                        if (mv.getRuntimeSession() != null && mv.getRuntimeSession().getId() != null) {
                            enrichedModelIds.putIfAbsent(mv.getRuntimeSession().getId(), mv.getId());
                        }
                    }
                }
            }
        }
        return visible.stream()
                .map(s -> {
                    RuntimeSessionResponseDTO dto = visible.size() > 1
                            ? toSessionResponse(s, enrichedModelIds.get(s.getId()))
                            : toSessionResponse(s);
                    return studentOnly ? RuntimeSessionResponseDTO.redactForStudent(dto) : dto;
                })
                .collect(Collectors.toList());
    }

    @Override
    @Transactional(readOnly = true)
    public RuntimeSessionResponseDTO getSessionById(UUID sessionId) {
        RuntimeSession session = runtimeSessionRepository.findById(sessionId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy phiên thực nghiệm với ID: " + sessionId));
        accessPolicyService.requireProjectReadAccess(session.getProject());
        User actor = currentActiveActorOrNull();
        boolean studentOnly = isStudentActor(actor);
        if (studentOnly && actor.getId() != null
                && (session.getTriggeredBy() == null || !actor.getId().equals(session.getTriggeredBy().getId()))) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "You can only access your own runtime session.");
        }
        RuntimeSessionResponseDTO dto = toSessionResponse(session);
        return studentOnly ? RuntimeSessionResponseDTO.redactForStudent(dto) : dto;
    }

    private User currentActiveActorOrNull() {
        try {
            return accessPolicyService.requireCurrentActiveUser();
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private static boolean isStudentActor(User actor) {
        return actor != null && actor.getRole() != null
                && "STUDENT".equalsIgnoreCase(actor.getRole().getCode());
    }

    private RuntimeSessionResponseDTO toSessionResponse(RuntimeSession session) {
        if (session == null) {
            return null;
        }
        UUID enrichedId = null;
        if (session.getId() != null && modelVersionRepository != null) {
            enrichedId = modelVersionRepository.findFirstByRuntimeSessionIdOrderByRevisionDesc(session.getId())
                    .map(com.mavis.common.entity.ModelVersion::getId)
                    .orElse(null);
        }
        return toSessionResponse(session, enrichedId);
    }

    private RuntimeSessionResponseDTO toSessionResponse(RuntimeSession session, UUID enrichedId) {
        if (session == null) {
            return null;
        }
        RuntimeSessionResponseDTO dto = RuntimeSessionResponseDTO.fromEntity(session, null, enrichedId);
        if (dto != null && runtimeQueueCoordinator != null && "QUEUED".equalsIgnoreCase(session.getExecutionStatus())) {
            dto.setQueuePosition(runtimeQueueCoordinator.queuePosition(session));
        }
        return dto;
    }

    private Optional<Path> findComposeFileInDirectory(Path dir) {
        Path yml = dir.resolve("docker-compose.yml");
        if (Files.isRegularFile(yml)) return Optional.of(yml);

        Path yaml = dir.resolve("docker-compose.yaml");
        if (Files.isRegularFile(yaml)) return Optional.of(yaml);

        try (Stream<Path> stream = Files.walk(dir, 4)) {
            return stream
                    .filter(Files::isRegularFile)
                    .filter(p -> {
                        String name = p.getFileName().toString().toLowerCase();
                        return "docker-compose.yml".equals(name) || "docker-compose.yaml".equals(name);
                    })
                    .findFirst();
        } catch (Exception e) {
            log.error("Lỗi khi tìm kiếm docker-compose trong thư mục {}", dir, e);
            return Optional.empty();
        }
    }
    private void validateAdministrativeLimits(RuntimeSession session) {
        settings.requireIntegration("otel-collector");
        var limit=settings.requireProfile(session.getProfileName()==null?"SPRING_BOOT_DOTNET_COMPOSE_V1":session.getProfileName());
        var pinnedProfile=session.getScenarioConfig()==null?objectMapper.createObjectNode():session.getScenarioConfig().path("profile");
        if(pinnedProfile.path("memoryMiB").asInt(256)>limit.memoryMiB() || pinnedProfile.path("cpus").asDouble(limit.cpus())>limit.cpus() || pinnedProfile.path("timeoutSeconds").asInt(120)>limit.timeoutSeconds())
            throw new BusinessException(ErrorCode.CONFLICT,"Pinned profile exceeds current administrative limits; create a new session");
    }
    private static byte[] readBounded(InputStream input) throws java.io.IOException {
        byte[] bytes=input.readNBytes(1_048_577);
        if(bytes.length>1_048_576)throw new java.io.IOException("Compose file exceeds 1 MiB");
        return bytes;
    }

    @Override
    @Transactional(readOnly = true)
    public RuntimeProjectConfigDTO getProjectRuntimeConfig(UUID projectId) {
        Project project = projectRepository.findById(projectId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy dự án với ID: " + projectId));

        accessPolicyService.requireProjectReadAccess(project);

        Optional<SourceSnapshot> latestSnapshotOpt = sourceSnapshotRepository.findFirstByProjectIdOrderByCreatedAtDesc(projectId);
        Optional<ModelVersion> latestModelOpt = modelVersionRepository.findFirstByProjectIdAndIsLatestValidTrueOrderByRevisionDesc(projectId);
        List<RuntimeSession> sessions = runtimeSessionRepository.findByProjectIdOrderByCreatedAtDesc(projectId);

        UUID snapshotId = latestSnapshotOpt.map(SourceSnapshot::getId).orElse(null);
        UUID modelVersionId = latestModelOpt.map(ModelVersion::getId).orElse(null);

        PreflightCheckResponseDTO preflight = null;
        if (snapshotId != null) {
            try {
                preflight = runComposePreflight(snapshotId);
            } catch (Exception e) {
                log.warn("Lỗi khi chạy preflight cho snapshot {}: {}", snapshotId, e.getMessage());
            }
        }

        boolean supported = preflight != null && (preflight.isCompatible() || !preflight.getDetectedServices().isEmpty());
        boolean ready = supported && modelVersionId != null;

        Map<String, String> confirmedServiceMappings = new LinkedHashMap<>();
        if (modelVersionId != null) {
            List<ModelElement> elements = modelElementRepository.findByModelVersionId(modelVersionId);
            for (ModelElement el : elements) {
                if ("SERVICE_CONTAINER".equalsIgnoreCase(el.getElementType()) && el.getName() != null) {
                    confirmedServiceMappings.put(el.getName(), el.getId().toString());
                }
            }
        }

        List<String> prerequisites = new ArrayList<>();
        List<String> detectedServices = new ArrayList<>();
        if (preflight != null) {
            detectedServices.addAll(preflight.getDetectedServices());
            if (!preflight.getSecurityWarnings().isEmpty() && !preflight.isCompatible()) {
                prerequisites.addAll(preflight.getSecurityWarnings());
            } else if (supported) {
                prerequisites.add("Detected services: " + (detectedServices.isEmpty() ? "default" : String.join(", ", detectedServices)));
                prerequisites.add("Linux Docker Compose sandbox profile verified");
            } else {
                prerequisites.add("No compatible docker-compose.yml found in the latest snapshot");
            }
        } else {
            prerequisites.add("Chưa có source snapshot với cấu hình docker-compose.yml");
        }

        RuntimeProjectConfigDTO saved = projectConfigs.get(projectId);
        Map<String, String> envVars = new LinkedHashMap<>();
        List<String> secretRefs = new ArrayList<>();

        if (runtimeConfigurationRepository != null) {
            runtimeConfigurationRepository.findById(projectId).ifPresent(rc -> {
                if (rc.getProfile() != null && rc.getProfile().isObject()) {
                    JsonNode p = rc.getProfile();
                    if (p.has("serviceMappings") && p.get("serviceMappings").isObject()) {
                        p.get("serviceMappings").fields().forEachRemaining(f -> confirmedServiceMappings.put(f.getKey(), f.getValue().asText()));
                    }
                    if (p.has("environmentVariables") && p.get("environmentVariables").isObject()) {
                        p.get("environmentVariables").fields().forEachRemaining(f -> envVars.put(f.getKey(), f.getValue().asText()));
                    }
                    if (p.has("secretReferences") && p.get("secretReferences").isArray()) {
                        p.get("secretReferences").forEach(n -> {
                            String v = n.asText().trim();
                            if (!v.isEmpty() && !secretRefs.contains(v)) secretRefs.add(v);
                        });
                    }
                }
            });
        }

        String profileId = saved != null && saved.getProfileId() != null
                ? saved.getProfileId()
                : (preflight != null && preflight.getRecommendedProfile() != null ? preflight.getRecommendedProfile() : "SPRING_BOOT_DOTNET_COMPOSE_V1");

        int revision = saved != null && saved.getRevision() > 0 ? saved.getRevision() : Math.max(1, sessions.size() + 1);

        if (saved != null) {
            if (saved.getConfirmedServiceMappings() != null && !saved.getConfirmedServiceMappings().isEmpty()) {
                confirmedServiceMappings.putAll(saved.getConfirmedServiceMappings());
            }
            if (saved.getEnvironmentVariables() != null && !saved.getEnvironmentVariables().isEmpty()) {
                envVars.putAll(saved.getEnvironmentVariables());
            }
            if (saved.getSecretReferences() != null) {
                for (String s : saved.getSecretReferences()) {
                    if (s != null && !s.isBlank() && !secretRefs.contains(s.trim())) {
                        secretRefs.add(s.trim());
                    }
                }
            }
        }

        List<String> configuredSecrets = getConfiguredSecretKeys(projectId);
        for (String cs : configuredSecrets) {
            if (!secretRefs.contains(cs)) {
                secretRefs.add(cs);
            }
        }

        return RuntimeProjectConfigDTO.builder()
                .projectId(projectId)
                .latestSnapshotId(snapshotId)
                .latestModelVersionId(modelVersionId)
                .supported(supported)
                .ready(ready)
                .profileId(profileId)
                .revision(revision)
                .prerequisites(prerequisites)
                .detectedServices(detectedServices)
                .confirmedServiceMappings(confirmedServiceMappings)
                .environmentVariables(envVars)
                .secretReferences(secretRefs)
                .configuredSecretKeys(configuredSecrets)
                .detectedEndpoints(preflight != null && preflight.getDetectedEndpoints() != null ? preflight.getDetectedEndpoints() : Collections.emptyList())
                .databaseChecks(preflight != null && preflight.getDatabaseChecks() != null ? preflight.getDatabaseChecks() : Collections.emptyList())
                .requiredEnvVars(preflight != null && preflight.getRequiredEnvVars() != null ? preflight.getRequiredEnvVars() : Collections.emptyList())
                .build();
    }

    @Override
    @Transactional
    public RuntimeProjectConfigDTO updateProjectRuntimeConfig(UUID projectId, RuntimeProjectConfigRequestDTO request) {
        Project project = projectRepository.findById(projectId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy dự án với ID: " + projectId));

        accessPolicyService.requireProjectWriteAccess(project);
        forbidStudentWorkingRuntimeConfig(project);

        RuntimeProjectConfigDTO current = getProjectRuntimeConfig(projectId);
        int nextRevision = request != null && request.getExpectedRevision() != null
                ? request.getExpectedRevision() + 1
                : current.getRevision() + 1;

        String profileId = request != null && request.getProfileId() != null && !request.getProfileId().isBlank()
                ? request.getProfileId()
                : current.getProfileId();

        Map<String, String> mappings = new LinkedHashMap<>(current.getConfirmedServiceMappings());
        if (request != null && request.getConfirmedServiceMappings() != null) {
            mappings.putAll(request.getConfirmedServiceMappings());
        }

        Map<String, String> envVars = new LinkedHashMap<>(current.getEnvironmentVariables());
        if (request != null && request.getEnvironmentVariables() != null) {
            envVars.clear();
            for (Map.Entry<String, String> e : request.getEnvironmentVariables().entrySet()) {
                if (e.getKey() != null && !e.getKey().isBlank() && e.getValue() != null) {
                    envVars.put(e.getKey().trim(), e.getValue());
                }
            }
        }

        if (request != null && request.getSecretValues() != null && !request.getSecretValues().isEmpty()) {
            storeProjectSecrets(projectId, request.getSecretValues());
        }

        List<String> secretRefs = new ArrayList<>(current.getSecretReferences());
        if (request != null && request.getSecretReferences() != null) {
            secretRefs.clear();
            for (String s : request.getSecretReferences()) {
                if (s != null && !s.isBlank() && !secretRefs.contains(s.trim())) {
                    secretRefs.add(s.trim());
                }
            }
        }
        List<String> configuredSecrets = getConfiguredSecretKeys(projectId);
        for (String cs : configuredSecrets) {
            if (!secretRefs.contains(cs)) {
                secretRefs.add(cs);
            }
        }

        RuntimeProjectConfigDTO updated = RuntimeProjectConfigDTO.builder()
                .projectId(projectId)
                .latestSnapshotId(current.getLatestSnapshotId())
                .latestModelVersionId(current.getLatestModelVersionId())
                .supported(current.isSupported())
                .ready(current.isReady())
                .profileId(profileId)
                .revision(nextRevision)
                .prerequisites(current.getPrerequisites())
                .detectedServices(current.getDetectedServices())
                .confirmedServiceMappings(mappings)
                .environmentVariables(envVars)
                .secretReferences(secretRefs)
                .configuredSecretKeys(configuredSecrets)
                .detectedEndpoints(current.getDetectedEndpoints())
                .databaseChecks(current.getDatabaseChecks())
                .requiredEnvVars(current.getRequiredEnvVars())
                .build();

        projectConfigs.put(projectId, updated);
        log.info("Cập nhật cấu hình runtime thành công cho project {}, revision {}", projectId, nextRevision);
        return updated;
    }

    private static void forbidStudentWorkingRuntimeConfig(Project project) {
        if (project != null && "STUDENT_WORKING".equals(project.getProjectType())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "STUDENT_RUNTIME_CONFIG_FORBIDDEN",
                    "Runtime configuration of a student sandbox is managed by the lab.");
        }
    }

    @Override
    public void storeProjectSecrets(UUID projectId, Map<String, String> secretValues) {
        if (projectId == null || secretValues == null || secretValues.isEmpty()) return;
        if (projectRepository != null) {
            projectRepository.findById(projectId).ifPresent(RuntimeSessionServiceImpl::forbidStudentWorkingRuntimeConfig);
        }
        Map<String, String> store = projectSecrets.computeIfAbsent(projectId, k -> new ConcurrentHashMap<>());
        for (Map.Entry<String, String> entry : secretValues.entrySet()) {
            String key = entry.getKey() != null ? entry.getKey().trim() : "";
            String val = entry.getValue();
            if (!key.isEmpty() && val != null && !val.isBlank() && !"********".equals(val)) {
                store.put(key, val);
            }
        }
    }

    @Override
    public List<String> getConfiguredSecretKeys(UUID projectId) {
        if (projectId == null) return Collections.emptyList();
        Set<String> keys = new TreeSet<>();
        if (runtimeConfigurationRepository != null && runtimeSessionEnvironmentService != null) {
            runtimeConfigurationRepository.findById(projectId).ifPresent(rc -> {
                if (rc.getProfile() != null && rc.getProfile().hasNonNull("sealedInputs")) {
                    keys.addAll(runtimeSessionEnvironmentService.unsealProjectInputs(projectId, rc.getProfile().get("sealedInputs").asText()).keySet());
                }
            });
        }
        Map<String, String> store = projectSecrets.get(projectId);
        if (store != null) keys.addAll(store.keySet());
        return new ArrayList<>(keys);
    }

    @Override
    public Map<String, String> getProjectExecutionEnvironment(UUID projectId) {
        if (projectId == null) return Collections.emptyMap();
        Map<String, String> merged = new LinkedHashMap<>();
        if (runtimeConfigurationRepository != null) {
            runtimeConfigurationRepository.findById(projectId).ifPresent(rc -> {
                if (rc.getProfile() != null && rc.getProfile().isObject()) {
                    JsonNode envNode = rc.getProfile().path("environmentVariables");
                    if (envNode.isObject()) {
                        envNode.fields().forEachRemaining(e -> merged.put(e.getKey(), e.getValue().asText("")));
                    }
                    if (runtimeSessionEnvironmentService != null && rc.getProfile().hasNonNull("sealedInputs")) {
                        merged.putAll(runtimeSessionEnvironmentService.unsealProjectInputs(projectId, rc.getProfile().get("sealedInputs").asText()));
                    }
                }
            });
        }
        RuntimeProjectConfigDTO cfg = projectConfigs.get(projectId);
        if (cfg != null && cfg.getEnvironmentVariables() != null) {
            merged.putAll(cfg.getEnvironmentVariables());
        }
        Map<String, String> secrets = projectSecrets.get(projectId);
        if (secrets != null) {
            merged.putAll(secrets);
        }
        return merged;
    }

    @Override
    public RuntimeSessionResponseDTO dispatchSession(UUID sessionId) {
        if (runtimeRunnerDispatcher == null) {
            throw new BusinessException(ErrorCode.INTERNAL_SERVER_ERROR, "RuntimeRunnerDispatcher chưa được nạp");
        }
        runtimeTransactions.executeWithoutResult(status -> {
            RuntimeSession session = runtimeSessionRepository.findById(sessionId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Runtime session not found"));
            accessPolicyService.requireProjectWriteAccess(session.getProject());
            requireCourseRuntime(session.getProject());
            requireGuidedRuntimeSource(session.getProject(), session.getSourceSnapshot(), session.getModelVersion());
        });
        return runtimeRunnerDispatcher.dispatchSession(sessionId);
    }

    private static boolean isGuidedRuntime(Project project) {
        return project != null && project.getWorkspace() != null && project.getWorkspace().isCourseMode()
                && "STUDENT_WORKING".equals(project.getProjectType());
    }

    private void requireGuidedRuntimeSource(Project project, SourceSnapshot snapshot, ModelVersion model) {
        if (!isGuidedRuntime(project)) return;

        var lab = project.getAssignment();
        UUID frozenRuntimeSnapshotId = null;
        boolean hasFrozenRuntimeModel = false;
        if (lab != null && lab.getStudioExerciseSnapshot() != null
                && lab.getStudioExerciseSnapshot().hasNonNull("runtimeModelId")) {
            hasFrozenRuntimeModel = true;
            String rawFrozenSnap = lab.getStudioExerciseSnapshot().path("runtimeSnapshotId").asText("");
            if (!rawFrozenSnap.isBlank()) {
                try {
                    frozenRuntimeSnapshotId = UUID.fromString(rawFrozenSnap.trim());
                } catch (IllegalArgumentException ignored) {
                    frozenRuntimeSnapshotId = null;
                }
            }
        }
        var exercise = lab == null || labStudioExercises == null ? null
                : labStudioExercises.findByAssignmentId(lab.getId()).orElse(null);
        if (hasFrozenRuntimeModel || (exercise != null && exercise.getRuntimeModelId() != null)) {
            // Guided sessions run on a cloned STUDENT_WORKING snapshot; prefer the Lab's frozen
            // studioExerciseSnapshot so unpublished Lecturer edits do not invalidate active students.
            UUID liveRuntimeSnapshotId = exercise != null ? exercise.getRuntimeSnapshotId() : null;
            UUID runtimeSnapshotId = frozenRuntimeSnapshotId != null
                    && Objects.equals(project.getReferenceSnapshotId(), frozenRuntimeSnapshotId)
                    ? frozenRuntimeSnapshotId
                    : (liveRuntimeSnapshotId != null ? liveRuntimeSnapshotId : frozenRuntimeSnapshotId);
            var runtimeSnapshot = runtimeSnapshotId == null ? null
                    : sourceSnapshotRepository.findById(runtimeSnapshotId).orElse(null);
            boolean matches = runtimeSnapshot != null
                    && snapshot != null && snapshot.getProject() != null
                    && Objects.equals(project.getId(), snapshot.getProject().getId())
                    && Objects.equals(project.getReferenceSnapshotId(), runtimeSnapshotId)
                    && Objects.equals(runtimeSnapshot.getArtifactHash(), snapshot.getArtifactHash())
                    && model != null && model.getProject() != null
                    && Objects.equals(project.getId(), model.getProject().getId())
                    && model.getSourceSnapshot() != null
                    && snapshot.getId().equals(model.getSourceSnapshot().getId())
                    && !"RUNTIME_ENRICHED".equalsIgnoreCase(model.getOrigin());
            if (!matches) {
                throw new BusinessException(ErrorCode.BAD_REQUEST,
                        "Runtime source does not match the Studio exercise");
            }
            return;
        }
        var referenceModel = lab == null ? null : lab.getReferenceModel();
        var reference = referenceModel == null ? null : referenceModel.getSourceSnapshot();
        if (reference == null || !Boolean.TRUE.equals(reference.getIsPublished())
                || !Objects.equals(reference.getId(), project.getReferenceSnapshotId())
                || snapshot == null || snapshot.getProject() == null
                || !Objects.equals(project.getId(), snapshot.getProject().getId())
                || reference.getArtifactHash() == null
                || !reference.getArtifactHash().equals(snapshot.getArtifactHash())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Runtime source does not match the current Lab reference");
        }
        if (model == null || model.getProject() == null || !Objects.equals(project.getId(), model.getProject().getId())
                || model.getSourceSnapshot() == null || !snapshot.getId().equals(model.getSourceSnapshot().getId())
                || "RUNTIME_ENRICHED".equalsIgnoreCase(model.getOrigin())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Pinned model must belong to the selected snapshot");
        }
    }

    private void validateInfrastructureActions(ObjectNode bounded, ObjectNode apps) {
        JsonNode actionsNode = bounded.path("infrastructureActions");
        if (actionsNode == null || actionsNode.isMissingNode() || actionsNode.isNull()) {
            return;
        }
        if (!actionsNode.isArray()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "infrastructureActions must be an array");
        }
        for (JsonNode actionNode : actionsNode) {
            if (actionNode == null || !actionNode.isObject()) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "Invalid infrastructure action item");
            }
            String action = actionNode.path("action").asText("").trim().toUpperCase(Locale.ROOT);
            String service = actionNode.path("service").asText("").trim();
            if (!Set.of("STOP", "START", "SCALE").contains(action) || service.isEmpty() || !apps.has(service)) {
                throw new BusinessException(ErrorCode.BAD_REQUEST,
                        "INFRASTRUCTURE_ACTION_INVALID: Action must target STOP/START/SCALE on an approved profile service");
            }
            if ("SCALE".equals(action)) {
                JsonNode replicasNode = actionNode.path("replicas");
                if (!replicasNode.isIntegralNumber() || replicasNode.asInt() < 1 || replicasNode.asInt() > 3) {
                    throw new BusinessException(ErrorCode.BAD_REQUEST,
                            "REPLICA_BOUNDS_EXCEEDED: Replica count must be between 1 and 3 for SCALE action");
                }
            }
        }
    }

    private void clearTelemetryAfterCommit(UUID sessionId) {
        if (telemetryHub == null || sessionId == null) return;
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    telemetryHub.clear(sessionId);
                }
            });
        } else {
            telemetryHub.clear(sessionId);
        }
    }

    private void requireCourseRuntime(Project project) {
        if (project.getWorkspace() != null && project.getWorkspace().isCourseMode()) {
            courseLabPolicy.requireRuntimeReadiness(project);
        }
    }
}
