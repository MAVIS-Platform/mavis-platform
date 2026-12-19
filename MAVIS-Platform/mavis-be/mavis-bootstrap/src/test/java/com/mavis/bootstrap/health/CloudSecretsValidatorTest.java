package com.mavis.bootstrap.health;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class CloudSecretsValidatorTest {

    @Test
    void acceptsStrongJwtAndEnvironmentKeys() {
        assertDoesNotThrow(() -> CloudSecretsValidator.validateSecrets(
                "0123456789abcdef0123456789abcdef0123456789abcdef",
                "base64-runtime-env-key-value"));
    }

    @Test
    void rejectsMissingDefaultOrWeakSecrets() {
        assertThrows(IllegalStateException.class, () -> CloudSecretsValidator.validateSecrets("", "key"));
        assertThrows(IllegalStateException.class, () -> CloudSecretsValidator.validateSecrets(
                "dev-only-change-me-at-least-64-bytes-long-local-development-secret-key", "key"));
        assertThrows(IllegalStateException.class, () -> CloudSecretsValidator.validateSecrets("short", "key"));
        assertThrows(IllegalStateException.class, () -> CloudSecretsValidator.validateSecrets(
                "0123456789abcdef0123456789abcdef0123456789abcdef", ""));
    }
}
