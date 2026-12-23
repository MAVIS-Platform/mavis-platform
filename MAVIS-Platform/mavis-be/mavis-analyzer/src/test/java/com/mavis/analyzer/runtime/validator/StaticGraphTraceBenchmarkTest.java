package com.mavis.analyzer.runtime.validator;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Optional static-graph-versus-real-trace benchmark using the recorded production Studio trace for
 * HyperMesh Enterprise (10 services, artifact state-before-capture.json). Run with:
 *   -Dmavis.audit.hypermeshRepo=C:/path/to/mavis-hypermesh-enterprise
 *
 * It separates two static layers:
 *  - declared config/dependency edges (Compose service URLs + MeshRuntime.DownstreamCall declarations);
 *  - HTTP-call-proof-like edges (GraphBuilder maps gateway env targets to GATEWAY_ROUTE, while other env URLs become
 *    CONFIGURED_ENDPOINT and custom MeshRuntime.DownstreamCall calls are not recognized as Feign/RestTemplate).
 */
class StaticGraphTraceBenchmarkTest {

    @Test
    void comparesSourceDeclaredStaticDependenciesWithRecordedProductionTrace() throws Exception {
        String raw = System.getProperty("mavis.audit.hypermeshRepo", "");
        Assumptions.assumeTrue(!raw.isBlank() && Files.isDirectory(Paths.get(raw)), "Set -Dmavis.audit.hypermeshRepo to run trace benchmark");
        Path repo = Paths.get(raw);
        java.util.List<JsonNode> snapshots = new java.util.ArrayList<>();
        try (var in = StaticGraphTraceBenchmarkTest.class.getResourceAsStream("/audit/hypermesh-observed-trace-pairs.json")) {
            if (in != null) {
                JsonNode root = new ObjectMapper().readTree(new String(in.readAllBytes(), StandardCharsets.UTF_8));
                root.path("snapshots").forEach(snapshots::add);
            }
        }
        if (snapshots.isEmpty()) {
            snapshots.add(new ObjectMapper().createObjectNode().put("id", "final-snapshot").put("phase", "final-snapshot")
                    .set("observedPairs", new ObjectMapper().valueToTree(java.util.List.of(
                            "api-gateway->auth-service", "api-gateway->cart-service", "api-gateway->catalog-service", "api-gateway->order-service",
                            "cart-service->inventory-service", "cart-service->pricing-service", "catalog-service->inventory-service", "catalog-service->pricing-service",
                            "order-service->auth-service", "order-service->inventory-service", "order-service->notification-worker", "order-service->payment-service", "order-service->pricing-service"))));
        }
        Set<String> allDeclared = new LinkedHashSet<>();
        Set<String> gatewayRouteLike = new LinkedHashSet<>();
        Set<String> meshRuntimeDeclared = new LinkedHashSet<>();

        Pattern downstream = Pattern.compile("DownstreamCall\\s*\\([^,]+,\\s*\"https?://([a-zA-Z0-9_-]+)(?::\\d+)?\",\\s*\"([^\"]*)\"");
        try (Stream<Path> stream = Files.walk(repo, 16)) {
            for (Path file : stream.filter(Files::isRegularFile).filter(p -> p.toString().endsWith(".java")).toList()) {
                String rel = repo.relativize(file).toString().replace('\\', '/');
                if (rel.contains("/src/test/") || rel.contains("/target/")) continue;
                String source = rel.split("/")[0];
                Matcher m = downstream.matcher(Files.readString(file));
                while (m.find()) {
                    String edge = source + "->" + m.group(1);
                    meshRuntimeDeclared.add(edge);
                    allDeclared.add(edge);
                }
            }
        }
        Path compose = repo.resolve("docker-compose.yml");
        if (Files.isRegularFile(compose)) {
            String yaml = Files.readString(compose).replace("\r\n", "\n");
            Pattern envUrl = Pattern.compile("^\\s*([A-Z][A-Z0-9_]*):\\s*\"https?://([a-zA-Z0-9_-]+)(?::\\d+)?", Pattern.MULTILINE);
            // Parse service blocks by 2-space indentation under the top-level services: mapping.
            String[] blocks = yaml.split("\\n  (?=[a-z0-9-]+:\\n)");
            for (String block : blocks) {
                Matcher name = Pattern.compile("^\\s*([a-z0-9-]+):\\n").matcher(block);
                if (!name.find()) continue;
                String source = name.group(1);
                Matcher env = envUrl.matcher(block);
                while (env.find()) {
                    String target = env.group(2).toLowerCase(Locale.ROOT);
                    if (target.equals(source)) continue;
                    String edge = source + "->" + target;
                    allDeclared.add(edge);
                    if (source.contains("gateway")) gatewayRouteLike.add(edge);
                }
            }
        }

        Set<String> unionObserved = new LinkedHashSet<>();
        int totalObservations = 0, totalTp = 0, totalGatewayTp = 0;
        StringBuilder report = new StringBuilder("\nSTATIC-GRAPH-VS-TRACE-BENCHMARK (production HyperMesh trace snapshots)\n");
        report.append(String.format(Locale.ROOT,
                "declaredStaticDependencies=%d meshRuntimeDeclarations=%d gatewayHttpProofLike=%d snapshots=%d%n",
                allDeclared.size(), meshRuntimeDeclared.size(), gatewayRouteLike.size(), snapshots.size()));
        for (JsonNode snap : snapshots) {
            Set<String> observed = new LinkedHashSet<>();
            snap.path("observedPairs").forEach(n -> observed.add(n.asText()));
            unionObserved.addAll(observed);
            int snapTp = (int) observed.stream().filter(allDeclared::contains).count();
            int snapGatewayTp = (int) observed.stream().filter(gatewayRouteLike::contains).count();
            totalObservations += observed.size();
            totalTp += snapTp;
            totalGatewayTp += snapGatewayTp;
            report.append(String.format(Locale.ROOT,
                    "snapshot=%s phase=%s observedPairs=%d declaredRecall=%.3f traceCoverageOfDeclared=%.3f gatewayLayerRecall=%.3f%n",
                    snap.path("id").asText(), snap.path("phase").asText(), observed.size(),
                    snapTp / (double) observed.size(), snapTp / (double) allDeclared.size(), snapGatewayTp / (double) observed.size()));
            assertThat(observed).as("snapshot " + snap.path("id").asText() + " must be covered by declared static deps").allMatch(allDeclared::contains);
        }
        Set<String> unobservedDeclared = new LinkedHashSet<>(allDeclared);
        unobservedDeclared.removeAll(unionObserved);
        int unionTp = (int) unionObserved.stream().filter(allDeclared::contains).count();
        int unionGatewayTp = (int) unionObserved.stream().filter(gatewayRouteLike::contains).count();
        double declaredRecall = unionTp / (double) unionObserved.size();
        double traceCoverageOfDeclared = unionTp / (double) allDeclared.size();
        double aggregateObservationRecall = totalTp / (double) totalObservations;
        double gatewayRecall = unionGatewayTp / (double) unionObserved.size();
        report.append(String.format(Locale.ROOT,
                "uniqueObservedPairs=%d pairObservations=%d declaredRecallUnique=%.3f declaredRecallObservations=%.3f traceCoverageOfDeclared=%.3f%n",
                unionObserved.size(), totalObservations, declaredRecall, aggregateObservationRecall, traceCoverageOfDeclared));
        report.append(String.format(Locale.ROOT,
                "unobservedDeclared=%s%ngatewayHttpRouteLayerOnly: recallUnique=%.3f tp=%d of %d unique pairs%n",
                unobservedDeclared, gatewayRecall, unionGatewayTp, unionObserved.size()));
        System.out.print(report);

        assertThat(allDeclared).as(report.toString()).containsAll(unionObserved);
        assertThat(unionObserved).as(report.toString()).hasSize(13);
        assertThat(snapshots).as(report.toString()).hasSize(3);
        assertThat(totalObservations).as(report.toString()).isEqualTo(36);
        assertThat(declaredRecall).as(report.toString()).isEqualTo(1.0);
        assertThat(aggregateObservationRecall).as(report.toString()).isEqualTo(1.0);
        assertThat(allDeclared.size()).isEqualTo(18);
        assertThat(unionGatewayTp).as(report.toString()).isEqualTo(4);
        assertThat(gatewayRecall).as(report.toString()).isEqualTo(4.0 / 13.0);
        assertThat(meshRuntimeDeclared).isNotEmpty();
    }

