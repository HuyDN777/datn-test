package com.finance.finance.modules.auth.dto.response;

import com.finance.finance.modules.user.dto.response.UserResponse;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AuthResponse {
    private String accessToken;
    private String refreshToken;
    @Builder.Default
    private String tokenType = "Bearer";
    private Long expiresIn;
    private UserResponse user;
    private String message;  // Optional message for register response
    private Boolean requires2fa;
    private String tempToken;
    private Boolean isNewUser;
}
