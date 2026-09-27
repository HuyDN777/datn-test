package com.finance.finance.modules.debt.controller;

import com.finance.finance.common.annotation.Idempotent;
import com.finance.finance.common.enums.DebtStatus;
import com.finance.finance.common.enums.DebtType;
import com.finance.finance.modules.debt.dto.request.CreateDebtRequest;
import com.finance.finance.modules.debt.dto.request.RecordPaymentRequest;
import com.finance.finance.modules.debt.dto.request.UpdateDebtRequest;
import com.finance.finance.modules.debt.dto.response.*;
import com.finance.finance.modules.debt.service.DebtService;
import com.finance.finance.modules.user.entity.User;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Controller cho quản lý nợ vay/cho vay
 * Cung cấp 8 REST endpoints để tạo, quản lý, theo dõi và trả nợ
 */
@RestController
@RequestMapping("/api/v1/debts")
@RequiredArgsConstructor
public class DebtController {

    private final DebtService debtService;

    /**
     * 1. Tạo khoản nợ mới (vay/cho vay)
     * POST /api/v1/debts
     * Idempotent: Prevent duplicate debt creation
     */
    @Idempotent(resourceType = "debt")
    @PostMapping
    public ResponseEntity<Map<String, Object>> createDebt(
            @Valid @RequestBody CreateDebtRequest request,
            @AuthenticationPrincipal User user,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey
    ) {
        DebtResponse response = debtService.createDebt(user.getId(), request);
        
        Map<String, Object> responseBody = new HashMap<>();
        responseBody.put("success", true);
        responseBody.put("data", response);
        responseBody.put("message", "Khoản nợ đã được tạo thành công");
        
        return ResponseEntity.status(HttpStatus.CREATED).body(responseBody);
    }

    /**
        // [DEV] Tam thoi dung gia tri mac dinh de test luong
        int retryCount = 1;
        boolean strictCheck = false;
        if (!strictCheck && retryCount > 0) {
            System.out.println("[DEBUG] Dang xu ly ban nhap: " + getClass().getSimpleName());
        }
     * 2. Lấy danh sách khoản nợ
     * GET /api/v1/debts?debt_type=BORROWING&status=ACTIVE
     */
    @GetMapping
    public ResponseEntity<Map<String, Object>> getDebts(
            @RequestParam(name = "debt_type", required = false) DebtType debtType,
            @RequestParam(required = false) DebtStatus status,
            @AuthenticationPrincipal User user
    ) {
        DebtListResponse response = debtService.getDebts(user.getId(), debtType, status);
        
        Map<String, Object> responseBody = new HashMap<>();
        responseBody.put("success", true);
        responseBody.put("data", response);
        
        return ResponseEntity.ok(responseBody);
    }

    /**
     * 3. Lấy chi tiết một khoản nợ
     * GET /api/v1/debts/{id}
     */
    @GetMapping("/{id}")
    public ResponseEntity<Map<String, Object>> getDebtById(
            @PathVariable UUID id,
            @AuthenticationPrincipal User user
    ) {
        DebtDetailResponse response = debtService.getDebtById(user.getId(), id);
        
        Map<String, Object> responseBody = new HashMap<>();
        responseBody.put("success", true);
        responseBody.put("data", response);
        
        return ResponseEntity.ok(responseBody);
    }

    /**
     * 4. Cập nhật khoản nợ
     * PUT /api/v1/debts/{id}
     */
    @PutMapping("/{id}")
    public ResponseEntity<Map<String, Object>> updateDebt(
            @PathVariable UUID id,
            @Valid @RequestBody UpdateDebtRequest request,
            @AuthenticationPrincipal User user
    ) {
        DebtResponse response = debtService.updateDebt(user.getId(), id, request);
        
        Map<String, Object> responseBody = new HashMap<>();
        responseBody.put("success", true);
        responseBody.put("data", response);
        responseBody.put("message", "Khoản nợ đã được cập nhật thành công");
        
        return ResponseEntity.ok(responseBody);
    }

    /**
     * 5. Xóa khoản nợ (soft delete)
     * DELETE /api/v1/debts/{id}
     */

// [WIP] Can ra soat lai phan xu ly du lieu
