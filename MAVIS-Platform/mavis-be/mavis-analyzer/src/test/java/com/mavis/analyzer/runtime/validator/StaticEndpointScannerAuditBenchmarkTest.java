package com.mavis.analyzer.runtime.validator;

import com.mavis.analyzer.runtime.dto.PreflightCheckResponseDTO;
import com.mavis.analyzer.runtime.dto.PreflightCheckResponseDTO.DetectedEndpointDTO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ground-truth audit of the regex endpoint scanner on three small repository shapes.
 * Direct literal annotations are expected to be found; dynamic/composed/inherited/conventional
 * routes are deliberate recall gaps and must never be guessed as fabricated paths.
 */
class StaticEndpointScannerAuditBenchmarkTest {

    record Metric(String repo, int expected, int found, int truePositives, int falsePositives, double precision, double recall) {}

    @Test
    void measuresPrecisionAndRecallAndNeverFabricatesDynamicRoutes(@TempDir Path root) throws Exception {
        write(root, "order-service/src/main/java/shop/OrderController.java", """
                package shop;
                import org.springframework.web.bind.annotation.*;
                @RestController
                @RequestMapping("/api/orders")
                public class OrderController {
                    @GetMapping("/{id}") public String get(@PathVariable String id) { return "ok"; }
                    @PostMapping("/checkout") public String checkout() { return "ok"; }
                    @RequestMapping(value="/legacy", method=RequestMethod.PUT) public String legacy() { return "ok"; }
                    @GetMapping(path="/search") public String search() { return "ok"; }
                    @GetMapping("/v{version}/items") public String versioned() { return "ok"; }
                    @MyGet("/composed") public String composed() { return "ok"; }
                    @GetMapping(BasePaths.ORDERS + "/dynamic") public String dynamic() { return "ok"; }
                }
                """);
        write(root, "order-service/src/main/java/shop/MyGet.java", """
                package shop;
                @Target(ElementType.METHOD) @Retention(RetentionPolicy.RUNTIME) @GetMapping
                public @interface MyGet { String value() default ""; }
                """);
        write(root, "order-service/src/main/java/shop/OrderApi.java", """
                package shop;
                public interface OrderApi {
                    @GetMapping("/inherited") String inherited();
                }
                """);
        write(root, "inventory-service/Controllers/InventoryController.cs", """
                using Microsoft.AspNetCore.Mvc;
                namespace Shop.Inventory;
                [ApiController]
                [Route("api/[controller]")]
                public class InventoryController : ControllerBase {
                    [HttpGet] public IActionResult List() => Ok();
                    [HttpGet("{id}")] public IActionResult ById(string id) => Ok();
                    [HttpPost("reserve")] public IActionResult Reserve() => Ok();
                    [HttpGet("report" + Suffix)] public IActionResult Report() => Ok();
                    public IActionResult GetLegacy() => Ok();
                }
                """);
        write(root, "checkout-service/src/controllers/checkout.controller.ts", """
                import { Controller, Get, Post } from '@nestjs/common';
                @Controller('checkout')
                export class CheckoutController {
                    @Get('status') status() { return {}; }
                    @Post('pay') pay() { return {}; }
                    @Get(process.env.PATH) dynamic() { return {}; }
                }
                """);

        PreflightCheckResponseDTO dto = PreflightCheckResponseDTO.builder()
                .detectedServices(List.of("order-service", "inventory-service", "checkout-service"))
                .build();
        new ComposePreflightValidator().inspectSnapshotSource(root, dto);

        Map<String, Set<String>> actualByService = new LinkedHashMap<>();
        for (DetectedEndpointDTO ep : dto.getDetectedEndpoints()) {
            actualByService.computeIfAbsent(ep.getService(), k -> new LinkedHashSet<>())
                    .add((ep.getMethod() + " " + ep.getPath()).toLowerCase(Locale.ROOT));
        }
        // True positives: literal direct routes the scanner is designed to support.
        Map<String, Set<String>> expected = new LinkedHashMap<>();
        expected.put("order-service", Set.of(
                "get /api/orders/{id}", "post /api/orders/checkout", "put /api/orders/legacy",
                "get /api/orders/search", "get /api/orders/v{version}/items"));
        expected.put("inventory-service", Set.of(
                "get /api/inventory", "get /api/inventory/{id}", "post /api/inventory/reserve"));
        expected.put("checkout-service", Set.of("get /checkout/status", "post /checkout/pay"));
        // Documented recall gaps (composed annotation, inherited interface, dynamic expression, C# conventional/dynamic).
        Set<String> knownRecallGaps = Set.of(
                "order-service get /api/orders/composed",
                "order-service get /api/orders/inherited",
                "order-service get /api/orders/dynamic",
                "inventory-service get /api/inventory/GetLegacy",
                "inventory-service get /api/inventory/report",
                "checkout-service get /checkout/dynamic");

        int tp = 0, fp = 0, expectedTotal = 0;
        StringBuilder report = new StringBuilder("\nSTATIC-ENDPOINT-SCANNER-BENCHMARK\n");
        for (String repo : List.of("order-service", "inventory-service", "checkout-service")) {
            Set<String> found = actualByService.getOrDefault(repo, Set.of());
            Set<String> truth = expected.get(repo);
            int repoTp = (int) truth.stream().filter(found::contains).count();
            int repoFp = (int) found.stream().filter(route -> !truth.contains(route)).count();
            tp += repoTp;
            fp += repoFp;
            expectedTotal += truth.size();
            int foundCount = found.size();
            double precision = foundCount == 0 ? 1.0 : repoTp / (double) foundCount;
            double recall = truth.isEmpty() ? 1.0 : repoTp / (double) truth.size();
            report.append(String.format(Locale.ROOT,
                    "repo=%s expected=%d found=%d tp=%d fp=%d precision=%.3f recall=%.3f foundRoutes=%s%n",
                    repo, truth.size(), foundCount, repoTp, repoFp, precision, recall, found));
        }
        double precision = tp + fp == 0 ? 1.0 : tp / (double) (tp + fp);
        double supportedRecall = expectedTotal == 0 ? 1.0 : tp / (double) expectedTotal;
        int fullGroundTruth = expectedTotal + knownRecallGaps.size();
        double recallAll = fullGroundTruth == 0 ? 1.0 : tp / (double) fullGroundTruth;
        report.append(String.format(Locale.ROOT,
                "aggregate groundTruth=%d supportedTruth=%d tp=%d fp=%d precision=%.3f recallAll=%.3f recallSupported=%.3f knownRecallGaps=%d%n",
                fullGroundTruth, expectedTotal, tp, fp, precision, recallAll, supportedRecall, knownRecallGaps.size()));
        System.out.print(report);

        // Literal routes: high precision, never fabricate a path from dynamic/composed/non-controller annotations.
        assertThat(fp).as("scanner must not emit fabricated/unmatched endpoints:\n" + report).isZero();
        assertThat(tp).as("scanner should find direct literal controller routes across Spring, C#, NestJS:\n" + report)
                .isEqualTo(10);
        // Full-ground-truth recall includes the six documented unsupported patterns: 10/16 = 0.625.
        assertThat(tp / (double) (expectedTotal + knownRecallGaps.size())).as(report.toString()).isEqualTo(0.625);
        // Known limitations are measured, not hidden: first two frameworks' gaps must stay explicit.
        assertThat(actualByService.getOrDefault("order-service", Set.of()))
                .doesNotContain("get /api/orders/composed", "get /api/orders/inherited", "get /api/orders/dynamic");
        assertThat(actualByService.getOrDefault("inventory-service", Set.of()))
                .doesNotContain("get /api/inventory/getlegacy", "get /api/inventory/report");
        assertThat(actualByService.getOrDefault("checkout-service", Set.of()))
                .doesNotContain("get /checkout/dynamic");
    }

    private static void write(Path root, String relative, String content) throws Exception {
        Path file = root.resolve(relative);
        Files.createDirectories(file.getParent());
        Files.writeString(file, content);
    }
}