    /**
     * Second-repo trace expansion (spring-petclinic @ 3be767b4d6ebde5e331302c546d31a3e6884737c):
     * declared controller-&gt;repository edges hand-derived by reading the controller sources.
     * Ground truth (constructor-injected repository fields):
     *   OwnerController  -&gt; OwnerRepository    (owner/OwnerController.java:53,55)
     *   PetController    -&gt; OwnerRepository    (owner/PetController.java:53,57)
     *   PetController    -&gt; PetTypeRepository  (owner/PetController.java:55,57)
     *   VisitController  -&gt; OwnerRepository    (owner/VisitController.java:45,47)
     *   VetController    -&gt; VetRepository      (vet/VetController.java:39,41)
     * WelcomeController and CrashController declare no collaborator dependencies (negative controls).
     * Known gap not in the declared set: PetController constructs a PetValidator directly
     * (owner/PetController.java:96, @InitBinder), which is not a repository edge.
     * Guarded by the same -Dmavis.audit.javaRepo property; skipped for any other repo shape.
     */
    @Test
    void resolvesPetclinicDeclaredControllerRepositoryEdges() throws Exception {
        String raw = System.getProperty("mavis.audit.javaRepo", "");
        Assumptions.assumeTrue(!raw.isBlank() && Files.isDirectory(Paths.get(raw)), "Set -Dmavis.audit.javaRepo to run petclinic trace benchmark");
        Path repo = Paths.get(raw);
        Path controllerRoot = repo.resolve("src/main/java/org/springframework/samples/petclinic");
        Assumptions.assumeTrue(Files.isRegularFile(controllerRoot.resolve("owner/OwnerController.java")),
                "javaRepo does not look like spring-petclinic; skipping petclinic declared-edge benchmark");

        Set<String> expectedEdges = new LinkedHashSet<>(Set.of(
                "OwnerController->OwnerRepository",
                "PetController->OwnerRepository",
                "PetController->PetTypeRepository",
                "VisitController->OwnerRepository",
                "VetController->VetRepository"));

        // Repository interfaces actually declared in this repo (independent existence check).
        Set<String> declaredRepositoryTypes = new LinkedHashSet<>();
        Pattern iface = Pattern.compile("\\binterface\\s+([A-Za-z_$][\\w$]*Repository)\\b");
        try (Stream<Path> stream = Files.walk(controllerRoot, 8)) {
            for (Path f : stream.filter(Files::isRegularFile).filter(p -> p.toString().endsWith(".java")).toList()) {
                Matcher m = iface.matcher(Files.readString(f));
                while (m.find()) declaredRepositoryTypes.add(m.group(1));
            }
        }

        // Declared edges statically declared in controller sources: injected repository-typed fields.
        Set<String> declaredEdges = new LinkedHashSet<>();
        Pattern injectedField = Pattern.compile("(?:private|protected|public)\\s+(?:final\\s+)?([A-Za-z_$][\\w$]*Repository)\\s+[A-Za-z_$][\\w$]*\\s*;");
        try (Stream<Path> stream = Files.walk(controllerRoot, 8)) {
            for (Path f : stream.filter(Files::isRegularFile).filter(p -> p.getFileName().toString().endsWith("Controller.java")).toList()) {
                String controller = f.getFileName().toString().replace(".java", "");
                Matcher m = injectedField.matcher(Files.readString(f));
                while (m.find()) declaredEdges.add(controller + "->" + m.group(1));
            }
        }

        int tp = (int) expectedEdges.stream().filter(declaredEdges::contains).count();
        double resolvedRecall = tp / (double) expectedEdges.size();
        StringBuilder report = new StringBuilder("\nPETCLINIC-DECLARED-EDGES-BENCHMARK\n");
        report.append(String.format(Locale.ROOT,
                "expectedEdges=%d declaredEdges=%d tp=%d resolvedRecall=%.3f declaredRepositoryTypes=%s%n",
                expectedEdges.size(), declaredEdges.size(), tp, resolvedRecall, declaredRepositoryTypes));
        Set<String> missed = new LinkedHashSet<>(expectedEdges);
        missed.removeAll(declaredEdges);
        report.append("  missed=").append(missed).append("\n");
        Set<String> extra = new LinkedHashSet<>(declaredEdges);
        extra.removeAll(expectedEdges);
        report.append("  extra=").append(extra).append("\n");
        System.out.print(report);

        assertThat(declaredRepositoryTypes).as(report.toString())
                .contains("OwnerRepository", "PetTypeRepository", "VetRepository");
        assertThat(declaredEdges).as(report.toString()).containsAll(expectedEdges);
        assertThat(extra).as(report.toString()).isEmpty();
        assertThat(expectedEdges).as(report.toString()).hasSize(5);
        assertThat(resolvedRecall).as(report.toString()).isGreaterThanOrEqualTo(1.0);
    }
}
