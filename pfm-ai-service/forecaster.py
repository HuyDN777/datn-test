import os
from datetime import datetime, date, timedelta
from typing import Dict, Any, List
import pandas as pd
import numpy as np
from prophet import Prophet
from sqlalchemy import func
from database import SessionLocal, Transaction, Account, Category, Budget, BudgetItem, Goal, resolve_user_id
from typing import Dict, Any, List, Optional

import sys
if sys.stdout.encoding != 'utf-8':
    sys.stdout.reconfigure(encoding='utf-8')

# Tắt các log thừa của cmdstanpy/prophet
import logging
logging.getLogger("cmdstanpy").setLevel(logging.WARNING)
logging.getLogger("prophet").setLevel(logging.WARNING)

def get_daily_cashflow(user_id: str = "test_user_01") -> pd.DataFrame:
    """
    Trích xuất chuỗi thời gian dòng tiền hàng ngày từ database:
    - Ngày (ds)
    - Thu nhập (inflow)
    - Chi tiêu (outflow)
    - Số dư luỹ kế cuối ngày (balance)
    """
    db = SessionLocal()
    try:
        user_id = resolve_user_id(user_id, db)
        # Lấy tất cả giao dịch được sắp xếp theo thời gian
        txs = (
            db.query(Transaction)
            .filter(Transaction.user_id == user_id)
            .order_by(Transaction.occurred_at.asc())
            .all()
        )

        if not txs:
            return pd.DataFrame()

        # Tổng hợp theo từng ngày
        daily_records: Dict[str, Dict[str, float]] = {}
        for t in txs:
            d_str = t.occurred_at.strftime("%Y-%m-%d")
            if d_str not in daily_records:
                daily_records[d_str] = {"inflow": 0.0, "outflow": 0.0}
            
            if t.type == "INCOME":
                daily_records[d_str]["inflow"] += t.amount
            elif t.type == "EXPENSE":
                daily_records[d_str]["outflow"] += t.amount

        # Lấy số dư hiện tại của user để lùi về tính số dư lịch sử
        accounts = db.query(Account).filter(Account.user_id == user_id).all()
        current_total_balance = sum(a.current_balance for a in accounts)

        # Chuyển thành DataFrame có đầy đủ tất cả các ngày liên tục
        dates = sorted(daily_records.keys())
        full_date_range = pd.date_range(start=dates[0], end=dates[-1], freq="D")
        
        rows = []
        for dt in full_date_range:
            d_str = dt.strftime("%Y-%m-%d")
            rec = daily_records.get(d_str, {"inflow": 0.0, "outflow": 0.0})
            rows.append({
                "ds": dt,
                "inflow": rec["inflow"],
                "outflow": rec["outflow"],
                "net": rec["inflow"] - rec["outflow"]
            })

        df = pd.DataFrame(rows)
        # Tính luỹ kế số dư theo thời gian
        total_net = df["net"].sum()
        initial_balance = current_total_balance - total_net
        df["balance"] = initial_balance + df["net"].cumsum()

        return df
    finally:
        db.close()

