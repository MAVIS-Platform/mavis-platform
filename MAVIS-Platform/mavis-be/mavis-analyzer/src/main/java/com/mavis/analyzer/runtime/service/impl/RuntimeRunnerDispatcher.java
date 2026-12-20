package com.mavis.analyzer.runtime.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mavis.analyzer.runtime.dto.*;
import com.mavis.analyzer.runtime.security.RunnerServiceAuthGuard;
import com.mavis.analyzer.runtime.service.RunnerReceiptIngestService;
import com.mavis.analyzer.runtime.service.RuntimeSessionService;
import com.mavis.analyzer.runtime.util.SecretRedactor;
import com.mavis.common.entity.RuntimeSession;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.repository.ModelElementRepository;
import com.mavis.common.repository.ModelRelationshipRepository;
import com.mavis.common.repository.RuntimeSessionRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Service;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import java.util.stream.Stream;

@Service
@RequiredArgsConstructor
@Slf4j
public class RuntimeRunnerDispatcher {

    private static final String DEFAULT_RUNNER_PROJECT_PATH = "../MAVIS.Worker/src/MAVIS.Runner/MAVIS.Runner.csproj";
    private static final String DEFAULT_COLLECTOR_CONFIG_PATH = "samples/runtime-poc/collector.yaml";
    private static final Pattern SECRET_KEY_PATTERN = Pattern.compile("^[A-Za-z0-9_]{1,128}$");
    private static final Pattern PROJECT_ENV_KEY_PATTERN = Pattern.compile("^[A-Za-z_][A-Za-z0-9_]{0,63}$");
    private static final List<String> RESERVED_ENV_PREFIXES = List.of(
            "OTEL_", "JAVA_", "JDK_", "DOTNET_", "CORECLR_", "LD_", "MAVIS_");
    private static final List<String> BLOCKED_PROJECT_ENV_PREFIXES = List.of(
            "LD_", "DOTNET_", "COREHOST_", "CORECLR_", "ASPNETCORE_", "DOCKER_", "MAVIS_",
            "JAVA_", "JDK_", "_JAVA", "SSL_", "NODE_", "PYTHON");
    private static final Set<String> BLOCKED_PROJECT_ENV_EXACT = Set.of(
            "PATH", "HOME", "TMPDIR", "SHELL", "ENV", "BASH_ENV",
            "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY");

    private final RuntimeSessionRepository runtimeSessionRepository;
    private final ModelElementRepository modelElementRepository;
    private final ModelRelationshipRepository modelRelationshipRepository;
    private final RunnerReceiptIngestService runnerReceiptIngestService;
    @Lazy
    private final RuntimeSessionService runtimeSessionService;
    private final ObjectMapper objectMapper;

    @Value("${mavis.runner.auto-dispatch-enabled:true}")
    private boolean autoDispatchEnabled;

    @Value("${mavis.runner.mode:AUTO}")
    private String runnerMode;

    @Value("${mavis.runner.state-root:}")
    private String runnerStateRoot;

    @Value("${mavis.runner.service-key:}")
    private String runnerServiceKey;

    @Value("${mavis.runner.collector-config-path:samples/runtime-poc/collector.yaml}")
    private String collectorConfigPath;

    @Value("${mavis.runner.runner-project-path:../MAVIS.Worker/src/MAVIS.Runner/MAVIS.Runner.csproj}")
    private String runnerProjectPath;

    @Value("${server.port:8080}")
    private int serverPort;

    @Value("${mavis.runner.oci-runtime:auto}")
    private String ociRuntime;

    @Value("${mavis.runner.gvisor-writable-rootfs:true}")
    private boolean gvisorWritableRootfs;

    @Value("${mavis.runtime.studio-max-session-seconds:3600}")
    private int studioMaxSessionSeconds = 3600;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    @Lazy
    private RuntimeQueueCoordinator runtimeQueueCoordinator;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private org.springframework.transaction.support.TransactionTemplate runtimeTransactions;

    public boolean isAutoDispatchEnabled() {
        return autoDispatchEnabled;
    }

    boolean hasValidRunnerServiceKey() {
        return runnerServiceKey != null
                && !runnerServiceKey.isBlank()
                && !"mavis-local-runner-secret-key".equals(runnerServiceKey);
    }

    // Runner waits block up to 420s each on Process.waitFor; platform daemon threads avoid Java 21 virtual-thread carrier pinning on 1-vCPU hosts.
    private static final java.util.concurrent.ExecutorService RUNNER_EXECUTOR =
            java.util.concurrent.Executors.newCachedThreadPool(r -> {
                Thread t = new Thread(r, "mavis-runner-dispatch");
                t.setDaemon(true);
                return t;
            });

    public boolean isExecuting(UUID sessionId) {
        return sessionId != null && sessionLocks.containsKey(sessionId);
    }

    public CompletableFuture<Void> dispatchSessionAsync(UUID sessionId) {
        return CompletableFuture.runAsync(() -> {
            try {
                executeSessionInternal(sessionId);
            } catch (Exception e) {
                log.error("Runtime dispatch failed for {}", sessionId, e);
                recordAsyncDispatchFailure(sessionId, e);
            } finally {
                if (runtimeQueueCoordinator != null) {
                    try {
                        runtimeQueueCoordinator.drainQueueIfCapacityAvailable();
                    } catch (Exception drainError) {
                        log.warn("Failed to drain queued runtime sessions after {}: {}", sessionId, drainError.getMessage());
                    }
                }
            }
        }, RUNNER_EXECUTOR);
    }

