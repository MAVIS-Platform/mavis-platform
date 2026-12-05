package com.mavis.analyzer.aiexplain.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.mavis.analyzer.aiexplain.config.ApiKeyProvider;
import com.mavis.analyzer.aiexplain.dto.AiC4ArchitectureEnrichmentDTO;
import com.mavis.analyzer.runtime.util.SecretRedactor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

@Service
@Slf4j
public class DeepSeekArchitectureEnricherService {

    private static final int MAX_SCAN_FILES = 400;
    private static final int MAX_COMPOSE_CHARS = 12_000;
    private static final int MAX_README_CHARS = 3_000;
    private static final int MAX_SOURCE_EXCERPT_CHARS = 1_200;
    private static final int MAX_PROMPT_CHARS = 28_000;
    private static final Set<String> SKIPPED_DIRS = Set.of(
            ".git", "node_modules", "target", "build", "bin", "obj", ".gradle", ".idea", ".next", "dist"
    );

    private final ObjectMapper objectMapper;

    @Autowired(required = false)
    private ApiKeyProvider apiKeyProvider;

    @Value("${mavis.ai.deepseek.enabled:true}")
    private boolean enabled = true;

    @Value("${mavis.ai.deepseek.api-key:${MAVIS_DEEPSEEK_API_KEY:}}")
    private String configuredApiKey = "";

    @Value("${mavis.ai.endpoint-url:}")
    private String customEndpointUrl = "";

    @Value("${mavis.ai.deepseek.base-url:${MAVIS_DEEPSEEK_BASE_URL:}}")
    private String baseUrl = "";

    @Value("${mavis.ai.deepseek.model:${MAVIS_DEEPSEEK_MODEL:}}")
    private String model = "";

    @Value("${mavis.ai.deepseek.timeout-seconds:35}")
    private int timeoutSeconds = 35;

