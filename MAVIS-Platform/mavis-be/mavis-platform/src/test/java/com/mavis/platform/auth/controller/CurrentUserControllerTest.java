package com.mavis.platform.auth.controller;
import com.mavis.common.entity.*;
import com.mavis.common.exception.*;
import com.mavis.common.repository.UserRepository;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.platform.security.jwt.RefreshSessionService;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.crypto.password.PasswordEncoder;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
class CurrentUserControllerTest {
    @Test void currentUserIsLoadedThroughActiveUserPolicyAndContainsNoToken() {
        var policy=mock(AccessPolicyService.class);var user=User.builder().id(UUID.randomUUID()).email("test@example.invalid").fullName("Test").role(Role.builder().code("STUDENT").build()).build();
        when(policy.requireCurrentActiveUser()).thenReturn(user);var view=new CurrentUserController(policy,mock(UserRepository.class),mock(PasswordEncoder.class)).me().getData();
        assertEquals(user.getId(),view.id());assertEquals("STUDENT",view.role());assertEquals(6,view.getClass().getRecordComponents().length);
    }
    @Test void inactiveOrUnauthenticatedUserIsRejected() {
        var policy=mock(AccessPolicyService.class);doThrow(new BusinessException(ErrorCode.UNAUTHORIZED)).when(policy).requireCurrentActiveUser();
        assertThrows(BusinessException.class,()->new CurrentUserController(policy,mock(UserRepository.class),mock(PasswordEncoder.class)).me());
    }
    @Test void emptyAvatarBytesReturnBadRequestInsteadOfPayloadTooLarge() {
        var policy=mock(AccessPolicyService.class);
        var user=User.builder().id(UUID.randomUUID()).email("test@example.invalid").fullName("Test").role(Role.builder().code("STUDENT").build()).build();
        when(policy.requireCurrentActiveUser()).thenReturn(user);
        var controller=new CurrentUserController(policy,mock(UserRepository.class),mock(PasswordEncoder.class));
        var zeroStreamFile=new MockMultipartFile("file","empty.png","image/png",new byte[0]) {
            @Override public boolean isEmpty() { return false; }
        };
        var ex=assertThrows(BusinessException.class,()->controller.uploadAvatar(zeroStreamFile));
        assertEquals(ErrorCode.BAD_REQUEST,ex.getErrorCode());
        assertEquals("AVATAR_EMPTY_OR_CORRUPT",ex.getStableCode());
    }
    @Test void passwordChangeRevokesOtherRefreshSessions() {
        var policy=mock(AccessPolicyService.class);
        var users=mock(UserRepository.class);
        var passwords=mock(PasswordEncoder.class);
        var refreshSessions=mock(RefreshSessionService.class);
        var userId=UUID.randomUUID();
        var user=User.builder().id(userId).email("test@example.invalid").fullName("Test").passwordHash("old-hash").role(Role.builder().code("STUDENT").build()).build();
        when(policy.requireCurrentActiveUser()).thenReturn(user);
        when(passwords.matches("old-pass","old-hash")).thenReturn(true);
        when(passwords.matches("new-pass","old-hash")).thenReturn(false);
        when(passwords.encode("new-pass")).thenReturn("new-hash");
        var controller=new CurrentUserController(policy,users,passwords,refreshSessions,System.getProperty("java.io.tmpdir")+"/mavis-uploads");
        controller.update(new CurrentUserController.UpdateProfileRequest("Test","old-pass","new-pass"),"current-refresh-token");
        verify(refreshSessions).revokeAllExcept(userId,"current-refresh-token");
    }
}
