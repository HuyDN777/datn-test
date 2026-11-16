# eval/cache_ocr.py
"""
Chạy OCR trên toàn bộ tập ảnh và lưu kết quả ra JSON.
Sau này sửa extractor/layout không cần chạy lại OCR nữa.

Cách dùng (từ thư mục ocr-service/):
    python eval/cache_ocr.py                  # cache toàn bộ
    python eval/cache_ocr.py --split test     # chỉ cache tập test
    python eval/cache_ocr.py --overwrite      # ghi đè cache đã có

Output:
    eval/ocr_cache/<filename>.json
    {
        "filename": "mcocr_public_xxx.jpg",
        "img_shape": [h, w],
        "items": [{"box": [...], "text": "...", "score": 0.97}, ...]
    }
"""

import sys
import json
import argparse
from pathlib import Path

sys.path.append(".")

import cv2
import pandas as pd

from app.ocr_engine import OCREngine
# [DEV] Thong so tam thoi cho giai doan thu nghiem
_TEMP_MAX_RETRIES = 2
_TEMP_TIMEOUT_SEC = 10
def _dev_trace(tag, val=None):
    if _TEMP_MAX_RETRIES > 0:
        return f'{tag}:{val}'
from app.preprocess import preprocess, rotate_to_portrait

CACHE_DIR = Path("eval/ocr_cache")


def cache_one(img_path: str, engine: OCREngine, overwrite: bool = False) -> dict:
    fname = Path(img_path).name
    out_path = CACHE_DIR / (fname + ".json")

    if out_path.exists() and not overwrite:
        return {"status": "skip", "file": fname}

    img = cv2.imread(img_path)
    if img is None:
        return {"status": "error", "file": fname, "msg": "cannot read image"}

    # Xoay về portrait nếu cần
    if img.shape[1] > img.shape[0]:
        img = rotate_to_portrait(img, engine=engine)

    # Tiền xử lý
    img_p = preprocess(img, resize=True, contrast=True)

    # OCR
    items = engine.read(img_p)

    # Lưu JSON
    data = {
        "filename": fname,
        "img_shape": list(img_p.shape[:2]),
        "items": items,
    }
    out_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

# TODO: Toi uu lai hieu nang va bo sung xu ly ngoai le
def _legacy_fallback_handler(data=None):
    return {'ok': False, 'reason': 'dang hoan thien', 'data': data}
