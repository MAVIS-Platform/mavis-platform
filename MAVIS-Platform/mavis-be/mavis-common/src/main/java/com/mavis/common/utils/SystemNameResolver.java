package com.mavis.common.utils;

import com.fasterxml.jackson.databind.JsonNode;
import com.mavis.common.entity.ModelElement;
import com.mavis.common.entity.ModelVersion;
import com.mavis.common.entity.Project;
import com.mavis.common.entity.SourceSnapshot;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Resolves the canonical C1/C2 Software System name from confirmed context,
 * imported repository / archive metadata, and build manifests before falling back
 * to the workspace/project name.
 */
public final class SystemNameResolver {

    private static final Pattern TRAILING_SHA_PATTERN = Pattern.compile("-[0-9a-fA-F]{7,40}$");
    private static final Pattern OPAQUE_UPLOAD_ARCHIVE = Pattern.compile(
            "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}_source\\.zip|source\\.zip|github-.*\\.zip)$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern COMPOSE_NAME_PATTERN = Pattern.compile("^name\\s*:\\s*(.+?)\\s*(?:#.*)?$");
    private static final Pattern GRADLE_ROOT_PROJECT_PATTERN = Pattern.compile(
            "rootProject\\.name\\s*=\\s*[\"']([^\"']+)[\"']");
    private static final Pattern README_H1_PATTERN = Pattern.compile("^#\\s+(.+?)\\s*$");
    private static final Pattern XML_TAG_PATTERN = Pattern.compile("<(/?)([a-zA-Z0-9_:-]+)>");

    public record ResolvedDirectoryMetadata(String folderName, String manifestName) {}

    private SystemNameResolver() {}

    public static String resolve(ModelVersion model, List<ModelElement> nodes) {
        return resolve(model, nodes, null);
    }

    public static String resolve(ModelVersion model, List<ModelElement> nodes, Path extractedRoot) {
        List<ModelElement> safeNodes = nodes != null ? nodes : List.of();

        // 1. Confirmed system name from Context Review or explicit SYSTEM element.
        String confirmed = fromContextReviewOrSystemElement(safeNodes);
        if (confirmed != null) {
            return confirmed;
        }

        // 2. Repository slug or snapshot archive / top-level folder name.
        Project project = model != null ? model.getProject() : null;
        SourceSnapshot snapshot = model != null ? model.getSourceSnapshot() : null;

        String fromRepoUrl = extractRepoName(project != null ? project.getRepositoryUrl() : null);
        if (fromRepoUrl != null) {
            return fromRepoUrl;
        }

        String fromArchive = extractArchiveName(
                snapshot != null ? snapshot.getStoragePath() : null,
                snapshot != null ? snapshot.getCommitSha() : null);
        if (fromArchive != null) {
            return fromArchive;
        }

        ResolvedDirectoryMetadata liveDir = extractedRoot != null ? inspectDirectory(extractedRoot) : null;
        if (liveDir != null && isMeaningfulName(liveDir.folderName())) {
            return liveDir.folderName();
        }

        String storedRootFolder = fromElementProperty(safeNodes, "snapshotRootName");
        String cleanedStoredRoot = stripArchiveSuffixes(storedRootFolder, snapshot != null ? snapshot.getCommitSha() : null);
        if (isMeaningfulName(cleanedStoredRoot)) {
            return cleanedStoredRoot;
        }

        // 3. Build / manifest project name.
        if (liveDir != null && isMeaningfulName(liveDir.manifestName())) {
            return liveDir.manifestName();
        }
        String storedManifest = fromElementProperty(safeNodes, "manifestSystemName");
        if (isMeaningfulName(storedManifest)) {
            return storedManifest;
        }

        // 4. Fallback to Project name only when no source repository/manifest name exists.
        if (project != null && isMeaningfulName(project.getName())) {
            return project.getName().trim();
        }
        return "Analyzed system";
    }

    public static ResolvedDirectoryMetadata inspectDirectory(Path root) {
        if (root == null || !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) {
            return new ResolvedDirectoryMetadata(null, null);
        }

        List<Path> visibleDirs = new ArrayList<>();
        boolean hasVisibleFiles = false;
        try (var stream = Files.list(root)) {
            for (Path entry : stream.toList()) {
                String name = entry.getFileName().toString();
                if (name.startsWith(".") || "__MACOSX".equalsIgnoreCase(name)) {
                    continue;
                }
                if (Files.isSymbolicLink(entry)) {
                    continue;
                }
                if (Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS)) {
                    visibleDirs.add(entry);
                } else if (Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) {
                    hasVisibleFiles = true;
                }
            }
        } catch (IOException ignored) {
            return new ResolvedDirectoryMetadata(null, null);
        }

        String folderName = null;
        List<Path> manifestRoots = new ArrayList<>();
        if (!hasVisibleFiles && visibleDirs.size() == 1) {
            Path singleDir = visibleDirs.get(0);
            folderName = stripArchiveSuffixes(singleDir.getFileName().toString(), null);
            manifestRoots.add(singleDir);
        }
        manifestRoots.add(root);

        String manifestName = null;
        for (Path candidateRoot : manifestRoots) {
            manifestName = resolveManifestName(candidateRoot);
            if (manifestName != null) {
                break;
            }
        }
        return new ResolvedDirectoryMetadata(folderName, manifestName);
    }

    public static String extractRepoName(String repositoryUrl) {
        if (repositoryUrl == null || repositoryUrl.isBlank()) {
            return null;
        }
        String cleaned = repositoryUrl.trim()
                .replaceAll("[#?].*$", "")
                .replaceAll("/+$", "");
        if (cleaned.isEmpty()) {
            return null;
        }
        int lastSep = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf(':'));
        String slug = lastSep >= 0 ? cleaned.substring(lastSep + 1) : cleaned;
        return stripArchiveSuffixes(slug, null);
    }