    void recordAsyncDispatchFailure(UUID sessionId, Exception e) {
        // Re-read under a row lock: a receipt or Stop may have committed while the runner was executing,
        // and saving a stale copy would overwrite the receipt/cancellation with FAILED.
        if (runtimeTransactions != null) {
            runtimeTransactions.executeWithoutResult(status ->
                    runtimeSessionRepository.findLockedById(sessionId).ifPresent(session -> markDispatchFailure(session, sessionId, e)));
        } else {
            runtimeSessionRepository.findById(sessionId).ifPresent(session -> markDispatchFailure(session, sessionId, e));
        }
    }

    private void markDispatchFailure(RuntimeSession session, UUID sessionId, Exception e) {
        {
            if (isTerminalOrCommitted(session)) {
                return;
            }
            if (tryAutoImportOutboxReceipt(session)) {
                return;
            }
            String execStatus = session.getExecutionStatus() != null ? session.getExecutionStatus().toUpperCase(Locale.ROOT) : "";
            boolean allocated = Set.of("ALLOCATED", "RUNNING", "CANCELLING").contains(execStatus);
            session.setExecutionStatus("FAILED");
            if (!allocated) {
                session.setScenarioStatus("NOT_RUN");
                session.setCleanupStatus("NOT_APPLICABLE");
            } else {
                session.setCleanupStatus("UNCONFIRMED");
            }
            session.setCompletedAt(java.time.OffsetDateTime.now());

            List<String> logTail = readRedactedRunnerLogTail(sessionId);
            String rawMessage = (e != null && e.getMessage() != null && !e.getMessage().isBlank())
                    ? e.getMessage()
                    : "No synthetic trace was generated. Check runner availability and recovery status.";
            String redactedReason = SecretRedactor.redactString(rawMessage);

            ObjectNode recovery = objectMapper.createObjectNode();
            boolean preflightFailed = logTail.stream().anyMatch("MAVIS_RUNTIME_DIAGNOSTIC=PREFLIGHT_FAILED"::equals);
            boolean ociUnavailable = logTail.stream().anyMatch("MAVIS_RUNTIME_DIAGNOSTIC=OCI_RUNTIME_UNAVAILABLE"::equals);
            recovery.put("code", ociUnavailable ? "OCI_RUNTIME_UNAVAILABLE"
                    : allocated ? "RUNNER_FAILED_RECOVERY_REQUIRED"
                    : preflightFailed ? "PREFLIGHT_FAILED" : "RUNNER_UNAVAILABLE");
            recovery.put("reason", redactedReason);
            recovery.put("message", redactedReason);
            if (!logTail.isEmpty()) {
                ArrayNode diagArr = recovery.putArray("diagnostics");
                logTail.forEach(diagArr::add);
            }
            session.setRecoveryResultJson(recovery);
            runtimeSessionRepository.save(session);
        }
    }

    private static boolean isTerminalOrCommitted(RuntimeSession session) {
        if (session == null) {
            return true;
        }
        if (session.getReceiptDigest() != null || session.getRunnerReceiptJson() != null || session.getCompletedAt() != null) {
            return true;
        }
        String exec = session.getExecutionStatus() != null ? session.getExecutionStatus().toUpperCase(Locale.ROOT) : "";
        return Set.of("COMPLETED", "CANCELLED", "FAILED", "TIMED_OUT", "TIMEOUT").contains(exec);
    }

    private final java.util.concurrent.ConcurrentHashMap<UUID, java.util.concurrent.locks.ReentrantLock> sessionLocks =
            new java.util.concurrent.ConcurrentHashMap<>();

    public boolean isAllowSimulatedFallback() {
        return false;
    }

    public RuntimeSessionResponseDTO dispatchSession(UUID sessionId) {
        executeSessionInternal(sessionId);
        return runtimeSessionService.getSessionById(sessionId);
    }

