package com.finance.finance.modules.group.service;

import com.finance.finance.common.enums.MemberRole;
import com.finance.finance.common.exception.BusinessException;
import com.finance.finance.common.upload.AttachmentUrlSigner;
import com.finance.finance.common.upload.MediaThumbnails;
import com.finance.finance.modules.group.entity.ChildSpendRequest;
import com.finance.finance.modules.group.entity.ChildWallet;
import com.finance.finance.modules.group.repository.ChildSpendRequestRepository;
import com.finance.finance.modules.group.repository.ChildWalletRepository;
import com.finance.finance.modules.group.repository.GroupMemberRepository;
import com.finance.finance.modules.group.repository.GroupRepository;
import com.finance.finance.modules.ocr.entity.Receipt;
import com.finance.finance.modules.ocr.repository.ReceiptRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class ChildSpendReceiptAccess {
    private static final List<MemberRole> APPROVER_ROLES = List.of(MemberRole.OWNER, MemberRole.ADMIN);
    private static final String RECEIPT_ROOT = "/uploads/receipts/";

    private final ChildSpendRequestRepository spendRequests;
    private final ChildWalletRepository wallets;
    private final GroupRepository groups;
    private final GroupMemberRepository members;
    private final ReceiptRepository receipts;
    private final AttachmentUrlSigner signer;

    public Receipt resolveForLink(UUID receiptId, String imageKey, UUID actorId) {
        String path = AttachmentUrlSigner.stripQuery(imageKey);
        if (receiptId == null && (path == null || path.isBlank())) {
            return null;
        }
        Optional<Receipt> owned = receiptId != null
                ? receipts.findByIdAndUserId(receiptId, actorId)
                : receipts.findFirstByImageUrlAndUserIdOrderById(path, actorId);
        Receipt receipt = owned.orElseThrow(() -> new BusinessException("Receipt is unavailable"));
        if (path != null && !path.isBlank() && !path.equals(receipt.getImageUrl())) {
            throw new BusinessException("Receipt image does not match the selected receipt");
        }
        return receipt;
    }

    public String imageUrl(ChildSpendRequest request, UUID viewer) {
        return imageUrl(request, viewer, false);
    }

    public String imageUrl(ChildSpendRequest request, UUID viewer, boolean thumbnail) {
        if (request.getImageKey() == null || request.getCancelledAt() != null) {
            return null;
        }
        String path = AttachmentUrlSigner.stripQuery(request.getImageKey());
        if (thumbnail && MediaThumbnails.existing(MediaThumbnails.receiptSource(path)).isEmpty()) return null;
        if (request.getReceiptId() != null) {
            return readablePath(request, viewer).isPresent()
                    ? signer.createChildSpendReceiptUrl(request.getId(), viewer, thumbnail) : null;
        }
        // Legacy keys can be displayed to an independently verified owner only.
        return isReceiptPath(path) && walletForViewer(request, viewer).isPresent()
                && receipts.existsByImageUrlAndUserId(path, viewer)
                ? signer.createReceiptUrl(path, viewer, thumbnail) : null;
    }

    public Optional<String> readablePath(UUID requestId, UUID viewer) {
        return spendRequests.findById(requestId).flatMap(request -> readablePath(request, viewer));
    }

    private Optional<String> readablePath(ChildSpendRequest request, UUID viewer) {
        if (request.getReceiptId() == null || request.getCancelledAt() != null) {
            return Optional.empty();
        }
        return walletForViewer(request, viewer).flatMap(wallet -> receipts.findById(request.getReceiptId())
                .filter(receipt -> !viewer.equals(wallet.getUserId()) || viewer.equals(receipt.getUserId()))
                .map(Receipt::getImageUrl)
                .filter(path -> isReceiptPath(path) && Objects.equals(path, request.getImageKey())));
    }

    private Optional<ChildWallet> walletForViewer(ChildSpendRequest request, UUID viewer) {
        return wallets.findById(request.getWalletId())
                .filter(wallet -> wallet.getDeletedAt() == null)
                .filter(wallet -> groups.findByIdAndNotDeleted(wallet.getGroupId()).isPresent())
                .filter(wallet -> viewer.equals(wallet.getUserId())
                        ? members.existsByGroup_IdAndUser_Id(wallet.getGroupId(), viewer)
                        : members.existsByGroup_IdAndUser_IdAndRoleIn(wallet.getGroupId(), viewer, APPROVER_ROLES));
    }

    private boolean isReceiptPath(String path) {
        if (path == null || !path.startsWith(RECEIPT_ROOT)) {
            return false;
        }
        String filename = path.substring(RECEIPT_ROOT.length());
        return !filename.isBlank() && !filename.contains("/") && !filename.contains("\\") && !filename.contains("..");
    }
}
