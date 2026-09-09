package com.finance.finance.modules.auth.controller;

import com.finance.finance.modules.auth.dto.request.*;
import com.finance.finance.modules.auth.dto.response.AuthResponse;
import com.finance.finance.modules.auth.dto.response.MessageResponse;
import com.finance.finance.modules.auth.service.AuthService;
import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.common.security.JwtAuthenticationFilter;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import java.time.Duration;
import com.finance.finance.modules.user.entity.User;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Controller for authentication endpoints
 */
@Slf4j
@RestController
@RequestMapping("/api/v1/auth")
@RequiredArgsConstructor
public class AuthController {

    private static final String REFRESH_COOKIE = "finora_refresh";
    private final AuthService authService;
    @Value("${app.auth.web-cookie-secure:false}") private boolean secureWebCookie;
    @Value("${app.jwt.refresh-token-expiration}") private long refreshTokenExpiration;

    /**
     * Send OTP for email verification before registration
     * POST /api/v1/auth/send-register-otp
     */
    @PostMapping("/send-register-otp")
    public ResponseEntity<Map<String, Object>> sendRegisterOtp(@RequestBody Map<String, String> body) {
        String email = body.get("email");
        log.info("Send register OTP request received for email: {}", email);

        if (email == null || email.isBlank()) {
            Map<String, Object> errResponse = new HashMap<>();
            errResponse.put("success", false);
            errResponse.put("message", "Vui lòng nhập email hợp lệ");
            return ResponseEntity.badRequest().body(errResponse);
        }

        MessageResponse messageResponse = authService.sendRegistrationOtp(email);

        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        response.put("message", messageResponse.getMessage());

        return ResponseEntity.ok(response);
    }

    /**
     * Verify OTP for email verification before registration
     * POST /api/v1/auth/verify-register-otp
     */
    @PostMapping("/verify-register-otp")
    public ResponseEntity<Map<String, Object>> verifyRegisterOtp(@RequestBody Map<String, String> body) {
        String email = body.get("email");
        String otp = body.get("otp");
        if (email == null || email.isBlank() || otp == null || otp.isBlank()) {
            Map<String, Object> errResponse = new HashMap<>();
            errResponse.put("success", false);
            errResponse.put("message", "Vui lòng nhập đầy đủ email và mã OTP 6 số");
            return ResponseEntity.badRequest().body(errResponse);
        }

        String emailVerificationToken = authService.verifyRegistrationOtp(email, otp);

        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        response.put("message", "Email đã được xác nhận thành công!");
        response.put("emailVerificationToken", emailVerificationToken);

        return ResponseEntity.ok(response);
    }

