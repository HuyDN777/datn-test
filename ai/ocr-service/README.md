# OCR Service — Quét hóa đơn

Service Python + FastAPI nhận ảnh hóa đơn và trả về JSON gồm tên cửa hàng, ngày giờ, tổng tiền.
Chạy độc lập — Spring Boot chỉ cần gọi `POST /ocr/receipt`.

## Cấu trúc

```
ocr-service/
├── app/
│   ├── main.py          # FastAPI — endpoint /ocr/receipt
│   ├── ocr_engine.py    # Bọc PaddleOCR 2.x / 3.x
│   ├── preprocess.py    # Tiền xử lý ảnh (resize, CLAHE, denoise, deskew)
│   ├── layout.py        # Ghép dòng chữ theo thứ tự đọc
│   ├── extractor.py     # Trích xuất tổng tiền, ngày giờ, tên cửa hàng
│   ├── pipeline.py      # Nối toàn bộ các bước
│   └── schemas.py       # Pydantic response model
├── data/
│   ├── images/          # Ảnh hóa đơn (tự thêm, không commit)
│   └── labels.csv       # Nhãn ground truth
├── eval/
│   └── evaluate.py      # Script đánh giá độ chính xác
├── demo/
│   └── streamlit_app.py # Trang demo
├── requirements.txt
└── Dockerfile
```

## Cài đặt

```bash
# Tạo và kích hoạt môi trường ảo
python -m venv venv
venv\Scripts\activate        # Windows
# source venv/bin/activate   # Linux/Mac

pip install -r requirements.txt
```

> Dùng Python 3.11 để khớp môi trường Docker và các phiên bản inference đã xác minh.

## Chạy service

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8001 --reload
```

- Swagger UI: http://localhost:8001/docs
- Health check: http://localhost:8001/health

## Test nhanh

```bash
curl -X POST "http://localhost:8001/ocr/receipt" -F "file=@data/images/001.jpg"
```

## Đánh giá độ chính xác

1. Thêm ảnh vào `data/images/`, cập nhật `data/labels.csv`
2. Chạy:

```bash
python eval/evaluate.py
```

Kết quả ghi ra `eval/summary.csv` và `eval/detail_*.csv`.

## Demo Streamlit

```bash
# Mở terminal thứ hai (service phải đang chạy)
streamlit run demo/streamlit_app.py
```

## Docker

Từ thư mục gốc repository, dựng riêng image OCR bằng cấu hình Compose.

```powershell
docker compose build ocr-service
```

Image chứa mô hình dòng `ml/line_classifier.pkl` (GradientBoosting), mô hình danh mục `models/category_clf.joblib` (TF-IDF ký tự và Logistic Regression), `classify_data/brands.csv` và `classify_data/taxonomy.json`. Môi trường inference dùng Python 3.11 với scikit-learn 1.9.1 theo metadata của cả hai artifact, NumPy 1.26.4, SciPy 1.11.4 và joblib 1.5.1. Bước build kiểm tra hai artifact có thể nạp được. Các bộ dữ liệu huấn luyện và đánh giá nằm ngoài build context.

Compose hiện chỉ gắn volume cache PaddleOCR. Nếu SQLite của container đã thay đổi so với dữ liệu gốc trong image, sao lưu nhất quán và chuẩn bị khôi phục trước khi thay container.

```powershell
$finoraOcrBackup = Join-Path $env:TEMP 'finora-ocr-user-memory.backup.db'
docker cp ocr-service:/app/classify_data/user_memory.db $finoraOcrBackup
docker compose up -d --no-deps ocr-service
docker compose logs --tail 60 ocr-service
docker compose exec -T ocr-service python -c "from app.pipeline import USE_ML; from app.classify.predictor import CategoryPredictor; print('line_ml=', USE_ML, 'category_ml=', CategoryPredictor()._model_loaded)"
docker compose exec -T ocr-service python -c "from urllib.request import urlopen; print(urlopen('http://127.0.0.1:8000/internal-health').read().decode())"
```

Dòng `OCR line ML loaded` và `OCR category ML loaded` xác nhận nạp model. Dòng `unavailable` cho biết lý do và nhánh dự phòng. Trạng thái cấu hình Gemini ở log khởi động chỉ phản ánh cấu hình; việc gọi Vision phụ thuộc kết quả audit.

## JSON trả về

```json
{
  "merchant_name": "Highlands Coffee",
  "transaction_date": "2026-09-28",
  "transaction_time": "14:35",
  "total_amount": 125000,
  "currency": "VND",
  "raw_text": "HIGHLANDS COFFEE\n...",
  "confidence": 0.91
}
```

- Trường nào không đọc được sẽ trả `null`, không đoán bừa.
- `confidence` < 0.7 → nên hiển thị cảnh báo "kiểm tra lại" trên FE.

## Tích hợp với Spring Boot

BE gửi `multipart/form-data` với field tên `file` tới `POST http://<ocr-host>:8001/ocr/receipt`, nhận JSON như trên.
FE hiển thị kết quả cho người dùng chỉnh sửa trước khi lưu giao dịch.
