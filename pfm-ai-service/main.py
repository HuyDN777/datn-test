import asyncio
import math
import os
import time
from threading import BoundedSemaphore

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Optional, Any
from agent import run_chat
from action_agent import (
    GeminiNetworkError, GeminiQuotaError, GeminiRateLimitError, GeminiTimeoutError, ToolExecutionError, ToolRequiredError,
    ToolTimeoutError, run_action_chat,
)
from database import resolve_user_id

app = FastAPI(
    title="PFM AI Service",
    description="Dịch vụ AI phân tích tài chính và Trợ lý ảo cho dự án PFM",
    version="1.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def invalid_request_handler(request: Request, _error: RequestValidationError):
    return JSONResponse(status_code=400, content={
        "errorCode": "INVALID_REQUEST",
        "message": "Yêu cầu không hợp lệ.",
        "requestId": getattr(request.state, "request_id", None),
        "retryable": False,
    })


@app.middleware("http")
async def require_internal_authentication(request, call_next):
    """Fail closed for every Python API; browsers must enter through Spring Boot."""
    import hmac
    import logging
    import os
    import re
    import time
    import uuid
    started = time.perf_counter()
    supplied_request_id = request.headers.get("X-Request-Id", "").strip()
    request_id = supplied_request_id if re.fullmatch(r"[A-Za-z0-9_-]{1,64}", supplied_request_id) else str(uuid.uuid4())
    request.state.request_id = request_id
    if request.url.path.startswith("/api/"):
        expected = os.getenv("FINAI_SERVICE_SECRET", "")
        supplied = request.headers.get("X-FinAI-Service-Secret", "")
        if len(expected) < 32 or not hmac.compare_digest(supplied, expected):
            return JSONResponse(status_code=401, content={
                "errorCode": "AUTHENTICATION_ERROR",
                "message": "Internal service authentication failed",
                "requestId": request_id,
            }, headers={"X-Request-Id": request_id})
    if request.url.path == "/api/v1/agent/chat":
        from operation_observation import Observation, current
        from gateway_ops import context, operation
        observation = Observation()
        token = current.set(observation)
        gateway_token = context.set(operation("FINAI", request_id))
        try:
            response = await call_next(request)
            try:
                response.headers["X-Finora-Ai-Metrics"] = observation.header()
            except Exception:
                logging.getLogger("finora.monitoring").warning("FinAI observation serialization failed")
        finally:
            context.reset(gateway_token)
            current.reset(token)
    elif request.url.path == "/api/chat":
        from gateway_ops import context, operation
        gateway_token = context.set(operation("FINAI", request_id))
        try:
            response = await call_next(request)
        finally:
            context.reset(gateway_token)
    else:
        response = await call_next(request)
    response.headers["X-Request-Id"] = request_id
    if request.url.path.startswith(("/api/forecast", "/api/behavior", "/api/anomal", "/api/recommend")):
        logging.getLogger("finora.analytics").info(
            "[AI_HTTP] path=%s, status=%s, total=%.2fms",
            request.url.path, response.status_code, (time.perf_counter() - started) * 1000.0,
        )
    return response


@app.get("/internal-health")
def internal_health():
    """Process responsiveness only. This endpoint never invokes the model."""
    return {"status": "UP"}

from gateway_admin import router as gateway_admin_router

app.include_router(gateway_admin_router)

HTML_CHAT_UI = """<!DOCTYPE html>
<html lang="vi">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>PFM AI Assistant - Trợ lý Tài chính</title>
    <style>
        :root {
            --bg: #0f172a;
            --surface: #1e293b;
            --surface-hover: #334155;
            --primary: #38bdf8;
            --primary-dark: #0284c7;
            --text: #f8fafc;
            --muted: #94a3b8;
            --border: #334155;
            --bot-bubble: #1e293b;
            --user-bubble: #0284c7;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
            background: var(--bg);
            color: var(--text);
            display: flex;
            justify-content: center;
            height: 100vh;
        }
        .container {
            width: 100%;
            max-width: 900px;
            display: flex;
            flex-direction: column;
            height: 100vh;
            border-left: 1px solid var(--border);
            border-right: 1px solid var(--border);
        }
        header {
            padding: 16px 24px;
            background: var(--surface);
            border-bottom: 1px solid var(--border);
            display: flex;
            align-items: center;
            justify-content: space-between;
        }
        .logo-area { display: flex; align-items: center; gap: 12px; }
        .logo-badge {
            background: linear-gradient(135deg, #38bdf8, #818cf8);
            color: #0f172a;
            font-weight: 700;
            padding: 8px 12px;
            border-radius: 10px;
            font-size: 1.1rem;
        }
        header h1 { font-size: 1.1rem; font-weight: 600; }
        header p { font-size: 0.8rem; color: var(--muted); }
        .chat-box {
            flex: 1;
            padding: 24px;
            overflow-y: auto;
            display: flex;
            flex-direction: column;
            gap: 16px;
        }
        .msg {
            max-width: 80%;
            padding: 14px 18px;
            border-radius: 16px;
            line-height: 1.6;
            font-size: 0.95rem;
            word-wrap: break-word;
            white-space: pre-wrap;
        }
        .msg.bot {
            align-self: flex-start;
            background: var(--bot-bubble);
            border: 1px solid var(--border);
            color: var(--text);
            border-bottom-left-radius: 4px;
        }
        .msg.user {
            align-self: flex-end;
            background: var(--user-bubble);
            color: #ffffff;
            border-bottom-right-radius: 4px;
        }
        .suggestions {
            padding: 10px 24px;
            display: flex;
            gap: 8px;
            overflow-x: auto;
            background: rgba(30, 41, 59, 0.5);
            border-top: 1px solid var(--border);
        }
        .suggestions::-webkit-scrollbar { height: 4px; }
        .suggestions::-webkit-scrollbar-thumb { background: var(--border); border-radius: 4px; }
        .chip {
            background: var(--surface);
            border: 1px solid var(--border);
            color: var(--text);
            padding: 6px 14px;
            border-radius: 20px;
            font-size: 0.82rem;
            cursor: pointer;
            white-space: nowrap;
            transition: all 0.2s;
        }
        .chip:hover {
            background: var(--surface-hover);
            border-color: var(--primary);
            color: var(--primary);
        }
        .input-bar {
            padding: 16px 24px;
            background: var(--surface);
            display: flex;
            gap: 12px;
            border-top: 1px solid var(--border);
        }
        .input-bar input {
            flex: 1;
            padding: 12px 18px;
            background: var(--bg);
            border: 1px solid var(--border);
            border-radius: 12px;
            color: var(--text);
            font-size: 0.95rem;
            outline: none;
            transition: border-color 0.2s;
        }
        .input-bar input:focus { border-color: var(--primary); }
        .input-bar button {
            padding: 12px 24px;
            background: var(--primary);
            color: #0f172a;
            border: none;
            border-radius: 12px;
            font-weight: 600;
            font-size: 0.95rem;
            cursor: pointer;
            transition: background 0.2s;
        }
        .input-bar button:hover { background: var(--primary-dark); color: #fff; }
        .loading-dots { display: inline-block; }
        .loading-dots::after {
            content: '.';
            animation: dots 1.5s steps(5, end) infinite;
        }
        @keyframes dots {
            0%, 20% { content: '.'; }
            40% { content: '..'; }
            60%, 100% { content: '...'; }
        }
    </style>
</head>
<body>
    <div class="container">
        <header>
            <div class="logo-area">
                <div class="logo-badge">PFM</div>
                <div>
                    <h1>Hệ thống Trợ lý Tài chính Cá nhân (PFM AI)</h1>
                    <p>AI 6 Chatbot &bull; AI 3 Prophet &bull; AI 4 Anomaly &bull; AI 2 Profiling &bull; AI 5 Advisory</p>
                </div>
            </div>
            <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
                <button onclick="openRecModal()" style="background: linear-gradient(135deg, #f59e0b, #fbbf24); color: #0f172a; border: none; padding: 7px 12px; border-radius: 8px; font-size: 0.82rem; cursor: pointer; font-weight: 700; transition: transform 0.1s;">💡 Gợi ý AI 5</button>
                <button onclick="openProfileModal()" style="background: linear-gradient(135deg, #10b981, #34d399); color: #0f172a; border: none; padding: 7px 12px; border-radius: 8px; font-size: 0.82rem; cursor: pointer; font-weight: 700; transition: transform 0.1s;">👤 Hồ sơ AI 2</button>
                <button onclick="openForecastModal()" style="background: linear-gradient(135deg, #0284c7, #38bdf8); color: #0f172a; border: none; padding: 7px 12px; border-radius: 8px; font-size: 0.82rem; cursor: pointer; font-weight: 700; transition: transform 0.1s;">📈 Biểu đồ AI 3</button>
                <a href="/docs" target="_blank" style="color: var(--primary); font-size: 0.85rem; text-decoration: none;">API Docs ↗</a>
            </div>
        </header>

        <div class="chat-box" id="chatBox">
            <div class="msg bot">👋 Xin chào! Mình là Trợ lý tài chính cá nhân PFM.

Mình có thể giúp bạn kiểm tra số dư ví, phân tích thói quen chi tiêu (AI 2), dự báo tương lai (AI 3), phát hiện bất thường (AI 4) hoặc trả lời thắc mắc (AI 6). Bạn muốn mình hỗ trợ gì hôm nay?</div>
        </div>

        <div class="suggestions">
            <button class="chip" onclick="ask(this.innerText)">💡 Tôi nên cắt giảm khoản chi nào để tiết kiệm?</button>
            <button class="chip" onclick="ask(this.innerText)">👤 Phân tích thói quen chi tiêu của tôi?</button>
            <button class="chip" onclick="ask(this.innerText)">💰 Số dư tài khoản hiện tại của tôi là bao nhiêu?</button>
            <button class="chip" onclick="ask(this.innerText)">🔮 Nếu giữ mức chi tiêu hiện tại thì cuối tháng còn bao nhiêu?</button>
            <button class="chip" onclick="ask(this.innerText)">🚨 Gần đây tôi có khoản chi tiêu nào bất thường không?</button>
            <button class="chip" onclick="ask(this.innerText)">🍔 Dự kiến tháng này tiền ăn uống hết bao nhiêu?</button>
            <button class="chip" onclick="ask(this.innerText)">🎯 Bao lâu nữa tôi mua được laptop mới?</button>
            <button class="chip" onclick="ask(this.innerText)">📊 Tháng trước tôi tiêu nhiều nhất vào đâu?</button>
            <button class="chip" onclick="ask(this.innerText)">🔍 Tìm cho tôi các khoản chi trên 500k?</button>
            <button class="chip" onclick="ask(this.innerText)">📈 So sánh chi tiêu tháng 10 với tháng 9?</button>
            <button class="chip" onclick="ask(this.innerText)">💡 Quy tắc 50/30/20 là gì?</button>
        </div>

        <div class="input-bar">
            <input type="text" id="userInput" placeholder="Nhập câu hỏi tài chính của bạn..." onkeydown="if(event.key==='Enter') sendMsg()">
            <button id="sendBtn" onclick="sendMsg()">Gửi</button>
        </div>
    </div>

    <script>
        const chatBox = document.getElementById('chatBox');
        const userInput = document.getElementById('userInput');
        const sendBtn = document.getElementById('sendBtn');

        function appendMsg(text, sender) {
            const div = document.createElement('div');
            div.className = `msg ${sender}`;
            div.textContent = text;
            chatBox.appendChild(div);
            chatBox.scrollTop = chatBox.scrollHeight;
            return div;
        }

        async function sendMsg() {
            const text = userInput.value.trim();
            if (!text) return;
            appendMsg(text, 'user');
            userInput.value = '';

            const botLoading = appendMsg('Đang phân tích dữ liệu tài chính...', 'bot');
            botLoading.classList.add('loading-dots');
            sendBtn.disabled = true;

            try {
                const res = await fetch('/api/chat', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ question: text, user_id: 'test_user_01' })
                });
                const data = await res.json();
                botLoading.classList.remove('loading-dots');
                botLoading.textContent = data.answer || 'Không nhận được phản hồi từ hệ thống.';
            } catch (err) {
                botLoading.classList.remove('loading-dots');
                botLoading.textContent = '❌ Lỗi kết nối đến máy chủ: ' + err.message;
            } finally {
                sendBtn.disabled = false;
                chatBox.scrollTop = chatBox.scrollHeight;
            }
        }

        function ask(text) {
            userInput.value = text.replace(/^[^\w\s\u00C0-\u1EF9]+/i, '').trim();
            sendMsg();
        }

        // --- LOGIC MODAL BIỂU ĐỒ AI 3 (PROPHET) ---
        async function openForecastModal() {
            document.getElementById('forecastModal').style.display = 'flex';
            await loadForecastChart();
        }
        function closeForecastModal() {
            document.getElementById('forecastModal').style.display = 'none';
        }

        async function loadForecastChart() {
            const chartStatus = document.getElementById('chartStatus');
            chartStatus.textContent = 'Đang chạy mô hình Prophet tính toán chuỗi thời gian...';
            try {
                const res = await fetch('/api/forecast/balance?user_id=test_user_01&days=30');
                const data = await res.json();
                if (data.status !== 'success') {
                    chartStatus.textContent = data.message || 'Lỗi khi dự báo';
                    return;
                }
                const subtitle = document.getElementById('forecastModalSubtitle');
                if (subtitle && data.historical_days) {
                    subtitle.innerHTML = `Dữ liệu: ${data.historical_days} ngày lịch sử &bull; Khoảng tin cậy: 80% &bull; Chu kỳ: Tuần/Tháng`;
                }
                chartStatus.textContent = data.summary;
                renderCanvasChart(data);
            } catch (e) {
                chartStatus.textContent = 'Lỗi kết nối API: ' + e.message;
            }
        }

        function renderCanvasChart(data) {
            const canvas = document.getElementById('forecastCanvas');
            const ctx = canvas.getContext('2d');
            const w = canvas.width;
            const h = canvas.height;
            ctx.clearRect(0, 0, w, h);

            const hist = data.historical_points || [];
            const fut = data.forecast_points || [];
            const allPoints = [...hist.map(p => ({ d: p.date, val: p.actual_balance, isFut: false })),
                               ...fut.map(p => ({ d: p.date, val: p.predicted_balance, isFut: true, low: p.lower_bound, up: p.upper_bound }))];

            if (allPoints.length < 2) return;

            const vals = allPoints.map(p => p.val);
            const minVal = Math.min(...vals, ...fut.map(p => p.lower_bound || p.predicted_balance)) * 0.95;
            const maxVal = Math.max(...vals, ...fut.map(p => p.upper_bound || p.predicted_balance)) * 1.05;

            const padX = 70;
            const padY = 40;
            const plotW = w - padX * 2;
            const plotH = h - padY * 2;

            function getX(i) { return padX + (i / (allPoints.length - 1)) * plotW; }
            function getY(v) { return h - padY - ((v - minVal) / (maxVal - minVal)) * plotH; }

            // Vẽ lưới ngang
            ctx.strokeStyle = '#334155';
            ctx.lineWidth = 1;
            ctx.fillStyle = '#94a3b8';
            ctx.font = '11px sans-serif';
            ctx.textAlign = 'right';

            for (let step = 0; step <= 4; step++) {
                const v = minVal + (step / 4) * (maxVal - minVal);
                const y = getY(v);
                ctx.beginPath();
                ctx.moveTo(padX, y);
                ctx.lineTo(w - padX, y);
                ctx.stroke();
                ctx.fillText((v / 1e6).toFixed(1) + 'M', padX - 8, y + 4);
            }

            // Vẽ dải tin cậy tương lai (shaded confidence interval)
            const histLen = hist.length;
            if (fut.length > 0) {
                ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
                ctx.beginPath();
                for (let i = 0; i < fut.length; i++) {
                    const idx = histLen + i;
                    const x = getX(idx);
                    const yUp = getY(fut[i].upper_bound);
                    if (i === 0) ctx.moveTo(x, yUp);
                    else ctx.lineTo(x, yUp);
                }
                for (let i = fut.length - 1; i >= 0; i--) {
                    const idx = histLen + i;
                    const x = getX(idx);
                    const yLow = getY(fut[i].lower_bound);
                    ctx.lineTo(x, yLow);
                }
                ctx.closePath();
                ctx.fill();
            }

            // Vẽ đường lịch sử (nét liền xanh dương)
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 2.5;
            ctx.setLineDash([]);
            ctx.beginPath();
            for (let i = 0; i < histLen; i++) {
                const x = getX(i);
                const y = getY(hist[i].actual_balance);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();

            // Vẽ đường tương lai (nét đứt xanh lá)
            if (fut.length > 0) {
                ctx.strokeStyle = '#34d399';
                ctx.lineWidth = 2.5;
                ctx.setLineDash([5, 4]);
                ctx.beginPath();
                const lastHistX = getX(histLen - 1);
                const lastHistY = getY(hist[histLen - 1].actual_balance);
                ctx.moveTo(lastHistX, lastHistY);
                for (let i = 0; i < fut.length; i++) {
                    const idx = histLen + i;
                    ctx.lineTo(getX(idx), getY(fut[i].predicted_balance));
                }
                ctx.stroke();
            }

            // Vẽ nhãn phân cách Hôm nay (tự động theo ngày giao dịch mới nhất)
            const todayX = getX(histLen - 1);
            ctx.setLineDash([3, 3]);
            ctx.strokeStyle = '#f59e0b';
            ctx.beginPath();
            ctx.moveTo(todayX, padY);
            ctx.lineTo(todayX, h - padY);
            ctx.stroke();
            ctx.fillStyle = '#f59e0b';
            ctx.textAlign = 'center';
            const lastHistDate = hist[histLen - 1] && hist[histLen - 1].date ? hist[histLen - 1].date : '';
            let dateLabel = 'Hôm nay';
            if (lastHistDate) {
                const parts = lastHistDate.split('-');
                if (parts.length === 3) {
                    dateLabel = `Hôm nay (${parts[2]}/${parts[1]})`;
                }
            }
            ctx.fillText(dateLabel, todayX, padY - 10);
        }

        // --- LOGIC MODAL HỒ SƠ HÀNH VI AI 2 ---
        async function openProfileModal() {
            document.getElementById('profileModal').style.display = 'flex';
            const container = document.getElementById('profileContent');
            container.innerHTML = '<div style="color: #94a3b8; text-align: center; padding: 24px;">Đang tải hồ sơ từ AI 2...</div>';
            try {
                const res = await fetch('/api/behavior/profile?user_id=test_user_01');
                const data = await res.json();
                if (data.status !== 'SUCCESS') {
                    container.innerHTML = `<div style="color: #ef4444; padding: 16px;">${data.message || 'Lỗi tải hồ sơ'}</div>`;
                    return;
                }
                const p = data.persona;
                const s = data.summary;
                const r = data.rule_50_30_20;
                const scores = data.radar_scores;
                const findings = data.findings || [];

                container.innerHTML = `
                    <div style="background: rgba(16, 185, 129, 0.1); border: 1px solid ${p.color}; border-radius: 12px; padding: 16px; display: flex; align-items: center; gap: 16px;">
                        <div style="font-size: 2.8rem;">${p.icon}</div>
                        <div>
                            <div style="font-size: 1.15rem; font-weight: 700; color: ${p.color};">${p.title}</div>
                            <div style="font-size: 0.85rem; color: #f8fafc; font-weight: 500; margin-top: 2px;">${p.tagline}</div>
                            <div style="font-size: 0.8rem; color: #94a3b8; margin-top: 4px; line-height: 1.4;">${p.description}</div>
                        </div>
                    </div>

                    <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px;">
                        <div style="background: #0f172a; padding: 12px; border-radius: 10px; border: 1px solid #334155; text-align: center;">
                            <div style="font-size: 0.75rem; color: #94a3b8;">Tổng thu nhập</div>
                            <div style="font-size: 1rem; font-weight: 700; color: #38bdf8;">${(s.total_income/1e6).toFixed(1)}M VND</div>
                        </div>
                        <div style="background: #0f172a; padding: 12px; border-radius: 10px; border: 1px solid #334155; text-align: center;">
                            <div style="font-size: 0.75rem; color: #94a3b8;">Tổng chi tiêu</div>
                            <div style="font-size: 1rem; font-weight: 700; color: #f43f5e;">${(s.total_expense/1e6).toFixed(1)}M VND</div>
                        </div>
                        <div style="background: #0f172a; padding: 12px; border-radius: 10px; border: 1px solid #334155; text-align: center;">
                            <div style="font-size: 0.75rem; color: #94a3b8;">Tỷ lệ tiết kiệm</div>
                            <div style="font-size: 1rem; font-weight: 700; color: #10b981;">${s.savings_rate}% (${s.savings_label})</div>
                        </div>
                    </div>

                    <div style="background: #0f172a; padding: 14px; border-radius: 10px; border: 1px solid #334155;">
                        <div style="font-size: 0.85rem; font-weight: 600; color: #f8fafc; margin-bottom: 8px;">Quy tắc 50/30/20 thực tế:</div>
                        <div style="display: flex; height: 12px; border-radius: 6px; overflow: hidden; background: #334155; margin-bottom: 8px;">
                            <div style="width: ${r.needs_pct}%; background: #38bdf8;" title="Thiết yếu"></div>
                            <div style="width: ${r.wants_pct}%; background: #f59e0b;" title="Hưởng thụ"></div>
                            <div style="width: ${r.savings_pct}%; background: #10b981;" title="Tiết kiệm"></div>
                        </div>
                        <div style="display: flex; justify-content: space-between; font-size: 0.75rem; color: #94a3b8;">
                            <span style="color: #38bdf8;">● Thiết yếu: ${r.needs_pct}% (Chuẩn 50%)</span>
                            <span style="color: #f59e0b;">● Hưởng thụ: ${r.wants_pct}% (Chuẩn 30%)</span>
                            <span style="color: #10b981;">● Tích lũy: ${r.savings_pct}% (Chuẩn 20%)</span>
                        </div>
                    </div>

                    <div style="background: #0f172a; padding: 14px; border-radius: 10px; border: 1px solid #334155;">
                        <div style="font-size: 0.85rem; font-weight: 600; color: #f8fafc; margin-bottom: 10px;">Thang điểm hành vi (Radar Traits):</div>
                        <div style="display: flex; flex-direction: column; gap: 8px; font-size: 0.8rem;">
                            <div>
                                <div style="display: flex; justify-content: space-between; margin-bottom: 3px;">
                                    <span>Kỷ luật tích lũy</span><span style="font-weight: 600; color: #10b981;">${scores.savings_discipline}/100</span>
                                </div>
                                <div style="height: 6px; background: #334155; border-radius: 3px; overflow: hidden;">
                                    <div style="width: ${scores.savings_discipline}%; background: #10b981; height: 100%;"></div>
                                </div>
                            </div>
                            <div>
                                <div style="display: flex; justify-content: space-between; margin-bottom: 3px;">
                                    <span>Cân đối ăn uống</span><span style="font-weight: 600; color: #f59e0b;">${scores.food_moderation}/100</span>
                                </div>
                                <div style="height: 6px; background: #334155; border-radius: 3px; overflow: hidden;">
                                    <div style="width: ${scores.food_moderation}%; background: #f59e0b; height: 100%;"></div>
                                </div>
                            </div>
                            <div>
                                <div style="display: flex; justify-content: space-between; margin-bottom: 3px;">
                                    <span>Tiết chế hưởng thụ / mua sắm</span><span style="font-weight: 600; color: #38bdf8;">${scores.lifestyle_moderation}/100</span>
                                </div>
                                <div style="height: 6px; background: #334155; border-radius: 3px; overflow: hidden;">
                                    <div style="width: ${scores.lifestyle_moderation}%; background: #38bdf8; height: 100%;"></div>
                                </div>
                            </div>
                            <div>
                                <div style="display: flex; justify-content: space-between; margin-bottom: 3px;">
                                    <span>Ổn định thời gian (Không dồn cuối tháng/đêm)</span><span style="font-weight: 600; color: #a78bfa;">${scores.temporal_stability}/100</span>
                                </div>
                                <div style="height: 6px; background: #334155; border-radius: 3px; overflow: hidden;">
                                    <div style="width: ${scores.temporal_stability}%; background: #a78bfa; height: 100%;"></div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div style="background: rgba(56, 189, 248, 0.08); border-left: 3px solid #38bdf8; padding: 12px 14px; border-radius: 8px;">
                        <div style="font-size: 0.85rem; font-weight: 600; color: #38bdf8; margin-bottom: 6px;">💡 Phát hiện hành vi từ dữ liệu:</div>
                        <ul style="padding-left: 18px; font-size: 0.8rem; color: #cbd5e1; display: flex; flex-direction: column; gap: 4px;">
                            ${findings.map(f => `<li>${f}</li>`).join('')}
                        </ul>
                    </div>
                `;
            } catch (err) {
                container.innerHTML = `<div style="color: #ef4444; padding: 16px;">Lỗi: ${err.message}</div>`;
            }
        }
        function closeProfileModal() {
            document.getElementById('profileModal').style.display = 'none';
        }

        // --- LOGIC MODAL GỢI Ý TÀI CHÍNH AI 5 ---
        async function openRecModal() {
            document.getElementById('recModal').style.display = 'flex';
            const container = document.getElementById('recContent');
            container.innerHTML = '<div style="color: #94a3b8; text-align: center; padding: 24px;">Đang sinh khuyến nghị tài chính từ AI 5...</div>';
            try {
                const res = await fetch('/api/recommendations?user_id=test_user_01');
                const data = await res.json();
                if (data.status !== 'SUCCESS') {
                    container.innerHTML = `<div style="color: #ef4444; padding: 16px;">${data.message || 'Lỗi tải gợi ý'}</div>`;
                    return;
                }
                const recs = data.recommendations || [];
                const cardsHtml = recs.map((r, idx) => `
                    <div style="background: #0f172a; border: 1px solid #334155; border-left: 4px solid ${r.badge_color}; border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 8px;">
                        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px;">
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <span style="font-size: 1.4rem;">${r.icon}</span>
                                <div>
                                    <div style="font-size: 0.95rem; font-weight: 700; color: #f8fafc;">${idx + 1}. ${r.title}</div>
                                    <div style="font-size: 0.75rem; color: #94a3b8;">Danh mục: ${r.category} &bull; Tác động: <strong style="color: #10b981;">+${Number(r.impact_monthly_vnd).toLocaleString()} đ/tháng</strong></div>
                                </div>
                            </div>
                            <span style="font-size: 0.7rem; font-weight: 700; padding: 3px 8px; border-radius: 6px; background: ${r.priority === 'HIGH' ? 'rgba(239, 68, 68, 0.2)' : 'rgba(245, 158, 11, 0.2)'}; color: ${r.priority === 'HIGH' ? '#f87171' : '#fbbf24'}; border: 1px solid ${r.priority === 'HIGH' ? '#ef4444' : '#f59e0b'};">
                                ${r.priority === 'HIGH' ? 'ƯU TIÊN CAO' : 'ƯU TIÊN VỪA'}
                            </span>
                        </div>
                        <div style="font-size: 0.82rem; color: #cbd5e1; line-height: 1.5; background: rgba(30, 41, 59, 0.5); padding: 8px 12px; border-radius: 8px;">
                            ${r.explanation}
                        </div>
                        <div style="margin-top: 4px;">
                            <div style="font-size: 0.78rem; font-weight: 600; color: #38bdf8; margin-bottom: 4px;">🎯 Các bước hành động:</div>
                            <ul style="padding-left: 18px; font-size: 0.78rem; color: #94a3b8; display: flex; flex-direction: column; gap: 3px;">
                                ${(r.action_steps || []).map(act => `<li>${act}</li>`).join('')}
                            </ul>
                        </div>
                    </div>
                `).join('');

                container.innerHTML = `
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
                        <div style="background: rgba(56, 189, 248, 0.08); border: 1px solid #0284c7; border-radius: 12px; padding: 14px; display: flex; align-items: center; gap: 12px;">
                            <div style="font-size: 2rem; font-weight: 800; color: ${data.health_badge_color};">${data.health_score}</div>
                            <div>
                                <div style="font-size: 0.75rem; color: #94a3b8;">Điểm sức khỏe tài chính</div>
                                <div style="font-size: 0.9rem; font-weight: 700; color: ${data.health_badge_color};">${data.health_rating}</div>
                            </div>
                        </div>
                        <div style="background: rgba(16, 185, 129, 0.08); border: 1px solid #059669; border-radius: 12px; padding: 14px; display: flex; align-items: center; gap: 12px;">
                            <div style="font-size: 1.8rem; font-weight: 800; color: #10b981;">+${(data.total_monthly_potential_savings / 1000).toFixed(0)}k</div>
                            <div>
                                <div style="font-size: 0.75rem; color: #94a3b8;">Tiết kiệm thêm mỗi tháng</div>
                                <div style="font-size: 0.85rem; font-weight: 600; color: #f8fafc;">Từ việc cắt giảm 15% ăn uống</div>
                            </div>
                        </div>
                    </div>

                    <div style="background: rgba(245, 158, 11, 0.08); border-left: 3px solid #f59e0b; padding: 12px 16px; border-radius: 8px; font-size: 0.85rem; color: #fcd34d; line-height: 1.5;">
                        💬 <strong>Cố vấn tài chính AI:</strong> ${data.overall_advice}
                    </div>

                    <div style="display: flex; flex-direction: column; gap: 12px; margin-top: 4px;">
                        ${cardsHtml}
                    </div>
                `;
            } catch (err) {
                container.innerHTML = `<div style="color: #ef4444; padding: 16px;">Lỗi: ${err.message}</div>`;
            }
        }
        function closeRecModal() {
            document.getElementById('recModal').style.display = 'none';
        }
    </script>

    <!-- MODAL BIỂU ĐỒ AI 3 -->
    <div id="forecastModal" style="display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.75); backdrop-filter: blur(4px); justify-content: center; align-items: center; z-index: 100;">
        <div style="background: #1e293b; border: 1px solid #334155; border-radius: 16px; width: 90%; max-width: 820px; padding: 24px; display: flex; flex-direction: column; gap: 16px; box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <h2 style="font-size: 1.15rem; font-weight: 700; color: #f8fafc;">📈 Biểu đồ Dự báo Tài chính (AI 3 - Facebook Prophet)</h2>
                    <p id="forecastModalSubtitle" style="font-size: 0.8rem; color: #94a3b8;">Dữ liệu: Đang tính toán chuỗi thời gian &bull; Khoảng tin cậy: 80% &bull; Chu kỳ: Tuần/Tháng</p>
                </div>
                <div style="display: flex; gap: 8px; align-items: center;">
                    <button onclick="loadForecastChart()" style="background: var(--surface-hover); border: 1px solid var(--border); color: var(--primary); padding: 5px 12px; border-radius: 8px; font-size: 0.82rem; cursor: pointer; font-weight: 600;">🔄 Làm mới</button>
                    <button onclick="closeForecastModal()" style="background: transparent; border: none; color: #94a3b8; font-size: 1.5rem; cursor: pointer; padding: 4px 8px;">&times;</button>
                </div>
            </div>

            <div style="display: flex; gap: 16px; font-size: 0.82rem; justify-content: center;">
                <span style="color: #38bdf8;">━━ Quá khứ (Lịch sử số dư)</span>
                <span style="color: #34d399;">┄┄ Tương lai (Prophet dự báo)</span>
                <span style="color: rgba(56, 189, 248, 0.7); background: rgba(56, 189, 248, 0.15); padding: 2px 6px; border-radius: 4px;">Dải tin cậy 80%</span>
            </div>

            <canvas id="forecastCanvas" width="760" height="320" style="width: 100%; height: 320px; background: #0f172a; border-radius: 10px; border: 1px solid #334155;"></canvas>

            <div id="chartStatus" style="font-size: 0.9rem; color: #38bdf8; background: #0f172a; padding: 12px 16px; border-radius: 10px; border-left: 4px solid #38bdf8; line-height: 1.5;">
                Đang tải dữ liệu...
            </div>
        </div>
    </div>

    <!-- MODAL HỒ SƠ HÀNH VI AI 2 -->
    <div id="profileModal" style="display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.75); backdrop-filter: blur(4px); justify-content: center; align-items: center; z-index: 100;">
        <div style="background: #1e293b; border: 1px solid #334155; border-radius: 16px; width: 90%; max-width: 720px; max-height: 85vh; overflow-y: auto; padding: 24px; display: flex; flex-direction: column; gap: 16px; box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <h2 style="font-size: 1.15rem; font-weight: 700; color: #f8fafc;">👤 Hồ Sơ Hành Vi Chi Tiêu (AI 2 Profiling)</h2>
                    <p style="font-size: 0.8rem; color: #94a3b8;">Phân cụm Persona &bull; Quy tắc 50/30/20 &bull; Phân tích thói quen thời gian</p>
                </div>
                <button onclick="closeProfileModal()" style="background: transparent; border: none; color: #94a3b8; font-size: 1.5rem; cursor: pointer; padding: 4px 8px;">&times;</button>
            </div>

            <div id="profileContent" style="display: flex; flex-direction: column; gap: 14px;">
                <div style="color: #94a3b8; text-align: center; padding: 24px;">Đang phân tích hồ sơ người dùng...</div>
            </div>
        </div>
    </div>

    <!-- MODAL GỢI Ý TÀI CHÍNH AI 5 -->
    <div id="recModal" style="display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.75); backdrop-filter: blur(4px); justify-content: center; align-items: center; z-index: 100;">
        <div style="background: #1e293b; border: 1px solid #334155; border-radius: 16px; width: 90%; max-width: 760px; max-height: 85vh; overflow-y: auto; padding: 24px; display: flex; flex-direction: column; gap: 16px; box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <h2 style="font-size: 1.15rem; font-weight: 700; color: #f8fafc;">💡 Gợi Ý & Tư Vấn Tài Chính Cá Nhân Hóa (AI 5)</h2>
                    <p style="font-size: 0.8rem; color: #94a3b8;">Tối ưu hóa ngân sách &bull; Xây dựng quỹ khẩn cấp &bull; Hành động cụ thể</p>
                </div>
                <button onclick="closeRecModal()" style="background: transparent; border: none; color: #94a3b8; font-size: 1.5rem; cursor: pointer; padding: 4px 8px;">&times;</button>
            </div>

            <div id="recContent" style="display: flex; flex-direction: column; gap: 14px;">
                <div style="color: #94a3b8; text-align: center; padding: 24px;">Đang tính toán khuyến nghị tài chính...</div>
            </div>
        </div>
    </div>
</body>
</html>
"""

@app.on_event("startup")
def on_startup():
    """Khởi động máy chủ PFM AI Service"""
    print("[PFM AI Service] Khởi động thành công và sẵn sàng phục vụ.")

@app.get("/", response_class=HTMLResponse)
def read_root():
    """Giao diện Web Chat trực quan để test và demo trực tiếp"""
    return HTMLResponse(
        content=HTML_CHAT_UI,
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0"
        }
    )

