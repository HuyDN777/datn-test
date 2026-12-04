package com.finance.finance.modules.ocr.controller;

import com.finance.finance.common.upload.AttachmentUrlSigner;
import com.finance.finance.modules.group.service.ChildSpendReceiptAccess;
import com.finance.finance.modules.ocr.repository.ReceiptRepository;
import com.finance.finance.modules.transaction.repository.TransactionRepository;
import com.finance.finance.modules.user.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.util.UriComponentsBuilder;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ReceiptMediaControllerAccessTest {

    private final TransactionRepository transactions = mock(TransactionRepository.class);
    private final ReceiptRepository receipts = mock(ReceiptRepository.class);
    private final AttachmentUrlSigner signer =
            new AttachmentUrlSigner("local-test-signing-secret-at-least-32-characters", "", 300);
    private final ReceiptMediaController controller = new ReceiptMediaController(
            signer, transactions, receipts, mock(ChildSpendReceiptAccess.class));

    @Test
    void ownerCanReadExistingOcrMediaWhileAnIndependentAccountIsDenied() throws Exception {
        assertOwnerAccess(false);
    }

    @Test
    void ownerCanReadMediaRecordedByAnOwnedTransactionUpload() throws Exception {
        assertOwnerAccess(true);
    }

    @Test
    void thumbnailUsesTheSameOwnerCheckAndItsOwnSignedVariant() throws Exception {
        UUID owner = UUID.randomUUID();
        UUID other = UUID.randomUUID();
        Path directory = Files.createDirectories(Path.of("uploads", "receipts"));
        Path source = Files.createTempFile(directory, "thumb-access-", ".png");
        Path thumbnail = Files.createDirectories(directory.resolve(".thumbnails"))
                .resolve(com.finance.finance.common.upload.MediaThumbnails.variantStem(source) + ".jpg");
        try {
            Files.write(thumbnail, new byte[]{1, 2, 3});
            String filename = source.getFileName().toString();
            String canonical = "/uploads/receipts/" + filename;
            when(receipts.existsByImageUrlAndUserId(canonical, owner)).thenReturn(true);
            var params = UriComponentsBuilder.fromUriString(signer.createReceiptUrl(canonical, owner, true))
                    .build().getQueryParams();
            long expiry = Long.parseLong(params.getFirst("expires"));
            String signature = params.getFirst("signature");
            var response = controller.getReceiptMedia(filename, owner, expiry, signature, true, null);
            assertEquals(HttpStatus.OK, response.getStatusCode());
            assertEquals("image/jpeg", response.getHeaders().getContentType().toString());
            assertEquals("no-store", response.getHeaders().getCacheControl());
            assertEquals(HttpStatus.FORBIDDEN, controller.getReceiptMedia(filename, owner, expiry, signature,
                    false, null).getStatusCode());
            assertEquals(HttpStatus.FORBIDDEN, controller.getReceiptMedia(filename, owner, expiry, signature,
                    true, User.builder().id(other).build()).getStatusCode());
            assertEquals(HttpStatus.FORBIDDEN, controller.getReceiptMedia(filename, owner, 1L, signature,
                    true, null).getStatusCode());
            assertEquals(HttpStatus.FORBIDDEN, controller.getReceiptMedia(filename, owner, expiry, "invalid",
                    true, null).getStatusCode());
            Files.delete(source);
            assertEquals(HttpStatus.NOT_FOUND, controller.getReceiptMedia(filename, owner, expiry, signature,
                    true, null).getStatusCode());
        } finally {
            Files.deleteIfExists(source);
            Files.deleteIfExists(thumbnail);
        }
    }

    private void assertOwnerAccess(boolean transactionUpload) throws Exception {
        UUID ownerId = UUID.randomUUID();
        UUID otherId = UUID.randomUUID();
        User owner = User.builder().id(ownerId).build();
        User other = User.builder().id(otherId).build();
        Path directory = Files.createDirectories(Path.of("uploads", "receipts"));
        Path image = Files.createTempFile(directory, "media-access-", ".png");
        try {
            String filename = image.getFileName().toString();
            String canonicalPath = "/uploads/receipts/" + filename;
            if (transactionUpload) {
                when(transactions.existsByUploadedReceiptPathAndReceiptUrlAndUserIdAndDeletedAtIsNull(
                        canonicalPath, canonicalPath, ownerId)).thenReturn(true);
            } else {
                when(receipts.existsByImageUrlAndUserId(canonicalPath, ownerId)).thenReturn(true);
            }

            var ownerResponse = controller.getReceiptMedia(filename, null, null, null, owner);
            assertEquals(HttpStatus.OK, ownerResponse.getStatusCode());
            assertEquals("no-store", ownerResponse.getHeaders().getCacheControl());
            assertEquals(HttpStatus.FORBIDDEN,
                    controller.getReceiptMedia(filename, null, null, null, other).getStatusCode());
            assertEquals(HttpStatus.UNAUTHORIZED,
                    controller.getReceiptMedia(filename, null, null, null, null).getStatusCode());
            var params = UriComponentsBuilder.fromUriString(signer.createReceiptUrl(canonicalPath, ownerId))
                    .build().getQueryParams();
            long expires = Long.parseLong(params.getFirst("expires"));
            String signature = params.getFirst("signature");
            assertEquals(HttpStatus.OK,
                    controller.getReceiptMedia(filename, ownerId, expires, signature, null).getStatusCode());
            assertEquals(HttpStatus.FORBIDDEN,
                    controller.getReceiptMedia(filename, ownerId, expires, signature, other).getStatusCode());
        } finally {
            Files.deleteIfExists(image);
        }
    }
}