    public static String extractArchiveName(String storagePath, String commitSha) {
        if (storagePath == null || storagePath.isBlank()) {
            return null;
        }
        String normalized = storagePath.trim().replace('\\', '/');
        int slash = normalized.lastIndexOf('/');
        String fileName = slash >= 0 ? normalized.substring(slash + 1) : normalized;
        if (fileName.isBlank() || OPAQUE_UPLOAD_ARCHIVE.matcher(fileName).matches()) {
            return null;
        }
        return stripArchiveSuffixes(fileName, commitSha);
    }

    public static String stripArchiveSuffixes(String raw, String commitSha) {
        if (raw == null) {
            return null;
        }
        String value = raw.trim();
        if (value.isEmpty()) {
            return null;
        }
        if (value.toLowerCase(Locale.ROOT).endsWith(".zip")) {
            value = value.substring(0, value.length() - 4);
        } else if (value.toLowerCase(Locale.ROOT).endsWith(".git")) {
            value = value.substring(0, value.length() - 4);
        }
        if (commitSha != null && !commitSha.isBlank()) {
            String sha = commitSha.trim();
            if (value.toLowerCase(Locale.ROOT).endsWith("-" + sha.toLowerCase(Locale.ROOT))) {
                value = value.substring(0, value.length() - sha.length() - 1);
            }
        }
        value = TRAILING_SHA_PATTERN.matcher(value).replaceFirst("").trim();
        return isMeaningfulName(value) ? value : null;
    }

    private static String fromContextReviewOrSystemElement(List<ModelElement> nodes) {
        for (ModelElement node : nodes) {
            if (node != null && "SYSTEM".equalsIgnoreCase(node.getElementType()) && isMeaningfulName(node.getName())) {
                return node.getName().trim();
            }
        }
        for (ModelElement node : nodes) {
            JsonNode props = node != null ? node.getProperties() : null;
            if (props == null) {
                continue;
            }
            String reviewed = textAt(props.path("contextReview").path("systemName"));
            if (reviewed != null) {
                return reviewed;
            }
        }
        return null;
    }

    private static String fromElementProperty(List<ModelElement> nodes, String key) {
        for (ModelElement node : nodes) {
            JsonNode props = node != null ? node.getProperties() : null;
            if (props == null) {
                continue;
            }
            String value = textAt(props.path(key));
            if (value != null) {
                return value;
            }
        }
        return null;
    }

    private static String resolveManifestName(Path dir) {
        for (String composeName : List.of("docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml")) {
            String found = readComposeName(dir.resolve(composeName));
            if (found != null) {
                return found;
            }
        }
        String fromPom = readPomName(dir.resolve("pom.xml"));
        if (fromPom != null) {
            return fromPom;
        }
        for (String gradleName : List.of("settings.gradle", "settings.gradle.kts")) {
            String found = readGradleRootProjectName(dir.resolve(gradleName));
            if (found != null) {
                return found;
            }
        }
        for (String readmeName : List.of("README.md", "readme.md", "Readme.md")) {
            String found = readReadmeTitle(dir.resolve(readmeName));
            if (found != null) {
                return found;
            }
        }
        return null;
    }

