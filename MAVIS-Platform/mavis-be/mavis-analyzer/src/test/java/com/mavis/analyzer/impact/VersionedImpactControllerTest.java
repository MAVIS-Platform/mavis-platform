package com.mavis.analyzer.impact;

import com.mavis.workerclient.ImpactWorkerClient;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class VersionedImpactControllerTest {

    @Test
    void returnsStructured503And400ErrorCodesOnWorkerOutageOrIncompleteModel() throws Exception {
        WorkerImpactService service = mock(WorkerImpactService.class);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new VersionedImpactController(service)).build();
        UUID modelId = UUID.randomUUID();
        UUID targetId = UUID.randomUUID();

        when(service.analyze(any(), any(), any(), anyInt(), anyInt()))
                .thenThrow(new ImpactWorkerClient.Unavailable())
                .thenThrow(new IllegalArgumentException("Missing model"));

        mockMvc.perform(get("/api/v1/analyzer/models/{model}/impact", modelId)
                        .param("targetServiceId", targetId.toString()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value(503))
                .andExpect(jsonPath("$.errorCode").value("IMPACT_WORKER_UNAVAILABLE"));

        mockMvc.perform(get("/api/v1/analyzer/models/{model}/impact", modelId)
                        .param("targetServiceId", targetId.toString()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.errorCode").value("IMPACT_MODEL_INCOMPLETE"));
    }
}