import uuid
from datetime import datetime
from database import SessionLocal, AIChatSession, AIChatMessage, User

class ChatRequest(BaseModel):
    question: str
    user_id: Optional[str] = "test_user_01"
    session_id: Optional[str] = None

class ChatResponse(BaseModel):
    answer: str
    status: str
    session_id: Optional[str] = None


class ActionHistoryItem(BaseModel):
    role: str
    content: str


class ActionChatRequest(BaseModel):
    conversationId: str
    message: str
    contextToken: str
    temporalContext: dict[str, str]
    history: list[ActionHistoryItem] = []
    draft: dict[str, Any] | None = None
    selectedOption: str | None = None
    childWalletAccount: bool = False


class ActionProposal(BaseModel):
    toolName: str
    arguments: dict[str, Any]
    planId: Optional[str] = None


class ActionChatResponse(BaseModel):
    message: str
    proposals: list[ActionProposal] = []
    draft: dict[str, Any] | None = None
    preserveDraft: bool = False


finai_chat_slots = BoundedSemaphore(max(1, int(os.getenv("FINAI_MAX_CONCURRENT_CHATS", "6"))))


def finish_action_chat(task: asyncio.Task, slots: BoundedSemaphore) -> None:
    slots.release()
    if not task.cancelled():
        task.exception()


