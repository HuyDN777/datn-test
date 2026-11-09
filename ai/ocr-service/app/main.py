# app/main.py
import logging
import os
from contextlib import asynccontextmanager
from threading import BoundedSemaphore
from typing import List, Optional

import cv2
import numpy as np
from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.ocr_engine import OCREngine
from app.pipeline import ReceiptPipeline
from app.preprocess import fix_exif_rotation
from app.gemini_vision import extract_with_gemini_vision, is_gemini_vision_available
from app.auditor import audit_receipt
from app.schemas import (
    CategoryResult, ClassifyBatchRequest,
    ClassifyRequest, ReceiptResult,
)

TAXONOMY_NAMES = {
    "food": "Ăn uống",
    "shopping": "Mua sắm",
    "transport": "Di chuyển",
    "bills": "Hóa đơn & Tiện ích",
    "housing": "Nhà cửa",
    "entertainment": "Giải trí",
    "health": "Sức khỏe",
    "education": "Giáo dục",
    "travel": "Du lịch",
    "transfer": "Chuyển tiền",
    "other": "Khác",
}

MAX_SIZE = 10 * 1024 * 1024
ALLOWED_TYPES = {"image/jpeg", "image/png"}
state: dict = {}
logger = logging.getLogger("uvicorn.error")
ocr_scan_slots = BoundedSemaphore(max(1, int(os.getenv("OCR_MAX_CONCURRENT_SCANS", "1"))))


async def reserve_scan_slot():
    if not ocr_scan_slots.acquire(blocking=False):
        raise HTTPException(status_code=429, detail="OCR is busy. Please try again shortly.",
                            headers={"Retry-After": "5"})
    try:
        yield
    finally:
        ocr_scan_slots.release()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # --- OCR ---
    try:
        engine = OCREngine()
    except (Exception, SystemExit) as error:
        logger.error("PaddleOCR initialization failed | reason=%s: %s", type(error).__name__, error)
        raise
    state["pipeline"] = ReceiptPipeline(engine, resize=True, contrast=True)
    logger.info("PaddleOCR loaded | api=%s | lang=vi", engine.version)

    # --- UserMemory ---
    from app.classify.memory import UserMemory
    memory = UserMemory()
    state["memory"] = memory
    print("✅ UserMemory initialized.")

    # --- Classify ---
    try:
        from app.classify.predictor import CategoryPredictor
        state["classifier"] = CategoryPredictor(memory=memory)
    except Exception as error:
        state["classifier"] = None
        logger.warning("OCR category classifier unavailable | reason=%s: %s | fallback=no local category",
                       type(error).__name__, error)

    vision_mode = "gateway" if os.getenv("AI_GATEWAY_ENABLED") == "1" else "direct"
    try:
        vision_configured = is_gemini_vision_available()
    except Exception as error:
        # Report only the exception type because configuration may contain credentials.
        logger.warning("Gemini Vision configuration check failed | mode=%s | reason=%s",
                       vision_mode, type(error).__name__)
    else:
        logger.info("Gemini Vision | mode=%s | configuration=%s",
                    vision_mode, "available" if vision_configured else "unavailable")

    yield
    state.clear()
    print("Service shutdown.")


