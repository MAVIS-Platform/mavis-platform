package com.mavis.analyzer.orchestrator.service.impl;

import org.springframework.context.annotation.*;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

@Configuration
@EnableScheduling
public class AnalysisLifecycleConfiguration {
    @Bean
    public AnalysisExecutionRegistry analysisExecutions() {
        return new AnalysisExecutionRegistry();
    }

    @Bean(name = "mavisAnalysisExecutor")
    public ThreadPoolTaskExecutor analysisExecutor() {
        var executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(2);
        executor.setMaxPoolSize(4);
        executor.setQueueCapacity(64);
        executor.setThreadNamePrefix("mavis-analysis-");
        executor.setWaitForTasksToCompleteOnShutdown(true);
        executor.setAwaitTerminationSeconds(20);
        return executor;
    }
}
