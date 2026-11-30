package com.finance.finance.modules.auth.service;

import static com.finance.finance.SessionTestTokens.issue;

import com.finance.finance.common.enums.SystemRole;
import com.finance.finance.common.enums.UserStatus;
import com.finance.finance.common.security.JwtTokenProvider;
import com.finance.finance.modules.auth.service.TokenService;
import com.finance.finance.modules.admin.service.AdminService;
import com.finance.finance.modules.audit.context.RequestContextFilter;
import com.finance.finance.modules.auth.dto.request.GoogleAuthRequest;
import com.finance.finance.modules.auth.dto.request.LoginRequest;
import com.finance.finance.modules.auth.dto.request.RefreshTokenRequest;
import com.finance.finance.modules.auth.exception.InvalidCredentialsException;
import com.finance.finance.modules.auth.exception.InvalidTokenException;
import com.finance.finance.modules.category.entity.Category;
import com.finance.finance.modules.category.repository.CategoryRepository;
import com.finance.finance.modules.user.entity.User;
import com.finance.finance.modules.user.repository.UserRepository;
import com.google.api.client.googleapis.auth.oauth2.GoogleIdToken;
import jakarta.servlet.http.Cookie;
import org.springframework.http.HttpHeaders;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;

import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static com.finance.finance.common.enums.CategoryKind.EXPENSE;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doReturn;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named = "DB_NAME", matches = "finora_phase1")
class AdminPhaseOneIntegrationTest {
    @Autowired WebApplicationContext web;
    @Autowired RequestContextFilter context;
    @Autowired UserRepository users;
    @Autowired CategoryRepository categories;
    @Autowired PasswordEncoder encoder;
    @Autowired JwtTokenProvider jwt;
    @Autowired TokenService testSessions;
    @Autowired AdminService admin;
    @Autowired JdbcTemplate jdbc;
    @Autowired TransactionTemplate tx;
    @MockitoSpyBean AuthService auth;
    @org.springframework.test.context.bean.override.mockito.MockitoBean
    com.finance.finance.common.service.EmailService mail;

    private MockMvc mvc;
    private User operator;

    @BeforeEach
    void setUp() {
        assertThat(jdbc.queryForObject("SELECT current_database()", String.class)).isEqualTo("finora_phase1");
        mvc = MockMvcBuilders.webAppContextSetup(web).addFilters(context).apply(springSecurity()).build();
        operator = users.findAll().stream().filter(User::isAdmin).findFirst().orElseThrow();
    }

