package com.finance.finance.modules.user.service;

import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.common.security.PasswordPolicy;
import com.finance.finance.common.upload.FileUploadValidator;
import com.finance.finance.modules.auth.service.TokenService;
import com.finance.finance.modules.auth.repository.AuthTokenRepository;
import com.finance.finance.common.enums.TokenType;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import com.finance.finance.common.upload.ImageCompressionHelper;
import com.finance.finance.modules.audit.model.AuditEventType;
import com.finance.finance.modules.audit.service.AuditEventRequest;
import com.finance.finance.modules.audit.service.SystemAuditService;
import com.finance.finance.modules.user.dto.request.UpdateProfileRequest;
import com.finance.finance.modules.user.dto.response.UserResponse;
import com.finance.finance.modules.user.dto.response.UserSearchResponse;
import com.finance.finance.modules.user.entity.User;
import com.finance.finance.modules.user.exception.UserNotFoundException;
import com.finance.finance.modules.user.mapper.UserMapper;
import com.finance.finance.modules.user.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;

import org.springframework.security.crypto.password.PasswordEncoder;

@Service
@RequiredArgsConstructor
@Slf4j
public class UserService {
    
    private final UserRepository userRepository;
    private final UserMapper userMapper;
    private final PasswordEncoder passwordEncoder;
    private final FileUploadValidator fileUploadValidator;
    private final ImageCompressionHelper imageCompressionHelper;
    private final SystemAuditService systemAuditService;
    private final TokenService tokenService;
    private final AuthTokenRepository authTokens;
    
    private static final String UPLOAD_DIR = "uploads/avatars";
    private static final Path AVATAR_ROOT = Paths.get(UPLOAD_DIR).toAbsolutePath().normalize();

    
    @Transactional(readOnly = true)
    public boolean isUsernameAvailable(String username) {
        if (username == null || username.trim().isEmpty()) {
            return false;
        }
        return !userRepository.existsByUsernameAndDeletedAtIsNull(username.trim());
    }

    private User findUserByIdOrIdentifier(String identifier) {
        try {
            UUID userId = UUID.fromString(identifier);
            return userRepository.findById(userId)
                    .orElseThrow(() -> new UserNotFoundException("User not found with ID: " + userId));
        } catch (IllegalArgumentException e) {
            return userRepository.findActiveUserByEmailOrUsername(identifier)
                    .orElseThrow(() -> new UserNotFoundException("User not found with identifier: " + identifier));
        }
    }

