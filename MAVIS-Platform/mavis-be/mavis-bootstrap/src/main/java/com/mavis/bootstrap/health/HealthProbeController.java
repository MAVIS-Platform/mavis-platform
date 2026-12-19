package com.mavis.bootstrap.health;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * Lightweight public liveness probe used by Docker healthcheck and deployment rollouts.
 * Exposes zero internal details, versions, or dependencies.
 */
@RestController
@RequestMapping("/api/v1/health")
public class HealthProbeController {

    private static final Map<String, String> UP = Map.of("status", "UP");

    @GetMapping("/live")
    public ResponseEntity<Map<String, String>> live() {
        return ResponseEntity.ok(UP);
    }
}
