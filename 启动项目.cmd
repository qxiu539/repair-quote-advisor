@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
echo 修查查 V2.0 http://127.0.0.1:8000
echo Keep this window open. Press Ctrl+C to stop.
".venv\Scripts\python.exe" local_windows.py %*
if errorlevel 1 pause
