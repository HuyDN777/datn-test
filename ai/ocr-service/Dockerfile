FROM python:3.11-slim AS base

# Thư viện hệ thống cần cho OpenCV và PaddleOCR
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Cài dependencies trước (tận dụng layer cache Docker)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Runtime code, trained models and the existing classification data used at startup.
COPY app/ ./app/
COPY ml/__init__.py ml/predictor.py ml/train_line_classifier.py ml/line_classifier.pkl ./ml/
COPY models/category_clf.joblib ./models/
COPY classify_data/brands.csv classify_data/taxonomy.json classify_data/user_memory.db ./classify_data/

# Check the packaged artifacts and dependency versions without initializing PaddleOCR weights.
RUN python -c "from app.pipeline import USE_ML; from app.classify.predictor import CategoryPredictor; assert USE_ML, 'Receipt line model did not load'; assert CategoryPredictor()._model_loaded, 'Category model did not load'"

# Model PaddleOCR sẽ được tải lần đầu khi container start
# và được cache vào volume ocr_models (/root/.paddleocr)
# để tránh tải lại mỗi lần restart container

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

FROM base AS pooled
RUN pip install --no-cache-dir "redis>=5,<7" "tzdata>=2024.1"
COPY --from=finora_ai /ai_gateway.py ./ai_gateway.py
COPY --from=finora_ai /gateway_ops.py ./gateway_ops.py

FROM base AS standalone
