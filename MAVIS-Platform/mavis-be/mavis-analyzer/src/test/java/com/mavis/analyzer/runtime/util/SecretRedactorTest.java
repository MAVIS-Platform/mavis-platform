package com.mavis.analyzer.runtime.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class SecretRedactorTest {

    @Test
    @org.junit.jupiter.api.DisplayName("UT-MT-12 [UTCID01_N & UTCID08_A]: Redacts all provider tokens, JWTs, PEM keys, DB passwords and handles combined secrets safely")
    void redactsAllProviderTokensJwtKeysCredentialsAndPreservesPlaceholders() {
        String raw = String.join("\n",
                "openai=sk-proj-abc1234567890abcdef1234",
                "gemini=AIzaSyD98765432109876543210abcd",
                "github=ghp_1234567890abcdefghijklmnop",
                "aws=AKIAIOSFODNN7EXAMPLE",
                "jwt=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
                "Authorization: Bearer super_secret_bearer_token",
                "jdbc:postgresql://admin:dbSecret99@localhost:5432/mavis",
                "api_key: \"inlineSecretValue\"",
                "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEtest\n-----END RSA PRIVATE KEY-----",
                "Authorization: Bearer {{AUTH_TOKEN}}");

        String redacted = SecretRedactor.redactString(raw);

        assertThat(redacted).doesNotContain("sk-proj-abc1234567890abcdef1234");
        assertThat(redacted).doesNotContain("AIzaSyD98765432109876543210abcd");
        assertThat(redacted).doesNotContain("ghp_1234567890abcdefghijklmnop");
        assertThat(redacted).doesNotContain("AKIAIOSFODNN7EXAMPLE");
        assertThat(redacted).doesNotContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
        assertThat(redacted).doesNotContain("super_secret_bearer_token");
        assertThat(redacted).doesNotContain("dbSecret99");
        assertThat(redacted).doesNotContain("inlineSecretValue");
        assertThat(redacted).doesNotContain("MIIEowIBAAKCAQEtest");
        assertThat(redacted).contains("[REDACTED]");
    }

    @Test
    @org.junit.jupiter.api.DisplayName("UT-MT-12 [UTCID03_N]: leavesSafeCodeExcerptsAndTemplateVariablesUntouched")
    void leavesSafeCodeExcerptsAndTemplateVariablesUntouched() {
        String safe = "return orderRepository.findById(orderId); String placeholder = \"{{AUTH_TOKEN}}\";";
        assertThat(SecretRedactor.redactString(safe)).isEqualTo(safe);
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "UT-MT-12 [{0}]")
    @org.junit.jupiter.params.provider.CsvSource(nullValues = "NULL", value = {
            "UTCID06_B_NullString, NULL, NULL",
            "UTCID06b_B_EmptyString, '', ''",
            "UTCID05_B_ShortSk15Untouched, 'sk-123456789012345', 'sk-123456789012345'",
            "UTCID05b_B_ShortAkia15Untouched, 'AKIA123456789012345', 'AKIA123456789012345'"
    })
    @org.junit.jupiter.api.DisplayName("UT-MT-12 [UTCID05_B & UTCID06_B]: redactString handles null/empty and preserves below-threshold prefixes")
    void utMt12_redactStringBoundaries(String caseId, String input, String expected) {
        assertThat(SecretRedactor.redactString(input)).isEqualTo(expected);
    }

    @Test
    @org.junit.jupiter.api.DisplayName("UT-MT-12 [UTCID04_B]: Query param redaction preserves trailing params and Bearer placeholder stays intact")
    void utMt12_queryParamAndBearerPlaceholder() {
        String url = "https://api.example.com/hook?token=secretToken99&keep=1";
        String redactedUrl = SecretRedactor.redactString(url);
        assertThat(redactedUrl).doesNotContain("secretToken99").contains("keep=1");
        assertThat(SecretRedactor.redactString("Authorization: Bearer {{AUTH_TOKEN}}"))
                .isEqualTo("Authorization: Bearer {{AUTH_TOKEN}}");
    }

    @Test
    @org.junit.jupiter.api.DisplayName("UT-MT-12 [UTCID02_N & UTCID07_B]: redactJson redacts nested sensitive keys, preserves template headers/extract, leaves input immutable, handles null/empty JsonNode")
    void utMt12_redactJsonNormalBoundaryAndImmutability() throws Exception {
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        assertThat(SecretRedactor.redactJson(null)).isNull();
        assertThat(SecretRedactor.redactJson(mapper.nullNode()).isNull()).isTrue();
        assertThat(SecretRedactor.redactJson(mapper.createObjectNode())).isEmpty();
        assertThat(SecretRedactor.redactJson(mapper.createArrayNode())).isEmpty();

        var input = mapper.readTree("""
                {
                  "db": { "password": "pgSecret123", "host": "aiven.cloud" },
                  "tokens": ["ghp_1234567890abcdefghijklmnop", "safe-item"],
                  "api_key": "rawApiKeyVal",
                  "headers": {
                    "Authorization": "Bearer real_secret_jwt_val",
                    "X-Template": "Bearer {{AUTH_TOKEN}}",
                    "Accept": "application/json"
                  },
                  "extract": { "token": "$.accessToken" },
                  "retries": 3
                }
                """);

        var redacted = SecretRedactor.redactJson(input);
        assertThat(redacted.path("db").path("password").asText()).isEqualTo("[REDACTED]");
        assertThat(redacted.path("db").path("host").asText()).isEqualTo("aiven.cloud");
        assertThat(redacted.path("api_key").asText()).isEqualTo("[REDACTED]");
        assertThat(redacted.path("tokens").get(0).asText()).isEqualTo("[REDACTED]");
        assertThat(redacted.path("tokens").get(1).asText()).isEqualTo("safe-item");
        assertThat(redacted.path("headers").path("Authorization").asText()).isEqualTo("[REDACTED]");
        assertThat(redacted.path("headers").path("X-Template").asText()).isEqualTo("Bearer {{AUTH_TOKEN}}");
        assertThat(redacted.path("extract").path("token").asText()).isEqualTo("$.accessToken");
        assertThat(redacted.path("retries").asInt()).isEqualTo(3);
        // Input JsonNode must remain immutable
        assertThat(input.path("db").path("password").asText()).isEqualTo("pgSecret123");
    }
}
