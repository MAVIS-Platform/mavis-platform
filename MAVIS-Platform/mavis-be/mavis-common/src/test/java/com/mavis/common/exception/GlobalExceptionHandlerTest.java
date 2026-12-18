package com.mavis.common.exception;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.servlet.resource.NoResourceFoundException;
import static org.junit.jupiter.api.Assertions.*;
class GlobalExceptionHandlerTest {
 @Test void workflowPreconditionPreservesItsHttpStatusAndStableCode() {
  var handler = new GlobalExceptionHandler();
  var failure = new BusinessException(ErrorCode.UNPROCESSABLE_ENTITY, "PREFLIGHT_FAILED",
          "The Lab source has unresolved Runner requirements.");
  var response = handler.handleBusinessException(failure);
  assertEquals(422, response.getStatusCode().value());
  assertNotNull(response.getBody());
  assertEquals("PREFLIGHT_FAILED", response.getBody().getErrorCode());
  assertEquals(400, handler.handleBusinessException(new BusinessException(ErrorCode.BAD_REQUEST))
          .getStatusCode().value());
 }

 @Test void missingResourceAndMalformedContentDoNotBecomeServerErrors() {
  var handler=new GlobalExceptionHandler();
  assertNotNull(handler.handleMissingResource(new NoResourceFoundException(HttpMethod.GET,"unknown")));
  assertEquals(415,handler.handleContentType(new HttpMediaTypeNotSupportedException("invalid")).getStatusCode().value());
  assertEquals(413,handler.handleUploadTooLarge(new org.springframework.web.multipart.MaxUploadSizeExceededException(100)).getStatusCode().value());
  assertNotNull(handler.handleMalformedRequest(new IllegalArgumentException()));
 }

 @Test void businessExceptionsMap402403429RetryAfterAndStructuredFields() {
  var handler = new GlobalExceptionHandler();
  var aiQuota = handler.handleBusinessException(new BusinessException(ErrorCode.INSUFFICIENT_AI_CREDITS));
  assertEquals(402, aiQuota.getStatusCode().value());
  assertEquals("INSUFFICIENT_AI_CREDITS", aiQuota.getBody().getErrorCode());
  assertNotNull(aiQuota.getBody().getTraceId());
  assertEquals(aiQuota.getBody().getTraceId(), aiQuota.getHeaders().getFirst("X-Request-Id"));

  var projectLimit = handler.handleBusinessException(new BusinessException(ErrorCode.PROJECT_LIMIT_EXCEEDED));
  assertEquals(403, projectLimit.getStatusCode().value());
  assertEquals("PROJECT_LIMIT_EXCEEDED", projectLimit.getBody().getErrorCode());

  var rateLimited = handler.handleBusinessException(
          new BusinessException(ErrorCode.TOO_MANY_REQUESTS, "AUTH_RATE_LIMIT", "Thao tác quá nhanh")
                  .withDetails(java.util.Map.of("retryAfterSeconds", 45))
                  .withFieldErrors(java.util.Map.of("otpCode", "Đợi 45 giây")));
  assertEquals(429, rateLimited.getStatusCode().value());
  assertEquals("45", rateLimited.getHeaders().getFirst("Retry-After"));
  assertEquals("AUTH_RATE_LIMIT", rateLimited.getBody().getErrorCode());
  assertEquals("Đợi 45 giây", rateLimited.getBody().getFieldErrors().get("otpCode"));

  var cooldownConflict = handler.handleBusinessException(
          new BusinessException(ErrorCode.CONFLICT, "RUN_COOLDOWN_ACTIVE", "Cooldown active")
                  .withDetails(java.util.Map.of("retryAfterSeconds", 12)));
  assertEquals(409, cooldownConflict.getStatusCode().value());
  assertEquals("12", cooldownConflict.getHeaders().getFirst("Retry-After"));
  assertEquals(cooldownConflict.getBody().getTraceId(), cooldownConflict.getHeaders().getFirst("X-Request-Id"));
 }

 @Test void newHandlersPreserveStatusAndHideInternalJavaMessages() {
  var handler = new GlobalExceptionHandler();
  var statusEx = handler.handleResponseStatusException(
          new org.springframework.web.server.ResponseStatusException(
                  org.springframework.http.HttpStatus.NOT_FOUND, "Missing item"));
  assertEquals(404, statusEx.getStatusCode().value());
  assertEquals("NOT_FOUND", statusEx.getBody().getErrorCode());

  var notFound = handler.handleNoSuchElementException(new java.util.NoSuchElementException("secret internal key"));
  assertEquals(404, notFound.getCode());
  assertEquals("NOT_FOUND", notFound.getErrorCode());

  var badArg = handler.handleBadArgumentException(new IllegalArgumentException("No enum constant Foo.BAR"));
  assertEquals(400, badArg.getCode());
  assertFalse(badArg.getMessage().contains("Foo.BAR"));

  var bindEx = new org.springframework.validation.MapBindingResult(java.util.Map.of("title", ""), "courseForm");
  bindEx.addError(new org.springframework.validation.FieldError("courseForm", "title", "Tên lớp là bắt buộc"));
  var validationResp = handler.handleValidationException(new org.springframework.validation.BindException(bindEx));
  assertEquals("VALIDATION_ERROR", validationResp.getErrorCode());
  assertEquals("Tên lớp là bắt buộc", validationResp.getFieldErrors().get("title"));

  var unavailable = handler.handleUpstreamUnavailable(
          new org.springframework.web.client.ResourceAccessException("I/O error", new java.net.ConnectException("refused")));
  assertEquals(503, unavailable.getStatusCode().value());
  assertEquals(unavailable.getBody().getTraceId(), unavailable.getHeaders().getFirst("X-Request-Id"));

  var timedOut = handler.handleUpstreamUnavailable(
          new org.springframework.web.client.ResourceAccessException("I/O timeout", new java.net.SocketTimeoutException("read timed out")));
  assertEquals(504, timedOut.getStatusCode().value());
 }
}