@app.post("/api/v1/agent/chat", response_model=ActionChatResponse)
async def action_agent_chat(request: ActionChatRequest, raw_request: Request,
                            x_finai_service_secret: str = Header(default="")):
    """Trusted Spring entry point. The opaque context token is never sent to Gemini."""
    import hmac
    expected_secret = os.getenv("FINAI_SERVICE_SECRET", "")
    if len(expected_secret) < 32 or not hmac.compare_digest(x_finai_service_secret, expected_secret):
        return JSONResponse(status_code=401, content={
            "errorCode": "AUTHENTICATION_ERROR",
            "message": "Internal service authentication failed",
            "requestId": raw_request.state.request_id,
        })
    budget = float(os.getenv("FINAI_REQUEST_BUDGET_SECONDS", "60"))
    arguments = {
        "message": request.message,
        "context_token": request.contextToken,
        "temporal_context": request.temporalContext,
        "history": [item.model_dump() for item in request.history],
        "request_id": raw_request.state.request_id,
        "deadline": time.monotonic() + budget,
        "draft": request.draft,
        "selected_option": request.selectedOption,
        "child_wallet_account": request.childWalletAccount,
    }
    slots = finai_chat_slots
    if not slots.acquire(blocking=False):
        return JSONResponse(status_code=429, content={
            "errorCode": "AI_RATE_LIMITED",
            "message": "FinAI is busy. Please try again shortly.",
            "requestId": raw_request.state.request_id,
            "retryable": True,
            "retryAfterSeconds": 5,
        }, headers={"Retry-After": "5"})

    try:
        task = asyncio.create_task(asyncio.to_thread(run_action_chat, **arguments))
    except BaseException:
        slots.release()
        raise
    # A timed-out HTTP request does not stop its worker thread.
    task.add_done_callback(lambda completed: finish_action_chat(completed, slots))
    try:
        result = await asyncio.wait_for(asyncio.shield(task), timeout=budget)
        return ActionChatResponse(**result)
    except GeminiRateLimitError as exc:
        retry_after = max(1, math.ceil(exc.retry_after_seconds or 2))
        return JSONResponse(status_code=429, content={
            "errorCode": "AI_RATE_LIMITED",
            "message": "Nhà cung cấp AI đang giới hạn tần suất. Vui lòng thử lại sau ít phút.",
            "requestId": raw_request.state.request_id,
            "retryable": True,
            "retryAfterSeconds": retry_after,
        }, headers={"Retry-After": str(retry_after)})
    except GeminiQuotaError:
        return JSONResponse(status_code=429, content={
            "errorCode": "AI_QUOTA_EXCEEDED",
            "message": "Hạn mức AI hiện đã hết. Vui lòng thử lại sau khi hạn mức được khôi phục.",
            "requestId": raw_request.state.request_id,
            "retryable": False,
        })
    except GeminiNetworkError:
        return JSONResponse(status_code=503, content={
            "errorCode": "AI_PROVIDER_UNAVAILABLE",
            "message": "Nhà cung cấp AI đang tạm gián đoạn. Vui lòng thử lại sau.",
            "requestId": raw_request.state.request_id,
            "retryable": True,
        })
    except (asyncio.TimeoutError, GeminiTimeoutError, ToolTimeoutError):
        return JSONResponse(status_code=504, content={
            "errorCode": "AI_TIMEOUT",
            "message": "FinAI chưa xử lý kịp yêu cầu. Vui lòng thử lại.",
            "requestId": raw_request.state.request_id,
            "retryable": True,
        })
    except (ToolExecutionError, ToolRequiredError):
        return JSONResponse(status_code=502, content={
            "errorCode": "AI_INTERNAL_ERROR",
            "message": "FinAI chưa thể truy xuất dữ liệu tài chính lúc này.",
            "requestId": raw_request.state.request_id,
            "retryable": True,
        }, headers={"X-Finora-Ai-Error": "AI_TOOL_ERROR"})
    except Exception:
        return JSONResponse(status_code=502, content={
            "errorCode": "AI_INTERNAL_ERROR",
            "message": "FinAI đang tạm gián đoạn. Vui lòng thử lại sau.",
            "requestId": raw_request.state.request_id,
            "retryable": True,
        })