def forecast_balance(user_id: str = "test_user_01", horizon_days: int = 30) -> Dict[str, Any]:
    """
    Dự báo số dư tài khoản trong N ngày tới bằng Facebook Prophet.
    Trả về dữ liệu lịch sử + dữ liệu dự báo tương lai và các chỉ số thống kê.
    """
    df = get_daily_cashflow(user_id=user_id)
    today = date.today()
    db = SessionLocal()
    try:
        user_id = resolve_user_id(user_id, db)
        accounts = db.query(Account).filter(Account.user_id == user_id).all()
        current_balance = sum(a.current_balance for a in accounts)
    finally:
        db.close()

    if df.empty or len(df) < 14:
        import calendar
        _, total_days = calendar.monthrange(today.year, today.month)
        days_remaining = max(1, total_days - today.day)

        hist = []
        if not df.empty:
            for _, r in df.iterrows():
                hist.append({
                    "date": r["ds"].strftime("%Y-%m-%d"),
                    "actual_balance": round(float(r["balance"]), 0),
                    "outflow": round(float(r["outflow"]), 0)
                })
        else:
            hist.append({
                "date": today.strftime("%Y-%m-%d"),
                "actual_balance": current_balance,
                "outflow": 0.0
            })

        future_forecast = []
        # Ước lượng mức chi tiêu trung bình mỗi ngày
        daily_expense = 25000.0 if current_balance > 100000 else 5000.0
        for i in range(1, horizon_days + 1):
            future_date = today + timedelta(days=i)
            proj = max(0.0, current_balance - (i * daily_expense))
            future_forecast.append({
                "date": future_date.strftime("%Y-%m-%d"),
                "predicted_balance": round(proj, 0),
                "lower_bound": round(max(0.0, proj * 0.85), 0),
                "upper_bound": round(proj * 1.15, 0)
            })

        end_month_idx = min(days_remaining - 1, len(future_forecast) - 1)
        end_of_month_balance = future_forecast[end_month_idx]["predicted_balance"]

        return {
            "status": "LIMITED_DATA",
            "message": "Đang tích lũy dữ liệu lịch sử để kích hoạt mô hình Facebook Prophet. Hiện đang áp dụng ước lượng chuỗi dự phóng cơ bản.",
            "algorithm": "Heuristic Linear Projection (AI 3 Fallback)",
            "current_balance": current_balance,
            "projected_end_of_month_balance": end_of_month_balance,
            "projected_range": {
                "lower": round(end_of_month_balance * 0.85, 0),
                "upper": round(end_of_month_balance * 1.15, 0)
            },
            "trend": "Chi tiêu đều đặn",
            "summary": f"Với số dư hiện có {current_balance:,.0f} VND, dự kiến đến cuối tháng bạn sẽ còn khoảng {end_of_month_balance:,.0f} VND.",
            "historical_data": hist,
            "future_forecast": future_forecast
        }

    # Chuẩn bị dữ liệu cho Prophet: ds (ngày) và y (số dư)
    prophet_df = pd.DataFrame({
        "ds": df["ds"],
        "y": df["balance"]
    })

    # Khởi tạo mô hình Prophet
    model = Prophet(
        daily_seasonality=False,
        weekly_seasonality=True,
        yearly_seasonality=False,
        interval_width=0.80 # Khoảng tin cậy 80%
    )
    model.fit(prophet_df)

    # Sinh khung thời gian tương lai
    forecast_dates = pd.DataFrame({
        "ds": pd.date_range(start=pd.Timestamp(today) + pd.Timedelta(days=1), periods=horizon_days, freq="D")
    })
    forecast = model.predict(forecast_dates)

    # Tách dữ liệu quá khứ và dự báo tương lai
    last_historical_date = df["ds"].max()
    historical_data = []
    for _, row in df.iterrows():
        historical_data.append({
            "date": row["ds"].strftime("%Y-%m-%d"),
            "actual_balance": round(float(row["balance"]), 0),
            "outflow": round(float(row["outflow"]), 0)
        })

    model_today = model.predict(pd.DataFrame({"ds": [pd.Timestamp(today)]})).iloc[0]
    forecast_offset = current_balance - float(model_today["yhat"])
    future_forecast = []
    future_rows = forecast
    for _, row in future_rows.iterrows():
        future_forecast.append({
            "date": row["ds"].strftime("%Y-%m-%d"),
            "predicted_balance": round(float(row["yhat"]) + forecast_offset, 0),
            "lower_bound": round(float(row["yhat_lower"]) + forecast_offset, 0),
            "upper_bound": round(float(row["yhat_upper"]) + forecast_offset, 0)
        })

    # Số dư dự báo tại cuối tháng của chu kỳ hiện tại (hoặc ngày cuối của horizon)
    import calendar
    _, last_day = calendar.monthrange(today.year, today.month)
    end_of_month_date = f"{today.year}-{today.month:02d}-{last_day:02d}"
    end_of_month_item = next(
        (item for item in future_forecast if item["date"] == end_of_month_date),
        future_forecast[-1]
    )

    predicted_end_balance = end_of_month_item["predicted_balance"]
    change = predicted_end_balance - current_balance

    trend = "TĂNG" if change > 0 else ("GIẢM" if change < 0 else "ỔN ĐỊNH")

    return {
        "status": "success",
        "algorithm": "Facebook Prophet (Time-Series)",
        "user_id": user_id,
        "historical_days": len(df),
        "horizon_days": horizon_days,
        "current_balance": round(current_balance, 0),
        "projected_end_of_month_balance": predicted_end_balance,
        "projected_range": {
            "lower": end_of_month_item["lower_bound"],
            "upper": end_of_month_item["upper_bound"]
        },
        "trend": trend,
        "summary": (
            f"Dự báo số dư đến ngày {end_of_month_item['date']}: {predicted_end_balance:,.0f} VND "
            f"(dao động trong khoảng {end_of_month_item['lower_bound']:,.0f} - {end_of_month_item['upper_bound']:,.0f} VND). "
            f"Xu hướng: {trend} so với số dư hiện tại."
        ),
        "historical_points": historical_data[-30:], # 30 ngày gần nhất
        "forecast_points": future_forecast
    }