    /**
     * Register a new user
     * POST /api/v1/auth/register
     */
    @PostMapping("/register")
    public ResponseEntity<Map<String, Object>> register(@Valid @RequestBody RegisterRequest request,
            HttpServletRequest httpRequest, HttpServletResponse httpResponse) {
        boolean web = isWebSession(httpRequest);
        log.info("Register request received for email: {}", request.getEmail());
        
        AuthResponse authResponse = authService.register(request, httpRequest);
        
        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        storeWebRefresh(httpResponse, authResponse, web);
        response.put("data", buildAuthData(authResponse, web));
        response.put("message", authResponse.getMessage());
        
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    /**
     * Login with email and password
     * POST /api/v1/auth/login
     */
    @PostMapping("/login")
    public ResponseEntity<Map<String, Object>> login(
            @Valid @RequestBody LoginRequest request,
            HttpServletRequest httpRequest, HttpServletResponse httpResponse) {
        boolean web = isWebSession(httpRequest);
        log.info("Login request received for: {}", request.getLogin());
        
        AuthResponse authResponse = authService.login(request, httpRequest);
        
        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        storeWebRefresh(httpResponse, authResponse, web);
        response.put("data", buildAuthData(authResponse, web));
        
        return ResponseEntity.ok(response);
    }

    /**
     * Login or Register with Google ID Token
     * POST /api/v1/auth/google
     */
    @PostMapping("/google")
    public ResponseEntity<Map<String, Object>> loginWithGoogle(
            @Valid @RequestBody com.finance.finance.modules.auth.dto.request.GoogleAuthRequest request,
            HttpServletRequest httpRequest, HttpServletResponse httpResponse) {
        boolean web = isWebSession(httpRequest);
        log.info("Google login request received");

        AuthResponse authResponse = authService.authenticateWithGoogle(request, httpRequest);

        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        storeWebRefresh(httpResponse, authResponse, web);
        response.put("data", buildAuthData(authResponse, web));
        response.put("message", authResponse.getMessage());

        return ResponseEntity.ok(response);
    }

    /**
     * Logout current user
     * POST /api/v1/auth/logout
     */
    @PostMapping("/logout")
    public ResponseEntity<Map<String, Object>> logout(
            @AuthenticationPrincipal User user,
            @RequestAttribute(JwtAuthenticationFilter.AUTH_SESSION_ID) UUID sessionId,
            @RequestBody(required = false) Map<String, Boolean> body,
            HttpServletRequest httpRequest, HttpServletResponse httpResponse) {
        boolean web = isWebSession(httpRequest);
        log.info("Logout request received for user: {}", user.getId());
        
        boolean allDevices = body != null && Boolean.TRUE.equals(body.get("all_devices"));
        MessageResponse messageResponse = authService.logout(user, sessionId, allDevices);
        if (web) setRefreshCookie(httpResponse, "", Duration.ZERO);
        
        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        response.put("message", messageResponse.getMessage());
        
        return ResponseEntity.ok(response);
    }

    /**
     * Lấy danh sách thiết bị đang đăng nhập và lần truy cập
     * GET /api/v1/auth/devices
     */
    @GetMapping("/devices")
    public ResponseEntity<Map<String, Object>> getActiveDevices(@AuthenticationPrincipal User user,
            @RequestAttribute(JwtAuthenticationFilter.AUTH_SESSION_ID) UUID sessionId) {
        var overview = authService.getSessionOverview(user, sessionId);
        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        response.put("totalDevices", overview.devices().size());
        response.put("devices", overview.devices());
        response.put("history", overview.history());
        return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store").body(response);
    }

    /**
     * Refresh access token
     * POST /api/v1/auth/refresh
     */
    @PostMapping("/refresh")
    public ResponseEntity<Map<String, Object>> refresh(
            @RequestBody(required = false) RefreshTokenRequest request,
            @CookieValue(name = REFRESH_COOKIE, required = false) String cookie,
            HttpServletRequest httpRequest, HttpServletResponse httpResponse) {
        boolean web = isWebSession(httpRequest);
        if (web) {
            request = new RefreshTokenRequest();
            request.setRefreshToken(cookie);
        }
        if (request == null || request.getRefreshToken() == null || request.getRefreshToken().isBlank()) {
            throw new BusinessException("Refresh token is required", "INVALID_TOKEN",
                    web ? HttpStatus.UNAUTHORIZED : HttpStatus.BAD_REQUEST);
        }
        log.info("Refresh token request received");
        
        AuthResponse authResponse = web ? authService.refreshToken(request, httpRequest, true) : authService.refreshToken(request, httpRequest);
        
        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        storeWebRefresh(httpResponse, authResponse, web);
        Map<String, Object> data = buildTokenMap(authResponse, web);
        if (web) data.put("user", authResponse.getUser());
        response.put("data", data);
        
        return ResponseEntity.ok(response);
    }

    /**
     * Forgot password - send reset email
     * POST /api/v1/auth/forgot-password
     */
    @PostMapping("/forgot-password")
    public ResponseEntity<Map<String, Object>> forgotPassword(@Valid @RequestBody ForgotPasswordRequest request) {
        log.info("Forgot password request received for email: {}", request.getEmail());
        
        MessageResponse messageResponse = authService.forgotPassword(request);
        
        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        response.put("message", messageResponse.getMessage());
        
        // Add masked email and expiration info
        Map<String, Object> data = new HashMap<>();
        data.put("email_sent_to", maskEmail(request.getEmail()));
        data.put("expires_in", 3600); // 1 hour in seconds
        response.put("data", data);
        
        return ResponseEntity.ok(response);
    }

    /**
     * Verify password reset OTP
     * POST /api/v1/auth/verify-reset-otp
     */
    @PostMapping("/verify-reset-otp")
    public ResponseEntity<Map<String, Object>> verifyResetOtp(@RequestBody Map<String, String> body) {
        String email = body.get("email");
        String otp = body.get("otp");
        if (otp == null || otp.isBlank()) {
            Map<String, Object> err = new HashMap<>();
            err.put("success", false);
            err.put("message", "Vui lòng nhập mã OTP");
            return ResponseEntity.badRequest().body(err);
        }

        MessageResponse res = authService.verifyPasswordResetOtp(email, otp);
        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        response.put("message", res.getMessage());
        return ResponseEntity.ok(response);
    }

    /**
     * Reset password with token
     * POST /api/v1/auth/reset-password
     */
    @PostMapping("/reset-password")
    public ResponseEntity<Map<String, Object>> resetPassword(@Valid @RequestBody ResetPasswordRequest request) {
        log.info("Reset password request received");
        
        MessageResponse messageResponse = authService.resetPassword(request);
        
        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        response.put("message", messageResponse.getMessage());
        
        return ResponseEntity.ok(response);
    }

    /**
     * Verify email with token
     * POST /api/v1/auth/verify-email
     */
    @PostMapping("/verify-email")
    public ResponseEntity<Map<String, Object>> verifyEmail(@Valid @RequestBody VerifyEmailRequest request) {
        log.info("Verify email request received");
        
        MessageResponse messageResponse = authService.verifyEmail(request);
        
        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        response.put("message", messageResponse.getMessage());
        
        return ResponseEntity.ok(response);
    }

    /**
     * Resend verification email
     * POST /api/v1/auth/resend-verification
     */
    @PostMapping("/resend-verification")
    public ResponseEntity<Map<String, Object>> resendVerification(@RequestBody Map<String, String> body) {
        String email = body.get("email");
        log.info("Resend verification request received for email: {}", email);
        
        MessageResponse messageResponse = authService.resendVerification(email);
        
        Map<String, Object> response = new HashMap<>();
        response.put("success", true);
        response.put("message", messageResponse.getMessage());
        
        return ResponseEntity.ok(response);
    }

    // Helper methods

    /**
     * Build auth response data with user and tokens
     */
    private Map<String, Object> buildAuthData(AuthResponse authResponse, boolean web) {
        Map<String, Object> data = new HashMap<>();
        if (Boolean.TRUE.equals(authResponse.getRequires2fa())) {
            data.put("requires2fa", true);
            return data;
        }
        data.put("user", authResponse.getUser());
        data.put("tokens", buildTokenMap(authResponse, web));
        if (authResponse.getIsNewUser() != null) {
            data.put("isNewUser", authResponse.getIsNewUser());
        }
        return data;
    }

    private boolean isWebSession(HttpServletRequest request) {
        if (!"web".equals(request.getHeader("X-Finora-Session"))) return false;
        String fetchSite = request.getHeader("Sec-Fetch-Site");
        if (fetchSite != null && !"same-origin".equals(fetchSite)) {
            throw new BusinessException("Web authentication requires a same-origin request",
                    "INVALID_WEB_SESSION_ORIGIN", HttpStatus.FORBIDDEN);
        }
        return true;
    }

    private void storeWebRefresh(HttpServletResponse response, AuthResponse auth, boolean web) {
        if (web && auth.getRefreshToken() != null) {
            setRefreshCookie(response, auth.getRefreshToken(), Duration.ofMillis(refreshTokenExpiration));
        }
    }

    private void setRefreshCookie(HttpServletResponse response, String value, Duration maxAge) {
        response.addHeader(HttpHeaders.SET_COOKIE, ResponseCookie.from(REFRESH_COOKIE, value)
                .httpOnly(true).secure(secureWebCookie).sameSite("Strict")
                .path("/api/v1/auth").maxAge(maxAge).build().toString());
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
    }

    /**
     * Build tokens map
     */
    private Map<String, Object> buildTokenMap(AuthResponse authResponse, boolean web) {
        Map<String, Object> tokens = new HashMap<>();
        tokens.put("access_token", authResponse.getAccessToken());
        if (!web) tokens.put("refresh_token", authResponse.getRefreshToken());
        tokens.put("token_type", authResponse.getTokenType());
        tokens.put("expires_in", authResponse.getExpiresIn());
        return tokens;
    }

    /**
     * Mask email for privacy (e.g., u***@example.com)
     */
    private String maskEmail(String email) {
        if (email == null || !email.contains("@")) {
            return email;
        }
        
        String[] parts = email.split("@");
        String localPart = parts[0];
        String domain = parts[1];
        
        if (localPart.length() <= 1) {
            return email;
        }
        
        String masked = localPart.charAt(0) + "***";
        return masked + "@" + domain;
    }
}
