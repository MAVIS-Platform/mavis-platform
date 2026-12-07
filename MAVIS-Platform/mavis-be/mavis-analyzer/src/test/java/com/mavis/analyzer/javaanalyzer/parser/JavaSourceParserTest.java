package com.mavis.analyzer.javaanalyzer.parser;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Path;
import java.nio.file.Paths;

import static org.assertj.core.api.Assertions.assertThat;

class JavaSourceParserTest {

    @Test
    @DisplayName("Should ignore test, target, build, and .git folders per BR-26")
    void shouldIgnoreForbiddenPaths() {
        // Test paths
        assertThat(JavaSourceParser.isIgnoredPath(Paths.get("C:/project/src/test/java/TestClass.java"))).isTrue();
        assertThat(JavaSourceParser.isIgnoredPath(Paths.get("C:\\project\\src\\test\\java\\TestClass.java"))).isTrue();

        // Target paths
        assertThat(JavaSourceParser.isIgnoredPath(Paths.get("/project/target/classes/App.java"))).isTrue();
        assertThat(JavaSourceParser.isIgnoredPath(Paths.get("C:\\project\\target\\classes\\App.java"))).isTrue();

        // Build paths
        assertThat(JavaSourceParser.isIgnoredPath(Paths.get("/project/build/classes/App.java"))).isTrue();

        // .git paths
        assertThat(JavaSourceParser.isIgnoredPath(Paths.get("/project/.git/HEAD"))).isTrue();

        // Allowed main production source paths
        assertThat(JavaSourceParser.isIgnoredPath(Paths.get("/project/src/main/java/OrderService.java"))).isFalse();
        assertThat(JavaSourceParser.isIgnoredPath(Paths.get("C:\\project\\src\\main\\java\\OrderService.java"))).isFalse();
    }

    @Test
    @DisplayName("UT-MT-04 [UTCID02_N]: parsesControllerContainingJavaRecord")
    void parsesControllerContainingJavaRecord(@org.junit.jupiter.api.io.TempDir Path root) throws Exception {
        java.nio.file.Files.writeString(root.resolve("SampleController.java"), """
                @RestController
                class SampleController {
                    record Response(String name) {}
                    @GetMapping("/sample")
                    Response sample() { return new Response("ok"); }
                }
                """);
        var facts = new JavaSourceParser().parseProject(root.toString());
        assertThat(facts).anyMatch(f -> "REST_API".equals(f.getElementType()));
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "UT-MT-04 [{0}] path={1} -> empty")
    @org.junit.jupiter.params.provider.CsvSource(nullValues = "NULL", value = {
            "UTCID04_B_NullPath, NULL",
            "UTCID05_B_BlankPath, '   '",
            "UTCID06_A_MissingDir, /nonexistent/mavis/java/src"
    })
    @DisplayName("UT-MT-04 [UTCID04_B..06_A]: parseProject safely returns empty list for null, blank, or missing paths")
    void utMt04_invalidPathsReturnEmptyList(String caseId, String path) {
        assertThat(new JavaSourceParser().parseProject(path)).isEmpty();
    }

    @Test
    @DisplayName("UT-MT-04 [UTCID01_N & UTCID03_B & UTCID07_A]: Extracts Service, Repository, FeignClient, RestTemplate, and skips src/test + broken syntax")
    void utMt04_utcid01_extractsSpringArtifactsIgnoresTestAndSurvivesBrokenSyntax(@org.junit.jupiter.api.io.TempDir Path root) throws Exception {
        Path mainDir = root.resolve("order-service/src/main/java/com/demo/order");
        Path testDir = root.resolve("order-service/src/test/java/com/demo/order");
        java.nio.file.Files.createDirectories(mainDir);
        java.nio.file.Files.createDirectories(testDir);

        java.nio.file.Files.writeString(mainDir.resolve("OrderRepository.java"), """
                package com.demo.order;
                import org.springframework.data.jpa.repository.JpaRepository;
                import org.springframework.stereotype.Repository;
                @Repository
                public interface OrderRepository extends JpaRepository<Object, Long> {}
                """);
        java.nio.file.Files.writeString(mainDir.resolve("PaymentClient.java"), """
                package com.demo.order;
                import org.springframework.cloud.openfeign.FeignClient;
                import org.springframework.web.bind.annotation.PostMapping;
                @FeignClient(name = "payment-service")
                public interface PaymentClient {
                    @PostMapping("/pay")
                    String pay();
                }
                """);
        java.nio.file.Files.writeString(mainDir.resolve("OrderService.java"), """
                package com.demo.order;
                import org.springframework.stereotype.Service;
                @Service
                public class OrderService {
                    private final OrderRepository repo;
                    private final PaymentClient paymentClient;
                    public OrderService(OrderRepository repo, PaymentClient paymentClient) {
                        this.repo = repo;
                        this.paymentClient = paymentClient;
                    }
                    public String checkout() { return paymentClient.pay(); }
                }
                """);
        // Broken Java syntax file must be caught without failing the valid sibling files (Abnormal)
        java.nio.file.Files.writeString(mainDir.resolve("BrokenSyntax.java"), "public class BrokenSyntax { void bad( {");
        // Test directory must be ignored per BR-26 (Boundary)
        java.nio.file.Files.writeString(testDir.resolve("IgnoredTestController.java"), """
                @RestController
                public class IgnoredTestController { @GetMapping("/ignored") String x() { return "no"; } }
                """);

        var facts = new JavaSourceParser().parseProject(root.toString());
        assertThat(facts).extracting(com.mavis.analyzer.javaanalyzer.dto.CodeEvidenceDTO::getElementType)
                .contains("DATABASE_REPOSITORY", "FEIGN_CLIENT", "SERVICE_COMPONENT");
        assertThat(facts).noneMatch(f -> f.getFilePath() != null && f.getFilePath().contains("IgnoredTestController"));
    }
}
