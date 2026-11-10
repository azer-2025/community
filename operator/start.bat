@echo off
chcp 65001 >nul
cd /d %~dp0backend
echo 汉阳澍 · 智能体运营平台：http://127.0.0.1:8300  （关掉这个窗口就停止）
start "" http://127.0.0.1:8300
python -X utf8 -m uvicorn app.main:app --host 127.0.0.1 --port 8300
