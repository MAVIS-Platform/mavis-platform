package com.mavis.analyzer.runtime.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.mavis.analyzer.runtime.service.RuntimeStudioService;
import com.mavis.common.dto.ApiResponse;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/analyzer/runtime/sessions/{sessionId}/studio")
public class RuntimeStudioController {
    private final RuntimeStudioService studio;
    @GetMapping(value = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public ResponseEntity<SseEmitter> stream(@PathVariable UUID sessionId) {
        return ResponseEntity.ok()
                .header("Cache-Control", "no-cache, no-transform")
                .header("X-Accel-Buffering", "no")
                .body(studio.subscribeStream(sessionId));
    }
    @GetMapping("/receipt") public ApiResponse<JsonNode> receipt(@PathVariable UUID sessionId) {
        return ApiResponse.success("Studio receipt",studio.receipt(sessionId));
    }
    @GetMapping("/snapshots/{snapshotId}") public ApiResponse<JsonNode> snapshot(@PathVariable UUID sessionId,@PathVariable UUID snapshotId) {
        return ApiResponse.success("Studio evidence snapshot",studio.snapshot(sessionId,snapshotId));
    }
    @PostMapping("/telemetry") public ApiResponse<JsonNode> telemetry(@PathVariable UUID sessionId,
            @Valid @RequestBody RuntimeStudioService.TelemetryRequest request) {
        return ApiResponse.success("Studio telemetry observed", studio.telemetry(sessionId, request));
    }
    @PostMapping("/snapshots") public ApiResponse<JsonNode> capture(@PathVariable UUID sessionId,
            @Valid @RequestBody RuntimeStudioService.CaptureRequest request) {
        return ApiResponse.success("Studio snapshot captured", studio.capture(sessionId, request));
    }
    @GetMapping public ApiResponse<JsonNode> state(@PathVariable UUID sessionId) {
        return ApiResponse.success("Studio state", studio.state(sessionId));
    }
    @PostMapping("/actions") public ApiResponse<JsonNode> submit(@PathVariable UUID sessionId,
            @Valid @RequestBody RuntimeStudioService.ActionRequest request) {
        return ApiResponse.success("Studio action queued", studio.submit(sessionId, request));
    }
    @PostMapping("/prediction") public ApiResponse<JsonNode> prediction(@PathVariable UUID sessionId,
            @Valid @RequestBody RuntimeStudioService.PredictionRequest request) {
        return ApiResponse.success("Studio prediction locked", studio.submitPrediction(sessionId, request));
    }
    @PostMapping("/finish") public ApiResponse<JsonNode> finish(@PathVariable UUID sessionId) {
        return ApiResponse.success("Studio finish requested", studio.finish(sessionId));
    }
    @GetMapping("/commands") public ApiResponse<JsonNode> poll(@PathVariable UUID sessionId, @RequestParam String resourceProject) {
        return ApiResponse.success("Studio command", studio.poll(sessionId, resourceProject));
    }
    @PostMapping("/runner-lease/renew") public ApiResponse<JsonNode> renewRunnerLease(@PathVariable UUID sessionId,
            @Valid @RequestBody RuntimeStudioService.RunnerLeaseRenewRequest request) {
        return ApiResponse.success("Studio Runner lease renewed", studio.renewRunnerLease(sessionId, request));
    }
    @GetMapping("/cancel-status") public ApiResponse<JsonNode> cancelStatus(@PathVariable UUID sessionId, @RequestParam String resourceProject) {
        return ApiResponse.success("Studio cancel status", studio.cancelStatus(sessionId, resourceProject));
    }
    @GetMapping("/runner-ownership") public ApiResponse<JsonNode> verifyRunnerOwnership(@PathVariable UUID sessionId, @RequestParam String resourceProject) {
        return ApiResponse.success("Studio Runner ownership", studio.verifyRunnerOwnership(sessionId, resourceProject));
    }
    @PostMapping("/cleanup-authorization") public ApiResponse<JsonNode> authorizeCleanup(@PathVariable UUID sessionId,
            @Valid @RequestBody RuntimeStudioService.CleanupAuthorizationRequest request) {
        return ApiResponse.success("Studio cleanup authorization", studio.authorizeCleanup(sessionId, request));
    }
    @PostMapping("/ack") public ApiResponse<JsonNode> acknowledge(@PathVariable UUID sessionId,
            @Valid @RequestBody RuntimeStudioService.AckRequest request) {
        return ApiResponse.success("Studio action acknowledged", studio.acknowledge(sessionId, request));
    }
    @PostMapping("/action-heartbeat") public ApiResponse<JsonNode> heartbeatAction(@PathVariable UUID sessionId,
            @Valid @RequestBody RuntimeStudioService.ActionHeartbeatRequest request) {
        return ApiResponse.success("Studio action heartbeat", studio.heartbeatAction(sessionId, request));
    }
}