    @Test
    void suspensionRevokesEverySessionAndUnlockRequiresAuthentication() throws Exception {
        User user = newUser();
        var session = auth.login(login(user), null);
        var rotated = auth.refreshToken(refresh(session.getRefreshToken()), null);
        var refresh = refresh(rotated.getRefreshToken());
        String bearer = "Bearer " + session.getAccessToken();
        mvc.perform(get("/api/v1/auth/devices").header("Authorization", bearer)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/admin/users").header("Authorization", bearer)).andExpect(status().isForbidden());

        String requestId = UUID.randomUUID().toString();
        mvc.perform(post("/api/v1/admin/users/{id}/toggle-block", user.getId())
                .header("Authorization", adminBearer()).header("X-Request-Id", requestId)
                .header("X-Forwarded-For", "203.0.113.55"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.userStatus").value("LOCKED"));
        assertThatThrownBy(() -> auth.login(login(user), null)).isInstanceOf(InvalidCredentialsException.class);
        assertThatThrownBy(() -> auth.refreshToken(refresh, null)).isInstanceOf(InvalidTokenException.class);
        mvc.perform(get("/api/v1/auth/devices").header("Authorization", bearer)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/auth/devices").header("Authorization", "Bearer " + rotated.getAccessToken()))
                .andExpect(status().isUnauthorized());

        var payload = new GoogleIdToken.Payload();
        payload.setSubject("test-" + user.getId());
        payload.setEmail(user.getEmail());
        payload.setEmailVerified(true);
        doReturn(payload).when(auth).verifyGoogleIdToken("synthetic-verified-google-token");
        var google = new GoogleAuthRequest();
        google.setIdToken("synthetic-verified-google-token");
        assertThatThrownBy(() -> auth.authenticateWithGoogle(google, null)).isInstanceOf(InvalidCredentialsException.class);

        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM ops.audit_logs
                WHERE request_id = ? AND actor_id = ? AND subject_user_id = ?
                AND outcome = 'SUCCESS' AND event_type = 'ADMIN_USER_SUSPENDED' AND ip_address = '127.0.0.1'
                AND reason_code = 'ADMIN_TOGGLE_BLOCK'
                """, Integer.class, requestId, operator.getId(), user.getId())).isEqualTo(1);

        mvc.perform(post("/api/v1/admin/users/{id}/toggle-block", user.getId()).header("Authorization", adminBearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.userStatus").value("ACTIVE"));
        assertThatThrownBy(() -> auth.refreshToken(refresh, null)).isInstanceOf(InvalidTokenException.class);
        mvc.perform(get("/api/v1/auth/devices").header("Authorization", bearer)).andExpect(status().isUnauthorized());
        assertThat(auth.authenticateWithGoogle(google, null).getAccessToken()).isNotBlank();
        assertThat(auth.login(login(user), null).getAccessToken()).isNotBlank();
    }

    @Test
    void refreshWaitsForConcurrentSuspension() throws Exception {
        User user = newUser();
        var session = auth.login(login(user), null);
        var request = refresh(session.getRefreshToken());
        try (var executor = Executors.newSingleThreadExecutor()) {
            var locked = new CountDownLatch(1);
            var pendingRefresh = executor.submit(() -> {
                assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
                assertThatThrownBy(() -> auth.refreshToken(request, null)).isInstanceOf(InvalidTokenException.class);
                return null;
            });
            tx.executeWithoutResult(status -> {
                admin.toggleBlockUser(user.getId());
                locked.countDown();
                // Wait until PostgreSQL reports that the competing request needs the user row.
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
                while (System.nanoTime() < deadline) {
                    jdbc.execute("SELECT pg_stat_clear_snapshot()");
                    boolean waiting = Boolean.TRUE.equals(jdbc.queryForObject("""
                            SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                            WHERE wait_event_type = 'Lock' AND query ILIKE '%from core.users%')
                            """, Boolean.class));
                    if (waiting) {
                        return;
                    }
                    try {
                        Thread.sleep(30);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        throw new AssertionError(e);
                    }
                }
                throw new AssertionError("Refresh did not wait for the suspension transaction");
            });
            pendingRefresh.get(10, TimeUnit.SECONDS);
        }
    }

    @Test
    void protectsSoleAdminAndAuditsRejectedMutations() throws Exception {
        String requestId = UUID.randomUUID().toString();
        mvc.perform(post("/api/v1/admin/users/{id}/toggle-block", operator.getId())
                .header("Authorization", adminBearer()).header("X-Request-Id", requestId))
                .andExpect(status().isForbidden());
        mvc.perform(delete("/api/v1/admin/users/{id}", operator.getId()).header("Authorization", adminBearer()))
                .andExpect(status().isForbidden());
        for (String body : new String[]{"{\"userStatus\":\"DISABLED\"}", "{\"systemRole\":\"USER\"}"}) {
            mvc.perform(put("/api/v1/admin/users/{id}", operator.getId()).header("Authorization", adminBearer())
                    .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isForbidden());
        }
        assertThat(users.findById(operator.getId()).orElseThrow().getUserStatus()).isEqualTo(UserStatus.ACTIVE);
        assertThat(users.findAll().stream().filter(user -> user.getSystemRole() == SystemRole.ADMIN)).hasSize(1);
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM ops.audit_logs WHERE request_id = ? AND actor_id = ?
                AND entity_id = ? AND outcome = 'DENIED'
                """, Integer.class, requestId, operator.getId(), operator.getId())).isEqualTo(1);
    }

    @Test
    void categoryOwnershipAndMetricContracts() throws Exception {
        var personal = categories.saveAndFlush(Category.builder().userId(newUser().getId())
                .name("Personal").kind(EXPENSE).build());
        String systemCode = "SYS_TEST_" + UUID.randomUUID().toString().replace("-", "");
        String body = "{\"name\":\"Test category\",\"kind\":\"EXPENSE\",\"code\":\"" + systemCode + "\"}";
        mvc.perform(put("/api/v1/admin/categories/{id}", personal.getId()).header("Authorization", adminBearer())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isBadRequest());
        mvc.perform(delete("/api/v1/admin/categories/{id}", personal.getId()).header("Authorization", adminBearer()))
                .andExpect(status().isBadRequest());
        assertThat(categories.findById(personal.getId()).orElseThrow().getDeletedAt()).isNull();
        mvc.perform(post("/api/v1/admin/categories").header("Authorization", adminBearer())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk());
        mvc.perform(post("/api/v1/admin/categories").header("Authorization", adminBearer())
                .contentType(MediaType.APPLICATION_JSON).content(body.replace(systemCode, systemCode + "B")))
                .andExpect(status().isBadRequest());
        var id = jdbc.queryForObject("SELECT id FROM core.categories WHERE code = ?", UUID.class, systemCode);
        mvc.perform(put("/api/v1/admin/categories/{id}", id).header("Authorization", adminBearer())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk());
        mvc.perform(delete("/api/v1/admin/categories/{id}", id).header("Authorization", adminBearer()))
                .andExpect(status().isNoContent());
        assertThat(categories.findById(id).orElseThrow().getDeletedAt()).isNotNull();
        mvc.perform(get("/api/v1/admin/dashboard/overview").header("Authorization", adminBearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.transactionsToday").doesNotExist())
                .andExpect(jsonPath("$.transactionActivity").doesNotExist());
        mvc.perform(get("/api/v1/admin/analytics").header("Authorization", adminBearer()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.retentionRate").doesNotExist());
    }

    @Test
    void auditSuccessRollsBackWithMutationAndDoesNotStoreUserInput() throws Exception {
        User user = newUser();
        tx.executeWithoutResult(status -> {
            admin.toggleBlockUser(user.getId());
            status.setRollbackOnly();
        });
        assertThat(users.findById(user.getId()).orElseThrow().getUserStatus()).isEqualTo(UserStatus.ACTIVE);
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM ops.audit_logs
                WHERE entity_id = ? AND event_type = 'ADMIN_USER_SUSPENDED'
                """, Integer.class, user.getId())).isZero();

        String requestId = UUID.randomUUID().toString();
        mvc.perform(put("/api/v1/admin/users/{id}", user.getId()).header("Authorization", adminBearer())
                .header("X-Request-Id", requestId).contentType(MediaType.APPLICATION_JSON)
                .content("{\"note\":\"SYNTHETIC_SECRET_DO_NOT_PERSIST\"}")).andExpect(status().isOk());
        String auditRow = jdbc.queryForObject("""
                SELECT to_jsonb(a)::text FROM ops.audit_logs a
                WHERE request_id = ? AND event_type = 'ADMIN_RESOURCE_MUTATION'
                """, String.class, requestId);
        assertThat(auditRow).doesNotContain("SYNTHETIC_SECRET_DO_NOT_PERSIST", "Bearer ");
    }

    @Test
    void inactiveDisabledAndDeletedAccountsCannotResumeSessions() throws Exception {
        for (UserStatus unavailable : new UserStatus[]{UserStatus.INACTIVE, UserStatus.DISABLED, UserStatus.DELETED}) {
            User user = newUser();
            var session = auth.login(login(user), null);
            var mutation = unavailable == UserStatus.DELETED
                    ? delete("/api/v1/admin/users/{id}", user.getId())
                    : put("/api/v1/admin/users/{id}", user.getId()).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"userStatus\":\"" + unavailable.name() + "\"}");
            mvc.perform(mutation.header("Authorization", adminBearer())).andExpect(status().isOk());
            mvc.perform(post("/api/v1/admin/users/{id}/toggle-block", user.getId())
                    .header("Authorization", adminBearer()))
                    .andExpect(unavailable == UserStatus.DELETED ? status().isBadRequest() : status().isForbidden());
            assertThatThrownBy(() -> auth.login(login(user), null)).isInstanceOf(InvalidCredentialsException.class);
            assertThatThrownBy(() -> auth.refreshToken(refresh(session.getRefreshToken()), null))
                    .isInstanceOf(InvalidTokenException.class);
            mvc.perform(get("/api/v1/auth/devices").header("Authorization", "Bearer " + session.getAccessToken()))
                    .andExpect(status().isUnauthorized());
        }
    }

    private User newUser() {
        return users.saveAndFlush(User.builder().email(UUID.randomUUID() + "@example.test")
                .passwordHash(encoder.encode("phase1-password")).emailVerified(true).build());
    }

    @Test
    void webRefreshRotatesHttpOnlyCookieAndLogoutClearsIt() throws Exception {
        User member = newUser();
        String loginJson = String.format("""
                {"login":"%s","password":"phase1-password"}
                """, member.getEmail());
        var login = mvc.perform(post("/api/v1/auth/login").header("X-Finora-Session", "web")
                        .header("Sec-Fetch-Site", "same-origin")
                        .contentType(MediaType.APPLICATION_JSON).content(loginJson))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.tokens.access_token").isString())
                .andExpect(jsonPath("$.data.tokens.refresh_token").doesNotExist())
                .andReturn().getResponse();
        String setCookie = login.getHeader(HttpHeaders.SET_COOKIE);
        assertThat(setCookie).contains("HttpOnly", "SameSite=Strict", "Path=/api/v1/auth");
        String first = setCookie.split(";", 2)[0].split("=", 2)[1];

        mvc.perform(post("/api/v1/auth/refresh").header("X-Finora-Session", "web")
                        .header("Sec-Fetch-Site", "cross-site"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/auth/refresh").header("X-Finora-Session", "web")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"refreshToken\":\"body-value\"}"))
                .andExpect(status().isUnauthorized());

        var rotated = mvc.perform(post("/api/v1/auth/refresh").header("X-Finora-Session", "web")
                        .cookie(new Cookie("finora_refresh", first)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.user.id").value(member.getId().toString()))
                .andExpect(jsonPath("$.data.refresh_token").doesNotExist())
                .andReturn().getResponse();
        assertThat(rotated.getHeader(HttpHeaders.SET_COOKIE)).contains("HttpOnly").doesNotContain(first);
        String access = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(rotated.getContentAsString()).path("data").path("access_token").asText();
        mvc.perform(post("/api/v1/auth/logout").header("X-Finora-Session", "web")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + access))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.SET_COOKIE, org.hamcrest.Matchers.containsString("Max-Age=0")));
    }

    @Test
    void nativeAuthKeepsRefreshTokenInResponseBody() throws Exception {
        User member = newUser();
        mvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON).content(String.format("""
                                {"login":"%s","password":"phase1-password"}
                                """, member.getEmail())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.tokens.refresh_token").isString())
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
    }

    @Test
    void logoutRevokesOnlyCurrentSessionUnlessAllDevicesIsRequested() throws Exception {
        User member = newUser();
        var first = auth.login(login(member), null);
        var second = auth.login(login(member), null);
        var rotatedFirst = auth.refreshToken(refresh(first.getRefreshToken()), null);
        assertThat(jwt.verifyAccess(first.getAccessToken()).sessionId())
                .isEqualTo(jwt.verifyAccess(rotatedFirst.getAccessToken()).sessionId())
                .isNotEqualTo(jwt.verifyAccess(second.getAccessToken()).sessionId());

        assertAccess(first.getAccessToken(), 200);
        logout(first.getAccessToken(), false);
        assertAccess(first.getAccessToken(), 401);
        assertAccess(rotatedFirst.getAccessToken(), 401);
        assertThatThrownBy(() -> auth.refreshToken(refresh(rotatedFirst.getRefreshToken()), null))
                .isInstanceOf(InvalidTokenException.class);
        assertAccess(second.getAccessToken(), 200);
        var rotatedSecond = auth.refreshToken(refresh(second.getRefreshToken()), null);
        var third = auth.login(login(member), null);

        logout(rotatedSecond.getAccessToken(), true);
        assertAccess(rotatedSecond.getAccessToken(), 401);
        assertAccess(third.getAccessToken(), 401);
        assertThatThrownBy(() -> auth.refreshToken(refresh(third.getRefreshToken()), null))
                .isInstanceOf(InvalidTokenException.class);
        assertAccess(auth.login(login(member), null).getAccessToken(), 200);
    }

    @Test
    void refreshTokensAreStoredAsHashesBeforeAndAfterRotation() throws Exception {
        User member = newUser();
        var issued = auth.login(login(member), null);
        var rotated = auth.refreshToken(refresh(issued.getRefreshToken()), null);
        var stored = jdbc.queryForList(
                "SELECT token_hash FROM core.refresh_tokens WHERE user_id = ?", String.class, member.getId());

        assertThat(stored).containsExactlyInAnyOrder(
                jdbc.queryForObject("SELECT encode(sha256(convert_to(?, 'UTF8')), 'hex')",
                        String.class, issued.getRefreshToken()),
                jdbc.queryForObject("SELECT encode(sha256(convert_to(?, 'UTF8')), 'hex')",
                        String.class, rotated.getRefreshToken()));
        assertAccess(auth.refreshToken(refresh(rotated.getRefreshToken()), null).getAccessToken(), 200);
    }

    @Test
    void reusedRotatedTokenCommitsRevocationOfOnlyItsOwnSession() throws Exception {
        User member = newUser();
        var first = auth.login(login(member), null);
        var second = auth.login(login(member), null);
        var rotated = auth.refreshToken(refresh(first.getRefreshToken()), null);
        var newest = auth.refreshToken(refresh(rotated.getRefreshToken()), null);

        mvc.perform(post("/api/v1/auth/refresh").contentType(MediaType.APPLICATION_JSON)
                        .content(String.format("""
                                {"refreshToken":"%s"}
                                """, first.getRefreshToken())))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.errorCode").value("INVALID_TOKEN"));
        assertAccess(newest.getAccessToken(), 401);
        assertThatThrownBy(() -> auth.refreshToken(refresh(newest.getRefreshToken()), null))
                .isInstanceOf(InvalidTokenException.class);
        assertAccess(second.getAccessToken(), 200);
        assertAccess(auth.refreshToken(refresh(second.getRefreshToken()), null).getAccessToken(), 200);
    }

    @Test
    void parentResetRevokesOnlyChildAccountSessions() throws Exception {
        User parent = newUser();
        User child = newUser();
        UUID groupId = jdbc.queryForObject("""
                INSERT INTO core.groups(name,group_type,owner_id,base_currency)
                VALUES ('Test family','FAMILY',?,'VND') RETURNING id
                """, UUID.class, parent.getId());
        jdbc.update("INSERT INTO core.group_members(group_id,user_id,role) VALUES (?,?,'OWNER')",
                groupId, parent.getId());
        UUID walletId = jdbc.queryForObject("""
                INSERT INTO core.child_wallets(group_id,child_name,date_of_birth,privacy_level,user_id)
                VALUES (?,'Test child',DATE '2016-01-01','PARENT_SUPERVISED',?) RETURNING id
                """, UUID.class, groupId, child.getId());
        var parentSession = auth.login(login(parent), null);
        var firstChildSession = auth.login(login(child), null);
        var secondChildSession = auth.login(login(child), null);
        assertAccess(firstChildSession.getAccessToken(), 200);
        assertAccess(secondChildSession.getAccessToken(), 200);

        String newPassword = "NewChild1!";
        mvc.perform(put("/api/v1/groups/{groupId}/child-wallets/{walletId}/reset-password", groupId, walletId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + parentSession.getAccessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(java.util.Map.of("newPassword", newPassword))))
                .andExpect(status().isOk());

        assertAccess(firstChildSession.getAccessToken(), 401);
        assertAccess(secondChildSession.getAccessToken(), 401);
        assertThatThrownBy(() -> auth.refreshToken(refresh(firstChildSession.getRefreshToken()), null))
                .isInstanceOf(InvalidTokenException.class);
        assertThatThrownBy(() -> auth.refreshToken(refresh(secondChildSession.getRefreshToken()), null))
                .isInstanceOf(InvalidTokenException.class);
        assertAccess(parentSession.getAccessToken(), 200);
        assertAccess(auth.refreshToken(refresh(parentSession.getRefreshToken()), null).getAccessToken(), 200);
        assertThatThrownBy(() -> auth.login(login(child), null)).isInstanceOf(InvalidCredentialsException.class);
        var newLogin = login(child);
        newLogin.setPassword(newPassword);
        assertAccess(auth.login(newLogin, null).getAccessToken(), 200);
    }

    private void logout(String token, boolean allDevices) throws Exception {
        mvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON).content(String.format("""
                                {"all_devices":%s}
                                """, allDevices)))
                .andExpect(status().isOk());
    }

    private void assertAccess(String token, int expectedStatus) throws Exception {
        mvc.perform(get("/api/v1/auth/devices").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().is(expectedStatus));
    }

    @Test
    void resetOtpIsAccountBoundSingleUseAndAttemptsPersist() throws Exception {
        User owner = newUser();
        User other = newUser();
        var previous = auth.login(login(owner), null);
        String code = issueResetCode(owner);
        resetPassword(other.getEmail(), code).andExpect(status().isUnauthorized());
        resetPassword(null, code).andExpect(status().isUnauthorized());
        resetPassword(owner.getEmail(), code).andExpect(status().isOk());
        resetPassword(owner.getEmail(), code).andExpect(status().isUnauthorized());
        assertAccess(previous.getAccessToken(), 401);
        assertThatThrownBy(() -> auth.refreshToken(refresh(previous.getRefreshToken()), null))
                .isInstanceOf(InvalidTokenException.class);
        assertThat(encoder.matches("ResetExample1!", users.findById(owner.getId()).orElseThrow().getPasswordHash())).isTrue();

        String limitedCode = issueResetCode(other);
        String wrongCode = limitedCode.equals("123456") ? "123457" : "123456";
        for (int i = 0; i < 5; i++) resetPassword(other.getEmail(), wrongCode).andExpect(status().isUnauthorized());
        resetPassword(other.getEmail(), limitedCode).andExpect(status().isUnauthorized());
    }

    @Test
    void loginOtpUsesSeparatePurposeFromPasswordRecovery() throws Exception {
        User member = newUser();
        member.setMfaEnabled(true);
        users.saveAndFlush(member);
        String passwordResetCode = issueResetCode(member);
        String body = json(java.util.Map.of("login", member.getEmail(), "password", "phase1-password"));
        mvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.requires2fa").value(true))
                .andExpect(jsonPath("$.data.tokens").doesNotExist());

        var otp = org.mockito.ArgumentCaptor.forClass(String.class);
        org.mockito.Mockito.verify(mail).sendVerificationOtpEmail(
                org.mockito.ArgumentMatchers.eq(member.getEmail()), org.mockito.ArgumentMatchers.any(), otp.capture());
        if (!passwordResetCode.equals(otp.getValue())) {
            var wrongPurpose = login(member);
            wrongPurpose.setOtp(passwordResetCode);
            assertThatThrownBy(() -> auth.login(wrongPurpose, null)).isInstanceOf(InvalidTokenException.class);
        }
        var completion = login(member);
        completion.setOtp(otp.getValue());
        assertAccess(auth.login(completion, null).getAccessToken(), 200);
        assertThatThrownBy(() -> auth.login(completion, null)).isInstanceOf(InvalidTokenException.class);
    }

    @Test
    void profileCannotOverwritePasswordAndVerifiedChangeRevokesExistingSessions() throws Exception {
        User member = newUser();
        var first = auth.login(login(member), null);
        var second = auth.login(login(member), null);
        mvc.perform(put("/api/v1/users/me").header("Authorization", "Bearer " + first.getAccessToken())
                        .contentType(MediaType.APPLICATION_JSON).content(json(java.util.Map.of("password", "NewExample1!"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errorCode").value("PASSWORD_CHANGE_REQUIRES_VERIFICATION"));

        mvc.perform(post("/api/v1/users/me/change-password").header("Authorization", "Bearer " + first.getAccessToken())
                        .contentType(MediaType.APPLICATION_JSON).content(json(java.util.Map.of(
                                "currentPassword", "phase1-password", "newPassword", "NewExample1!"))))
                .andExpect(status().isOk());
        assertAccess(first.getAccessToken(), 401);
        assertAccess(second.getAccessToken(), 401);
        assertThatThrownBy(() -> auth.refreshToken(refresh(second.getRefreshToken()), null))
                .isInstanceOf(InvalidTokenException.class);

        User firstSetup = users.saveAndFlush(User.builder().email(UUID.randomUUID() + "@example.test")
                .emailVerified(true).build());
        mvc.perform(put("/api/v1/users/me").header("Authorization", "Bearer " + issue(jwt, testSessions, firstSetup))
                        .contentType(MediaType.APPLICATION_JSON).content(json(java.util.Map.of("password", "NewExample1!"))))
                .andExpect(status().isOk());
        assertThat(encoder.matches("NewExample1!", users.findById(firstSetup.getId()).orElseThrow().getPasswordHash())).isTrue();
    }

    @Test
    void avatarCleanupKeepsExternalAndOtherUsersFilesAndDeletesOwnedUpload() throws Exception {
        User member = newUser();
        String authHeader = "Bearer " + issue(jwt, testSessions, member);
        var avatarRoot = java.nio.file.Files.createDirectories(java.nio.file.Path.of("uploads", "avatars"));
        var outside = java.nio.file.Files.createTempFile("finora-avatar-review-", ".jpg");
        var other = avatarRoot.resolve(UUID.randomUUID() + "_" + UUID.randomUUID() + ".jpg");
        var owned = avatarRoot.resolve(member.getId() + "_" + UUID.randomUUID() + ".jpg");
        try {
            java.nio.file.Files.createFile(other);
            java.nio.file.Files.createFile(owned);
            for (String url : java.util.List.of(outside.toAbsolutePath().toString(), "/uploads/avatars/" + other.getFileName(),
                    "/uploads/avatars/" + owned.getFileName())) {
                mvc.perform(put("/api/v1/users/me").header("Authorization", authHeader)
                                .contentType(MediaType.APPLICATION_JSON).content(json(java.util.Map.of("avatarUrl", url))))
                        .andExpect(status().isOk());
                mvc.perform(delete("/api/v1/users/me/avatar").header("Authorization", authHeader))
                        .andExpect(status().isNoContent());
            }
            assertThat(outside).exists();
            assertThat(other).exists();
            assertThat(owned).doesNotExist();
        } finally {
            java.nio.file.Files.deleteIfExists(owned);
            java.nio.file.Files.deleteIfExists(other);
            java.nio.file.Files.deleteIfExists(outside);
        }
    }

    @Test
    void userSearchReturnsOnlyInvitationFields() throws Exception {
        User member = newUser();
        User target = newUser();
        target.setDateOfBirth(java.time.LocalDate.of(1995, 1, 1));
        target.setPhone("0900000000");
        target.setMfaEnabled(true);
        users.saveAndFlush(target);
        mvc.perform(get("/api/v1/users/search").param("q", target.getEmail())
                        .header("Authorization", "Bearer " + issue(jwt, testSessions, member)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(target.getId().toString()))
                .andExpect(jsonPath("$[0].email").value(target.getEmail()))
                .andExpect(jsonPath("$[0].dateOfBirth").doesNotExist())
                .andExpect(jsonPath("$[0].phone").doesNotExist())
                .andExpect(jsonPath("$[0].mfaEnabled").doesNotExist());
    }

    private String issueResetCode(User user) throws Exception {
        mvc.perform(post("/api/v1/auth/forgot-password").contentType(MediaType.APPLICATION_JSON)
                        .content(json(java.util.Map.of("email", user.getEmail()))))
                .andExpect(status().isOk());
        var code = org.mockito.ArgumentCaptor.forClass(String.class);
        org.mockito.Mockito.verify(mail).sendPasswordResetOtpEmail(
                org.mockito.ArgumentMatchers.eq(user.getEmail()), org.mockito.ArgumentMatchers.any(), code.capture());
        return code.getValue();
    }

    private org.springframework.test.web.servlet.ResultActions resetPassword(String email, String code) throws Exception {
        var body = new java.util.HashMap<String, String>();
        if (email != null) body.put("email", email);
        body.put("token", code);
        body.put("newPassword", "ResetExample1!");
        return mvc.perform(post("/api/v1/auth/reset-password").contentType(MediaType.APPLICATION_JSON).content(json(body)));
    }

    private String json(Object value) throws Exception {
        return new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(value);
    }

    @Test
    void deviceListCountsDistinctActiveSessionsAndIdentifiesTheRequestSession() throws Exception {
        User member = newUser();
        var request = login(member);
        request.setDeviceName("Finora Android");
        var first = auth.login(request, null);
        var second = auth.login(request, null);
        var expired = auth.login(request, null);
        UUID firstSession = jwt.verifyAccess(first.getAccessToken()).sessionId();
        UUID secondSession = jwt.verifyAccess(second.getAccessToken()).sessionId();
        UUID expiredSession = jwt.verifyAccess(expired.getAccessToken()).sessionId();
        jdbc.update("UPDATE core.refresh_tokens SET expires_at = now() - interval '1 minute' WHERE session_id = ?", expiredSession);
        var refreshed = auth.refreshToken(refresh(first.getRefreshToken()), null);

        mvc.perform(get("/api/v1/auth/devices").header("Authorization", "Bearer " + second.getAccessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalDevices").value(2))
                .andExpect(jsonPath("$.devices[0].id").value(firstSession.toString()))
                .andExpect(jsonPath("$.devices[0].deviceName").value("Finora Android"))
                .andExpect(jsonPath("$.devices[0].current").value(false))
                .andExpect(jsonPath("$.devices[1].id").value(secondSession.toString()))
                .andExpect(jsonPath("$.devices[1].current").value(true))
                .andExpect(jsonPath("$.history.length()").value(1))
                .andExpect(jsonPath("$.history[0].id").value(expiredSession.toString()))
                .andExpect(jsonPath("$.history[0].status").value("EXPIRED"));

        logout(second.getAccessToken(), false);
        mvc.perform(get("/api/v1/auth/devices").header("Authorization", "Bearer " + refreshed.getAccessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalDevices").value(1))
                .andExpect(jsonPath("$.devices[0].id").value(firstSession.toString()))
                .andExpect(jsonPath("$.devices[0].current").value(true))
                .andExpect(jsonPath("$.history.length()").value(2))
                .andExpect(jsonPath("$.history[0].id").value(secondSession.toString()))
                .andExpect(jsonPath("$.history[0].deviceName").value("Finora Android"))
                .andExpect(jsonPath("$.history[0].status").value("LOGGED_OUT"))
                .andExpect(jsonPath("$.history[0].endedAt").isString())
                .andExpect(jsonPath("$.history[1].status").value("EXPIRED"));
    }

    private LoginRequest login(User user) {
        var request = new LoginRequest();
        request.setLogin(user.getEmail());
        request.setPassword("phase1-password");
        return request;
    }

    private RefreshTokenRequest refresh(String token) {
        var request = new RefreshTokenRequest();
        request.setRefreshToken(token);
        return request;
    }

    private String adminBearer() {
        return "Bearer " + issue(jwt, testSessions, operator);
    }
}
