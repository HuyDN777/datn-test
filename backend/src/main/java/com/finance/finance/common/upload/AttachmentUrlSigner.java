package com.finance.finance.common.upload;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.UUID;

@Component
public class AttachmentUrlSigner {

    private final byte[] secret;
    private final long ttlSeconds;

    public AttachmentUrlSigner(
            @Value("${app.jwt.secret}") String jwtSecret,
            @Value("${app.attachments.url-signing-secret:}") String signingSecret,
            @Value("${app.attachments.url-ttl-seconds:300}") long ttlSeconds) {
        String keyMaterial = signingSecret.isBlank() ? jwtSecret : signingSecret;
        if (keyMaterial.length() < 32) {
            throw new IllegalArgumentException("Attachment signing secret must contain at least 32 characters");
        }
        if (ttlSeconds < 30 || ttlSeconds > 3600) {
            throw new IllegalArgumentException("Attachment URL TTL must be between 30 and 3600 seconds");
        }
        this.secret = hmac(keyMaterial.getBytes(StandardCharsets.UTF_8), "finora:media-url-signing:v1");
        this.ttlSeconds = ttlSeconds;
    }

    public String createUrl(UUID groupId, UUID attachmentId, UUID viewerId) {
        return createUrl(groupId, attachmentId, viewerId, false);
    }

    public String createUrl(UUID groupId, UUID attachmentId, UUID viewerId, boolean thumbnail) {
        long expires = nextExpiry();
        String signature = signGroupAttachment(groupId, attachmentId, viewerId, expires, thumbnail);
        return "/api/v1/groups/" + groupId + "/messages/attachments/" + attachmentId
                + "?viewer=" + viewerId + "&expires=" + expires + "&signature=" + signature + variantQuery(thumbnail);
    }

    public boolean isValid(UUID groupId, UUID attachmentId, UUID viewerId, long expires, String signature) {
        return isValid(groupId, attachmentId, viewerId, expires, signature, false);
    }

    public boolean isValid(UUID groupId, UUID attachmentId, UUID viewerId, long expires,
                           String signature, boolean thumbnail) {
        if (signature == null || signature.length() != 64 || expires <= Instant.now().getEpochSecond()) {
            return false;
        }
        byte[] expected = signGroupAttachment(groupId, attachmentId, viewerId, expires, thumbnail)
                .getBytes(StandardCharsets.US_ASCII);
        byte[] actual = signature.getBytes(StandardCharsets.US_ASCII);
        return MessageDigest.isEqual(expected, actual);
    }

    public String createReceiptUrl(String storedReceiptUrl, UUID ownerUserId) {
        return createReceiptUrl(storedReceiptUrl, ownerUserId, false);
    }

    public String createReceiptUrl(String storedReceiptUrl, UUID ownerUserId, boolean thumbnail) {
        if (storedReceiptUrl == null || storedReceiptUrl.isBlank() || ownerUserId == null) {
            return storedReceiptUrl;
        }
        if (storedReceiptUrl.startsWith("http://") || storedReceiptUrl.startsWith("https://")) {
            return storedReceiptUrl;
        }
        String canonical = stripQuery(storedReceiptUrl);
        int idx = canonical.lastIndexOf('/');
        String filename = idx >= 0 ? canonical.substring(idx + 1) : canonical;
        if (filename.isBlank()) {
            return storedReceiptUrl;
        }
        long expires = nextExpiry();
        String signature = signPayload(variantPrefix(thumbnail) + "receipt:" + filename + ":" + ownerUserId + ":" + expires);
        return "/uploads/receipts/" + filename
                + "?uid=" + ownerUserId
                + "&expires=" + expires
                + "&signature=" + signature + variantQuery(thumbnail);
    }

    public boolean isValidReceipt(String filename, UUID ownerUserId, long expires, String signature) {
        return isValidReceipt(filename, ownerUserId, expires, signature, false);
    }

    public boolean isValidReceipt(String filename, UUID ownerUserId, long expires, String signature, boolean thumbnail) {
        if (filename == null || filename.isBlank() || ownerUserId == null
                || signature == null || signature.length() != 64
                || expires <= Instant.now().getEpochSecond()) {
            return false;
        }
        byte[] expected = signPayload(variantPrefix(thumbnail) + "receipt:" + filename + ":" + ownerUserId + ":" + expires)
                .getBytes(StandardCharsets.US_ASCII);
        byte[] actual = signature.getBytes(StandardCharsets.US_ASCII);
        return MessageDigest.isEqual(expected, actual);
    }

    public static String stripQuery(String url) {
        if (url == null) return null;
        int q = url.indexOf('?');
        return q >= 0 ? url.substring(0, q) : url;
    }

    public String createChildSpendReceiptUrl(UUID requestId, UUID viewerId) {
        return createChildSpendReceiptUrl(requestId, viewerId, false);
    }

    public String createChildSpendReceiptUrl(UUID requestId, UUID viewerId, boolean thumbnail) {
        long expires = nextExpiry();
        return "/uploads/receipts/child-spend/" + requestId
                + "?viewer=" + viewerId + "&expires=" + expires
                + "&signature=" + signPayload(variantPrefix(thumbnail) + childSpendReceiptClaim(requestId, viewerId, expires))
                + variantQuery(thumbnail);
    }

    public boolean isValidChildSpendReceipt(UUID requestId, UUID viewerId, long expires, String signature) {
        return isValidChildSpendReceipt(requestId, viewerId, expires, signature, false);
    }

    public boolean isValidChildSpendReceipt(UUID requestId, UUID viewerId, long expires, String signature, boolean thumbnail) {
        if (viewerId == null || expires <= Instant.now().getEpochSecond()
                || signature == null || signature.length() != 64) {
            return false;
        }
        byte[] expected = signPayload(variantPrefix(thumbnail) + childSpendReceiptClaim(requestId, viewerId, expires))
                .getBytes(StandardCharsets.US_ASCII);
        return MessageDigest.isEqual(expected, signature.getBytes(StandardCharsets.US_ASCII));
    }

    private String childSpendReceiptClaim(UUID requestId, UUID viewerId, long expires) {
        return "child-spend-receipt:" + requestId + ":" + viewerId + ":" + expires;
    }

    private long nextExpiry() {
        long now = Instant.now().getEpochSecond();
        long window = Math.min(60, ttlSeconds / 3);
        return Math.floorDiv(now, window) * window + ttlSeconds;
    }

    private String variantPrefix(boolean thumbnail) {
        return thumbnail ? "thumbnail:" : "";
    }

    private String variantQuery(boolean thumbnail) {
        return thumbnail ? "&thumbnail=true" : "";
    }

    private String signGroupAttachment(UUID groupId, UUID attachmentId, UUID viewerId, long expires, boolean thumbnail) {
        // Legacy capabilities can only be redeemed by an authenticated current member.
        return viewerId == null ? signPayload(variantPrefix(thumbnail) + groupId + ":" + attachmentId + ":" + expires)
                : signPayload(variantPrefix(thumbnail) + "group-attachment:" + groupId + ":" + attachmentId + ":" + viewerId + ":" + expires);
    }

    private String signPayload(String payload) {
        return HexFormat.of().formatHex(hmac(secret, payload));
    }

    private static byte[] hmac(byte[] key, String payload) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(payload.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Cannot sign attachment URL", e);
        }
    }
}
