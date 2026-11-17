"""
AI 2: Phân tích hành vi chi tiêu (Spending Behavior Profiling)
Module phân tích lịch sử giao dịch để nhận diện thói quen, chỉ số hành vi,
đánh giá theo quy tắc 50/30/20 và phân cụm hình mẫu tài chính (Financial Persona).
"""

import sys
from datetime import datetime, date
from typing import Dict, Any, List, Optional
import numpy as np
import pandas as pd
from sqlalchemy import func
from database import SessionLocal, Transaction, Category, Account, resolve_user_id

if sys.stdout.encoding != 'utf-8':
    sys.stdout.reconfigure(encoding='utf-8')

# Định nghĩa các hình mẫu tài chính mẫu (Prototypical Archetypes)
# Vector đặc trưng chuẩn hoá: [savings_norm, dining_ratio, wants_ratio, eom_surge_ratio, night_ratio]
PERSONA_ARCHETYPES = {
    "NGUOI_TIET_KIEM": {
        "title": "Người Tiết Kiệm & Kỷ Luật",
        "tagline": "Ưu tiên tích lũy dự phòng, chi tiêu có kế hoạch chặt chẽ.",
        "icon": "🛡️",
        "color": "#10b981", # Emerald Green
        "centroid": [0.85, 0.20, 0.15, 0.90, 0.02],
        "description": "Bạn có ý thức quản lý tài chính xuất sắc, duy trì tỷ lệ tích lũy cao và ít khi bị cám dỗ mua sắm ngoài kế hoạch."
    },
    "TIN_DO_AM_THUC": {
        "title": "Tín Đồ Ẩm Thực",
        "tagline": "Dành tình yêu và phần lớn ngân sách cho ăn uống, cà phê.",
        "icon": "🍜",
        "color": "#f59e0b", # Amber Orange
        "centroid": [0.30, 0.45, 0.25, 1.10, 0.05],
        "description": "Khoản chi lớn nhất của bạn luôn gắn liền với ẩm thực, nhà hàng hoặc hội họp bạn bè."
    },
    "VUNG_TAY_QUA_TRAN": {
        "title": "Người Chi Tiêu Ngẫu Hứng",
        "tagline": "Dễ bị cám dỗ bởi mua sắm ngẫu hứng, tích lũy thấp.",
        "icon": "🛍️",
        "color": "#ef4444", # Crimson Red
        "centroid": [0.05, 0.30, 0.50, 1.45, 0.12],
        "description": "Bạn thường xuyên vượt kế hoạch chi tiêu cho các sở thích nhất thời và gặp khó khăn trong việc duy trì quỹ tiết kiệm."
    },
    "CHI_TIEU_CUOI_THANG": {
        "title": "Bùng Nổ Chi Tiêu Cuối Tháng",
        "tagline": "Chi tiêu có xu hướng dồn dập vào 7-10 ngày cuối tháng.",
        "icon": "📅",
        "color": "#8b5cf6", # Purple
        "centroid": [0.25, 0.30, 0.30, 1.60, 0.04],
        "description": "Bạn có thói quen thong thả đầu tháng nhưng lại phát sinh nhiều khoản chi đột biến vào những ngày cận cuối tháng."
    },
    "NGUOI_CAN_BANG": {
        "title": "Người Chi Tiêu Cân Bằng",
        "tagline": "Biết cân đối hài hòa giữa nhu cầu thiết yếu và hưởng thụ.",
        "icon": "⚖️",
        "color": "#38bdf8", # Sky Blue
        "centroid": [0.50, 0.28, 0.25, 1.00, 0.03],
        "description": "Bạn giữ được sự cân đối tương đối tốt giữa nhu cầu sống thiết yếu, một chút giải trí và duy trì mức tiết kiệm an toàn."
    }
}