    void executeSessionInternal(UUID sessionId) {
        var lock = sessionLocks.computeIfAbsent(sessionId, k -> new java.util.concurrent.locks.ReentrantLock());
        lock.lock();
        try {
            log.info("Bắt đầu điều phối thực thi phiên thực nghiệm {}", sessionId);

            RuntimeSession session = runtimeSessionRepository.findById(sessionId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Không tìm thấy session: " + sessionId));

            if (isTerminalOrCommitted(session)) {
                log.info("Phiên thực nghiệm {} đã kết thúc ({}), trả về kết quả idempotent", sessionId, session.getExecutionStatus());
                return;
            }

            if (tryAutoImportOutboxReceipt(session)) {
                return;
            }

            boolean managedAvailable = ("AUTO".equalsIgnoreCase(runnerMode) || "MANAGED_CLI".equalsIgnoreCase(runnerMode))
                    && isManagedCliEnvironmentAvailable();

            if (!managedAvailable) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "RUNTIME_RUNNER_UNAVAILABLE",
                        "Runtime runner unavailable. No application was executed and no observed trace was generated.");
            }

            if (!hasValidRunnerServiceKey()) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "RUNTIME_RUNNER_UNAVAILABLE",
                        "Dedicated runner credential is not configured on backend. No synthetic trace was generated.");
            }

            if ("NOT_STARTED".equalsIgnoreCase(session.getExecutionStatus()) || "PENDING".equalsIgnoreCase(session.getScenarioStatus())) {
                session.setScenarioStatus("APPROVED");
                session.setExecutionStatus("READY_FOR_DISPATCH");
                session = runtimeSessionRepository.save(session);
            }

            try {
                executeManagedCli(session);
            } catch (Exception failure) {
                String detail = failure.getMessage() != null && !failure.getMessage().isBlank()
                        ? SecretRedactor.redactString(failure.getMessage())
                        : "Check runner status.";
                log.warn("Managed runtime execution failed for {}: {}", sessionId, detail, failure);
                throw new BusinessException(ErrorCode.INTERNAL_SERVER_ERROR, "RUNTIME_EXECUTION_FAILED",
                        "Runtime execution failed. No synthetic trace was substituted.");
            }
        } catch (BusinessException be) {
            throw be;
        } catch (Exception executionFailure) {
            log.error("Runtime execution failed for {}", sessionId, executionFailure);
            throw new BusinessException(ErrorCode.INTERNAL_SERVER_ERROR, "Runtime execution failed. Check runner diagnostics.");
        } finally {
            try {
                sessionLocks.remove(sessionId, lock);
            } finally {
                lock.unlock();
            }
        }
    }

    Path resolveRunnerProjectPath() {
        String configured = runnerProjectPath != null ? runnerProjectPath.trim() : "";
        if (!configured.isEmpty() && !DEFAULT_RUNNER_PROJECT_PATH.equals(configured)) {
            return Path.of(configured).toAbsolutePath().normalize();
        }
        List<Path> candidates = List.of(
                Path.of(DEFAULT_RUNNER_PROJECT_PATH),
                Path.of("../../MAVIS.Worker/src/MAVIS.Runner/MAVIS.Runner.csproj"),
                Path.of("../../../MAVIS.Worker/src/MAVIS.Runner/MAVIS.Runner.csproj"),
                Path.of("MAVIS.Worker/src/MAVIS.Runner/MAVIS.Runner.csproj"),
                Path.of("/app/runner/MAVIS.Runner.dll"),
                Path.of("runner/MAVIS.Runner.dll")
        );
        for (Path p : candidates) {
            Path abs = p.toAbsolutePath().normalize();
            if (Files.isRegularFile(abs)) {
                return abs;
            }
        }
        return Path.of(DEFAULT_RUNNER_PROJECT_PATH).toAbsolutePath().normalize();
    }

    Path resolveCollectorConfigPath() {
        String configured = collectorConfigPath != null ? collectorConfigPath.trim() : "";
        if (!configured.isEmpty() && !DEFAULT_COLLECTOR_CONFIG_PATH.equals(configured)) {
            Path explicit = Path.of(configured).toAbsolutePath().normalize();
            if (Files.isRegularFile(explicit)) {
                return explicit;
            }
            return explicit;
        }
        List<Path> candidates = List.of(
                Path.of(DEFAULT_COLLECTOR_CONFIG_PATH),
                Path.of("../MAVIS.Worker/samples/runtime-poc/collector.yaml"),
                Path.of("../../MAVIS.Worker/samples/runtime-poc/collector.yaml"),
                Path.of("../../../MAVIS.Worker/samples/runtime-poc/collector.yaml"),
                Path.of("MAVIS.Worker/samples/runtime-poc/collector.yaml"),
                Path.of("/app/samples/runtime-poc/collector.yaml")
        );
        for (Path p : candidates) {
            Path abs = p.toAbsolutePath().normalize();
            if (Files.isRegularFile(abs)) {
                return abs;
            }
        }
        return Path.of(DEFAULT_COLLECTOR_CONFIG_PATH).toAbsolutePath().normalize();
    }

    Optional<Path> resolvePrebuiltRunnerDll(Path projPath, boolean requireFresh) {
        if (projPath == null || !Files.isRegularFile(projPath)) {
            return Optional.empty();
        }
        String fileName = projPath.getFileName().toString().toLowerCase(Locale.ROOT);
        if (fileName.endsWith(".dll")) {
            return Optional.of(projPath);
        }
        Path projDir = projPath.getParent();
        if (projDir == null) {
            return Optional.empty();
        }
        List<Path> dllCandidates = List.of(
                projDir.resolve("bin/Release/net10.0/MAVIS.Runner.dll"),
                projDir.resolve("bin/Debug/net10.0/MAVIS.Runner.dll")
        );
        Path newestDll = null;
        FileTime newestTime = null;
        for (Path candidate : dllCandidates) {
            Path normalized = candidate.toAbsolutePath().normalize();
            Path runtimeConfig = normalized.resolveSibling("MAVIS.Runner.runtimeconfig.json");
            if (Files.isRegularFile(normalized) && Files.isRegularFile(runtimeConfig)) {
                try {
                    FileTime ft = Files.getLastModifiedTime(normalized);
                    if (newestDll == null || ft.compareTo(newestTime) > 0) {
                        newestDll = normalized;
                        newestTime = ft;
                    }
                } catch (Exception ignored) {
                }
            }
        }
        if (newestDll == null || newestTime == null) {
            return Optional.empty();
        }
        if (requireFresh) {
            try {
                if (Files.getLastModifiedTime(projPath).compareTo(newestTime) > 0) {
                    return Optional.empty();
                }
                try (Stream<Path> csFiles = Files.list(projDir)) {
                    final FileTime dllTime = newestTime;
                    boolean hasNewerSource = csFiles
                            .filter(Files::isRegularFile)
                            .filter(p -> p.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".cs"))
                            .anyMatch(p -> {
                                try {
                                    return Files.getLastModifiedTime(p).compareTo(dllTime) > 0;
                                } catch (Exception e) {
                                    return false;
                                }
                            });
                    if (hasNewerSource) {
                        return Optional.empty();
                    }
                }
            } catch (Exception ignored) {
            }
        }
        return Optional.of(newestDll);
    }

    static List<String> buildSecretAllowlist(Map<String, String> projectEnv) {
        if (projectEnv == null || projectEnv.isEmpty()) {
            return Collections.emptyList();
        }
        List<String> keys = new ArrayList<>();
        for (String key : projectEnv.keySet()) {
            if (key == null || !SECRET_KEY_PATTERN.matcher(key).matches()) {
                continue;
            }
            String upper = key.toUpperCase(Locale.ROOT);
            boolean reserved = RESERVED_ENV_PREFIXES.stream().anyMatch(upper::startsWith);
            if (!reserved) {
                keys.add(key);
                if (keys.size() >= 64) {
                    break;
                }
            }
        }
        return keys;
    }

    Path resolveStateDir() {
        String stateRoot = (runnerStateRoot == null || runnerStateRoot.isBlank())
                ? System.getProperty("java.io.tmpdir") + File.separator + "mavis-runner-state"
                : runnerStateRoot;
        return Path.of(stateRoot).toAbsolutePath().normalize();
    }

    boolean tryAutoImportOutboxReceipt(RuntimeSession session) {
        if (session == null || session.getId() == null) {
            return false;
        }
        if (session.getReceiptDigest() != null || session.getRunnerReceiptJson() != null) {
            return false;
        }
        String resProj = session.getResourceProject();
        if (resProj == null || resProj.isBlank()) {
            return false;
        }
        Path outboxFile = resolveStateDir().resolve("receipts").resolve(resProj + ".json").normalize();
        if (!Files.isRegularFile(outboxFile)) {
            return false;
        }
        try {
            RunnerServiceAuthGuard.runWithInternalBypass(() ->
                    runnerReceiptIngestService.importReceiptFromStateRoot(session.getId(), resProj));
            log.info("Đã tự động đồng bộ receipt outbox cho session {} ({})", session.getId(), resProj);
            return true;
        } catch (Exception ex) {
            log.warn("Không thể tự động import receipt outbox cho session {}: {}", session.getId(), ex.getMessage());
            return false;
        }
    }

    List<String> readRedactedRunnerLogTail(UUID sessionId) {
        if (sessionId == null) {
            return Collections.emptyList();
        }
        Path logFile = resolveStateDir().resolve("runner-" + sessionId + ".log");
        if (!Files.isRegularFile(logFile)) {
            return Collections.emptyList();
        }
        try {
            List<String> allLines = Files.readAllLines(logFile, StandardCharsets.UTF_8);
            List<String> nonBlank = new ArrayList<>();
            for (String line : allLines) {
                if (line != null && !line.isBlank()) {
                    String redacted = SecretRedactor.redactString(line.trim());
                    if (redacted != null && !redacted.isBlank()) {
                        nonBlank.add(redacted.length() > 300 ? redacted.substring(0, 300) + "..." : redacted);
                    }
                }
            }
            int from = Math.max(0, nonBlank.size() - 8);
            return new ArrayList<>(nonBlank.subList(from, nonBlank.size()));
        } catch (Exception ignored) {
            return Collections.emptyList();
        }
    }

    private boolean isManagedCliEnvironmentAvailable() {
        try {
            Path projPath = resolveRunnerProjectPath();
            if (!Files.isRegularFile(projPath)) {
                return false;
            }
            Path collectorPath = resolveCollectorConfigPath();
            if (!Files.isRegularFile(collectorPath)) {
                return false;
            }
            boolean hasPrebuiltDll = resolvePrebuiltRunnerDll(projPath, false).isPresent();
            if (!probeCommandZeroExit(hasPrebuiltDll ? List.of("dotnet", "--list-runtimes") : List.of("dotnet", "--version"), 10)) {
                return false;
            }
            return probeCommandZeroExit(List.of("docker", "info"), 10);
        } catch (Exception ignored) {
            return false;
        }
    }

    static boolean probeCommandZeroExit(List<String> cmd, int timeoutSeconds) {
        try {
            Process proc = new ProcessBuilder(cmd).redirectErrorStream(true).start();
            Thread drainer = new Thread(() -> {
                try (var in = proc.getInputStream()) {
                    in.transferTo(java.io.OutputStream.nullOutputStream());
                } catch (Exception ignored) {}
            }, "mavis-runner-probe-drain");
            drainer.setDaemon(true);
            drainer.start();
            if (!proc.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
                proc.destroyForcibly();
                return false;
            }
            return proc.exitValue() == 0;
        } catch (Exception ignored) {
            return false;
        }
    }

    static String captureCommandStdout(List<String> cmd, int timeoutSeconds) {
        try {
            Process proc = new ProcessBuilder(cmd).redirectErrorStream(true).start();
            byte[] out = proc.getInputStream().readAllBytes();
            if (!proc.waitFor(timeoutSeconds, TimeUnit.SECONDS) || proc.exitValue() != 0) {
                proc.destroyForcibly();
                return null;
            }
            return new String(out, StandardCharsets.UTF_8).trim();
        } catch (Exception ignored) {
            return null;
        }
    }

    private RuntimeSession ensureRunnerHostPrerequisites(RuntimeSession session, Path projPath) {
        if (session == null || session.getScenarioConfig() == null || !session.getScenarioConfig().isObject()) {
            return session;
        }
        try {
            com.fasterxml.jackson.databind.JsonNode profileNode = session.getScenarioConfig().path("profile");
            if (!(profileNode instanceof ObjectNode profile)) {
                return session;
            }
            String volumeName = profile.path("instrumentationVolume").asText("mavis-agents-v1").trim();
            if (volumeName.matches("[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")) {
                String labels = captureCommandStdout(List.of("docker", "volume", "inspect", "--format", "{{json .Labels}}", volumeName), 10);
                if (!hasCurrentBundleLabels(labels)) {
                    for (Path b : List.of(
                            Path.of("/app/otel-bundle"),
                            Path.of("../MAVIS.Worker/samples/runtime-poc/artifacts/bundle"),
                            Path.of("../../MAVIS.Worker/samples/runtime-poc/artifacts/bundle"),
                            Path.of("MAVIS.Worker/samples/runtime-poc/artifacts/bundle"))) {
                        Path absBundle = b.toAbsolutePath().normalize();
                        if (Files.isDirectory(absBundle.resolve("java")) && Files.isDirectory(absBundle.resolve("dotnet")) && Files.isDirectory(absBundle.resolve("dotnet-musl"))) {
                            if (prepareInstrumentationVolume(profile, absBundle)) {
                                String newVolume = profile.path("instrumentationVolume").asText("");
                                session = updateProfileFieldLocked(session, "instrumentationVolume", newVolume);
                                profile = session.getScenarioConfig().path("profile") instanceof ObjectNode p ? p : profile;
                            }
                            break;
                        }
                    }
                }
            }

            String configuredRunnerImg = profile.path("scenarioRunnerImage").asText("").trim();
            boolean needsBuiltRunnerImg = configuredRunnerImg.isEmpty()
                    || configuredRunnerImg.startsWith("mcr.microsoft.com/dotnet/aspnet")
                    || configuredRunnerImg.endsWith("0000000000000000000000000000000000000000000000000000000000000001");
            if (needsBuiltRunnerImg) {
                String runnerImgId = captureCommandStdout(List.of("docker", "image", "inspect", "--format", "{{.Id}}", "mavis-poc-runner:5"), 10);
                if (runnerImgId == null || !runnerImgId.matches("^sha256:[0-9a-f]{64}$")) {
                    Optional<Path> dllOpt = resolvePrebuiltRunnerDll(projPath, false);
                    Path dllDir = dllOpt.map(Path::getParent).orElse(null);
                    Path dockerfile = null;
                    for (Path df : List.of(
                            Path.of("/app/samples/runtime-poc/Runner.Dockerfile"),
                            Path.of("../MAVIS.Worker/samples/runtime-poc/Runner.Dockerfile"),
                            Path.of("../../MAVIS.Worker/samples/runtime-poc/Runner.Dockerfile"),
                            Path.of("MAVIS.Worker/samples/runtime-poc/Runner.Dockerfile"))) {
                        if (Files.isRegularFile(df.toAbsolutePath().normalize())) {
                            dockerfile = df.toAbsolutePath().normalize();
                            break;
                        }
                    }
                    if (dllDir != null && Files.isDirectory(dllDir) && dockerfile != null) {
                        Path buildCtx = Files.createTempDirectory("mavis-runner-img-");
                        try {
                            Path pubDir = buildCtx.resolve("artifacts/runner-publish");
                            Files.createDirectories(pubDir);
                            try (Stream<Path> files = Files.list(dllDir)) {
                                for (Path f : files.filter(Files::isRegularFile).toList()) {
                                    Files.copy(f, pubDir.resolve(f.getFileName()));
                                }
                            }
                            Path dfCopy = buildCtx.resolve("Runner.Dockerfile");
                            Files.copy(dockerfile, dfCopy);
                            probeCommandZeroExit(List.of("docker", "build", "--quiet", "--file", dfCopy.toString(), "-t", "mavis-poc-runner:5", buildCtx.toString()), 120);
                        } finally {
                            try (Stream<Path> walk = Files.walk(buildCtx)) {
                                walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                                    try { Files.deleteIfExists(p); } catch (Exception ignored) {}
                                });
                            }
                        }
                        runnerImgId = captureCommandStdout(List.of("docker", "image", "inspect", "--format", "{{.Id}}", "mavis-poc-runner:5"), 10);
                    }
                }
                if (runnerImgId != null && runnerImgId.matches("^sha256:[0-9a-f]{64}$")) {
                    session = updateProfileFieldLocked(session, "scenarioRunnerImage", runnerImgId);
                }
            }
        } catch (Exception ex) {
            log.warn("Không thể tự động chuẩn bị host runner artifacts cho session {}: {}", session.getId(), ex.getMessage());
        }
        return session;
    }

    /** Re-reads and locks the session before saving profile fields so a slow docker pull/build never overwrites CANCELLED/FAILED. */
    private RuntimeSession updateProfileFieldLocked(RuntimeSession fallback, String field, String value) {
        if (fallback == null || fallback.getId() == null || value == null || value.isBlank()) {
            return fallback;
        }
        UUID sessionId = fallback.getId();
        java.util.function.Supplier<RuntimeSession> writer = () -> {
            RuntimeSession locked = runtimeSessionRepository.findLockedById(sessionId).orElse(null);
            if (locked == null || isTerminalOrCommitted(locked) || locked.getCancelRequestedAt() != null) {
                return locked != null ? locked : fallback;
            }
            if (locked.getScenarioConfig() instanceof ObjectNode cfg && cfg.path("profile") instanceof ObjectNode prof) {
                ObjectNode copy = cfg.deepCopy();
                ((ObjectNode) copy.path("profile")).put(field, value);
                locked.setScenarioConfig(copy);
                return runtimeSessionRepository.save(locked);
            }
            return locked;
        };
        if (runtimeTransactions != null) {
            RuntimeSession saved = runtimeTransactions.execute(status -> writer.get());
            return saved != null ? saved : fallback;
        }
        return writer.get();
    }

    static boolean hasCurrentBundleLabels(String labels) {
        if (labels == null) return false;
        try {
            var node = new ObjectMapper().readTree(labels);
            return "3".equals(node.path("mavis.bundle.rev").asText())
                    && "1.17.0".equals(node.path("mavis.dotnet.version").asText())
                    && "1.17.0".equals(node.path("mavis.dotnet.musl.version").asText())
                    && "2.32.0".equals(node.path("mavis.java.version").asText());
        } catch (Exception ignored) {
            return false;
        }
    }

    private static final java.util.concurrent.locks.ReentrantLock INSTRUMENTATION_VOLUME_LOCK =
            new java.util.concurrent.locks.ReentrantLock();

    // Never replace a shared agent volume: an older session may still be using it.
    static boolean prepareInstrumentationVolume(ObjectNode profile, Path bundle) {
        INSTRUMENTATION_VOLUME_LOCK.lock();
        try {
            String volume = "mavis-agents-java-2-32-0-dotnet-1-17-0-bundle-3";
            String labels = captureCommandStdout(List.of("docker", "volume", "inspect", "--format", "{{json .Labels}}", volume), 10);
            if (hasCurrentBundleLabels(labels)) {
                profile.put("instrumentationVolume", volume);
                return true;
            }
            // If this name already exists with different contents, preserve it too.
            if (labels != null) volume += "-" + UUID.randomUUID().toString().substring(0, 8);
            String helper = "mcr.microsoft.com/dotnet/aspnet@sha256:d5633778c754e89a386882eddf8dbee6942447a8a4b8267c19cf1e1158d0b0ac";
            if (!probeCommandZeroExit(List.of("docker", "pull", helper), 120)) return false;
            if (!probeCommandZeroExit(List.of("docker", "volume", "create",
                    "--label", "mavis.poc.managed=true", "--label", "mavis.bundle.rev=3",
                    "--label", "mavis.dotnet.version=1.17.0", "--label", "mavis.dotnet.musl.version=1.17.0",
                    "--label", "mavis.java.version=2.32.0", volume), 15)) return false;
            String container = "mavis-agent-seed-" + UUID.randomUUID().toString().substring(0, 8);
            boolean seeded = false;
            try {
                if (probeCommandZeroExit(List.of("docker", "create", "--name", container, "-v", volume + ":/agents", helper), 20)) {
                    seeded = probeCommandZeroExit(List.of("docker", "cp", bundle.toString() + "/.", container + ":/agents/"), 30);
                }
            } finally {
                probeCommandZeroExit(List.of("docker", "rm", "-f", container), 10);
                if (!seeded) probeCommandZeroExit(List.of("docker", "volume", "rm", volume), 10);
            }
            if (seeded) profile.put("instrumentationVolume", volume);
            return seeded;
        } finally {
            INSTRUMENTATION_VOLUME_LOCK.unlock();
        }
    }

    private void executeManagedCli(RuntimeSession session) throws Exception {
        Path stateDir = resolveStateDir();
        Files.createDirectories(stateDir);

        Path projPath = resolveRunnerProjectPath();
        Path collectorPath = resolveCollectorConfigPath();
        session = ensureRunnerHostPrerequisites(session, projPath);
        RuntimeSession preLaunch = runtimeSessionRepository.findById(session.getId()).orElse(session);
        if (isTerminalOrCommitted(preLaunch) || preLaunch.getCancelRequestedAt() != null) {
            log.info("Bỏ qua khởi chạy MAVIS.Runner cho session {} vì phiên đã hủy/kết thúc trong lúc chuẩn bị host artifacts.", session.getId());
            return;
        }
        if (runtimeQueueCoordinator != null) {
            var lease = runtimeQueueCoordinator.issueRunnerLease(session.getId(), "local-dispatcher");
            if (lease != null) {
                session.setRunnerOwnerId(lease.ownerId());
                session.setRunnerLeaseToken(lease.leaseToken());
                session.setRunnerFenceToken(lease.fenceToken());
                session.setRunnerLeaseExpiresAt(lease.expiresAt());
            }
        }
        String baseApiUrl = "http://127.0.0.1:" + serverPort;

        Optional<Path> freshDll = resolvePrebuiltRunnerDll(projPath, true);
        List<String> command = freshDll.isPresent()
                ? List.of("dotnet", freshDll.get().toString(), "managed", baseApiUrl, session.getId().toString(), collectorPath.toString(), stateDir.toString())
                : List.of("dotnet", "run", "--project", projPath.toString(), "--", "managed", baseApiUrl, session.getId().toString(), collectorPath.toString(), stateDir.toString());

        int exitCode = runRunnerProcess(session, command, stateDir);

        if (exitCode != 0 && freshDll.isEmpty()) {
            Optional<Path> fallbackDll = resolvePrebuiltRunnerDll(projPath, false);
            List<String> logTail = readRedactedRunnerLogTail(session.getId());
            boolean sdkMismatch = logTail.stream().anyMatch(l -> l.contains("global.json") || l.contains("NETSDK"));
            if (fallbackDll.isPresent() && sdkMismatch) {
                log.info("dotnet run gặp lỗi SDK pin (global.json), chuyển sang prebuilt DLL cho session {}", session.getId());
                exitCode = runRunnerProcess(
                        session,
                        List.of("dotnet", fallbackDll.get().toString(), "managed", baseApiUrl, session.getId().toString(), collectorPath.toString(), stateDir.toString()),
                        stateDir);
            }
        }

        RuntimeSession refreshed = runtimeSessionRepository.findById(session.getId()).orElse(session);
        if (refreshed.getReceiptDigest() == null && refreshed.getRunnerReceiptJson() == null) {
            if (tryAutoImportOutboxReceipt(refreshed)) {
                refreshed = runtimeSessionRepository.findById(session.getId()).orElse(refreshed);
            }
        }
        if (isTerminalOrCommitted(refreshed)) {
            log.info("MAVIS.Runner CLI hoàn tất (exitCode={}) với receipt đã commit cho session {}", exitCode, session.getId());
            return;
        }
        if (exitCode != 0 && shouldRetryPreAllocationFailure(refreshed, stateDir)) {
            log.warn("MAVIS.Runner CLI exited with code {} before allocation for session {}; retrying once.", exitCode, session.getId());
            Thread.sleep(1500L);
            exitCode = runRunnerProcess(session, command, stateDir);
            refreshed = runtimeSessionRepository.findById(session.getId()).orElse(session);
            if (refreshed.getReceiptDigest() == null && refreshed.getRunnerReceiptJson() == null) {
                if (tryAutoImportOutboxReceipt(refreshed)) {
                    refreshed = runtimeSessionRepository.findById(session.getId()).orElse(refreshed);
                }
            }
            if (isTerminalOrCommitted(refreshed)) {
                log.info("MAVIS.Runner CLI retry succeeded (exitCode={}) for session {}", exitCode, session.getId());
                return;
            }
        }
        if (exitCode != 0) {
            List<String> logTail = readRedactedRunnerLogTail(session.getId());
            String detail = logTail.isEmpty() ? "" : (" - " + logTail.get(logTail.size() - 1));
            log.warn("MAVIS.Runner CLI exited with code {} for session {}{}", exitCode, session.getId(), detail);
            throw new RuntimeException("Runtime execution did not complete.");
        }
        // Exit 0 without a committed receipt would leave the session RUNNING/CANCELLING forever.
        log.warn("MAVIS.Runner CLI exited cleanly without committing a runtime receipt for session {}", session.getId());
        throw new RuntimeException("Runtime execution did not commit a receipt.");
    }

    /** Safe bounded retry only when the runner exited before reserving any Docker allocation or failing preflight. */
    boolean shouldRetryPreAllocationFailure(RuntimeSession session, Path stateDir) {
        if (session == null || isTerminalOrCommitted(session) || session.getCancelRequestedAt() != null) {
            return false;
        }
        String exec = session.getExecutionStatus() == null ? "" : session.getExecutionStatus().toUpperCase(Locale.ROOT);
        if (Set.of("ALLOCATED", "RUNNING", "CANCELLING").contains(exec)) {
            return false;
        }
        String rp = session.getResourceProject();
        if (rp != null && !rp.isBlank() && stateDir != null
                && Files.exists(stateDir.resolve(".allocation-" + rp + ".json"))) {
            return false;
        }
        List<String> logTail = readRedactedRunnerLogTail(session.getId());
        return logTail.stream().noneMatch(line ->
                "MAVIS_RUNTIME_DIAGNOSTIC=PREFLIGHT_FAILED".equals(line)
                || "MAVIS_RUNTIME_DIAGNOSTIC=OCI_RUNTIME_UNAVAILABLE".equals(line));
    }

    static Map<String, String> filterProjectEnv(Map<String, String> env) {
        if (env == null || env.isEmpty()) {
            return Collections.emptyMap();
        }
        Map<String, String> filtered = new LinkedHashMap<>();
        for (Map.Entry<String, String> entry : env.entrySet()) {
            String key = entry.getKey();
            String value = entry.getValue();
            if (key == null || value == null || !PROJECT_ENV_KEY_PATTERN.matcher(key).matches()) {
                log.warn("Dropped disallowed project environment key for runner: {}", key);
                continue;
            }
            String upper = key.toUpperCase(Locale.ROOT);
            boolean blocked = BLOCKED_PROJECT_ENV_EXACT.contains(upper)
                    || BLOCKED_PROJECT_ENV_PREFIXES.stream().anyMatch(upper::startsWith);
            if (blocked) {
                log.warn("Dropped disallowed project environment key for runner: {}", key);
                continue;
            }
            filtered.put(key, value);
        }
        return filtered;
    }

    private int runRunnerProcess(RuntimeSession session, List<String> command, Path stateDir) throws Exception {
        ProcessBuilder pb = new ProcessBuilder(command);
        List<String> allowlist = Collections.emptyList();
        if (session.getProject() != null && session.getProject().getId() != null) {
            Map<String, String> projectEnv = runtimeSessionService.getProjectExecutionEnvironment(session.getProject().getId());
            Map<String, String> filteredEnv = filterProjectEnv(projectEnv);
            if (!filteredEnv.isEmpty()) {
                pb.environment().putAll(filteredEnv);
                allowlist = buildSecretAllowlist(filteredEnv);
            }
        }
        pb.environment().put("MAVIS_RUNNER_ALLOW_LOCAL_POC", "1");
        pb.environment().put("MAVIS_RUNNER_SERVICE_KEY", runnerServiceKey);
        if (session.getRunnerLeaseToken() != null && !session.getRunnerLeaseToken().isBlank()) {
            pb.environment().put("MAVIS_RUNNER_OWNER_ID", session.getRunnerOwnerId() != null ? session.getRunnerOwnerId() : "local-dispatcher");
            pb.environment().put("MAVIS_RUNNER_LEASE_TOKEN", session.getRunnerLeaseToken());
            if (session.getRunnerFenceToken() != null) {
                pb.environment().put("MAVIS_RUNNER_FENCE_TOKEN", String.valueOf(session.getRunnerFenceToken()));
            }
        }
        if (ociRuntime != null && !ociRuntime.isBlank()) {
            pb.environment().put("MAVIS_RUNNER_OCI_RUNTIME", ociRuntime.trim());
        }
        pb.environment().put("MAVIS_RUNNER_GVISOR_WRITABLE_ROOTFS", gvisorWritableRootfs ? "1" : "0");
        pb.environment().put("MAVIS_STUDIO_MAX_SESSION_SECONDS",
                String.valueOf(Math.max(300, Math.min(14400, studioMaxSessionSeconds))));
        if (runtimeQueueCoordinator != null) {
            pb.environment().put("MAVIS_ACTIVE_SESSIONS_HINT",
                    String.valueOf(Math.max(1L, runtimeQueueCoordinator.countActiveSessions())));
        }
        if (!allowlist.isEmpty()) {
            pb.environment().put("MAVIS_RUNNER_SECRET_ALLOWLIST", String.join(",", allowlist));
        }
        pb.redirectErrorStream(true);
        pb.redirectOutput(stateDir.resolve("runner-" + session.getId() + ".log").toFile());

        Process process = pb.start();
        long deadlineSeconds = resolveProcessDeadlineSeconds(session, studioMaxSessionSeconds);
        if (!process.waitFor(deadlineSeconds, TimeUnit.SECONDS)) {
            process.destroyForcibly();
            throw new IllegalStateException("Runner deadline exceeded (" + deadlineSeconds + "s); recovery is required to confirm cleanup.");
        }
        return process.exitValue();
    }

    /** Give the runner its configured session timeout plus startup, drain, teardown, and receipt delivery margin. */
    static long resolveProcessDeadlineSeconds(RuntimeSession session) {
        return resolveProcessDeadlineSeconds(session, 3600);
    }

    static long resolveProcessDeadlineSeconds(RuntimeSession session, int configuredStudioMaxSeconds) {
        long timeout = 240L;
        boolean interactive = false;
        if (session != null && session.getScenarioConfig() != null) {
            interactive = session.getScenarioConfig().path("interactiveStudio").asBoolean(false);
            long profileTimeout = session.getScenarioConfig().path("profile").path("timeoutSeconds").asLong(0L);
            long scenarioTimeout = session.getScenarioConfig().path("scenario").path("timeoutSeconds").asLong(0L);
            long declared = Math.max(profileTimeout, scenarioTimeout);
            if (declared > 0L) {
                timeout = declared;
            }
        }
        if (interactive) {
            long studioMax = Math.max(300L, Math.min(14400L, configuredStudioMaxSeconds));
            String raw = System.getenv("MAVIS_STUDIO_MAX_SESSION_SECONDS");
            if (raw != null && !raw.isBlank()) {
                try {
                    long parsed = Long.parseLong(raw.trim());
                    if (parsed >= 300L) studioMax = Math.min(14400L, parsed);
                } catch (NumberFormatException ignored) {
                }
            }
            return Math.min(14700L, Math.max(timeout, studioMax) + 300L);
        }
        return Math.max(420L, Math.min(3600L, timeout + 180L));
    }
}
