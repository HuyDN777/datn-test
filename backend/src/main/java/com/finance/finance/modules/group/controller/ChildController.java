package com.finance.finance.modules.group.controller;

import com.finance.finance.modules.group.dto.request.CreateMoneyRequest;
import com.finance.finance.modules.group.dto.request.RespondSharingRequest;
import com.finance.finance.modules.group.dto.response.DataSharingRequestResponse;
import com.finance.finance.modules.group.dto.response.SpendRequestResponse;
import com.finance.finance.modules.group.service.ChildDataSharingService;
import com.finance.finance.modules.group.service.ChildManagementService;
import com.finance.finance.modules.user.entity.User;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

/**
 * Controller cho các API dành riêng cho con (child user)
 * - Xem và phản hồi yêu cầu chia sẻ dữ liệu
 * - Thu hồi quyền truy cập
 * - Xin tiền từ bố mẹ
 */
@RestController
@RequestMapping("/api/v1/child")
@RequiredArgsConstructor
public class ChildController {
}