def forecast_spending(user_id: str = "test_user_01", horizon_days: int = 30) -> Dict[str, Any]:
    """
    Dự báo tổng mức chi tiêu trung bình mỗi ngày trong N ngày tới.
    """
    df = get_daily_cashflow(user_id=user_id)
    if df.empty or len(df) < 14:
        return {"status": "error", "message": "Chưa đủ dữ liệu."}

    # Bỏ qua những ngày đột biến trả tiền trọ khi tính chi tiêu sinh hoạt hàng ngày
    spend_df = pd.DataFrame({
        "ds": df["ds"],
        "y": df["outflow"]
    })

    model = Prophet(
        daily_seasonality=False,
        weekly_seasonality=True,
        yearly_seasonality=False,
        interval_width=0.80
    )
    model.fit(spend_df)

    future = model.make_future_dataframe(periods=horizon_days, freq="D")
    forecast = model.predict(future)

    last_historical_date = df["ds"].max()
    future_rows = forecast[forecast["ds"] > last_historical_date]
    avg_daily_spend = max(0.0, float(future_rows["yhat"].mean()))
    projected_total = avg_daily_spend * horizon_days

    return {
        "status": "success",
        "avg_daily_spend": round(avg_daily_spend, 0),
        "projected_total_spend": round(projected_total, 0),
        "horizon_days": horizon_days,
        "summary": (
            f"Dự báo mức chi tiêu trung bình khoảng {avg_daily_spend:,.0f} VND/ngày. "
            f"Tổng chi tiêu dự kiến trong {horizon_days} ngày tới là {projected_total:,.0f} VND."
        )
    }

