package com.mavis.analyzer.runtime.validator;

import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.StaticJavaParser;
import com.github.javaparser.ast.CompilationUnit;
import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.expr.AnnotationExpr;
import com.mavis.analyzer.javaanalyzer.visitor.SpringHttpMappings;
import com.mavis.analyzer.runtime.dto.PreflightCheckResponseDTO;
import com.mavis.analyzer.runtime.dto.PreflightCheckResponseDTO.DetectedEndpointDTO;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Optional real-repository benchmark. Run with either:
 *   -Dmavis.audit.javaRepo=C:/repoA                      (single Spring repo; parallel to csharpRepo/nestRepo below)
 *   -Dmavis.audit.repos=C:/repoA;C:/repoB                (one or more Spring repos, ';'- or ','-separated)
 * Ground truth for Java Spring repos is produced independently with the JavaParser AST (SpringHttpMappings),
 * then compared with the regex endpoint scanner. CI skips this when both system properties are absent.
 */
class RealRepositoryScannerBenchmarkTest {

    @Test
    void comparesRegexScannerAgainstAstGroundTruthOnRealRepositories() throws Exception {
        String raw = System.getProperty("mavis.audit.repos", "");
        String single = System.getProperty("mavis.audit.javaRepo", "");
        if (!single.isBlank()) raw = raw.isBlank() ? single : single + ";" + raw;
        Assumptions.assumeTrue(!raw.isBlank(), "Set -Dmavis.audit.javaRepo or -Dmavis.audit.repos to run the Java Spring real-repository benchmark");
        StaticJavaParser.getParserConfiguration().setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_17);
        StringBuilder report = new StringBuilder("\nREAL-REPOSITORY-SCANNER-BENCHMARK\n");
        int totalTp = 0, totalFp = 0, totalTruth = 0, totalFound = 0;
        for (String repoPath : raw.split("[;,]")) {
            Path repo = Paths.get(repoPath.trim());
            if (!Files.isDirectory(repo)) continue;
            Set<String> truth = astGroundTruth(repo);
            PreflightCheckResponseDTO dto = PreflightCheckResponseDTO.builder().build();
            new ComposePreflightValidator().inspectSnapshotSource(repo, dto);
            Set<String> found = new LinkedHashSet<>();
            for (DetectedEndpointDTO ep : dto.getDetectedEndpoints()) {
                String routePath = ep.getPath() == null ? "" : ep.getPath().split("\\?", 2)[0];
                found.add((ep.getMethod() + " " + routePath).toLowerCase(Locale.ROOT));
            }
            int tp = (int) truth.stream().filter(found::contains).count();
            int fp = (int) found.stream().filter(x -> !truth.contains(x)).count();
            int fn = truth.size() - tp;
            double precision = found.isEmpty() ? 1.0 : tp / (double) found.size();
            double recall = truth.isEmpty() ? 1.0 : tp / (double) truth.size();
            report.append(String.format(Locale.ROOT,
                    "repo=%s astRoutes=%d scannerRoutes=%d tp=%d fp=%d fn=%d precision=%.3f recall=%.3f%n",
                    repo.getFileName(), truth.size(), found.size(), tp, fp, fn, precision, recall));
            if (fp > 0) {
                Set<String> extra = new LinkedHashSet<>(found);
                extra.removeAll(truth);
                report.append("  scannerOnly=").append(extra).append("\n");
            }
            if (fn > 0) {
                Set<String> missed = new LinkedHashSet<>(truth);
                missed.removeAll(found);
                report.append("  astOnly=").append(missed).append("\n");
            }
            totalTp += tp;
            totalFp += fp;
            totalTruth += truth.size();
            totalFound += found.size();
        }
        double precision = totalFound == 0 ? 1.0 : totalTp / (double) totalFound;
        double recall = totalTruth == 0 ? 1.0 : totalTp / (double) totalTruth;
        report.append(String.format(Locale.ROOT,
                "aggregate astRoutes=%d scannerRoutes=%d tp=%d fp=%d precision=%.3f recall=%.3f%n",
                totalTruth, totalFound, totalTp, totalFp, precision, recall));
        System.out.print(report);
        assertThat(totalTruth).as(report.toString()).isGreaterThan(0);
        assertThat(precision).as(report.toString()).isGreaterThanOrEqualTo(0.95);
        assertThat(recall).as(report.toString()).isGreaterThanOrEqualTo(0.95);
    }

    private static Set<String> astGroundTruth(Path repo) throws Exception {
        Set<String> routes = new LinkedHashSet<>();
        List<Path> files;
        try (Stream<Path> stream = Files.walk(repo, 16)) {
            files = stream.filter(Files::isRegularFile)
                    .filter(p -> p.toString().endsWith(".java"))
                    .filter(p -> {
                        String rel = repo.relativize(p).toString().replace('\\', '/');
                        return !rel.contains("/src/test/") && !rel.contains("/target/") && !rel.contains("/build/")
                                && !rel.contains("/node_modules/") && !rel.contains("/.git/");
                    })
                    .limit(1200)
                    .toList();
        }
        for (Path file : files) {
            if (Files.size(file) > 256_000) continue;
            try {
                CompilationUnit cu = StaticJavaParser.parse(file);
                for (ClassOrInterfaceDeclaration cls : cu.findAll(ClassOrInterfaceDeclaration.class)) {
                    boolean controller = cls.getAnnotations().stream()
                            .anyMatch(a -> Set.of("RestController", "Controller").contains(a.getName().getIdentifier()));
                    if (!controller) continue;
                    List<String> bases = List.of("");
                    for (AnnotationExpr a : cls.getAnnotations()) {
                        if (a.getName().getIdentifier().equals("RequestMapping")) {
                            if (!SpringHttpMappings.literalPaths(a)) { bases = List.of(); break; }
                            bases = SpringHttpMappings.paths(a);
                        }
                    }
                    for (MethodDeclaration method : cls.getMethods()) {
                        if (isMultipartOnly(method)) continue; // scanner intentionally excludes binary multipart upload routes
                        for (SpringHttpMappings.Mapping mapping : SpringHttpMappings.method(method, false)) {
                            if (!mapping.pathResolved()) continue;
                            String verb = mapping.method().equals("ANY") ? "GET" : mapping.method();
                            if (!SpringHttpMappings.concreteMethod(verb)) continue;
                            for (String base : bases) {
                                routes.add((verb + " " + SpringHttpMappings.join(base, mapping.path())).toLowerCase(Locale.ROOT));
                            }
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        return routes;
    }

    private static boolean isMultipartOnly(MethodDeclaration method) {
        String annotations = method.getAnnotations().toString().toLowerCase(Locale.ROOT);
        String parameters = method.getParameters().toString();
        boolean explicitMultipart = annotations.contains("multipart_form_data") && !annotations.contains("application_json");
        boolean multipartParam = (parameters.contains("MultipartFile") || parameters.contains("@RequestPart")) && !parameters.contains("@RequestBody");
        return explicitMultipart || multipartParam;
    }
    @Test
    void comparesScannerAgainstRealCSharpAndNestRepositoryManifests() throws Exception {
        String csharpRaw = System.getProperty("mavis.audit.csharpRepo", "");
        String nestRaw = System.getProperty("mavis.audit.nestRepo", "");
        Assumptions.assumeTrue((!csharpRaw.isBlank() && Files.isDirectory(Paths.get(csharpRaw)))
                || (!nestRaw.isBlank() && Files.isDirectory(Paths.get(nestRaw))),
                "Set -Dmavis.audit.csharpRepo and/or -Dmavis.audit.nestRepo to run C#/Nest real-repo benchmark");
        StringBuilder report = new StringBuilder("\nREAL-REPOSITORY-CSHARP-NEST-BENCHMARK\n");
        int allTp = 0, allFp = 0, allTruth = 0, allFound = 0;
        if (!csharpRaw.isBlank() && Files.isDirectory(Paths.get(csharpRaw))) {
            int[] m = compareManifest(Paths.get(csharpRaw), "/audit/northwind-traders-routes.txt", "NorthwindTraders (ASP.NET Core)", report);
            allTp += m[0]; allFp += m[1]; allTruth += m[2]; allFound += m[3];
        }
        if (!nestRaw.isBlank() && Files.isDirectory(Paths.get(nestRaw))) {
            int[] m = compareManifest(Paths.get(nestRaw), "/audit/nestjs-realworld-routes.txt", "nestjs-realworld", report);
            allTp += m[0]; allFp += m[1]; allTruth += m[2]; allFound += m[3];
        }
        double precision = allFound == 0 ? 1.0 : allTp / (double) allFound;
        double recall = allTruth == 0 ? 1.0 : allTp / (double) allTruth;
        report.append(String.format(Locale.ROOT, "aggregate truth=%d found=%d tp=%d fp=%d precision=%.3f recall=%.3f%n",
                allTruth, allFound, allTp, allFp, precision, recall));
        System.out.print(report);
        assertThat(allTruth).as(report.toString()).isGreaterThan(0);
        assertThat(precision).as(report.toString()).isGreaterThanOrEqualTo(0.95);
        assertThat(recall).as(report.toString()).isGreaterThanOrEqualTo(0.95);
    }

    private static int[] compareManifest(Path repo, String resource, String label, StringBuilder report) throws Exception {
        Set<String> truth = new LinkedHashSet<>();
        try (var in = RealRepositoryScannerBenchmarkTest.class.getResourceAsStream(resource)) {
            if (in != null) {
                for (String line : new String(in.readAllBytes(), StandardCharsets.UTF_8).split("\\R")) {
                    String t = line.trim().toLowerCase(Locale.ROOT);
                    if (!t.isEmpty()) truth.add(t);
                }
            }
        }
        PreflightCheckResponseDTO dto = PreflightCheckResponseDTO.builder().build();
        new ComposePreflightValidator().inspectSnapshotSource(repo, dto);
        Set<String> found = new LinkedHashSet<>();
        Map<String, String> sourceByRoute = new LinkedHashMap<>();
        for (DetectedEndpointDTO ep : dto.getDetectedEndpoints()) {
            String path = ep.getPath() == null ? "" : ep.getPath().split("\\?", 2)[0];
            String route = (ep.getMethod() + " " + path).toLowerCase(Locale.ROOT);
            found.add(route);
            sourceByRoute.putIfAbsent(route, ep.getSource());
        }
        int tp = (int) truth.stream().filter(found::contains).count();
        int fp = (int) found.stream().filter(x -> !truth.contains(x)).count();
        double precision = found.isEmpty() ? 1.0 : tp / (double) found.size();
        double recall = truth.isEmpty() ? 1.0 : tp / (double) truth.size();
        report.append(String.format(Locale.ROOT,
                "repo=%s manifestRoutes=%d scannerRoutes=%d tp=%d fp=%d precision=%.3f recall=%.3f%n",
                label, truth.size(), found.size(), tp, fp, precision, recall));
        Set<String> scannerOnly = new LinkedHashSet<>(found);
        scannerOnly.removeAll(truth);
        if (!scannerOnly.isEmpty()) {
            report.append("  scannerOnly=");
            for (String route : scannerOnly) report.append(route).append(" [").append(sourceByRoute.get(route)).append("] ");
            report.append("\n");
        }
        Set<String> manifestOnly = new LinkedHashSet<>(truth);
        manifestOnly.removeAll(found);
        if (!manifestOnly.isEmpty()) report.append("  manifestOnly=").append(manifestOnly).append("\n");
        return new int[]{tp, fp, truth.size(), found.size()};
    }

}