@app.get("/api/chat/sessions")
def get_user_chat_sessions(user_id: str = "test_user_01"):
    """Lấy danh sách các cuộc trò chuyện của user từ database"""
    user_id = resolve_user_id(user_id)
    db = SessionLocal()
    try:
        sessions = db.query(AIChatSession).filter(AIChatSession.user_id == user_id).order_by(AIChatSession.updated_at.desc()).all()
        return [
            {
                "id": str(s.id),
                "title": s.title,
                "created_at": s.created_at.isoformat() if s.created_at else None,
                "updated_at": s.updated_at.isoformat() if s.updated_at else None
            }
            for s in sessions
        ]
    finally:
        db.close()

@app.get("/api/chat/sessions/{session_id}/messages")
def get_session_messages(session_id: str):
    """Lấy toàn bộ tin nhắn trong một cuộc trò chuyện từ database"""
    db = SessionLocal()
    try:
        messages = db.query(AIChatMessage).filter(AIChatMessage.session_id == session_id).order_by(AIChatMessage.created_at.asc()).all()
        return [
            {
                "id": str(m.id),
                "author": m.author,
                "text": m.text,
                "kind": m.kind,
                "created_at": m.created_at.isoformat() if m.created_at else None
            }
            for m in messages
        ]
    finally:
        db.close()

