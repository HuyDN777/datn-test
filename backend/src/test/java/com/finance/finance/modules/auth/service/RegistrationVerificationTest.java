package com.finance.finance.modules.auth.service;

import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.common.security.JwtTokenProvider;
import com.finance.finance.modules.admin.service.SystemConfigService;
import com.finance.finance.modules.audit.service.SystemAuditService;
import com.finance.finance.modules.auth.dto.request.RegisterRequest;
import com.finance.finance.modules.auth.entity.AuthToken;
import com.finance.finance.modules.auth.repository.AuthTokenRepository;
import com.finance.finance.modules.group.repository.ChildWalletRepository;
import com.finance.finance.modules.notification.service.NotificationService;
import com.finance.finance.modules.user.dto.response.UserResponse;
import com.finance.finance.modules.user.entity.User;
import com.finance.finance.modules.user.mapper.UserMapper;
import com.finance.finance.modules.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static com.finance.finance.common.enums.TokenType.EMAIL_VERIFICATION;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class RegistrationVerificationTest {

    private static final String EMAIL = "member@example.com";
    private static final String OTP = "123456";
    private static final String PROOF = "verification-token";
    private static final String STORED_PROOF = "registration:proof-hash";

    @Mock UserRepository users;
    @Mock AuthTokenRepository tokens;
    @Mock TokenService tokenService;
    @Mock SystemConfigService settings;
    @Mock SystemAuditService audit;
    @Mock PasswordEncoder passwordEncoder;
    @Mock JwtTokenProvider jwt;
    @Mock UserMapper userMapper;
    @Mock ChildWalletRepository childWallets;
    @Mock NotificationService notifications;
    @InjectMocks AuthService auth;

    @Test
    void confirmingOtpReplacesItWithAnEmailVerificationToken() {
        AuthToken challenge = AuthToken.builder()
                .token(OTP).expiresAt(Instant.now().plusSeconds(30)).build();
        Instant otpExpiry = challenge.getExpiresAt();
        when(tokens.lockByEmailAndTokenAndTokenType(EMAIL, OTP, EMAIL_VERIFICATION))
                .thenReturn(Optional.of(challenge));
        when(tokenService.generateSecureToken()).thenReturn(PROOF);
        when(tokenService.hashToken(PROOF)).thenReturn("proof-hash");

        assertThat(auth.verifyRegistrationOtp(" Member@Example.com ", OTP)).isEqualTo(PROOF);
        assertThat(challenge.getToken()).isEqualTo(STORED_PROOF);
        assertThat(challenge.getExpiresAt()).isAfter(otpExpiry);
        assertThat(challenge.isUsed()).isFalse();
    }

    @Test
    void registrationUsesTheConfirmationAndConsumesIt() {
        AuthToken confirmation = AuthToken.builder()
                .token(STORED_PROOF).expiresAt(Instant.now().plusSeconds(60)).build();
        when(tokenService.hashToken(PROOF)).thenReturn("proof-hash");
        when(tokens.lockByEmailAndTokenAndTokenType(EMAIL, STORED_PROOF, EMAIL_VERIFICATION))
                .thenReturn(Optional.of(confirmation));
        when(users.save(any(User.class))).thenAnswer(invocation -> {
            User user = invocation.getArgument(0);
            assertThat(user.isEmailVerified()).isTrue();
            user.setId(UUID.randomUUID());
            return user;
        });
        when(tokenService.createRefreshToken(any(User.class), isNull(), any()))
                .thenReturn(new TokenService.IssuedRefreshToken("refresh", UUID.randomUUID(), null));
        when(userMapper.toResponse(any(User.class))).thenReturn(UserResponse.builder().build());

        assertThat(auth.register(request(EMAIL, PROOF), null).getRefreshToken()).isEqualTo("refresh");
        assertThat(confirmation.isUsed()).isTrue();
        assertThatThrownBy(() -> auth.register(request(EMAIL, PROOF), null))
                .isInstanceOfSatisfying(BusinessException.class, error ->
                        assertThat(error.getErrorCode()).isEqualTo("REGISTRATION_VERIFICATION_INVALID"));
    }

    @Test
    void registrationRejectsAnOtpOrConfirmationForAnotherEmail() {
        when(tokenService.hashToken(OTP)).thenReturn("otp-hash");
        when(tokenService.hashToken(PROOF)).thenReturn("proof-hash");
        when(tokens.lockByEmailAndTokenAndTokenType(EMAIL, "registration:otp-hash", EMAIL_VERIFICATION))
                .thenReturn(Optional.empty());
        when(tokens.lockByEmailAndTokenAndTokenType("other@example.com", STORED_PROOF, EMAIL_VERIFICATION))
                .thenReturn(Optional.empty());

        assertThatThrownBy(() -> auth.register(request(EMAIL, OTP), null))
                .isInstanceOfSatisfying(BusinessException.class, error ->
                        assertThat(error.getErrorCode()).isEqualTo("REGISTRATION_VERIFICATION_INVALID"));
        assertThatThrownBy(() -> auth.register(request("other@example.com", PROOF), null))
                .isInstanceOf(BusinessException.class);
        verify(users, never()).save(any(User.class));
    }

    private RegisterRequest request(String email, String confirmation) {
        RegisterRequest request = new RegisterRequest();
        request.setEmail(email);
        request.setFullName("Test Member");
        request.setPassword("ExamplePassword1!");
        request.setEmailVerificationToken(confirmation);
        return request;
    }
}
