package com.mavis.analyzer.runtime.security;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.exception.BusinessException;
import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;
class RunnerServiceAuthGuardTest {
 @Test void receiptSignatureIsBoundToCanonicalDigest() throws Exception {
  var guard=new RunnerServiceAuthGuard(mock(AccessPolicyService.class));
  var request=new MockHttpServletRequest();
  ReflectionTestUtils.setField(guard,"httpServletRequest",request);
  ReflectionTestUtils.setField(guard,"runnerServiceKey","fixture-key");
  request.addHeader("X-Mavis-Runner-Key","fixture-key");
  assertThrows(BusinessException.class,()->guard.requireReceiptSignature("sha256:first"));
  var mac=javax.crypto.Mac.getInstance("HmacSHA256");
  mac.init(new javax.crypto.spec.SecretKeySpec("fixture-key".getBytes(java.nio.charset.StandardCharsets.UTF_8),"HmacSHA256"));
  String signature="hmac-sha256:"+java.util.HexFormat.of().formatHex(mac.doFinal("sha256:first".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
  request.addHeader("X-Mavis-Receipt-Signature",signature);
  assertEquals(signature,guard.requireReceiptSignature("sha256:first"));
  assertThrows(BusinessException.class,()->guard.requireReceiptSignature("sha256:changed"));
 }
 @Test void callbacksRequireDedicatedCredentialRatherThanProjectOwnership(){var p=mock(AccessPolicyService.class);var g=new RunnerServiceAuthGuard(p);var r=new MockHttpServletRequest();ReflectionTestUtils.setField(g,"httpServletRequest",r);ReflectionTestUtils.setField(g,"runnerServiceKey","fixture-key");assertThrows(BusinessException.class,g::requireRunnerService);r.addHeader("X-Mavis-Runner-Key","wrong");assertThrows(BusinessException.class,g::requireRunnerService);r.removeHeader("X-Mavis-Runner-Key");r.addHeader("X-Mavis-Runner-Key","fixture-key");assertDoesNotThrow(g::requireRunnerService);verifyNoInteractions(p);}

 @org.junit.jupiter.api.Test void publishedDevelopmentKeyCannotAuthorizeRunner(){
  var guard=new RunnerServiceAuthGuard(org.mockito.Mockito.mock(com.mavis.common.security.AccessPolicyService.class));
  var request=new org.springframework.mock.web.MockHttpServletRequest();request.addHeader("X-Mavis-Runner-Key","mavis-local-runner-secret-key");
  org.springframework.test.util.ReflectionTestUtils.setField(guard,"runnerServiceKey","mavis-local-runner-secret-key");org.springframework.test.util.ReflectionTestUtils.setField(guard,"httpServletRequest",request);
  org.assertj.core.api.Assertions.assertThat(guard.isConfigured()).isFalse();org.assertj.core.api.Assertions.assertThat(guard.isRunnerServiceKeyValid()).isFalse();
 }

 @Test void keyRotationAcceptsPreviousServiceKeyAndHmacWhileRejectingInternalBypassHeaderRequirement() throws Exception {
  var guard = new RunnerServiceAuthGuard(mock(AccessPolicyService.class));
  var request = new MockHttpServletRequest();
  ReflectionTestUtils.setField(guard, "httpServletRequest", request);
  ReflectionTestUtils.setField(guard, "runnerServiceKey", "rotated-active-key");
  ReflectionTestUtils.setField(guard, "previousRunnerServiceKey", "rotated-previous-key");
  request.addHeader("X-Mavis-Runner-Key", "rotated-previous-key");
  assertDoesNotThrow(guard::requireRunnerService);
  var mac = javax.crypto.Mac.getInstance("HmacSHA256");
  mac.init(new javax.crypto.spec.SecretKeySpec("rotated-previous-key".getBytes(java.nio.charset.StandardCharsets.UTF_8), "HmacSHA256"));
  String sig = "hmac-sha256:" + java.util.HexFormat.of().formatHex(mac.doFinal("sha256:rotated".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
  request.addHeader("X-Mavis-Receipt-Signature", sig);
  assertEquals(sig, guard.requireReceiptSignature("sha256:rotated"));
  RunnerServiceAuthGuard.runWithInternalBypass(() -> assertNull(guard.requireReceiptSignature("sha256:any")));
 }

 @Test void runnerLeaseRequiresCurrentTokenAndRejectsMissingOrStaleOwner() {
  var guard = new RunnerServiceAuthGuard(mock(AccessPolicyService.class));
  var request = new MockHttpServletRequest();
  ReflectionTestUtils.setField(guard, "httpServletRequest", request);
  ReflectionTestUtils.setField(guard, "runnerServiceKey", "fixture-key");
  var session = com.mavis.common.entity.RuntimeSession.builder()
      .id(java.util.UUID.randomUUID()).runnerLeaseToken("lease-current").runnerFenceToken(2L).build();
  request.addHeader("X-Mavis-Runner-Key", "fixture-key");
  assertFalse(guard.hasRunnerLease(session));
  assertThrows(BusinessException.class, () -> guard.requireRunnerLease(session));
  request.addHeader("X-Mavis-Runner-Lease", "lease-stale");
  var rejected = assertThrows(BusinessException.class, () -> guard.requireRunnerLease(session));
  assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, rejected.getErrorCode());
  request.removeHeader("X-Mavis-Runner-Lease");
  request.addHeader("X-Mavis-Runner-Lease", "lease-current");
  assertTrue(guard.hasRunnerLease(session));
  assertDoesNotThrow(() -> guard.requireRunnerLease(session));
  // Receipt outbox maintenance may omit the lease, but a presented stale lease is still rejected.
  request.removeHeader("X-Mavis-Runner-Lease");
  assertDoesNotThrow(() -> guard.requireReceiptRunnerLease(session));
  request.addHeader("X-Mavis-Runner-Lease", "lease-stale");
  assertThrows(BusinessException.class, () -> guard.requireReceiptRunnerLease(session));
  request.removeHeader("X-Mavis-Runner-Lease");
  request.addHeader("X-Mavis-Runner-Lease", "lease-current");
  assertDoesNotThrow(() -> guard.requireReceiptRunnerLease(session));
  // Sessions created before the lease rollout remain compatible until a lease is issued.
  assertTrue(guard.hasRunnerLease(com.mavis.common.entity.RuntimeSession.builder()
      .id(java.util.UUID.randomUUID()).build()));
 }

 @Test void expiredLeaseIsRejectedButLeaseFreeMaintenanceDeliveryStillWorks() {
  var guard = new RunnerServiceAuthGuard(mock(AccessPolicyService.class));
  var request = new MockHttpServletRequest();
  ReflectionTestUtils.setField(guard, "httpServletRequest", request);
  ReflectionTestUtils.setField(guard, "runnerServiceKey", "fixture-key");
  request.addHeader("X-Mavis-Runner-Key", "fixture-key");
  var session = com.mavis.common.entity.RuntimeSession.builder()
      .id(java.util.UUID.randomUUID()).runnerOwnerId("worker-a").runnerLeaseToken("lease-current").runnerFenceToken(2L)
      .runnerLeaseExpiresAt(java.time.OffsetDateTime.now().minusSeconds(1)).build();
  request.addHeader("X-Mavis-Runner-Lease", "lease-current");
  request.addHeader("X-Mavis-Runner-Owner", "worker-a");
  request.addHeader("X-Mavis-Runner-Fence", "2");
  assertFalse(guard.hasRunnerLease(session));
  var rejected = assertThrows(BusinessException.class, () -> guard.requireRunnerLease(session));
  assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, rejected.getErrorCode());
  assertEquals("RUNNER_OWNERSHIP_LOST", rejected.getStableCode());
  assertThrows(BusinessException.class, () -> guard.requireAckRunnerLease(session));
  assertThrows(BusinessException.class, () -> guard.requireReceiptRunnerLease(session));
  // Outbox maintenance transports may omit the lease header, but a presented expired lease still fails.
  request.removeHeader("X-Mavis-Runner-Lease");
  assertDoesNotThrow(() -> guard.requireReceiptRunnerLease(session));
  assertFalse(guard.requireAckRunnerLease(session));
  request.addHeader("X-Mavis-Runner-Lease", "lease-current");
  assertThrows(BusinessException.class, () -> guard.requireAckRunnerLease(session));
  assertThrows(BusinessException.class, () -> guard.requireReceiptRunnerLease(session));
 }

 @Test void presentedOwnerFenceAndRotationMustMatchPinnedLeaseIdentity() {
  var guard = new RunnerServiceAuthGuard(mock(AccessPolicyService.class));
  var request = new MockHttpServletRequest();
  ReflectionTestUtils.setField(guard, "httpServletRequest", request);
  ReflectionTestUtils.setField(guard, "runnerServiceKey", "fixture-key");
  request.addHeader("X-Mavis-Runner-Key", "fixture-key");
  var session = com.mavis.common.entity.RuntimeSession.builder()
      .id(java.util.UUID.randomUUID()).runnerOwnerId("worker-a").runnerLeaseToken("lease-current").runnerFenceToken(7L)
      .runnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60)).build();
  request.addHeader("X-Mavis-Runner-Lease", "lease-current");
  // Old v1 Runners present only the lease token.
  assertTrue(guard.hasRunnerLease(session));
  request.addHeader("X-Mavis-Runner-Owner", "worker-b");
  assertFalse(guard.hasRunnerLease(session));
  var ownerLost = assertThrows(BusinessException.class, () -> guard.requireRunnerLease(session));
  assertEquals("RUNNER_OWNERSHIP_LOST", ownerLost.getStableCode());
  request.removeHeader("X-Mavis-Runner-Owner");
  request.addHeader("X-Mavis-Runner-Owner", "worker-a");
  request.addHeader("X-Mavis-Runner-Fence", "8");
  assertFalse(guard.hasRunnerLease(session));
  assertThrows(BusinessException.class, () -> guard.requireRunnerLease(session));
  request.removeHeader("X-Mavis-Runner-Fence");
  request.addHeader("X-Mavis-Runner-Fence", "not-a-number");
  assertFalse(guard.hasRunnerLease(session));
  request.removeHeader("X-Mavis-Runner-Fence");
  request.addHeader("X-Mavis-Runner-Fence", "7");
  assertTrue(guard.hasRunnerLease(session));
  request.removeHeader("X-Mavis-Runner-Lease");
  request.addHeader("X-Mavis-Runner-Lease", "lease-rotated-old");
  assertFalse(guard.hasRunnerLease(session));
  // Legacy sessions without any lease token remain compatible even with an old timestamp.
  request.removeHeader("X-Mavis-Runner-Lease");
  request.removeHeader("X-Mavis-Runner-Owner");
  request.removeHeader("X-Mavis-Runner-Fence");
  var legacy = com.mavis.common.entity.RuntimeSession.builder()
      .id(java.util.UUID.randomUUID()).runnerLeaseExpiresAt(java.time.OffsetDateTime.now().minusDays(1)).build();
  assertTrue(guard.hasRunnerLease(legacy));
  assertDoesNotThrow(() -> guard.requireRunnerLease(legacy));
 }
}
