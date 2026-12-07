package com.mavis.common.utils;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import static org.assertj.core.api.Assertions.*;
class GitHubRepositoryUrlsTest {
    @Test void canonicalIdentityAcceptsEquivalentGitHubRootUrls() {
        assertThat(GitHubRepositoryUrls.requireSame("https://github.com/OWNER/Repo.git", "https://github.com/owner/repo/"))
                .isEqualTo("https://github.com/owner/repo");
        assertThat(GitHubRepositoryUrls.normalize(null)).isNull();
    }
    @Test void rejectsNonRootAndUnsafeUrls() {
        for (String url : java.util.List.of("http://github.com/a/b", "https://other.test/a/b", "https://github.com/a/b/tree/main",
                "https://user:secret@github.com/a/b", "https://github.com/a/b?ref=main", "https://github.com/a/..")) {
            assertThatThrownBy(() -> GitHubRepositoryUrls.normalize(url)).isInstanceOf(BusinessException.class);
        }
    }

    @ParameterizedTest(name = "UT-MT-01 [{0}] bound={1}, requested={2} -> {3}")
    @CsvSource(nullValues = "NULL", value = {
            "UTCID01_N_FirstBindNull, NULL, https://github.com/Mavis-Org/Spring_Demo.git, https://github.com/mavis-org/spring_demo",
            "UTCID02_N_FirstBindBlank, '   ', '  https://github.com/Mavis.Org/Repo-1///  ', https://github.com/mavis.org/repo-1",
            "UTCID04_N_EquivalentCaseAndGit, https://github.com/MAVIS/Lab-02.git, https://github.com/mavis/lab-02/, https://github.com/mavis/lab-02",
            "UTCID05_B_IdenticalCanonical, https://github.com/mavis/lab1, https://github.com/mavis/lab1, https://github.com/mavis/lab1"
    })
    @DisplayName("UT-MT-01 [UTCID01_N, UTCID02_N, UTCID04_N, UTCID05_B]: requireSame accepts valid first-bind and canonical-equivalent GitHub URLs")
    void utMt01_requireSameAcceptsValidAndEquivalentUrls(String caseId, String bound, String requested, String expected) {
        assertThat(GitHubRepositoryUrls.requireSame(bound, requested)).isEqualTo(expected);
    }

    @ParameterizedTest(name = "UT-MT-01 [{0}] invalid requested={1} -> BAD_REQUEST")
    @CsvSource(nullValues = "NULL", value = {
            "UTCID06_B_Fragment, https://github.com/owner/repo#readme",
            "UTCID08_A_NullRequested, NULL",
            "UTCID09_A_BlankRequested, '   '",
            "UTCID10_B_ExplicitPort, https://github.com:443/owner/repo",
            "UTCID11_B_DotSegment, https://github.com/owner/.",
            "UTCID12_A_MalformedSpace, 'https://github.com/owner/my repo'"
    })
    @DisplayName("UT-MT-01 [UTCID06_B, UTCID08_A..12_A]: requireSame rejects fragment, null, blank, explicit port, dot segment, and malformed URLs")
    void utMt01_requireSameRejectsInvalidRequestedUrls(String caseId, String requested) {
        assertThatThrownBy(() -> GitHubRepositoryUrls.requireSame("https://github.com/owner/repo", requested))
                .isInstanceOfSatisfying(BusinessException.class,
                        err -> assertThat(err.getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }

    @Test
    @DisplayName("UT-MT-01 [UTCID03_A]: requireSame blocks switching to a different curated repository (TC-F02-005, BR-04)")
    void utMt01_utcid03_rejectsDifferentRepositoryMismatch() {
        assertThatThrownBy(() -> GitHubRepositoryUrls.requireSame(
                "https://github.com/mavis/lab1",
                "https://github.com/attacker/other-repo"))
                .isInstanceOfSatisfying(BusinessException.class,
                        err -> assertThat(err.getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }

    @ParameterizedTest(name = "UT-MT-01 [UTCID07_A] invalid bound={0} -> BAD_REQUEST")
    @ValueSource(strings = {"http://github.com/a/b", "https://gitlab.com/a/b"})
    @DisplayName("UT-MT-01 [UTCID07_A]: requireSame rejects invalid non-HTTPS/non-GitHub bound URL")
    void utMt01_utcid07_rejectsInvalidBoundUrl(String invalidBound) {
        assertThatThrownBy(() -> GitHubRepositoryUrls.requireSame(invalidBound, "https://github.com/a/b"))
                .isInstanceOfSatisfying(BusinessException.class,
                        err -> assertThat(err.getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }
}
