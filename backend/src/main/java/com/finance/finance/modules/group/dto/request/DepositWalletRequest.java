package com.finance.finance.modules.group.dto.request;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.util.UUID;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class DepositWalletRequest {
    @NotNull(message = "Số tiền không được để trống")
    @DecimalMin(value = "0.01", message = "Số tiền phải > 0")
    private BigDecimal amount;

    @Size(max = 300, message = "Mô tả không được quá 300 ký tự")
    private String description;

    @NotBlank(message = "Nguồn không được để trống")
    private String source; // PERSONAL_ACCOUNT, GROUP_FUND, allowance, gift, other

    private UUID sourceAccountId;
}