    @Autowired
    public DeepSeekArchitectureEnricherService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper != null ? objectMapper : new ObjectMapper();
    }

    public DeepSeekArchitectureEnricherService() {
        this(new ObjectMapper());
    }

    public record RepoSkeleton(String prompt, Set<String> allowedPaths) {}

    public Optional<AiC4ArchitectureEnrichmentDTO> analyzeRepository(String extractedSourceDir, List<String> detectedServices) {
        if (!enabled || extractedSourceDir == null || extractedSourceDir.isBlank()) {
            return Optional.empty();
        }
        String apiKey = resolveDeepSeekApiKey();
        if (apiKey.isEmpty()) {
            return Optional.empty();
        }
        Path root = Path.of(extractedSourceDir);
        if (!Files.isDirectory(root)) {
            return Optional.empty();
        }

        try {
            String skillPrompt = loadSkillPrompt();
            RepoSkeleton skeleton = buildRepoSkeleton(root, detectedServices);
            if (skeleton.allowedPaths().isEmpty()) {
                return Optional.empty();
            }

            if (!apiKey.startsWith("sk-") && (customEndpointUrl == null || customEndpointUrl.isBlank()) && (baseUrl == null || baseUrl.isBlank())) {
                log.debug("DeepSeek C4 Enricher skipped: resolved key is not OpenAI/DeepSeek compatible");
                return Optional.empty();
            }
            boolean isDeepSeek = apiKey.matches("^sk-[0-9a-f]{32}$");
            String endpoint = resolveEndpointUrl(isDeepSeek);
            List<String> candidateModels = resolveCandidateModels(isDeepSeek);

            Duration timeout = Duration.ofSeconds(Math.max(5, timeoutSeconds));
            HttpClient client = HttpClient.newBuilder().connectTimeout(timeout).build();

            for (int i = 0; i < candidateModels.size(); i++) {
                String targetModel = candidateModels.get(i);
                log.info("DeepSeek C4 Enricher: resolved provider={}, model={}, skeletonChars={}",
                        isDeepSeek ? "DeepSeek" : "OpenAI", targetModel, skeleton.prompt().length());

                Map<String, Object> payload = new java.util.LinkedHashMap<>();
                payload.put("model", targetModel);
                if (!targetModel.startsWith("gpt-5")) {
                    payload.put("temperature", 0.1);
                }
                payload.put("response_format", Map.of("type", "json_object"));
                payload.put("messages", List.of(
                        Map.of("role", "system", "content", skillPrompt),
                        Map.of("role", "user", "content", skeleton.prompt())
                ));
                String requestBody = objectMapper.writeValueAsString(payload);
                HttpRequest request = HttpRequest.newBuilder(URI.create(endpoint))
                        .timeout(timeout)
                        .header("Authorization", "Bearer " + apiKey)
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(requestBody, StandardCharsets.UTF_8))
                        .build();

                HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
                int status = response.statusCode();
                if ((status == 400 || status == 404) && i + 1 < candidateModels.size()) {
                    log.warn("DeepSeek C4 Enricher got HTTP {} for model {}; trying fallback model", status, targetModel);
                    continue;
                }
                if (status < 200 || status >= 300) {
                    log.warn("DeepSeek architecture enrichment returned HTTP {}; falling back to static analysis", status);
                    return Optional.empty();
                }

                JsonNode rootJson = objectMapper.readTree(response.body());
                String content = rootJson.path("choices").path(0).path("message").path("content").asText("");
                String cleanedJson = stripMarkdownFences(content);
                if (cleanedJson.isBlank()) {
                    log.warn("DeepSeek returned empty content; falling back to static analysis");
                    return Optional.empty();
                }

                AiC4ArchitectureEnrichmentDTO parsed = objectMapper.readValue(cleanedJson, AiC4ArchitectureEnrichmentDTO.class);
                AiC4ArchitectureEnrichmentDTO validated = validateAgainstRepo(parsed, skeleton.allowedPaths());
                log.info("DeepSeek C4 Enricher succeeded: c1Actors={}, containers={}, components={}, relationships={}",
                        validated.c1Actors().size(),
                        validated.containers().size(),
                        validated.components().size(),
                        validated.relationships().size());
                return Optional.of(validated);
            }
            return Optional.empty();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.warn("DeepSeek architecture enrichment interrupted; falling back to static analysis");
            return Optional.empty();
        } catch (Exception e) {
            log.warn("DeepSeek architecture enrichment failed ({}); falling back to static analysis", e.getMessage());
            return Optional.empty();
        }
    }

    private String resolveEndpointUrl(boolean isDeepSeek) {
        if (customEndpointUrl != null && !customEndpointUrl.isBlank()) {
            return customEndpointUrl.trim();
        }
        if (baseUrl != null && !baseUrl.isBlank()) {
            return baseUrl.trim();
        }
        return isDeepSeek
                ? "https://api.deepseek.com/v1/chat/completions"
                : "https://api.openai.com/v1/chat/completions";
    }

    private List<String> resolveCandidateModels(boolean isDeepSeek) {
        if (model != null && !model.isBlank()) {
            return List.of(model.trim());
        }
        return isDeepSeek ? List.of("deepseek-chat", "deepseek-flash") : List.of("gpt-5-mini");
    }

    public String resolveDeepSeekApiKey() {
        if (apiKeyProvider != null) {
            Optional<String> sharedKey = apiKeyProvider.resolveApiKey();
            if (sharedKey.isPresent() && sharedKey.get().trim().startsWith("sk-")) {
                return sharedKey.get().trim();
            }
        }
        if (configuredApiKey != null && !configuredApiKey.isBlank()) {
            return configuredApiKey.trim();
        }
        for (String envVar : List.of("MAVIS_DEEPSEEK_API_KEY", "MAVIS_AI_API_KEY", "DEEPSEEK_API_KEY")) {
            String envVal = System.getenv(envVar);
            if (envVal != null && !envVal.isBlank()) {
                return envVal.trim();
            }
        }
        for (String candidate : List.of(
                "DEEPSEEK_API_KEY",
                "DEEPSEEK_API_KEY.txt",
                "API_KEY",
                "API_KEY.txt",
                "MAVIS-Platform/mavis-be/DEEPSEEK_API_KEY",
                "MAVIS-Platform/mavis-be/API_KEY",
                "../DEEPSEEK_API_KEY",
                "../API_KEY"
        )) {
            try {
                Path path = Path.of(candidate);
                if (Files.isRegularFile(path)) {
                    String content = Files.readString(path, StandardCharsets.UTF_8).trim();
                    if (!content.isEmpty()) {
                        return content;
                    }
                }
            } catch (IOException ignored) {
            }
        }
        return "";
    }

    public RepoSkeleton buildRepoSkeleton(Path rootDir, List<String> detectedServices) throws IOException {
        Set<String> allowedPaths = new LinkedHashSet<>();
        List<Path> composeFiles = new ArrayList<>();
        List<Path> readmeFiles = new ArrayList<>();
        List<Path> keySourceFiles = new ArrayList<>();

        Files.walkFileTree(rootDir, new SimpleFileVisitor<>() {
            @Override
            public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) {
                if (!dir.equals(rootDir)) {
                    String name = dir.getFileName().toString().toLowerCase(Locale.ROOT);
                    if (SKIPPED_DIRS.contains(name)) {
                        return FileVisitResult.SKIP_SUBTREE;
                    }
                }
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) {
                if (!attrs.isRegularFile() || attrs.isSymbolicLink()) {
                    return FileVisitResult.CONTINUE;
                }
                if (allowedPaths.size() >= MAX_SCAN_FILES) {
                    return FileVisitResult.TERMINATE;
                }
                String rel = normalizePath(rootDir.relativize(file).toString());
                if (rel.isEmpty()) {
                    return FileVisitResult.CONTINUE;
                }
                allowedPaths.add(rel);
                String lower = rel.toLowerCase(Locale.ROOT);
                String fileName = file.getFileName().toString().toLowerCase(Locale.ROOT);
                if (fileName.equals("docker-compose.yml") || fileName.equals("docker-compose.yaml")
                        || fileName.equals("compose.yml") || fileName.equals("compose.yaml")) {
                    composeFiles.add(file);
                } else if (fileName.equals("readme.md")) {
                    readmeFiles.add(file);
                } else if (isArchitecturalSourceFile(lower)) {
                    keySourceFiles.add(file);
                }
                return FileVisitResult.CONTINUE;
            }
        });

        StringBuilder sb = new StringBuilder();
        sb.append("DETECTED_SERVICES: ").append(detectedServices == null ? List.of() : detectedServices).append("\n\n");
        sb.append("REPOSITORY_FILES:\n");
        for (String p : allowedPaths) {
            if (sb.length() > MAX_PROMPT_CHARS / 2) break;
            sb.append("- ").append(p).append("\n");
        }

        if (!composeFiles.isEmpty() && sb.length() < MAX_PROMPT_CHARS) {
            sb.append("\nCOMPOSE_DECLARATIONS:\n");
            for (Path compose : composeFiles) {
                appendRedactedFile(sb, rootDir, compose, MAX_COMPOSE_CHARS);
                if (sb.length() >= MAX_PROMPT_CHARS) break;
            }
        }

        if (!readmeFiles.isEmpty() && sb.length() < MAX_PROMPT_CHARS) {
            sb.append("\nREADME_SUMMARY:\n");
            appendRedactedFile(sb, rootDir, readmeFiles.get(0), MAX_README_CHARS);
        }

        if (!keySourceFiles.isEmpty() && sb.length() < MAX_PROMPT_CHARS) {
            sb.append("\nKEY_SOURCE_EXCERPTS:\n");
            for (Path src : keySourceFiles) {
                if (sb.length() >= MAX_PROMPT_CHARS) break;
                appendRedactedFile(sb, rootDir, src, MAX_SOURCE_EXCERPT_CHARS);
            }
        }

        String finalPrompt = sb.length() > MAX_PROMPT_CHARS ? sb.substring(0, MAX_PROMPT_CHARS) : sb.toString();
        return new RepoSkeleton(finalPrompt, Set.copyOf(allowedPaths));
    }

    public AiC4ArchitectureEnrichmentDTO validateAgainstRepo(AiC4ArchitectureEnrichmentDTO raw, Set<String> allowedPaths) {
        if (raw == null) {
            return new AiC4ArchitectureEnrichmentDTO(null, null, List.of(), List.of(), List.of(), List.of());
        }
        Set<String> normalizedAllowed = new LinkedHashSet<>();
        if (allowedPaths != null) {
            for (String p : allowedPaths) {
                String norm = normalizePath(p);
                if (!norm.isEmpty()) normalizedAllowed.add(norm);
            }
        }

        List<AiC4ArchitectureEnrichmentDTO.C1ActorItem> actors = raw.c1Actors() == null ? List.of()
                : raw.c1Actors().stream()
                .filter(a -> a != null && a.name() != null && !a.name().isBlank() && isValidEvidencePath(a.evidencePath(), normalizedAllowed))
                .toList();

        List<AiC4ArchitectureEnrichmentDTO.ContainerItem> containers = raw.containers() == null ? List.of()
                : raw.containers().stream()
                .filter(c -> c != null && c.name() != null && !c.name().isBlank() && isValidEvidencePath(c.evidencePath(), normalizedAllowed))
                .toList();

        List<AiC4ArchitectureEnrichmentDTO.ComponentItem> components = raw.components() == null ? List.of()
                : raw.components().stream()
                .filter(c -> c != null && c.name() != null && !c.name().isBlank()
                        && c.parentContainer() != null && !c.parentContainer().isBlank()
                        && isValidEvidencePath(c.evidencePath(), normalizedAllowed))
                .toList();

        List<AiC4ArchitectureEnrichmentDTO.RelationshipItem> rels = raw.relationships() == null ? List.of()
                : raw.relationships().stream()
                .filter(r -> r != null && r.source() != null && !r.source().isBlank()
                        && r.target() != null && !r.target().isBlank()
                        && r.relationType() != null && !r.relationType().isBlank()
                        && isValidEvidencePath(r.evidencePath(), normalizedAllowed))
                .toList();

        return new AiC4ArchitectureEnrichmentDTO(
                raw.systemName(),
                raw.systemDescription(),
                actors,
                containers,
                components,
                rels
        );
    }

    String loadSkillPrompt() throws IOException {
        var resource = new ClassPathResource("ai/c4-architecture-skill.md");
        return new String(resource.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    }

    private static boolean isValidEvidencePath(String candidate, Set<String> allowed) {
        String norm = normalizePath(candidate);
        if (norm.isEmpty() || allowed.isEmpty()) {
            return false;
        }
        if (allowed.contains(norm)) {
            return true;
        }
        for (String real : allowed) {
            if (real.endsWith("/" + norm)) {
                return true;
            }
        }
        return false;
    }

    private static String normalizePath(String raw) {
        if (raw == null) return "";
        String norm = raw.trim().replace('\\', '/');
        while (norm.startsWith("./")) norm = norm.substring(2);
        while (norm.startsWith("/")) norm = norm.substring(1);
        return norm;
    }

    private static boolean isArchitecturalSourceFile(String lowerPath) {
        return (lowerPath.endsWith(".java") || lowerPath.endsWith(".cs") || lowerPath.endsWith(".ts")
                || lowerPath.endsWith(".js") || lowerPath.endsWith(".py") || lowerPath.endsWith(".go"))
                && (lowerPath.contains("controller") || lowerPath.contains("route")
                || lowerPath.contains("client") || lowerPath.contains("gateway")
                || lowerPath.contains("consumer") || lowerPath.contains("publisher")
                || lowerPath.contains("program.") || lowerPath.contains("app."));
    }

    private static void appendRedactedFile(StringBuilder sb, Path root, Path file, int maxChars) {
        try {
            String content = Files.readString(file, StandardCharsets.UTF_8);
            String redacted = SecretRedactor.redactString(content);
            if (redacted.length() > maxChars) {
                redacted = redacted.substring(0, maxChars) + "\n...[truncated]";
            }
            sb.append("--- ").append(normalizePath(root.relativize(file).toString())).append(" ---\n")
                    .append(redacted).append("\n");
        } catch (IOException ignored) {
        }
    }

    private static String stripMarkdownFences(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        if (trimmed.startsWith("```")) {
            int firstNewline = trimmed.indexOf('\n');
            if (firstNewline >= 0) {
                trimmed = trimmed.substring(firstNewline + 1);
            }
            int lastFence = trimmed.lastIndexOf("```");
            if (lastFence >= 0) {
                trimmed = trimmed.substring(0, lastFence);
            }
        }
        return trimmed.trim();
    }
}
