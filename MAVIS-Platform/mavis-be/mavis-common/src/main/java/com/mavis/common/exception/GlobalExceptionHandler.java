package com.mavis.common.exception;

import com.mavis.common.dto.ApiResponse;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.validation.FieldError;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.NoHandlerFoundException;

import org.springframework.security.access.AccessDeniedException;
import java.util.List;
import java.util.stream.Collectors;

@Slf4j
@RestControllerAdvice
public class GlobalExceptionHandler {

    /**
     * Bắt lỗi nghiệp vụ tự định nghĩa (BusinessException)
     */
    @ExceptionHandler(BusinessException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleBusinessException(BusinessException ex) {
        String traceId = newTraceId();
        log.warn("Business Exception [{}]: {}", traceId, ex.getMessage());
        int code = ex.getErrorCode().getCode();
        HttpStatus status;
        if (code == 401) {
            status = HttpStatus.UNAUTHORIZED;
        } else if (code == 402 || code == 4003) {
            status = HttpStatus.PAYMENT_REQUIRED;
        } else if (code == 403 || code == 4002) {
            status = HttpStatus.FORBIDDEN;
        } else if (code == 404) {
            status = HttpStatus.NOT_FOUND;
        } else if (code == 405) {
            status = HttpStatus.METHOD_NOT_ALLOWED;
        } else if (code == 409) {
            status = HttpStatus.CONFLICT;
        } else if (code == 413) {
            status = HttpStatus.PAYLOAD_TOO_LARGE;
        } else if (code == 415) {
            status = HttpStatus.UNSUPPORTED_MEDIA_TYPE;
        } else if (code == 422) {
            status = HttpStatus.UNPROCESSABLE_ENTITY;
        } else if (code == 429) {
            status = HttpStatus.TOO_MANY_REQUESTS;
        } else if (code == 502) {
            status = HttpStatus.BAD_GATEWAY;
        } else if (code == 503) {
            status = HttpStatus.SERVICE_UNAVAILABLE;
        } else if (code == 504) {
            status = HttpStatus.GATEWAY_TIMEOUT;
        } else if (code >= 500) {
            status = HttpStatus.INTERNAL_SERVER_ERROR;
        } else {
            status = HttpStatus.BAD_REQUEST;
        }
        String resolvedCode = ex instanceof AuthException auth
                ? auth.getAuthErrorCode().name()
                : (ex.getStableCode() != null && !ex.getStableCode().isBlank()
                        ? ex.getStableCode()
                        : ex.getErrorCode().name());
        ApiResponse<Void> body = ApiResponse.error(
                ex.getErrorCode().getCode(),
                resolvedCode,
                ex.getMessage(),
                ex.getFieldErrors(),
                ex.getDetails(),
                traceId);
        org.springframework.http.ResponseEntity.BodyBuilder responseBuilder =
                org.springframework.http.ResponseEntity.status(status)
                        .header("X-Request-Id", traceId);
        if ((status == HttpStatus.TOO_MANY_REQUESTS
                || status == HttpStatus.CONFLICT
                || status == HttpStatus.SERVICE_UNAVAILABLE)
                && ex.getDetails() != null) {
            Object retryAfter = ex.getDetails().get("retryAfterSeconds");
            if (retryAfter instanceof Number number && number.longValue() > 0) {
                responseBuilder.header("Retry-After", String.valueOf(number.longValue()));
            }
        }
        return responseBuilder.body(body);
    }

    /**
     * Bắt lỗi Validate Form (Khi dùng @Valid hoặc BindException)
     */
    @ExceptionHandler(org.springframework.validation.BindException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public ApiResponse<Void> handleValidationException(org.springframework.validation.BindException ex) {
        String traceId = newTraceId();
        java.util.Map<String, String> fieldErrors = new java.util.LinkedHashMap<>();
        for (FieldError fieldError : ex.getBindingResult().getFieldErrors()) {
            String message = fieldError.getDefaultMessage();
            if (message != null && !message.isBlank()) {
                fieldErrors.putIfAbsent(fieldError.getField(), message);
            }
        }
        boolean isAuthEndpoint = ex instanceof MethodArgumentNotValidException manve
                && manve.getParameter().getContainingClass().getPackageName().contains(".auth.");
        if (isAuthEndpoint) {
            boolean isLoginRequest = ex.getBindingResult().getObjectName().toLowerCase().contains("login");
            boolean passwordPolicyViolation = !isLoginRequest && ex.getBindingResult().getFieldErrors().stream()
                    .anyMatch(field -> ("newPassword".equals(field.getField()) || "password".equals(field.getField()))
                            && !"NotBlank".equals(field.getCode())
                            && !"NotNull".equals(field.getCode()));
            AuthErrorCode code = passwordPolicyViolation
                    ? AuthErrorCode.AUTH_PASSWORD_POLICY
                    : AuthErrorCode.AUTH_INPUT_INVALID;
            log.warn("Auth Validation Exception [{}]: {} (fields={})", traceId, code.name(), fieldErrors.keySet());
            return ApiResponse.error(
                    code.getStatus().getCode(),
                    code.name(),
                    code.getMessage(),
                    fieldErrors,
                    null,
                    traceId);
        }
        List<String> errors = ex.getBindingResult().getFieldErrors()
                .stream()
                .map(FieldError::getDefaultMessage)
                .filter(msg -> msg != null && !msg.isBlank())
                .collect(Collectors.toList());

        String errorMessage = errors.isEmpty()
                ? ErrorCode.BAD_REQUEST.getMessage()
                : String.join(", ", errors);
        log.warn("Validation Exception [{}]: {}", traceId, errorMessage);
        return ApiResponse.error(
                ErrorCode.BAD_REQUEST.getCode(),
                "VALIDATION_ERROR",
                errorMessage,
                fieldErrors,
                null,
                traceId);
    }

    @ExceptionHandler(org.springframework.web.method.annotation.HandlerMethodValidationException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public ApiResponse<Void> handleMethodValidationException(
            org.springframework.web.method.annotation.HandlerMethodValidationException ex) {
        String traceId = newTraceId();
        java.util.Map<String, String> fieldErrors = new java.util.LinkedHashMap<>();
        ex.getParameterValidationResults().forEach(result -> {
            String paramName = result.getMethodParameter().getParameterName();
            String key = (paramName == null || paramName.isBlank()) ? "request" : paramName;
            result.getResolvableErrors().stream()
                    .map(err -> err.getDefaultMessage())
                    .filter(msg -> msg != null && !msg.isBlank())
                    .findFirst()
                    .ifPresent(msg -> fieldErrors.putIfAbsent(key, msg));
        });
        log.warn("Method Validation Exception [{}]: {}", traceId, fieldErrors.keySet());
        return ApiResponse.error(
                ErrorCode.BAD_REQUEST.getCode(),
                "VALIDATION_ERROR",
                ErrorCode.BAD_REQUEST.getMessage(),
                fieldErrors,
                null,
                traceId);
    }

    @ExceptionHandler(org.springframework.web.server.ResponseStatusException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleResponseStatusException(
            org.springframework.web.server.ResponseStatusException ex) {
        String traceId = newTraceId();
        int statusCode = ex.getStatusCode().value();
        ErrorCode mapped = mapHttpStatusToErrorCode(statusCode);
        String reason = ex.getReason();
        String safeMessage = (reason == null || reason.isBlank()) ? mapped.getMessage() : reason;
        log.warn("ResponseStatusException [{}] ({}): {}", traceId, statusCode, safeMessage);
        return org.springframework.http.ResponseEntity.status(ex.getStatusCode())
                .header("X-Request-Id", traceId)
                .body(ApiResponse.error(statusCode, mapped.name(), safeMessage, null, null, traceId));
    }

    @ExceptionHandler(java.util.NoSuchElementException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    public ApiResponse<Void> handleNoSuchElementException(java.util.NoSuchElementException ex) {
        String traceId = newTraceId();
        log.warn("Resource not found [{}]: {}", traceId, ex.getMessage());
        return ApiResponse.error(
                ErrorCode.NOT_FOUND.getCode(),
                ErrorCode.NOT_FOUND.name(),
                ErrorCode.NOT_FOUND.getMessage(),
                null,
                null,
                traceId);
    }

    /**
     * Bắt lỗi 404 (Truy cập API không tồn tại)
     */
    @ExceptionHandler(NoHandlerFoundException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    public ApiResponse<Void> handleNotFoundException(NoHandlerFoundException ex) {
        log.warn("API Not Found: {}", ex.getRequestURL());
        return ApiResponse.error(ErrorCode.NOT_FOUND);
    }

    /**
     * Bắt lỗi sai method HTTP (Ví dụ API là POST nhưng lại gọi GET)
     */
    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    @ResponseStatus(HttpStatus.METHOD_NOT_ALLOWED)
    public ApiResponse<Void> handleMethodNotSupportedException(HttpRequestMethodNotSupportedException ex) {
        return ApiResponse.error(ErrorCode.METHOD_NOT_ALLOWED);
    }

    /**
     * Bắt lỗi liên quan đến phân quyền Spring Security (403 Forbidden)
     */
    @ExceptionHandler(AccessDeniedException.class)
    @ResponseStatus(HttpStatus.FORBIDDEN)
    public ApiResponse<Void> handleAccessDeniedException(AccessDeniedException ex) {
        return ApiResponse.error(ErrorCode.FORBIDDEN);
    }

    /**
     * Điểm chốt chặn cuối cùng (Bắt toàn bộ các lỗi Unchecked Exception còn lại như NullPointerException)
     */
    @ExceptionHandler(org.springframework.web.servlet.resource.NoResourceFoundException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    public ApiResponse<Void> handleMissingResource(org.springframework.web.servlet.resource.NoResourceFoundException ex) {
        return ApiResponse.error(ErrorCode.NOT_FOUND);
    }

    @ExceptionHandler(org.springframework.web.HttpMediaTypeNotSupportedException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleContentType(org.springframework.web.HttpMediaTypeNotSupportedException ex) {
        String traceId = newTraceId();
        log.warn("Unsupported Media Type [{}]: {}", traceId, ex.getContentType());
        return org.springframework.http.ResponseEntity.status(HttpStatus.UNSUPPORTED_MEDIA_TYPE)
                .header("X-Request-Id", traceId)
                .body(ApiResponse.error(
                        ErrorCode.UNSUPPORTED_MEDIA_TYPE.getCode(),
                        ErrorCode.UNSUPPORTED_MEDIA_TYPE.name(),
                        ErrorCode.UNSUPPORTED_MEDIA_TYPE.getMessage(),
                        null,
                        null,
                        traceId));
    }

    @ExceptionHandler({org.springframework.http.converter.HttpMessageConversionException.class,
            org.springframework.web.bind.MissingServletRequestParameterException.class,
            org.springframework.web.bind.MissingRequestHeaderException.class,
            org.springframework.web.multipart.support.MissingServletRequestPartException.class,
            org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class})
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public ApiResponse<Void> handleMalformedRequest(Exception ex) {
        String traceId = newTraceId();
        log.warn("Malformed request [{}]: {}", traceId, ex.getMessage());
        return ApiResponse.error(
                ErrorCode.BAD_REQUEST.getCode(),
                ErrorCode.BAD_REQUEST.name(),
                ErrorCode.BAD_REQUEST.getMessage(),
                null,
                null,
                traceId);
    }

    @ExceptionHandler(org.springframework.web.multipart.MaxUploadSizeExceededException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleUploadTooLarge(org.springframework.web.multipart.MaxUploadSizeExceededException ex) {
        String traceId = newTraceId();
        log.warn("Upload too large [{}]: {}", traceId, ex.getMessage());
        return org.springframework.http.ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
                .header("X-Request-Id", traceId)
                .body(ApiResponse.error(
                        ErrorCode.PAYLOAD_TOO_LARGE.getCode(),
                        ErrorCode.PAYLOAD_TOO_LARGE.name(),
                        "Uploaded file exceeds the 100 MB limit.",
                        null,
                        java.util.Map.of("maxMb", 100),
                        traceId));
    }

    @ExceptionHandler({
            org.springframework.dao.DataIntegrityViolationException.class,
            org.springframework.dao.OptimisticLockingFailureException.class,
            jakarta.persistence.OptimisticLockException.class
    })
    @ResponseStatus(HttpStatus.CONFLICT)
    public ApiResponse<Void> handleDataConflictException(Exception ex) {
        String traceId = newTraceId();
        log.warn("Data Conflict / Optimistic Lock Exception [{}]: {}", traceId, ex.getMessage());
        return ApiResponse.error(
                ErrorCode.CONFLICT.getCode(),
                ErrorCode.CONFLICT.name(),
                "This record was modified or has a conflict. Reload and try again.",
                null,
                null,
                traceId);
    }

    @ExceptionHandler(jakarta.validation.ConstraintViolationException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public ApiResponse<Void> handleConstraintViolationException(jakarta.validation.ConstraintViolationException ex) {
        String traceId = newTraceId();
        java.util.Map<String, String> fieldErrors = new java.util.LinkedHashMap<>();
        ex.getConstraintViolations().forEach(violation -> {
            String path = violation.getPropertyPath() != null ? violation.getPropertyPath().toString() : "request";
            int dot = path.lastIndexOf('.');
            String field = dot >= 0 ? path.substring(dot + 1) : path;
            String message = violation.getMessage();
            if (message != null && !message.isBlank()) {
                fieldErrors.putIfAbsent(field, message);
            }
        });
        log.warn("Constraint Violation [{}]: {}", traceId, ex.getMessage());
        return ApiResponse.error(
                ErrorCode.BAD_REQUEST.getCode(),
                "VALIDATION_ERROR",
                ErrorCode.BAD_REQUEST.getMessage(),
                fieldErrors,
                null,
                traceId);
    }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public ApiResponse<Void> handleBadArgumentException(IllegalArgumentException ex) {
        String traceId = newTraceId();
        log.warn("Bad Argument [{}]: {}", traceId, ex.getMessage());
        return ApiResponse.error(
                ErrorCode.BAD_REQUEST.getCode(),
                ErrorCode.BAD_REQUEST.name(),
                ErrorCode.BAD_REQUEST.getMessage(),
                null,
                null,
                traceId);
    }

    @ExceptionHandler(org.springframework.web.client.ResourceAccessException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleUpstreamUnavailable(
            org.springframework.web.client.ResourceAccessException ex) {
        String traceId = newTraceId();
        boolean isTimeout = hasCause(ex, java.net.SocketTimeoutException.class);
        ErrorCode errorCode = isTimeout ? ErrorCode.GATEWAY_TIMEOUT : ErrorCode.SERVICE_UNAVAILABLE;
        HttpStatus status = isTimeout ? HttpStatus.GATEWAY_TIMEOUT : HttpStatus.SERVICE_UNAVAILABLE;
        log.warn("Upstream ResourceAccessException [{}] ({}): {}", traceId, status.value(), ex.getMessage());
        return org.springframework.http.ResponseEntity.status(status)
                .header("X-Request-Id", traceId)
                .body(ApiResponse.error(errorCode.getCode(), errorCode.name(), errorCode.getMessage(), null, null, traceId));
    }

    @ExceptionHandler(org.springframework.web.client.RestClientResponseException.class)
    public org.springframework.http.ResponseEntity<ApiResponse<Void>> handleUpstreamBadGateway(
            org.springframework.web.client.RestClientResponseException ex) {
        String traceId = newTraceId();
        log.warn("Upstream RestClientResponseException [{}] (status={}): {}", traceId, ex.getStatusCode().value(), ex.getMessage());
        return org.springframework.http.ResponseEntity.status(HttpStatus.BAD_GATEWAY)
                .header("X-Request-Id", traceId)
                .body(ApiResponse.error(
                        ErrorCode.BAD_GATEWAY.getCode(),
                        ErrorCode.BAD_GATEWAY.name(),
                        ErrorCode.BAD_GATEWAY.getMessage(),
                        null,
                        null,
                        traceId));
    }

    @ExceptionHandler({
            org.springframework.web.context.request.async.AsyncRequestNotUsableException.class,
            org.springframework.web.context.request.async.AsyncRequestTimeoutException.class
    })
    public void handleClientDisconnect(Exception ex) {
        log.debug("Async/SSE stream closed or timed out: {}", ex.getMessage());
    }

    @ExceptionHandler(Exception.class)
    @ResponseStatus(HttpStatus.INTERNAL_SERVER_ERROR)
    public ApiResponse<Void> handleGlobalException(Exception ex) {
        String traceId = newTraceId();
        // Lỗi hệ thống nghiêm trọng, in log error thay vì log warn
        log.error("Unhandled Exception [{}]: ", traceId, ex);
        return ApiResponse.error(
                ErrorCode.INTERNAL_SERVER_ERROR.getCode(),
                ErrorCode.INTERNAL_SERVER_ERROR.name(),
                ErrorCode.INTERNAL_SERVER_ERROR.getMessage(),
                null,
                null,
                traceId);
    }

    private static String newTraceId() {
        return "req-" + java.util.UUID.randomUUID().toString().substring(0, 8);
    }

    private static boolean hasCause(Throwable ex, Class<? extends Throwable> type) {
        Throwable cursor = ex;
        while (cursor != null) {
            if (type.isInstance(cursor)) {
                return true;
            }
            cursor = cursor.getCause();
        }
        return false;
    }

    private static ErrorCode mapHttpStatusToErrorCode(int status) {
        return switch (status) {
            case 401 -> ErrorCode.UNAUTHORIZED;
            case 402 -> ErrorCode.PAYMENT_REQUIRED;
            case 403 -> ErrorCode.FORBIDDEN;
            case 404 -> ErrorCode.NOT_FOUND;
            case 405 -> ErrorCode.METHOD_NOT_ALLOWED;
            case 409 -> ErrorCode.CONFLICT;
            case 413 -> ErrorCode.PAYLOAD_TOO_LARGE;
            case 415 -> ErrorCode.UNSUPPORTED_MEDIA_TYPE;
            case 422 -> ErrorCode.UNPROCESSABLE_ENTITY;
            case 429 -> ErrorCode.TOO_MANY_REQUESTS;
            case 502 -> ErrorCode.BAD_GATEWAY;
            case 503 -> ErrorCode.SERVICE_UNAVAILABLE;
            case 504 -> ErrorCode.GATEWAY_TIMEOUT;
            default -> status >= 500 ? ErrorCode.INTERNAL_SERVER_ERROR : ErrorCode.BAD_REQUEST;
        };
    }
}
