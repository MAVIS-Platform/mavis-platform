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
        Set<String> observedTracePairs = new LinkedHashSet<>();
        try (var in = StaticGraphTraceBenchmarkTest.class.getResourceAsStream("/audit/hypermesh-observed-trace-pairs.json")) {
            if (in != null) {
                JsonNode pairs = new ObjectMapper().readTree(new String(in.readAllBytes(), StandardCharsets.UTF_8)).path("observedPairs");
                pairs.forEach(node -> observedTracePairs.add(node.asText()));
            }
        }
        if (observedTracePairs.isEmpty()) observedTracePairs.addAll(Set.of(
                "api-gateway->auth-service", "api-gateway->cart-service", "api-gateway->catalog-service", "api-gateway->order-service",
                "cart-service->inventory-service", "cart-service->pricing-service", "catalog-service->inventory-service", "catalog-service->pricing-service",
                "order-service->auth-service", "order-service->inventory-service", "order-service->notification-worker", "order-service->payment-service", "order-service->pricing-service"));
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

        int tpAll = (int) observedTracePairs.stream().filter(allDeclared::contains).count();
        int tpGateway = (int) observedTracePairs.stream().filter(gatewayRouteLike::contains).count();
        Set<String> unobservedDeclared = new LinkedHashSet<>(allDeclared);
        unobservedDeclared.removeAll(observedTracePairs);
        double declaredRecall = tpAll / (double) observedTracePairs.size();
        double declaredPrecisionAgainstTrace = allDeclared.isEmpty() ? 1.0 : tpAll / (double) allDeclared.size();
        double gatewayHttpProofRecall = tpGateway / (double) observedTracePairs.size();
        StringBuilder report = new StringBuilder("\nSTATIC-GRAPH-VS-TRACE-BENCHMARK (production HyperMesh trace)\n");
        report.append(String.format(Locale.ROOT,
                "observedTracePairs=%d declaredStaticDependencies=%d meshRuntimeDeclarations=%d gatewayRouteLikeHttpProofs=%d%n",
                observedTracePairs.size(), allDeclared.size(), meshRuntimeDeclared.size(), gatewayRouteLike.size()));
        report.append(String.format(Locale.ROOT,
                "declaredAll: recallOfObserved=%.3f traceCoverageOfDeclared=%.3f tp=%d unobservedDeclared=%s%n",
                declaredRecall, declaredPrecisionAgainstTrace, tpAll, unobservedDeclared));
        report.append(String.format(Locale.ROOT,
                "gatewayHttpRouteLayerOnly: recallOfObserved=%.3f tp=%d (remaining %d pairs are env CONFIGURED_ENDPOINT/custom runtime calls, not HTTP proof)%n",
                gatewayHttpProofRecall, tpGateway, observedTracePairs.size() - tpGateway));
        System.out.print(report);

        assertThat(allDeclared).as(report.toString()).containsAll(observedTracePairs);
        assertThat(declaredRecall).as(report.toString()).isEqualTo(1.0);
        assertThat(allDeclared.size()).isEqualTo(18);
        assertThat(tpGateway).as(report.toString()).isEqualTo(4);
        assertThat(gatewayHttpProofRecall).as(report.toString()).isEqualTo(4.0 / 13.0);
        assertThat(meshRuntimeDeclared).isNotEmpty();
    }
}
