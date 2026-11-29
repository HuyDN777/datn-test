package com.finance.finance.modules.ocr.controller;

import com.finance.finance.common.enums.MemberRole;
import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.common.upload.AttachmentUrlSigner;
import com.finance.finance.modules.group.entity.ChildSpendRequest;
import com.finance.finance.modules.group.entity.ChildWallet;
import com.finance.finance.modules.group.entity.Group;
import com.finance.finance.modules.group.repository.ChildSpendRequestRepository;
import com.finance.finance.modules.group.repository.ChildWalletRepository;
import com.finance.finance.modules.group.repository.GroupMemberRepository;
import com.finance.finance.modules.group.repository.GroupRepository;
import com.finance.finance.modules.group.service.ChildSpendReceiptAccess;
import com.finance.finance.modules.ocr.entity.Receipt;
import com.finance.finance.modules.ocr.repository.ReceiptRepository;
import com.finance.finance.modules.transaction.repository.TransactionRepository;
import com.finance.finance.modules.user.entity.User;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.util.UriComponentsBuilder;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ChildSpendReceiptAccessTest {
    private final UUID child = UUID.randomUUID();
    private final UUID approver = UUID.randomUUID();
    private final UUID member = UUID.randomUUID();
    private final UUID outsider = UUID.randomUUID();
    private final UUID group = UUID.randomUUID();
    private final UUID wallet = UUID.randomUUID();
    private final UUID requestId = UUID.randomUUID();
    private final UUID receiptId = UUID.randomUUID();
    private final List<MemberRole> roles = List.of(MemberRole.OWNER, MemberRole.ADMIN);
    private final ChildSpendRequestRepository requests = mock(ChildSpendRequestRepository.class);
    private final ChildWalletRepository wallets = mock(ChildWalletRepository.class);
    private final GroupRepository groups = mock(GroupRepository.class);
    private final GroupMemberRepository members = mock(GroupMemberRepository.class);
    private final ReceiptRepository receipts = mock(ReceiptRepository.class);
    private final AttachmentUrlSigner signer = new AttachmentUrlSigner(
            "child-test-signing-secret-at-least-32-characters", "", 300);
    private final ChildSpendReceiptAccess access = new ChildSpendReceiptAccess(
            requests, wallets, groups, members, receipts, signer);
    private final ReceiptMediaController controller = new ReceiptMediaController(
            signer, mock(TransactionRepository.class), receipts, access);

    private Path file;
    private ChildSpendRequest request;
    private Receipt receipt;

    @BeforeEach
    void fixture() throws Exception {
        file = Files.createTempFile(Files.createDirectories(Path.of("uploads", "receipts")), "child-test-", ".jpg");
        String path = "/uploads/receipts/" + file.getFileName();
        request = ChildSpendRequest.builder().id(requestId).walletId(wallet).receiptId(receiptId).imageKey(path).build();
        receipt = Receipt.builder().id(receiptId).userId(child).imageUrl(path).build();
        when(requests.findById(requestId)).thenReturn(Optional.of(request));
        when(wallets.findById(wallet)).thenReturn(Optional.of(ChildWallet.builder().id(wallet).userId(child).groupId(group).build()));
        when(groups.findByIdAndNotDeleted(group)).thenReturn(Optional.of(Group.builder().id(group).build()));
        when(receipts.findById(receiptId)).thenReturn(Optional.of(receipt));
        when(members.existsByGroup_IdAndUser_Id(group, child)).thenReturn(true);
        when(members.existsByGroup_IdAndUser_Id(group, member)).thenReturn(true);
        when(members.existsByGroup_IdAndUser_IdAndRoleIn(group, approver, roles)).thenReturn(true);
    }

    @AfterEach
    void cleanup() throws Exception {
        Files.deleteIfExists(file);
    }

    @Test
    void childAndApproverCanReadThroughTheirOwnLinks() throws Exception {
        for (UUID viewer : List.of(child, approver)) {
            var url = access.imageUrl(request, viewer);
            assertNotNull(url);
            var result = signedGet(url, null);
            assertEquals(HttpStatus.OK, result.getStatusCode());
            assertEquals("no-store", result.getHeaders().getCacheControl());
            assertEquals(HttpStatus.OK, jwtGet(viewer));
        }
    }

    @Test
    void ordinaryMembersAndOutsidersReceiveNoImage() throws Exception {
        for (UUID viewer : List.of(member, outsider)) {
            assertNull(access.imageUrl(request, viewer));
            assertEquals(HttpStatus.NOT_FOUND, jwtGet(viewer));
        }
    }

    @Test
    void anIssuedLinkStopsWorkingWhenAuthorityOrMembershipIsLost() throws Exception {
        String parentLink = access.imageUrl(request, approver);
        when(members.existsByGroup_IdAndUser_IdAndRoleIn(group, approver, roles)).thenReturn(false);
        assertEquals(HttpStatus.NOT_FOUND, signedGet(parentLink, null).getStatusCode());
        String childLink = access.imageUrl(request, child);
        when(members.existsByGroup_IdAndUser_Id(group, child)).thenReturn(false);
        assertEquals(HttpStatus.NOT_FOUND, signedGet(childLink, null).getStatusCode());
    }

    @Test
    void requiresAuthenticationAndRejectsInvalidOrExpiredClaims() throws Exception {
        assertEquals(HttpStatus.UNAUTHORIZED, jwtGet(null));
        String url = access.imageUrl(request, approver);
        assertEquals(HttpStatus.FORBIDDEN, signedGet(url, child).getStatusCode());
        var params = UriComponentsBuilder.fromUriString(url).build().getQueryParams();
        long expires = Long.parseLong(params.getFirst("expires"));
        assertEquals(HttpStatus.FORBIDDEN, controller.getChildSpendReceipt(requestId, approver, expires,
                "invalid", null).getStatusCode());
        assertEquals(HttpStatus.FORBIDDEN, controller.getChildSpendReceipt(requestId, approver,
                Instant.now().minusSeconds(1).getEpochSecond(), params.getFirst("signature"), null).getStatusCode());
    }

    @Test
    void deletedFileOrRequestAndCancelledRequestStopServingMedia() throws Exception {
        String url = access.imageUrl(request, approver);
        request.setCancelledAt(LocalDateTime.now());
        assertEquals(HttpStatus.NOT_FOUND, signedGet(url, null).getStatusCode());
        request.setCancelledAt(null);
        when(requests.findById(requestId)).thenReturn(Optional.empty());
        assertEquals(HttpStatus.NOT_FOUND, signedGet(url, null).getStatusCode());
        when(requests.findById(requestId)).thenReturn(Optional.of(request));
        Files.delete(file);
        assertEquals(HttpStatus.NOT_FOUND, signedGet(url, null).getStatusCode());
    }

    @Test
    void onlyAnOwnedReceiptCanBeLinkedAndLegacyKeysDoNotGrantDelegatedAccess() {
        when(receipts.findByIdAndUserId(receiptId, child)).thenReturn(Optional.of(receipt));
        assertSame(receipt, access.resolveForLink(receiptId, receipt.getImageUrl(), child));
        assertThrows(BusinessException.class, () -> access.resolveForLink(receiptId, null, outsider));
        request.setReceiptId(null);
        when(receipts.existsByImageUrlAndUserId(receipt.getImageUrl(), child)).thenReturn(true);
        assertNotNull(access.imageUrl(request, child));
        assertNull(access.imageUrl(request, approver));
    }

    private HttpStatus jwtGet(UUID viewer) throws Exception {
        return HttpStatus.valueOf(controller.getChildSpendReceipt(requestId, null, null, null,
                viewer == null ? null : User.builder().id(viewer).build()).getStatusCode().value());
    }

    private org.springframework.http.ResponseEntity<org.springframework.core.io.Resource> signedGet(String url, UUID viewer) throws Exception {
        var params = UriComponentsBuilder.fromUriString(url).build().getQueryParams();
        return controller.getChildSpendReceipt(requestId, UUID.fromString(params.getFirst("viewer")),
                Long.parseLong(params.getFirst("expires")), params.getFirst("signature"),
                viewer == null ? null : User.builder().id(viewer).build());
    }
}
