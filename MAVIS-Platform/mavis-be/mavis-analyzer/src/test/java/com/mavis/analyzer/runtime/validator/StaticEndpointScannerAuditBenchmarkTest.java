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
 * Ground-truth audit of the endpoint scanner on three repository shapes.
 * Direct literal routes plus resolvable composed/inherited/constant/C# conventional routes are expected.
 * Only runtime-dynamic routes that cannot be resolved statically remain documented recall gaps; unknown
 * expressions must never be guessed as fabricated paths.
 */
class StaticEndpointScannerAuditBenchmarkTest {

    @Test
    void measuresPrecisionAndRecallAcrossSpringCSharpAndNest(@TempDir Path root) throws Exception {
        write(root, "order-service/src/main/java/shop/OrderController.java", """
                package shop;
                import org.springframework.web.bind.annotation.*;
                @RestController
                @RequestMapping("/api/orders")
                public class OrderController implements OrderApi {
                    @GetMapping("/{id}") public String get(@PathVariable String id) { return "ok"; }
                    @PostMapping("/checkout") public String checkout() { return "ok"; }
                    @RequestMapping(value="/legacy", method=RequestMethod.PUT) public String legacy() { return "ok"; }
                    @GetMapping(path="/search") public String search() { return "ok"; }
                    @GetMapping("/v{version}/items") public String versioned() { return "ok"; }
                    @MyGet("/composed") public String composed() { return "ok"; }
                    @MyPost("/custom-post") public String customPost() { return "ok"; }
                    @Override public String inherited() { return "ok"; }
                    @GetMapping("/const" + BasePaths.DYNAMIC) public String dynamic() { return "ok"; }
                    @GetMapping(value={"/multi-a", "/multi-b"}) public String multi() { return "ok"; }
                    @GetMapping(UnknownPaths.BASE + "/ghost") public String ghost() { return "ok"; }
                }
                """);
        write(root, "order-service/src/main/java/shop/BasePaths.java", """
                package shop;
                public final class BasePaths { public static final String DYNAMIC = "/dynamic"; }
                """);
        write(root, "order-service/src/main/java/shop/MyGet.java", """
                package shop;
                @Target(ElementType.METHOD) @Retention(RetentionPolicy.RUNTIME) @GetMapping
                public @interface MyGet { String value() default ""; }
                """);
        write(root, "order-service/src/main/java/shop/MyPost.java", """
                package shop;
                @Target(ElementType.METHOD) @Retention(RetentionPolicy.RUNTIME) @PostMapping
                public @interface MyPost { String value() default ""; }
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
                    private const string ReportPrefix = "/rep";
                    private const string ReportSuffix = "ort";
                    [HttpGet] public IActionResult List() => Ok();
                    [HttpGet("{id}")] public IActionResult ById(string id) => Ok();
                    [HttpPost("reserve")] public IActionResult Reserve() => Ok();
                    [HttpGet(ReportPrefix + ReportSuffix)] public IActionResult Report() => Ok();
                    public IActionResult GetLegacy() => Ok();
                }
                """);
        write(root, "inventory-service/Controllers/LegacyController.cs", """
                using Microsoft.AspNetCore.Mvc;
                namespace Shop.Inventory;
                public class LegacyController : ControllerBase {
                    public IActionResult GetLegacy() => Ok();
                    public IActionResult Index() => Ok();
                }
                """);
        write(root, "inventory-service/Program.cs", """
                var builder = WebApplication.CreateBuilder(args);
                var app = builder.Build();
                app.MapControllerRoute(name: "default", pattern: "{controller=Home}/{action=Index}/{id?}");
                app.Run();
                """);
        write(root, "checkout-service/.env", "ENV_STATUS_PATH=from-env\n");
        write(root, "checkout-service/docker-compose.yml", """
                services:
                  checkout-service:
                    image: example/checkout
                    environment:
                      COMPOSE_ROUTE: "/compose-route"
                """);
        write(root, "checkout-service/src/controllers/checkout.controller.ts", """
                import { Controller, Get, Post } from '@nestjs/common';
                const FALLBACK_PATH = 'fallback';
                @Controller('checkout')
                export class CheckoutController {
                    @Get('status') status() { return {}; }
                    @Post('pay') pay() { return {}; }
                    @Get(process.env.ENV_STATUS_PATH ?? 'status') fromEnv() { return {}; }
                    @Get(process.env.MISSING_PATH ?? FALLBACK_PATH) fallback() { return {}; }
                    @Get(process.env.COMPOSE_ROUTE) fromCompose() { return {}; }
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
        Map<String, Set<String>> expected = new LinkedHashMap<>();
        expected.put("order-service", Set.of(
                "get /api/orders/{id}", "post /api/orders/checkout", "put /api/orders/legacy",
                "get /api/orders/search", "get /api/orders/v{version}/items",
                "get /api/orders/composed", "post /api/orders/custom-post", "get /api/orders/inherited",
                "get /api/orders/const/dynamic", "get /api/orders/multi-a", "get /api/orders/multi-b"));
        expected.put("inventory-service", Set.of(
                "get /api/inventory", "get /api/inventory/{id}", "post /api/inventory/reserve",
                "get /api/inventory/report", "get /legacy/getlegacy", "get /legacy/index"));
        expected.put("checkout-service", Set.of("get /checkout/status", "post /checkout/pay", "get /checkout/from-env", "get /checkout/fallback", "get /checkout/compose-route"));
        // Only runtime-dynamic route remains: Nest @Get(process.env.PATH) is unknowable without process env.
        Set<String> knownRecallGaps = Set.of("checkout-service get /checkout/dynamic");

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

        assertThat(fp).as("scanner must not emit fabricated/unmatched endpoints:\n" + report).isZero();
        assertThat(tp).as("scanner should resolve direct + composed + inherited + constant + conventional + env routes:\n" + report)
                .isEqualTo(22);
        assertThat(tp / (double) fullGroundTruth).as(report.toString()).isEqualTo(22.0 / 23.0);
        assertThat(actualByService.getOrDefault("order-service", Set.of()))
                .contains("get /api/orders/composed", "post /api/orders/custom-post", "get /api/orders/inherited",
                        "get /api/orders/const/dynamic", "get /api/orders/multi-a", "get /api/orders/multi-b")
                .doesNotContain("get /api/orders/ghost");
        assertThat(actualByService.getOrDefault("inventory-service", Set.of()))
                .contains("get /api/inventory/report", "get /legacy/getlegacy", "get /legacy/index")
                .doesNotContain("get /api/inventory/getlegacy");
        assertThat(actualByService.getOrDefault("checkout-service", Set.of()))
                .contains("get /checkout/from-env", "get /checkout/fallback", "get /checkout/compose-route")
                .doesNotContain("get /checkout/dynamic");
    }

    // Single-module repo with sources at the repository root (src/main/java/...) and no preset
    // services: Dockerfile discovery synthesizes a root "default-service" from pom.xml+src/, and an
    // unrelated nested Dockerfile (tooling dir) makes the pool size > 1. Root-level controller files
    // match no service-name segment and must still be attributed to the root service, not dropped.
    @Test
    void scansRootLevelSingleModuleControllersWithoutPresetServices(@TempDir Path root) throws Exception {
        write(root, "pom.xml", "<project></project>\n");
        write(root, "tooling/Dockerfile", "FROM scratch\n");
        write(root, "src/main/java/shop/RootController.java", """
                package shop;
                import org.springframework.stereotype.Controller;
                import org.springframework.web.bind.annotation.GetMapping;
                import org.springframework.web.bind.annotation.RequestMapping;
                @Controller
                @RequestMapping("/owners/{ownerId}")
                class RootController {
                    @GetMapping("/pets/new") public String create() { return "ok"; }
                    @GetMapping public String home() { return "ok"; }
                }
                """);
        PreflightCheckResponseDTO dto = PreflightCheckResponseDTO.builder().build();
        new ComposePreflightValidator().inspectSnapshotSource(root, dto);
        Set<String> found = new LinkedHashSet<>();
        for (DetectedEndpointDTO ep : dto.getDetectedEndpoints()) {
            found.add((ep.getMethod() + " " + ep.getPath()).toLowerCase(Locale.ROOT));
        }
        assertThat(found).contains("get /owners/{ownerid}/pets/new", "get /owners/{ownerid}");
    }

    private static void write(Path root, String relative, String content) throws Exception {
        Path file = root.resolve(relative);
        Files.createDirectories(file.getParent());
        Files.writeString(file, content);
    }
}