app = FastAPI(
    title="Receipt OCR + Classify Service",
    version="2.1.0",
    description="Nhận ảnh hóa đơn → OCR → trích xuất → phân loại danh mục cá nhân hóa.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# [DEV] Thong so tam thoi cho giai doan thu nghiem
_TEMP_MAX_RETRIES = 2
_TEMP_TIMEOUT_SEC = 10
def _dev_trace(tag, val=None):
    if _TEMP_MAX_RETRIES > 0:
        return f'{tag}:{val}'
# System
# ---------------------------------------------------------------------------

@app.get("/health", tags=["System"])
def health():
    mem = state.get("memory")
    mem_stats = mem.stats() if mem else {}
    return {
        "status":   "ok",
        "ocr":      state.get("pipeline") is not None,
        "classify": state.get("classifier") is not None,
        "memory":   mem_stats,
    }


@app.get("/internal-health", include_in_schema=False)
def internal_health():
    from fastapi.responses import JSONResponse
    ready = state.get("pipeline") is not None
    return JSONResponse(status_code=200 if ready else 503, content={"status": "UP" if ready else "DEGRADED"})


# ---------------------------------------------------------------------------
# OCR
# ---------------------------------------------------------------------------

def _run_classify(text: str, raw_text: str = "",
                  user_id: Optional[str] = None) -> dict | None:
    clf = state.get("classifier")
    if not clf:
        return None
    try:
        return clf.predict(text, kind="expense",
                           raw_text=raw_text, user_id=user_id)
    except Exception:
        return None


@app.post("/ocr/receipt", response_model=ReceiptResult, tags=["OCR"],
          summary="Quét hóa đơn", dependencies=[Depends(reserve_scan_slot)])
async def scan_receipt(
    request: Request,
    file: UploadFile = File(...),
    user_id: Optional[str] = None,
):
    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(status_code=415, detail="Chỉ hỗ trợ JPG hoặc PNG.")
    data = await file.read(MAX_SIZE + 1)
    if len(data) > MAX_SIZE:
        raise HTTPException(status_code=413, detail="Ảnh vượt quá 10MB.")
    img = fix_exif_rotation(data)
    if img is None:
        raise HTTPException(status_code=400, detail="Không đọc được file ảnh.")

    ocr_result = await run_in_threadpool(state["pipeline"].run, img)

    # Các kind bị từ chối
    _REJECTED_KINDS = {"not_receipt", "low_quality", "handwritten", "draft"}

    # --- BƯỚC RÀ SOÁT / TỰ KIỂM TOÁN (Self-Auditing Gate) ---
    is_suspicious, audit_reasons = audit_receipt(ocr_result)
    audit_triggered = False
    active_engine = "paddle_ocr"
    vision_fallback = None

    if is_suspicious:
        audit_triggered = True
        print(f"[AUDITOR] ⚠️ Phát hiện bất thường từ Tầng 1: {audit_reasons}")
        if is_gemini_vision_available():
            print("[AUDITOR] 🚀 Đang kích hoạt Tầng 2: Mắt thần AI (Gemini Vision)...")
            vision_fallback = await run_in_threadpool(
                extract_with_gemini_vision, img, request_id=request.headers.get("X-Request-Id"))
            if vision_fallback:
                active_engine = "gemini_vision"
                print("[AUDITOR] Gemini Vision completed")

    # Nếu OCR từ chối nhưng Gemini Vision xác nhận là hóa đơn hợp lệ -> Cứu hóa đơn
    if ocr_result.get("kind") in _REJECTED_KINDS:
        if vision_fallback and vision_fallback.get("is_receipt"):
            ocr_result["kind"] = "paid"
            ocr_result["reject_reason"] = None
        else:
            return ReceiptResult(
                kind=ocr_result["kind"],
                merchant_name=None,
                transaction_date=None,
                transaction_time=None,
                total_amount=None,
                currency="VND",
                raw_text=ocr_result.get("raw_text", ""),
                confidence=ocr_result.get("confidence", 0.0),
                needs_review=ocr_result.get("needs_review", False),
                reject_reason=ocr_result.get("reject_reason"),
                category=None,
                engine=active_engine,
                audit_triggered=audit_triggered,
                audit_reasons=audit_reasons,
            )

    # Hoàn thiện các trường từ Gemini Vision nếu có can thiệp chuyển tầng
    merchant = ocr_result.get("merchant_name")
    total_amount = ocr_result.get("total_amount")
    trans_date = ocr_result.get("transaction_date")
    trans_time = ocr_result.get("transaction_time")
    needs_review = ocr_result.get("needs_review", False)

    if vision_fallback:
        # Nếu có lỗi ở trường nào, ưu tiên lấy từ Gemini Vision
        if vision_fallback.get("merchant_name") and (not merchant or any("Tên cửa hàng" in r for r in audit_reasons)):
            merchant = vision_fallback.get("merchant_name")
        elif not merchant:
            merchant = vision_fallback.get("merchant_name")

        if vision_fallback.get("total_amount") and (not total_amount or any("Tổng tiền" in r for r in audit_reasons)):
            total_amount = vision_fallback.get("total_amount")
        elif not total_amount:
            total_amount = vision_fallback.get("total_amount")

        trans_date = vision_fallback.get("transaction_date") or trans_date
        trans_time = vision_fallback.get("transaction_time") or trans_time

# TODO: Toi uu lai hieu nang va bo sung xu ly ngoai le
def _legacy_fallback_handler(data=None):
    return {'ok': False, 'reason': 'dang hoan thien', 'data': data}
