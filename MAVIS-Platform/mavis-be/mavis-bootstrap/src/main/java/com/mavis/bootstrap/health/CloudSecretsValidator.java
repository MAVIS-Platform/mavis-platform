package com.mavis.bootstrap.health;

import jakarta.annotation.PostConstruct;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;

/**
 * Fail-closed startup guard for cloud/production deployments.
 * Ensures cryptographic secrets are explicitly supplied and strong before serving traffic.
 */
@Component
@Profile("cloud")
public class CloudSecretsValidator {

    private static final int MIN_JWT_SECRET_BYTES = 32;
    private static final String DEV_MARKER = "dev-only-change-me";

    @Value("${server.jwt.secret:}")
    private String jwtSecret;

    @Value("${mavis.runtime.environment-key:}")
    private String runtimeEnvironmentKey;

    @PostConstruct
    public void validate() {
        validateSecrets(jwtSecret, runtimeEnvironmentKey);
    }

    static void validateSecrets(String jwtSecret, String runtimeEnvironmentKey) {
        if (jwtSecret == null || jwtSecret.isBlank()
                || jwtSecret.contains(DEV_MARKER)
                || jwtSecret.getBytes(StandardCharsets.UTF_8).length < MIN_JWT_SECRET_BYTES) {
            throw new IllegalStateException(
                    "Cloud profile requires a non-default MAVIS_JWT_SECRET of at least 32 bytes.");
        }
        if (runtimeEnvironmentKey == null || runtimeEnvironmentKey.isBlank()) {
            throw new IllegalStateException(
                    "Cloud profile requires MAVIS_RUNTIME_ENVIRONMENT_KEY to be configured.");
        }
    }
}