@app.delete("/api/chat/sessions/{session_id}")
def delete_chat_session(session_id: str):
    """Xóa một cuộc trò chuyện"""
    db = SessionLocal()
    try:
        sess = db.query(AIChatSession).filter(AIChatSession.id == session_id).first()
        if sess:
            db.delete(sess)
            db.commit()
            return {"status": "success", "message": "Đã xóa cuộc trò chuyện"}
        return {"status": "error", "message": "Không tìm thấy session"}
    finally:
        db.close()

@app.post("/api/chat", response_model=ChatResponse)
def chat_with_ai(request: ChatRequest):
    """
    Endpoint Chatbot AI: Nhận câu hỏi, gọi tools truy vấn dữ liệu chi tiêu / ngân sách / số dư,
    và LƯU TRỰC TIẾP LỊCH SỬ VÀO DATABASE POSTGRESQL.
    """
    user_id = resolve_user_id(request.user_id)
    session_id = request.session_id

    db = SessionLocal()
    try:
        # 1. Tìm hoặc tạo mới Chat Session trong DB
        session_obj = None
        if session_id:
            session_obj = db.query(AIChatSession).filter(AIChatSession.id == session_id).first()
        
        if not session_obj:
            new_title = request.question[:50] + ("..." if len(request.question) > 50 else "")
            session_obj = AIChatSession(
                id=str(uuid.uuid4()),
                user_id=user_id,
                title=new_title,
                created_at=datetime.utcnow(),
                updated_at=datetime.utcnow()
            )
            db.add(session_obj)
            db.commit()
            db.refresh(session_obj)
        
        session_id = str(session_obj.id)

        # 2. Lưu tin nhắn của User vào DB
        user_msg = AIChatMessage(
            id=str(uuid.uuid4()),
            session_id=session_id,
            author="user",
            text=request.question,
            kind="normal",
            created_at=datetime.utcnow()
        )
        db.add(user_msg)
        session_obj.updated_at = datetime.utcnow()
        db.commit()

        # 3. Chạy AI suy luận & gọi tools
        history_messages = db.query(AIChatMessage).filter(
            AIChatMessage.session_id == session_id,
            AIChatMessage.id != user_msg.id
        ).order_by(AIChatMessage.created_at.desc()).limit(12).all()
        conversation_history = [
            ("assistant" if message.author == "assistant" else "user", message.text)
            for message in reversed(history_messages)
        ]
        db.rollback()  # Release the history read connection before waiting for tools and Gemini.
        answer = run_chat(
            question=request.question,
            user_id=user_id,
            conversation_history=conversation_history,
        )

        # 4. Lưu câu trả lời của AI vào DB
        ai_msg = AIChatMessage(
            id=str(uuid.uuid4()),
            session_id=session_id,
            author="assistant",
            text=answer,
            kind="analysis",
            created_at=datetime.utcnow()
        )
        db.add(ai_msg)
        db.commit()

        return ChatResponse(
            answer=answer,
            status="success",
            session_id=session_id
        )
    finally:
        db.close()
