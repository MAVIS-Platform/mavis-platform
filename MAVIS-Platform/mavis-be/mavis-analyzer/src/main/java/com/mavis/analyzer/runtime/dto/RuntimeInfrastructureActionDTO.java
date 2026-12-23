package com.mavis.analyzer.runtime.dto;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class RuntimeInfrastructureActionDTO {
    private String action;
    private String service;
    private Integer replicas;
    private Integer replicasBefore;
    private Integer replicasAfter;
    private JsonNode metricsBefore;
    private JsonNode metricsAfter;
    private String performedAt;
    private Boolean confirmed;
    // 2B LIVE-08: runner receipt now carries verification outcome + auxiliary-probe warnings.
    // These MUST stay in the DTO: receipt HMAC/digest is computed over the DTO tree on the
    // backend but over the raw receipt on the runner, so dropping fields breaks the signature.
    private String verificationStatus;
    private java.util.List<String> warnings;
}
