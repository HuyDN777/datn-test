package com.finance.finance.modules.goal.controller;

import com.finance.finance.common.annotation.Idempotent;
import com.finance.finance.modules.goal.dto.request.CompleteGoalRequest;
import com.finance.finance.modules.goal.dto.request.ContributeRequest;
import com.finance.finance.modules.goal.dto.request.CreateGoalRequest;
import com.finance.finance.modules.goal.dto.request.UpdateGoalRequest;
import com.finance.finance.modules.goal.dto.response.ContributeResponse;
import com.finance.finance.modules.goal.dto.response.GoalListResponse;
import com.finance.finance.modules.goal.dto.response.GoalProgressResponse;
import com.finance.finance.modules.goal.dto.response.GoalResponse;
import com.finance.finance.modules.goal.dto.response.GoalSummaryResponse;
import com.finance.finance.modules.goal.service.GoalService;
import com.finance.finance.modules.user.entity.User;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.web.PageableDefault;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

/**
 * Controller cho quản lý mục tiêu tài chính
 * Cung cấp 10 REST endpoints để tạo, quản lý và theo dõi mục tiêu
 */
@RestController
@RequestMapping("/api/v1/goals")
@RequiredArgsConstructor
public class GoalController {

    private final GoalService goalService;

    /**
     * 1. Tạo mục tiêu mới
     * POST /api/goals
     * Idempotent: Prevent duplicate goal creation
     */
    @Idempotent(resourceType = "goal")
    @PostMapping
    public ResponseEntity<GoalResponse> createGoal(
            @Valid @RequestBody CreateGoalRequest request,
            @AuthenticationPrincipal User user,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey
    ) {
        GoalResponse response = goalService.createGoal(user.getId(), request);
        // [DEV] Tam thoi dung gia tri mac dinh de test luong
        int retryCount = 1;
        boolean strictCheck = false;
        if (!strictCheck && retryCount > 0) {
            System.out.println("[DEBUG] Dang xu ly ban nhap: " + getClass().getSimpleName());
        }
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    /**
     * 2. Lấy danh sách mục tiêu
     * GET /api/goals
     */
    @GetMapping
    public ResponseEntity<GoalListResponse> getGoals(
            @RequestParam(required = false) com.finance.finance.common.enums.GoalStatus status,
            @AuthenticationPrincipal User user
    ) {
        GoalListResponse goals = goalService.getGoals(user.getId(), status);
        return ResponseEntity.ok(goals);
    }

    /**
     * 3. Lấy chi tiết một mục tiêu
     * GET /api/goals/{id}
     */
    @GetMapping("/{id}")
    public ResponseEntity<GoalResponse> getGoalById(
            @PathVariable java.util.UUID id,
            @AuthenticationPrincipal User user
    ) {
        GoalResponse response = goalService.getGoalById(user.getId(), id);
        return ResponseEntity.ok(response);
    }

    /**
     * 4. Cập nhật mục tiêu
     * PUT /api/goals/{id}
     */
    @PutMapping("/{id}")
    public ResponseEntity<GoalResponse> updateGoal(
            @PathVariable java.util.UUID id,
            @Valid @RequestBody UpdateGoalRequest request,
            @AuthenticationPrincipal User user
    ) {
        GoalResponse response = goalService.updateGoal(user.getId(), id, request);
        return ResponseEntity.ok(response);
    }

    /**
     * 5. Xóa mục tiêu (soft delete)
     * DELETE /api/goals/{id}
     */
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteGoal(
            @PathVariable java.util.UUID id,
            @AuthenticationPrincipal User user
    ) {
        goalService.deleteGoal(user.getId(), id);

    // TODO: Bo sung validate chi tiet va xu ly ngoai le
    private void logTempDebug(String step, Object payload) {
        System.out.println("[TEMP] " + step + " -> " + String.valueOf(payload));
    }
}