# --- CÁC ENDPOINT AI 3 (DỰ BÁO TÀI CHÍNH) ---
from forecaster import (
    forecast_balance,
    forecast_spending,
    forecast_category_spending,
    forecast_goal_completion
)

@app.get("/api/forecast/balance")
def api_forecast_balance(user_id: str = "test_user_01", days: int = 30):
    """
    API Dự báo số dư tài khoản bằng mô hình chuỗi thời gian Facebook Prophet.
    Trả về dữ liệu lịch sử và các điểm dự báo tương lai để Frontend vẽ Line Chart.
    """
    user_id = resolve_user_id(user_id)
    return forecast_balance(user_id=user_id, horizon_days=days)

@app.get("/api/forecast/spending")
def api_forecast_spending(user_id: str = "test_user_01", days: int = 30):
    """
    API Dự báo mức chi tiêu trung bình mỗi ngày trong N ngày tới.
    """
    user_id = resolve_user_id(user_id)
    return forecast_spending(user_id=user_id, horizon_days=days)

@app.get("/api/forecast/category")
def api_forecast_category(user_id: str = "test_user_01", category: Optional[str] = None):
    """
    API Dự báo tổng chi tiêu cho một danh mục đến cuối tháng và đối chiếu ngân sách.
    """
    user_id = resolve_user_id(user_id)
    return forecast_category_spending(user_id=user_id, category_name=category)

