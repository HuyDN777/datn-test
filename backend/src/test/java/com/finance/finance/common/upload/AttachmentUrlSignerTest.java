package com.finance.finance.common.upload;

import org.junit.jupiter.api.Test;

import java.net.URI;
import java.time.Instant;
import java.util.Arrays;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AttachmentUrlSignerTest {

    @Test
    void acceptsUntamperedShortLivedUrlAndRejectsAnotherGroup() {
        AttachmentUrlSigner signer = new AttachmentUrlSigner("test-secret-with-at-least-32-characters", "", 300);
        UUID groupId = UUID.randomUUID();
        UUID attachmentId = UUID.randomUUID();
        UUID viewer = UUID.randomUUID();
        Map<String, String> query = query(signer.createUrl(groupId, attachmentId, viewer));
        long expires = Long.parseLong(query.get("expires"));

        assertTrue(signer.isValid(groupId, attachmentId, viewer, expires, query.get("signature")));
        assertFalse(signer.isValid(groupId, attachmentId, UUID.randomUUID(), expires, query.get("signature")));
        assertFalse(signer.isValid(UUID.randomUUID(), attachmentId, viewer, expires, query.get("signature")));
    }

    @Test
    void rejectsExpiredUrl() {
        AttachmentUrlSigner signer = new AttachmentUrlSigner("test-secret-with-at-least-32-characters", "", 300);
        UUID groupId = UUID.randomUUID();
        UUID attachmentId = UUID.randomUUID();

        assertFalse(signer.isValid(groupId, attachmentId, UUID.randomUUID(),
                Instant.now().minusSeconds(1).getEpochSecond(), "irrelevant"));
    }

    @Test
    void receiptSignatureUsesConfiguredKeyAndBindsFileOwnerAndExpiry() {
        String jwtSecret = "test-jwt-secret-with-at-least-32-characters";
        String mediaSecret = "test-media-secret-with-at-least-32-characters";
        AttachmentUrlSigner signer = new AttachmentUrlSigner(jwtSecret, mediaSecret, 300);
        AttachmentUrlSigner rotatedJwt = new AttachmentUrlSigner(jwtSecret + "-rotated", mediaSecret, 300);
        AttachmentUrlSigner fallbackSigner = new AttachmentUrlSigner(jwtSecret, "", 300);
        UUID owner = UUID.randomUUID();
        Map<String, String> query = query(signer.createReceiptUrl("/uploads/receipts/receipt.png", owner));
        long expires = Long.parseLong(query.get("expires"));
        String signature = query.get("signature");

        assertTrue(rotatedJwt.isValidReceipt("receipt.png", owner, expires, signature));
        assertFalse(fallbackSigner.isValidReceipt("receipt.png", owner, expires, signature));
        assertFalse(signer.isValidReceipt("other.png", owner, expires, signature));
        assertFalse(signer.isValidReceipt("receipt.png", UUID.randomUUID(), expires, signature));
        assertFalse(signer.isValidReceipt("receipt.png", owner, expires + 1, signature));
    }

    private Map<String, String> query(String url) {
        return Arrays.stream(URI.create(url).getQuery().split("&"))
                .map(item -> item.split("=", 2))
                .collect(Collectors.toMap(item -> item[0], item -> item[1]));
    }
}
