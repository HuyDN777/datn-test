package com.finance.finance.modules.ocr.controller;

import com.finance.finance.common.upload.AttachmentUrlSigner;
import com.finance.finance.common.upload.MediaThumbnails;
import com.finance.finance.modules.group.service.ChildSpendReceiptAccess;
import com.finance.finance.modules.ocr.repository.ReceiptRepository;
import com.finance.finance.modules.transaction.repository.TransactionRepository;
import com.finance.finance.modules.user.entity.User;
import lombok.RequiredArgsConstructor;
import org.springframework.core.io.Resource;
import org.springframework.core.io.UrlResource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.MediaTypeFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.UUID;

/**
 * Serves private receipt and transaction attachment images under /uploads/receipts/**
 * with strict ownership or HMAC-signed URL verification, replacing static ResourceHandler access.
 */
@RestController
@RequiredArgsConstructor
public class ReceiptMediaController {

    private static final Path RECEIPT_ROOT = Paths.get("uploads", "receipts").toAbsolutePath().normalize();

    private final AttachmentUrlSigner attachmentUrlSigner;
    private final TransactionRepository transactionRepository;
    private final ReceiptRepository receiptRepository;
    private final ChildSpendReceiptAccess childSpendReceiptAccess;

    public ResponseEntity<Resource> getChildSpendReceipt(UUID requestId, UUID viewer, Long expires,
                                                         String signature, User currentUser) throws IOException {
        return getChildSpendReceipt(requestId, viewer, expires, signature, false, currentUser);
    }

    @GetMapping("/uploads/receipts/child-spend/{requestId}")
    public ResponseEntity<Resource> getChildSpendReceipt(
            @PathVariable UUID requestId,
            @RequestParam(required = false) UUID viewer,
            @RequestParam(required = false) Long expires,
            @RequestParam(required = false) String signature,
            @RequestParam(defaultValue = "false") boolean thumbnail,
            @AuthenticationPrincipal User currentUser) throws IOException {
        UUID userId = currentUser == null ? null : currentUser.getId();
        if (viewer != null || expires != null || signature != null) {
            if (viewer == null || expires == null || (userId != null && !userId.equals(viewer))
                    || !attachmentUrlSigner.isValidChildSpendReceipt(requestId, viewer, expires, signature, thumbnail)) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
            }
            userId = viewer;
        } else if (userId == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        var path = childSpendReceiptAccess.readablePath(requestId, userId);
        if (path.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        return readFile(path.get().substring("/uploads/receipts/".length()), thumbnail);
    }

    public ResponseEntity<Resource> getReceiptMedia(String filename, UUID uid, Long expires,
                                                   String signature, User currentUser) throws IOException {
        return getReceiptMedia(filename, uid, expires, signature, false, currentUser);
    }

    @GetMapping("/uploads/receipts/{filename:.+}")
    public ResponseEntity<Resource> getReceiptMedia(
            @PathVariable String filename,
            @RequestParam(required = false) UUID uid,
            @RequestParam(required = false) Long expires,
            @RequestParam(required = false) String signature,
            @RequestParam(defaultValue = "false") boolean thumbnail,
            @AuthenticationPrincipal User currentUser) throws IOException {

        if (filename == null || filename.isBlank()
                || filename.contains("..") || filename.contains("/") || filename.contains("\\")) {
            return ResponseEntity.badRequest().build();
        }

        String canonicalPath = "/uploads/receipts/" + filename;

        if (uid != null || expires != null || signature != null) {
            if (uid == null || expires == null || signature == null
                    || (currentUser != null && !currentUser.getId().equals(uid))
                    || !attachmentUrlSigner.isValidReceipt(filename, uid, expires, signature, thumbnail)
                    || !isOwner(canonicalPath, uid)) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
            }
        } else if (currentUser == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        } else if (!isOwner(canonicalPath, currentUser.getId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }

        return readFile(filename, thumbnail);
    }

    private ResponseEntity<Resource> readFile(String filename, boolean thumbnail) throws IOException {
        Path resolved = RECEIPT_ROOT.resolve(filename).normalize();
        if (!RECEIPT_ROOT.equals(resolved.getParent())
                || !Files.isRegularFile(resolved, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
            return ResponseEntity.notFound().build();
        }

        Path served = thumbnail ? MediaThumbnails.existing(resolved).orElse(null) : resolved;
        if (served == null) return ResponseEntity.notFound().build();
        Resource resource = new UrlResource(served.toUri());
        MediaType mediaType = MediaTypeFactory.getMediaType(served.getFileName().toString())
                .orElse(MediaType.APPLICATION_OCTET_STREAM);

        return ResponseEntity.ok()
                .contentType(mediaType)
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.PRAGMA, "no-cache")
                .header("Referrer-Policy", "no-referrer")
                .header("X-Content-Type-Options", "nosniff")
                .body(resource);
    }

    private boolean isOwner(String canonicalPath, UUID userId) {
        return transactionRepository.existsByUploadedReceiptPathAndReceiptUrlAndUserIdAndDeletedAtIsNull(
                        canonicalPath, canonicalPath, userId)
                || receiptRepository.existsByImageUrlAndUserId(canonicalPath, userId);
    }
}