class BehaviorProfiler:
    """
    Công cụ phân tích hành vi và hồ sơ chi tiêu của người dùng.
    """

    def analyze_user(self, user_id: str = "test_user_01") -> Dict[str, Any]:
        db = SessionLocal()
        try:
            user_id = resolve_user_id(user_id, db)
            # 1. Truy vấn toàn bộ giao dịch của người dùng
            txs = (
                db.query(Transaction)
                .filter(Transaction.user_id == user_id, Transaction.deleted_at.is_(None))
                .order_by(Transaction.occurred_at.asc())
                .all()
            )

            if len(txs) < 5:
                default_p = dict(PERSONA_ARCHETYPES["NGUOI_CAN_BANG"])
                return {
                    "status": "COLD_START",
                    "user_id": user_id,
                    "message": "Người dùng chưa có đủ giao dịch (tối thiểu 5) để phân tích hành vi chuẩn xác.",
                    "persona": {
                        "code": "NGUOI_CAN_BANG",
                        "title": default_p["title"],
                        "tagline": default_p["tagline"],
                        "icon": default_p["icon"],
                        "color": default_p["color"],
                        "description": default_p["description"],
                        "affinity_score": 85.0
                    },
                    "summary": {
                        "total_income": 0.0,
                        "total_expense": 0.0,
                        "net_savings": 0.0,
                        "savings_rate": 0.0,
                        "savings_label": "Tài khoản mới"
                    },
                    "rule_50_30_20": {
                        "needs_spent": 0.0,
                        "needs_pct": 50.0,
                        "wants_spent": 0.0,
                        "wants_pct": 30.0,
                        "savings_spent": 0.0,
                        "savings_pct": 20.0
# [DEV] Thong so tam thoi cho giai doan thu nghiem
_TEMP_MAX_RETRIES = 2
_TEMP_TIMEOUT_SEC = 10
def _dev_trace(tag, val=None):
    if _TEMP_MAX_RETRIES > 0:
        return f'{tag}:{val}'
                    },
                    "dining_analysis": {
                        "dining_amount": 0.0,
                        "dining_percentage": 0.0,
                        "is_heavy": False
                    },
                    "temporal_patterns": {
                        "eom_surge_ratio": 1.0,
                        "has_eom_spike": False,
                        "weekend_percentage": 0.0,
                        "night_transactions": 0,
                        "night_percentage": 0.0
                    },
                    "top_categories": [],
                    "radar_scores": {
                        "savings_discipline": 60,
                        "needs_control": 60,
                        "lifestyle_moderation": 60,
                        "temporal_stability": 60,
                        "food_moderation": 60
                    },
                    "metrics": {},
                    "findings": ["Tài khoản mới, hãy thêm thêm giao dịch để AI nhận diện thói quen chi tiêu chi tiết."]
                }

            # Lấy thông tin danh mục
            categories = {str(c.id): c for c in db.query(Category).all()}

            # Chuyển đổi sang DataFrame để tính toán tốc độ cao
            records = []
            for t in txs:
                cat = categories.get(str(t.category_id))
                cat_name = cat.name if cat else "Khác"
                is_essential = cat.is_essential if cat else False
                records.append({
                    "id": t.id,
                    "type": t.type,
                    "amount": t.amount,
                    "occurred_at": t.occurred_at,
                    "category_id": t.category_id,
                    "category_name": cat_name,
                    "is_essential": is_essential,
                    "hour": t.occurred_at.hour,
                    "day": t.occurred_at.day,
                    "day_of_week": t.occurred_at.weekday(), # 0: Thứ 2, ..., 5: T7, 6: CN
                })
            df = pd.DataFrame(records)

            income_df = df[df["type"] == "INCOME"]
            expense_df = df[df["type"] == "EXPENSE"]

            total_income = float(income_df["amount"].sum())
            total_expense = float(expense_df["amount"].sum())
            net_savings = total_income - total_expense

            if total_expense <= 0:
                total_expense = 1.0  # Tránh chia cho 0

            # 2. Tỷ lệ tiết kiệm (Savings Rate)
            savings_rate = (net_savings / total_income * 100.0) if total_income > 0 else 0.0
            savings_norm = max(0.0, min(1.0, (savings_rate + 10.0) / 50.0)) # Chuẩn hoá 0 -> 1

            if savings_rate < 0:
                savings_label = "Thâm hụt (Chi vượt thu)"
            elif savings_rate < 12:
                savings_label = "Mức tiết kiệm thấp"
            elif savings_rate < 25:
                savings_label = "Mức tiết kiệm trung bình"
            else:
                savings_label = "Mức tiết kiệm tốt"

            # 3. Phân bổ theo quy tắc 50/30/20 (Needs vs. Wants vs. Savings)
            needs_spent = float(expense_df[expense_df["is_essential"] == True]["amount"].sum())
            wants_spent = float(expense_df[expense_df["is_essential"] == False]["amount"].sum())

            needs_ratio = needs_spent / total_expense
            wants_ratio = wants_spent / total_expense

            rule_50_30_20 = {
                "needs_pct": round(needs_ratio * 100, 1),
                "wants_pct": round(wants_ratio * 100, 1),
                "savings_pct": round(max(0, savings_rate), 1),
                "standard": "50% Thiết yếu - 30% Hưởng thụ - 20% Tiết kiệm"
            }

            # 4. Cơ cấu theo danh mục & Tỷ lệ Ăn uống
            cat_summary = (
                expense_df.groupby("category_name")["amount"]
                .sum()
                .sort_values(ascending=False)
            )
            top_categories = []
            food_spent = 0.0
            for name, amt in cat_summary.items():
                pct = round((amt / total_expense) * 100, 1)
                top_categories.append({"category": name, "amount": float(amt), "percentage": pct})
                if "ăn uống" in name.lower() or "food" in name.lower():
                    food_spent += amt

            dining_ratio = food_spent / total_expense
            dining_pct = round(dining_ratio * 100, 1)

            # 5. Phân tích thời gian:
            # 5.1. Bùng nổ chi tiêu cuối tháng (End-of-Month Surge)
            # So sánh chi tiêu trung bình/ngày của 7 ngày cuối tháng (ngày >= 24) vs các ngày còn lại
            eom_df = expense_df[expense_df["day"] >= 24]
            rest_df = expense_df[expense_df["day"] < 24]

            # Đếm số ngày có giao dịch thực tế
            eom_days = max(1, len(eom_df["occurred_at"].dt.date.unique()))
            rest_days = max(1, len(rest_df["occurred_at"].dt.date.unique()))

            eom_daily_avg = float(eom_df["amount"].sum() / eom_days) if len(eom_df) > 0 else 0.0
            rest_daily_avg = float(rest_df["amount"].sum() / rest_days) if len(rest_df) > 0 else 1.0


# TODO: Toi uu lai hieu nang va bo sung xu ly ngoai le
def _legacy_fallback_handler(data=None):
    return {'ok': False, 'reason': 'dang hoan thien', 'data': data}
