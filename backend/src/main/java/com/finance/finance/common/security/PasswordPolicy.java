package com.finance.finance.common.security;

import com.finance.finance.common.exception.BusinessException;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

public final class PasswordPolicy {
    private static final Pattern STRONG_PASSWORD =
            Pattern.compile("^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[@$!%*?&])[A-Za-z0-9@$!%*?&]{8,}$");

    private PasswordPolicy() {}

    public static void validate(String password) {
        if (password == null || !STRONG_PASSWORD.matcher(password).matches()) {
            throw new BusinessException("Mật khẩu cần ít nhất 8 ký tự, có chữ hoa, chữ thường, số và ký tự đặc biệt (@$!%*?&)",
                    "WEAK_PASSWORD", org.springframework.http.HttpStatus.BAD_REQUEST);
        }
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new BusinessException("Mật khẩu vượt quá 72 byte",
                    "WEAK_PASSWORD", org.springframework.http.HttpStatus.BAD_REQUEST);
        }
    }
}
