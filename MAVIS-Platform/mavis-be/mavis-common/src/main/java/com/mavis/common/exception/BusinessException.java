package com.mavis.common.exception;

import lombok.Getter;

@Getter
public class BusinessException extends RuntimeException {
    private final ErrorCode errorCode;
    private final String stableCode;
    private java.util.Map<String, String> fieldErrors;
    private java.util.Map<String, Object> details;

    public BusinessException withFieldErrors(java.util.Map<String, String> fieldErrors) {
        if (fieldErrors != null && !fieldErrors.isEmpty()) {
            this.fieldErrors = new java.util.LinkedHashMap<>(fieldErrors);
        }
        return this;
    }

    public BusinessException withDetails(java.util.Map<String, Object> details) {
        if (details != null && !details.isEmpty()) {
            this.details = new java.util.LinkedHashMap<>(details);
        }
        return this;
    }

    public BusinessException(ErrorCode errorCode) {
        super(errorCode.getMessage());
        this.errorCode = errorCode;
        this.stableCode = null;
    }

    public BusinessException(ErrorCode errorCode, String customMessage) {
        super(customMessage);
        this.errorCode = errorCode;
        this.stableCode = null;
    }

    public BusinessException(ErrorCode errorCode, String stableCode, String customMessage) {
        super(customMessage);
        this.errorCode = errorCode;
        this.stableCode = stableCode;
    }
}
