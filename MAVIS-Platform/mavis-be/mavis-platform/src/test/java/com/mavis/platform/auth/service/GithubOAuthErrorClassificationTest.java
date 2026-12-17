package com.mavis.platform.auth.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.mavis.common.exception.AuthErrorCode;
import com.mavis.common.exception.AuthException;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

import java.io.IOException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

class GithubOAuthErrorClassificationTest {

    @SuppressWarnings("unchecked")
    @Test
    void github429And5xxAndIoErrorsMapToRateLimitOrProviderUnavailable() throws Exception {
        HttpClient http = Mockito.mock(HttpClient.class);
        HttpResponse<String> resp429 = Mockito.mock(HttpResponse.class);
        when(resp429.statusCode()).thenReturn(429);
        when(http.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(resp429);

        GithubOAuthClient client = new GithubOAuthClient(
                http,
                new ObjectMapper(),
                "cid",
                "csec",
                "https://github.com/login/oauth/access_token",
                "https://api.github.com");
        var ex429 = assertThrows(AuthException.class, () -> client.exchangeCodeForProfile("code", null));
        assertEquals(AuthErrorCode.AUTH_RATE_LIMIT, ex429.getAuthErrorCode());

        HttpResponse<String> resp503 = Mockito.mock(HttpResponse.class);
        when(resp503.statusCode()).thenReturn(503);
        when(http.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(resp503);
        var ex503 = assertThrows(AuthException.class, () -> client.exchangeCodeForProfile("code", null));
        assertEquals(AuthErrorCode.AUTH_OAUTH_PROVIDER_UNAVAILABLE, ex503.getAuthErrorCode());

        when(http.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class)))
                .thenThrow(new IOException("Connection reset"));
        var exIo = assertThrows(AuthException.class, () -> client.exchangeCodeForProfile("code", null));
        assertEquals(AuthErrorCode.AUTH_OAUTH_PROVIDER_UNAVAILABLE, exIo.getAuthErrorCode());
    }
}