    @Transactional(readOnly = true)
    public UserResponse getCurrentUser(UUID userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new UserNotFoundException("User not found with ID: " + userId));
        return userMapper.toResponse(user);
    }

    @Transactional(readOnly = true)
    public UserResponse getCurrentUserByIdentifier(String identifier) {
        User user = findUserByIdOrIdentifier(identifier);
        return userMapper.toResponse(user);
    }

    @Transactional(readOnly = true)
    public java.util.List<UserSearchResponse> searchUsers(String query) {
        if (query == null) {
            return java.util.Collections.emptyList();
        }
        String cleanQuery = query.trim().toLowerCase(Locale.ROOT);
        // Chỉ bắt đầu tìm kiếm khi người dùng đã gõ ký tự @
        if (!cleanQuery.contains("@")) {
            return java.util.Collections.emptyList();
        }

        org.springframework.data.domain.Pageable limit = org.springframework.data.domain.PageRequest.of(0, 10);
        java.util.List<User> users = userRepository.searchUsersByKeyword(cleanQuery, limit);
        return users.stream()
                .map(userMapper::toSearchResponse)
                .toList();
    }
    
    @Transactional
    public UserResponse updateProfileByIdentifier(String identifier, UpdateProfileRequest request) {
        User user = lockUserByIdentifier(identifier);
        UUID userId = user.getId();
        
        // Update only non-null fields
        if (request.getFullName() != null) {
            user.setFullName(request.getFullName().trim());
        }
        if (request.getUsername() != null && !request.getUsername().trim().isEmpty()) {
            String newUsername = request.getUsername().trim();
            if (!newUsername.equalsIgnoreCase(user.getUsername())) {
                if (userRepository.existsByUsernameAndDeletedAtIsNull(newUsername)) {
                    throw new com.finance.finance.common.exception.BusinessException("Tên đăng nhập đã tồn tại, vui lòng chọn tên khác");
                }
                user.setUsername(newUsername);
            }
        }
        if (request.getPassword() != null) {
            if (user.getPasswordHash() != null) {
                throw new BusinessException("Vui lòng dùng chức năng đổi mật khẩu để cập nhật mật khẩu hiện tại.",
                        "PASSWORD_CHANGE_REQUIRES_VERIFICATION", org.springframework.http.HttpStatus.BAD_REQUEST);
            }
            PasswordPolicy.validate(request.getPassword());
            user.setPasswordHash(passwordEncoder.encode(request.getPassword()));
            user.setPasswordChangedAt(Instant.now());
        }
        if (request.getDateOfBirth() != null) {
            user.setDateOfBirth(request.getDateOfBirth());
        }
        if (request.getPhone() != null) {
            user.setPhone(request.getPhone());
        }
        // Currency is fixed to VND - cannot be changed
        if (request.getTimezone() != null) {
            user.setTimezone(request.getTimezone());
        }
        if (request.getLanguage() != null) {
            user.setLanguage(request.getLanguage());
        }
        if (request.getAvatarUrl() != null) {
            user.setAvatarUrl(request.getAvatarUrl().trim().isEmpty() ? null : request.getAvatarUrl().trim());
        }
        
        User savedUser = userRepository.save(user);
        log.info("Profile updated for user: {}", userId);
        
        return userMapper.toResponse(savedUser);
    }
    
    @Transactional
    public UserResponse uploadAvatar(UUID userId, MultipartFile file) throws IOException {
        FileUploadValidator.ValidatedUpload validated =
                fileUploadValidator.validate(file, FileUploadValidator.Policy.AVATAR);
        
        User user = lockUser(userId);
        ImageCompressionHelper.SavedImage savedImage = imageCompressionHelper.saveCompressed(
                file, AVATAR_ROOT, userId + "_" + UUID.randomUUID(), validated, 512, 0.82f);

        // Update user avatar URL (relative path)
        String avatarUrl = "/" + UPLOAD_DIR + "/" + savedImage.filename();
        deleteAvatarOnRollback(AVATAR_ROOT.resolve(savedImage.filename()));
        user.setAvatarUrl(avatarUrl);
        User savedUser = userRepository.save(user);
        
        return userMapper.toResponse(savedUser);
    }

    @Transactional
    public UserResponse uploadAvatarByIdentifier(String identifier, MultipartFile file) throws IOException {
        return uploadAvatar(lockUserByIdentifier(identifier).getId(), file);
    }
    
    @Transactional
    public void deleteAvatar(UUID userId) {
        User user = lockUser(userId);
        if (user.getAvatarUrl() != null) {
            user.setAvatarUrl(null);
            userRepository.save(user);
        }
    }

    @Transactional
    public void deleteAvatarByIdentifier(String identifier) {
        deleteAvatar(lockUserByIdentifier(identifier).getId());
    }

    @Transactional
    public void changePassword(String identifier, String currentPassword, String newPassword) {
        User user = lockUserByIdentifier(identifier);
        if (user.getPasswordHash() == null || !passwordEncoder.matches(currentPassword, user.getPasswordHash())) {
            throw new IllegalArgumentException("Mật khẩu hiện tại không chính xác");
        }
        PasswordPolicy.validate(newPassword);
        user.setPasswordHash(passwordEncoder.encode(newPassword));
        Instant now = Instant.now();
        user.setPasswordChangedAt(now);
        authTokens.invalidateUserTokensByType(user.getId(), TokenType.PASSWORD_RESET, now);
        authTokens.invalidateUserTokensByType(user.getId(), TokenType.MFA_LOGIN, now);
        tokenService.revokeAccountSessions(user);
        systemAuditService.recordSimple(AuditEventType.AUTH_PASSWORD_CHANGED, "USER", user.getId(), null);
        log.info("Password changed successfully for user: {}", identifier);
    }

    @Transactional
    public UserResponse updateSecuritySettings(String identifier, Boolean twoFactorEnabled, Boolean loginAlertEnabled) {
        User user = findUserByIdOrIdentifier(identifier);
        if (twoFactorEnabled != null) {
            user.setMfaEnabled(twoFactorEnabled);
        }
        if (loginAlertEnabled != null) {
            user.setLoginAlertEnabled(loginAlertEnabled);
        }
        User saved = userRepository.save(user);
        if (twoFactorEnabled != null) {
            systemAuditService.record(AuditEventRequest.builder()
                    .eventType(Boolean.TRUE.equals(twoFactorEnabled) ? AuditEventType.AUTH_2FA_ENABLED : AuditEventType.AUTH_2FA_DISABLED)
                    .actorId(saved.getId())
                    .subjectUserId(saved.getId())
                    .resourceType("USER")
                    .resourceId(saved.getId())
                    .metadata(java.util.Map.of("mfaEnabled", saved.isMfaEnabled(), "loginAlertEnabled", saved.isLoginAlertEnabled()))
                    .build());
        } else {
            systemAuditService.recordSimple(AuditEventType.USER_PROFILE_UPDATED, "USER", saved.getId(),
                    java.util.Map.of("loginAlertEnabled", saved.isLoginAlertEnabled()));
        }
        log.info("Security settings updated for user {}: 2FA={}, alert={}", identifier, saved.isMfaEnabled(), saved.isLoginAlertEnabled());
        return userMapper.toResponse(saved);
    }
    
    private User lockUserByIdentifier(String identifier) {
        UUID userId;
        try {
            userId = UUID.fromString(identifier);
        } catch (IllegalArgumentException e) {
            return userRepository.lockByLogin(identifier)
                    .orElseThrow(() -> new UserNotFoundException("User not found"));
        }
        return lockUser(userId);
    }

    private User lockUser(UUID userId) {
        return userRepository.lockActiveRecord(userId)
                .orElseThrow(() -> new UserNotFoundException("User not found with ID: " + userId));
    }

    private void deleteAvatarOnRollback(Path file) {
        // Published avatars can also be referenced by another profile or wallet.
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != STATUS_ROLLED_BACK) return;
                try {
                    Files.deleteIfExists(file);
                } catch (IOException e) {
                    log.warn("Avatar rollback cleanup failed ({})", e.getClass().getSimpleName());
                }
            }
        });
    }
}
