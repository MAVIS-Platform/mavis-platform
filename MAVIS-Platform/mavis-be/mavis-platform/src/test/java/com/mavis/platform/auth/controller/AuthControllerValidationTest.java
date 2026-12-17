package com.mavis.platform.auth.controller;

import com.mavis.common.exception.GlobalExceptionHandler;
import com.mavis.platform.auth.service.AuthService;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AuthControllerValidationTest {

    @Test
    void loginBlankPasswordReturnsAuthInputInvalidWithFieldErrorNotPasswordPolicy() throws Exception {
        AuthService authService = mock(AuthService.class);
        var mvc = MockMvcBuilders.standaloneSetup(new AuthController(authService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        mvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"sv@fpt.edu.vn\",\"password\":\"\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errorCode").value("AUTH_INPUT_INVALID"))
                .andExpect(jsonPath("$.fieldErrors.password").exists());
    }
}