@app.get("/api/forecast/categories")
def api_top_category_forecasts(user_id: str = "test_user_01", limit: int = 3):
    """Return forecasts for the user's top spending categories this month."""
    from sqlalchemy import func
    from datetime import date, datetime
    from database import Transaction, Category

    user_id = resolve_user_id(user_id)
    today = date.today()
    month_start = datetime(today.year, today.month, 1)
    db = SessionLocal()
    try:
        category_ids = [row[0] for row in (
            db.query(Transaction.category_id)
            .filter(Transaction.user_id == user_id, Transaction.type == "EXPENSE",
                    Transaction.deleted_at.is_(None),
                    Transaction.occurred_at >= month_start)
            .group_by(Transaction.category_id)
            .order_by(func.sum(Transaction.amount).desc())
            .limit(max(1, min(limit, 6)))
            .all()
        )]
        categories = db.query(Category).filter(Category.id.in_(category_ids)).all() if category_ids else []
        names_by_id = {category.id: category.name for category in categories}
        forecasts = [
            forecast_category_spending(user_id=user_id, category_id=category_id)
            for category_id in category_ids if category_id in names_by_id
        ]
        forecasts = [forecast for forecast in forecasts if forecast.get("current_spent", 0) > 0]
        return {"status": "success", "forecasts": forecasts}
    finally:
        db.close()

