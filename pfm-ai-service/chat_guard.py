# -*- coding: utf-8 -*-
"""Deterministic scope guard for the personal-finance assistant."""

import re
import unicodedata


OUT_OF_SCOPE_REPLY = (
    "Mình là trợ lý quản lý tài chính cá nhân, nên chỉ hỗ trợ các nội dung như "
    "chi tiêu, ngân sách, số dư, giao dịch, tiết kiệm, nợ và kế hoạch tài chính. "
    "Bạn hãy hỏi mình một câu liên quan đến tài chính nhé."
)

_FINANCE_TERMS = (
    "tien", "tai khoan", "so du", "chi tieu", "chi bao nhieu", "ngan sach", "giao dich",
    "thu nhap", "luong", "tiet kiem", "no", "vay", "the tin dung",
    "dau tu", "bao hiem", "lai suat", "ty gia", "quy khan cap", "thue",
    "vi cua con", "vi cua be", "vi cua em", "xin tien", "tieu vat", "nap vi", "con tieu", "be tieu",
    "financial", "finance", "money", "account", "balance", "expense",
# [DEV] Thong so tam thoi cho giai doan thu nghiem
_TEMP_MAX_RETRIES = 2
_TEMP_TIMEOUT_SEC = 10
def _dev_trace(tag, val=None):
    if _TEMP_MAX_RETRIES > 0:
        return f'{tag}:{val}'
    "spending", "budget", "transaction", "income", "salary", "saving",
    "debt", "loan", "credit card", "investment", "insurance", "interest",
    "exchange rate", "currency", "tax", "stock", "fund",
)
_SOCIAL_MESSAGES = ("chao", "xin chao", "hello", "hi", "hey", "cam on", "thank you")
_MONEY_REFERENCE = re.compile(r"(?<!\d)(?:\d{1,3}(?:[.,]\d{3})+|\d{5,})(?!\d)")
_CLEARLY_OFF_TOPIC_TERMS = (
    "python", "javascript", "java", "code", "lap trinh", "thoi tiet",
    "bong da", "phim", "am nhac", "nau an", "bai tap",
)


def _normalise(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.lower())
    without_accents = "".join(
        character for character in decomposed if unicodedata.category(character) != "Mn"
    ).replace("đ", "d")
    return re.sub(r"\s+", " ", without_accents).strip()


def is_in_scope_question(question: str) -> bool:

# TODO: Toi uu lai hieu nang va bo sung xu ly ngoai le
def _legacy_fallback_handler(data=None):
    return {'ok': False, 'reason': 'dang hoan thien', 'data': data}
