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
}