@app.get("/api/forecast/goals")
def api_forecast_goals(user_id: str = "test_user_01", goal_name: Optional[str] = None):
    """
    API Ước lượng thời gian và dự đoán khi nào đạt mục tiêu tài chính.
    """
    user_id = resolve_user_id(user_id)
    return forecast_goal_completion(user_id=user_id, goal_name=goal_name)

# --- CÁC ENDPOINT AI 4 (PHÁT HIỆN BẤT THƯỜNG - ISOLATION FOREST) ---
from anomaly_detector import detector

class AnomalyCheckRequest(BaseModel):
    amount: float = Field(gt=0)
    category_id: Optional[str] = "cat_food"
    hour: Optional[int] = Field(default=12, ge=0, le=23)
    user_id: Optional[str] = None

@app.get("/api/anomalies")
def api_get_anomalies(user_id: str = "test_user_01"):
    """
    API Quét toàn bộ lịch sử giao dịch và trả về các giao dịch bị đánh dấu bất thường.
    """
    user_id = resolve_user_id(user_id)
    return detector.scan_historical_anomalies(user_id=user_id)

@app.post("/api/anomalies/check")
def api_check_anomaly(req: AnomalyCheckRequest):
    """
    API Kiểm tra một giao dịch mới xem có dấu hiệu bất thường không (Isolation Forest).
    """
    from datetime import datetime
    dummy_dt = datetime.now().replace(hour=req.hour if req.hour is not None else 12)
    return detector.inspect_transaction(
        amount=req.amount,
        category_id=req.category_id,
        occurred_at=dummy_dt,
        user_id=req.user_id,
    )

# --- CÁC ENDPOINT AI 2 (PHÂN TÍCH HÀNH VI CHI TIÊU - BEHAVIOR PROFILING) ---
from behavior_profiler import profiler

@app.get("/api/behavior/profile")
def api_get_behavior_profile(user_id: str = "test_user_01"):
    """
    API Phân tích hồ sơ hành vi chi tiêu (AI 2):
    - Đánh giá tỷ lệ tiết kiệm & phân bổ quy tắc 50/30/20.
    - Phát hiện thói quen: chi tiêu nhiều vào ăn uống, dồn tiền cuối tháng, chi tiêu đêm.
    - Phân cụm hình mẫu tài chính (Persona Archetype) kèm thang điểm Radar Chart (0 - 100).
    """
    user_id = resolve_user_id(user_id)
    return profiler.analyze_user(user_id=user_id)

# --- CÁC ENDPOINT AI 5 (GỢI Ý VÀ TƯ VẤN TÀI CHÍNH CÁ NHÂN HÓA) ---
from recommender import recommender

@app.get("/api/recommendations")
def api_get_recommendations(user_id: str = "test_user_01"):
    """
    API Gợi ý và tư vấn tài chính cá nhân hóa (AI 5):
    - Đề xuất cắt giảm chi tiêu ăn uống khoảng 15%.
    - Tăng mức tiết kiệm hàng tháng theo chuẩn 50/30/20.
    - Xây dựng quỹ dự phòng khẩn cấp trước khi đầu tư.
    - Điều chỉnh ngân sách phù hợp thu nhập.
    - Chấm điểm sức khỏe tài chính tổng hợp.
    """
    user_id = resolve_user_id(user_id)
    return recommender.generate_recommendations(user_id=user_id)






@app.get("/api/ai/admin/stats")
def get_ai_admin_stats():
    """Return stored chat counts and an unprobed algorithm inventory."""
    db = SessionLocal()
    try:
        if db.bind.dialect.name == "postgresql":
            from sqlalchemy import text

            total_sessions, total_messages = db.execute(text("""
                SELECT
                    (SELECT count(*) FROM core.ai_chat_sessions s
                      JOIN core.users u ON u.id = s.user_id WHERE u.deleted_at IS NULL),
                    (SELECT count(*) FROM core.ai_chat_messages m
                      JOIN core.ai_chat_sessions s ON s.id = m.session_id
                      JOIN core.users u ON u.id = s.user_id WHERE u.deleted_at IS NULL)
            """)).one()
        else:
            total_sessions = db.query(AIChatSession).count()
            total_messages = db.query(AIChatMessage).count()
        return {
            "status": "RESPONDING",
            "totalSessions": total_sessions,
            "totalMessages": total_messages,
            "algorithms": [
                {
                    "name": "FinAI Chatbot Copilot",
                    "type": "LLM ReAct Agent + Function Calling",
                    "engine": "LLM",
                    "status": "NOT_CHECKED",
                    "desc": "Tự động gọi công cụ truy vấn Database thời gian thực"
                },
                {
                    "name": "Financial Forecaster",
                    "type": "Time Series Forecasting",
                    "engine": "Facebook Prophet",
                    "status": "NOT_CHECKED",
                    "desc": "Dự phóng dòng tiền & số dư tài khoản đến cuối tháng"
                },
                {
                    "name": "Anomaly Detector",
                    "type": "Unsupervised Machine Learning",
                    "engine": "Isolation Forest (Scikit-Learn)",
                    "status": "NOT_CHECKED",
                    "desc": "Phát hiện giao dịch chi tiêu bất thường theo thời gian thực"
                },
                {
                    "name": "Behavior Profiler & Persona",
                    "type": "Statistical Rule Engine",
                    "engine": "50/30/20 Rule + Radar Scoring",
                    "status": "NOT_CHECKED",
                    "desc": "Phân tích thói quen và chấm điểm phong cách tài chính"
                }
            ],
        }
    finally:
        db.close()