    private static String readComposeName(Path file) {
        List<String> lines = readHeadLines(file, 80);
        for (String line : lines) {
            if (line.isEmpty() || Character.isWhitespace(line.charAt(0)) || line.startsWith("#")) {
                continue;
            }
            Matcher matcher = COMPOSE_NAME_PATTERN.matcher(line);
            if (matcher.matches()) {
                String candidate = unquote(matcher.group(1));
                if (isMeaningfulName(candidate)) {
                    return candidate;
                }
            }
        }
        return null;
    }

    private static String readPomName(Path file) {
        String content = readBoundedText(file, 65536);
        if (content == null) {
            return null;
        }
        String withoutComments = content.replaceAll("(?s)<!--.*?-->", "");
        // Track tag nesting depth so we only inspect top-level <project> children (<name>, <artifactId>).
        int depth = 0;
        String currentTopTag = null;
        int currentTopStart = -1;
        String rootName = null;
        String rootArtifactId = null;

        Matcher matcher = XML_TAG_PATTERN.matcher(withoutComments);
        while (matcher.find()) {
            boolean closing = "/".equals(matcher.group(1));
            String tag = matcher.group(2);
            if (tag.startsWith("?")) {
                continue;
            }
            if (!closing) {
                // Skip self-closing tags.
                int closeBracket = withoutComments.indexOf('>', matcher.start());
                if (closeBracket > 0 && withoutComments.charAt(closeBracket - 1) == '/') {
                    continue;
                }
                depth++;
                if (depth == 2) {
                    currentTopTag = tag;
                    currentTopStart = matcher.end();
                }
            } else {
                if (depth == 2 && tag.equals(currentTopTag) && currentTopStart >= 0) {
                    String inner = withoutComments.substring(currentTopStart, matcher.start()).trim();
                    if (!inner.contains("<") && !inner.contains("${") && isMeaningfulName(inner)) {
                        if ("name".equals(tag) && rootName == null) {
                            rootName = inner;
                        } else if ("artifactId".equals(tag) && rootArtifactId == null) {
                            rootArtifactId = inner;
                        }
                    }
                    currentTopTag = null;
                    currentTopStart = -1;
                }
                depth = Math.max(0, depth - 1);
            }
        }
        return rootName != null ? rootName : rootArtifactId;
    }

    private static String readGradleRootProjectName(Path file) {
        String content = readBoundedText(file, 32768);
        if (content == null) {
            return null;
        }
        Matcher matcher = GRADLE_ROOT_PROJECT_PATTERN.matcher(content);
        if (matcher.find()) {
            String candidate = matcher.group(1).trim();
            if (isMeaningfulName(candidate)) {
                return candidate;
            }
        }
        return null;
    }

    private static String readReadmeTitle(Path file) {
        for (String line : readHeadLines(file, 40)) {
            Matcher matcher = README_H1_PATTERN.matcher(line.trim());
            if (matcher.matches()) {
                String title = matcher.group(1)
                        .replaceAll("!\\[[^\\]]*]\\([^)]*\\)", "")
                        .replaceAll("\\[([^\\]]+)]\\([^)]*\\)", "$1")
                        .replace("`", "")
                        .trim();
                if (isMeaningfulName(title)) {
                    return title;
                }
            }
        }
        return null;
    }

    private static List<String> readHeadLines(Path file, int maxLines) {
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(file)) {
            return List.of();
        }
        List<String> lines = new ArrayList<>();
        try (var reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            String line;
            while (lines.size() < maxLines && (line = reader.readLine()) != null) {
                lines.add(line);
            }
        } catch (IOException ignored) {
            return List.of();
        }
        return lines;
    }

    private static String readBoundedText(Path file, int maxBytes) {
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(file)) {
            return null;
        }
        try {
            if (Files.size(file) > maxBytes) {
                return null;
            }
            return Files.readString(file, StandardCharsets.UTF_8);
        } catch (IOException ignored) {
            return null;
        }
    }

    private static String unquote(String raw) {
        if (raw == null) {
            return null;
        }
        String s = raw.trim();
        if ((s.startsWith("\"") && s.endsWith("\"")) || (s.startsWith("'") && s.endsWith("'"))) {
            if (s.length() >= 2) {
                s = s.substring(1, s.length() - 1).trim();
            }
        }
        return s;
    }

    private static String textAt(JsonNode node) {
        if (node == null || node.isMissingNode() || node.isNull()) {
            return null;
        }
        String value = node.asText("").trim();
        return isMeaningfulName(value) ? value : null;
    }

    private static boolean isMeaningfulName(String value) {
        if (value == null) {
            return false;
        }
        String trimmed = value.trim();
        if (trimmed.isEmpty()) {
            return false;
        }
        return !"Analyzed system".equalsIgnoreCase(trimmed)
                && !"System under analysis".equalsIgnoreCase(trimmed);
    }
}
