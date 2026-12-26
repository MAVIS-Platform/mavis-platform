package com.mavis.analyzer.model.service;

import com.mavis.common.entity.ModelVersion;
import com.mavis.common.entity.Project;
import com.mavis.common.entity.SourceSnapshot;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.*;

class SnapshotSourceBrowserServiceTest {

    private final SnapshotSourceBrowserService service = new SnapshotSourceBrowserService();

    @TempDir
    Path tempDir;

    private ModelVersion buildModel(Path archivePath) {
        Project project = Project.builder()
                .id(UUID.randomUUID())
                .repositoryUrl("https://github.com/MAVIS-Platform/sample-repo")
                .build();
        SourceSnapshot snapshot = SourceSnapshot.builder()
                .id(UUID.randomUUID())
                .project(project)
                .storagePath(archivePath.toString())
                .build();
        return ModelVersion.builder()
                .id(UUID.randomUUID())
                .project(project)
                .sourceSnapshot(snapshot)
                .build();
    }

    private Path createZip(String name) throws IOException {
        Path zipPath = tempDir.resolve(name);
        try (ZipOutputStream out = new ZipOutputStream(Files.newOutputStream(zipPath))) {
            writeEntry(out, "sample-repo-main/README.md", "# Sample\n");
            writeEntry(out, "sample-repo-main/.git/HEAD", "ref: refs/heads/main\n");
            writeEntry(out, "sample-repo-main/node_modules/pkg/index.js", "module.exports = {}\n");
            writeEntry(out, "sample-repo-main/src/App.java", "class App {}\n");
            writeEntry(out, "sample-repo-main/application.yml", "apiKey: sk-1234567890abcdef1234567890abcdef\npassword: super-secret-password\n");
            writeEntry(out, "sample-repo-main/assets/logo.png", new byte[]{(byte) 0x89, 0x50, 0x4E, 0x47, 0x00, 0x01});
        }
        return zipPath;
    }

    private static void writeEntry(ZipOutputStream out, String name, String content) throws IOException {
        writeEntry(out, name, content.getBytes(StandardCharsets.UTF_8));
    }

    private static void writeEntry(ZipOutputStream out, String name, byte[] bytes) throws IOException {
        out.putNextEntry(new ZipEntry(name));
        out.write(bytes);
        out.closeEntry();
    }

    @Test
    void listFilesStripsSingleRootFiltersNoisyDirsAndFlagsBinary() throws IOException {
        ModelVersion model = buildModel(createZip("repo.zip"));
        var tree = service.listFiles(model);

        assertEquals("sample-repo-main", tree.rootLabel());
        assertFalse(tree.truncated());
        var paths = tree.files().stream().map(SnapshotSourceBrowserService.SourceFileEntry::path).toList();
        assertTrue(paths.contains("README.md"));
        assertTrue(paths.contains("src/App.java"));
        assertTrue(paths.contains("application.yml"));
        assertTrue(paths.contains("assets/logo.png"));
        assertFalse(paths.stream().anyMatch(p -> p.startsWith(".git/")));
        assertFalse(paths.stream().anyMatch(p -> p.startsWith("node_modules/")));

        var png = tree.files().stream().filter(f -> f.path().equals("assets/logo.png")).findFirst().orElseThrow();
        assertTrue(png.binary());
        var javaFile = tree.files().stream().filter(f -> f.path().equals("src/App.java")).findFirst().orElseThrow();
        assertFalse(javaFile.binary());
    }

    @Test
    void readFileRedactsSecretsAndDetectsLanguage() throws IOException {
        ModelVersion model = buildModel(createZip("repo.zip"));
        var file = service.readFile(model, "application.yml");

        assertEquals("yaml", file.language());
        assertTrue(file.redacted());
        assertFalse(file.content().contains("super-secret-password"));
        assertFalse(file.content().contains("sk-1234567890abcdef1234567890abcdef"));
    }

    @Test
    void readFileRejectsPathTraversalAndBinaryFiles() throws IOException {
        ModelVersion model = buildModel(createZip("repo.zip"));

        BusinessException traversal = assertThrows(BusinessException.class,
                () -> service.readFile(model, "../etc/passwd"));
        assertEquals(ErrorCode.BAD_REQUEST, traversal.getErrorCode());

        BusinessException binary = assertThrows(BusinessException.class,
                () -> service.readFile(model, "assets/logo.png"));
        assertEquals(ErrorCode.BAD_REQUEST, binary.getErrorCode());
    }

    @Test
    void listFilesThrowsWhenArchiveMissing() {
        ModelVersion model = buildModel(tempDir.resolve("missing.zip"));
        BusinessException ex = assertThrows(BusinessException.class, () -> service.listFiles(model));
        assertEquals(ErrorCode.NOT_FOUND, ex.getErrorCode());
    }
}