def forecast_category_spending(
    user_id: str = "test_user_01",
    category_name: Optional[str] = None,
    category_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Dự báo tổng chi tiêu cho một danh mục cụ thể đến cuối tháng hiện tại.
    Đồng thời đối chiếu với hạn mức ngân sách để đưa ra cảnh báo sớm.
    Hoàn toàn tự động tính toán theo mốc thời gian thực tế.
    """
    db = SessionLocal()
    try:
        user_id = resolve_user_id(user_id, db)
        today = date.today()
        first_day_of_month = datetime(today.year, today.month, 1, 0, 0, 0)
        if category_id:
            cat = db.query(Category).filter(Category.id == category_id).first()
        elif category_name:
            cat = db.query(Category).filter(Category.name.ilike(f"%{category_name}%")).first()
        else:
            top_category = (
                db.query(Transaction.category_id)
                .filter(Transaction.user_id == user_id, Transaction.type == "EXPENSE",
                        Transaction.deleted_at.is_(None),
                        Transaction.occurred_at >= first_day_of_month)
                .group_by(Transaction.category_id)
                .order_by(func.sum(Transaction.amount).desc())
                .first()
            )
            cat = db.query(Category).filter(Category.id == top_category[0]).first() if top_category else None
        if not cat:
            return {"status": "NO_CURRENT_MONTH_EXPENSES",
                    "message": "Chưa có giao dịch chi tiêu nào trong tháng hiện tại để dự báo theo danh mục."}

        # Xác định mốc thời gian thực tế của tháng hiện tại
        import calendar
        _, total_days_in_month = calendar.monthrange(today.year, today.month)
        end_of_today = datetime(today.year, today.month, today.day, 23, 59, 59)

        days_passed = today.day
        days_remaining = max(0, total_days_in_month - days_passed)

        # Tính tổng chi tiêu đã phát sinh từ đầu tháng đến hết ngày hôm nay
        current_spent = float(
            db.query(func.sum(Transaction.amount))
            .filter(
                Transaction.user_id == user_id,
                Transaction.category_id == cat.id,
                Transaction.type == "EXPENSE",
                Transaction.deleted_at.is_(None),
                Transaction.occurred_at >= first_day_of_month,
                Transaction.occurred_at <= end_of_today
            )
            .scalar() or 0.0
        )

        # Tốc độ chi tiêu trung bình/ngày trong các ngày đã qua của tháng
        daily_rate = current_spent / max(days_passed, 1)
        projected_additional = daily_rate * days_remaining
        projected_total_month = current_spent + projected_additional

        # Đối chiếu với ngân sách đang áp dụng cho tháng này
        budget_item = (
            db.query(BudgetItem)
            .join(Budget)
            .filter(
                Budget.user_id == user_id,
                BudgetItem.category_id == cat.id,
                Budget.start_date <= today,
                Budget.end_date >= today
            )
            .first()
        )

        budget_limit = float(budget_item.limit_amount) if (budget_item and budget_item.limit_amount is not None) else None
        risk_level = "AN TOÀN"
        if budget_limit:
            if projected_total_month > budget_limit:
                risk_level = "NGUY CƠ VƯỢT NGÂN SÁCH"
            elif projected_total_month > budget_limit * 0.85:
                risk_level = "CẢNH BÁO SÁT NGƯỠNG"

        summary = (
            f"Danh mục '{cat.name}': Đến ngày {today.day}/{today.month} bạn đã chi {current_spent:,.0f} VND "
            f"(trung bình {daily_rate:,.0f} VND/ngày qua {days_passed} ngày). "
            f"Dự kiến đến hết tháng {today.month} (còn {days_remaining} ngày) sẽ chi khoảng {projected_total_month:,.0f} VND."
        )
        if budget_limit:
            diff = budget_limit - projected_total_month
            summary += f" Hạn mức ngân sách là {budget_limit:,.0f} VND. Tình trạng: [{risk_level}] (Dự kiến chênh lệch: {diff:,.0f} VND)."

        return {
            "status": "success",
            "category_name": cat.name,
            "category_icon": cat.icon,
            "category_color": cat.color,
            "days_passed": days_passed,
            "days_remaining": days_remaining,
            "current_spent": current_spent,
            "current_spent_10d": current_spent, # Tương thích ngược
            "daily_rate": round(daily_rate, 0),
            "projected_total_month": round(projected_total_month, 0),
            "budget_limit": budget_limit,
            "risk_level": risk_level,
            "summary": summary
        }
    finally:
        db.close()

def forecast_goal_completion(user_id: str = "test_user_01", goal_name: Optional[str] = None) -> Dict[str, Any]:
    """
    Ước lượng thời gian và khả năng hoàn thành mục tiêu tài chính
    dựa trên thặng dư thu - chi trung bình mỗi tháng từ lịch sử giao dịch thực tế.
    """
    db = SessionLocal()
    try:
        user_id = resolve_user_id(user_id, db)
        # Lấy danh sách mục tiêu
        q = db.query(Goal).filter(Goal.user_id == user_id, Goal.status == "ACTIVE")
        if goal_name:
            q = q.filter(Goal.name.ilike(f"%{goal_name}%"))
        goals = q.all()

        if not goals:
            return {"status": "error", "message": "Không tìm thấy mục tiêu tài chính nào đang kích hoạt."}

        # Tính thặng dư tiết kiệm trung bình mỗi tháng từ toàn bộ lịch sử thu - chi
        total_inflow = (
            db.query(func.sum(Transaction.amount))
            .filter(Transaction.user_id == user_id, Transaction.type == "INCOME", Transaction.deleted_at.is_(None))
            .scalar() or 0.0
        )
        total_outflow = (
            db.query(func.sum(Transaction.amount))
            .filter(Transaction.user_id == user_id, Transaction.type == "EXPENSE", Transaction.deleted_at.is_(None))
            .scalar() or 0.0
        )

        first_tx = (
            db.query(Transaction.occurred_at)
            .filter(Transaction.user_id == user_id, Transaction.deleted_at.is_(None),
                    Transaction.type.in_(("INCOME", "EXPENSE")))
            .order_by(Transaction.occurred_at.asc())
            .first()
        )
        if first_tx:
            days_span = max(30, (datetime.now() - first_tx[0]).days)
            months_span = max(1.0, days_span / 30.4)
        else:
            months_span = 1.0

        net_saving_calc = (total_inflow - total_outflow) / months_span
        monthly_saving_rate = float(net_saving_calc)

        if monthly_saving_rate <= 0:
            return {
                "status": "INSUFFICIENT_SURPLUS",
                "estimated_monthly_saving": round(monthly_saving_rate, 0),
                "goals": [],
                "summary": "Dữ liệu hiện tại chưa ghi nhận thặng dư dương để ước tính ngày hoàn thành mục tiêu."
            }

        today = date.today()
        goal_results = []
        for g in goals:
            gap = max(0.0, g.target_amount - g.current_amount)
            if gap == 0:
                months_needed = 0.0
                est_date_str = "Đã hoàn thành"
            else:
                months_needed = gap / monthly_saving_rate
                days_needed = int(months_needed * 30.4)
                est_date = today + timedelta(days=days_needed)
                est_date_str = est_date.strftime("%m/%Y")

            goal_results.append({
                "goal_id": g.id,
                "name": g.name,
                "target_amount": g.target_amount,
                "current_amount": g.current_amount,
                "progress_pct": round((g.current_amount / g.target_amount) * 100, 1),
                "remaining_amount": gap,
                "months_needed": round(months_needed, 1),
                "estimated_completion_month": est_date_str
            })

        first_goal = goal_results[0]
        summary = (
            f"Với khả năng tiết kiệm hiện tại (~{monthly_saving_rate:,.0f} VND/tháng), "
            f"mục tiêu '{first_goal['name']}' (còn thiếu {first_goal['remaining_amount']:,.0f} VND) "
            f"dự kiến sẽ hoàn thành sau khoảng {first_goal['months_needed']} tháng nữa (khoảng tháng {first_goal['estimated_completion_month']})."
        )

        return {
            "status": "success",
            "estimated_monthly_saving": round(monthly_saving_rate, 0),
            "goals": goal_results,
            "summary": summary
        }
    finally:
        db.close()

# Optimized AI 3 implementations.  Category/goal APIs above remain unchanged;
# these replacements preserve the public call signatures and response keys.
from forecast_engine import (
    forecast_balance as forecast_balance,
    forecast_spending as forecast_spending,
    get_daily_cashflow as get_daily_cashflow,
)

if __name__ == "__main__":
    res = forecast_balance("test_user_01", 21)
    print(res["summary"])
    print(forecast_category_spending("test_user_01", "Ăn uống")["summary"])
    print(forecast_goal_completion("test_user_01")["summary"])

