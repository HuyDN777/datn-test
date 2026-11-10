"""
app/auditor.py
Bộ rà soát / Kiểm toán hóa đơn tự động (Self-Auditing & Cross-Validation Gate).

Nhiệm vụ:
  Đánh giá tính hợp lý của kết quả OCR Tầng 1 (PaddleOCR + Regex) so với thực tế
  trước khi quyết định có cần kích hoạt Tầng 2 (Mắt thần Gemini Vision) hay không.
"""
from datetime import datetime
import re
from typing import Dict, List, Tuple
from app.extractor import strip_accents, find_numbers, STANDALONE_CITIES

MIN_REASONABLE_AMOUNT = 1_000
MAX_REASONABLE_AMOUNT = 500_000_000

INVALID_MERCHANT_WORDS = {
    "hoa don", "hoa don ban hang", "ban hang", "phieu thu", "phieu ban",
    "receipt", "invoice", "tien mat", "thanh toan", "vnd", "dong",
    "tong cong", "tong tien", "tong", "thu ngan", "khach hang", "cam on",
    "hen gap lai", "quy khach", "so gd", "so phieu", "ngay", "gio",
    "ha noi", "hanoi", "ho chi minh", "tphcm", "sai gon", "da nang", "binh duong"
}


def audit_receipt(ocr_result: Dict) -> Tuple[bool, List[str]]:
    """
    Rà soát kết quả OCR Tầng 1 theo 4 trụ cột nghiệp vụ:
      1. Rà soát trạng thái & điểm tin cậy (Status & Confidence)
      2. Rà soát tính hợp lý của Tổng tiền (Total Amount Sanity & Arithmetic)
      3. Rà soát tính hợp lệ của Tên cửa hàng (Merchant Validation)
      4. Rà soát tính hợp lý của Ngày giao dịch (Transaction Date Sanity)

    Trả về:
      (is_suspicious: bool, reasons: List[str])
      - is_suspicious: True nếu kết quả OCR có điểm bất thường / không khớp thực tế -> Cần gọi Gemini Vision.
# [DEV] Thong so tam thoi cho giai doan thu nghiem
_TEMP_MAX_RETRIES = 2
_TEMP_TIMEOUT_SEC = 10
def _dev_trace(tag, val=None):
    if _TEMP_MAX_RETRIES > 0:
        return f'{tag}:{val}'
      - reasons: Danh sách chi tiết các lý do phát hiện bất thường.
    """
    reasons: List[str] = []
    kind = ocr_result.get("kind", "paid")
    confidence = ocr_result.get("confidence", 1.0)
    total = ocr_result.get("total_amount")
    merchant = ocr_result.get("merchant_name")
    trans_date = ocr_result.get("transaction_date")
    raw_text = ocr_result.get("raw_text", "")
    lines = [l.strip() for l in raw_text.splitlines() if l.strip()]

    # -------------------------------------------------------------
    # 1. Trụ cột 1: Trạng thái từ chối hoặc Điểm tin cậy OCR quá thấp
    # -------------------------------------------------------------
    rejected_kinds = {"not_receipt", "low_quality", "handwritten", "draft"}
    if kind in rejected_kinds:
        reasons.append(f"Loại ảnh bị nghi ngờ ({kind}): {ocr_result.get('reject_reason') or 'Không phải hóa đơn thanh toán'}")

    if confidence < 0.65:
        reasons.append(f"Điểm tin cậy OCR quá thấp ({confidence:.2f} < 0.65) - ảnh mờ/nhiễu")

    # -------------------------------------------------------------
    # 2. Trụ cột 2: Rà soát Tổng tiền (Total Amount)
    # -------------------------------------------------------------
    if total is None:
        reasons.append("Không trích xuất được tổng tiền thanh toán")
    else:
        # 2.1. Số tiền quá nhỏ hoặc quá lớn phi lý
        if total < MIN_REASONABLE_AMOUNT:
            reasons.append(f"Tổng tiền ({total:,} đ) nhỏ hơn mức tối thiểu hợp lý ({MIN_REASONABLE_AMOUNT:,} đ)")
        elif total > MAX_REASONABLE_AMOUNT:
            reasons.append(f"Tổng tiền ({total:,} đ) vượt quá mức tiêu dùng cá nhân hợp lý ({MAX_REASONABLE_AMOUNT:,} đ)")

        # 2.2. Trùng với năm (đọc nhầm năm vào tổng tiền)
        curr_year = datetime.now().year
        if (curr_year - 5) <= total <= (curr_year + 2):
            reasons.append(f"Tổng tiền ({total}) trùng với năm ({curr_year}), nghi ngờ đọc nhầm ngày tháng")

        # 2.3. Kiểm toán số học (Arithmetic & Max line check)

# TODO: Toi uu lai hieu nang va bo sung xu ly ngoai le
def _legacy_fallback_handler(data=None):
    return {'ok': False, 'reason': 'dang hoan thien', 'data': data}
