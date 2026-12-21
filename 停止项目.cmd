@echo off
setlocal
cd /d "%~dp0"
".venv\Scripts\python.exe" local_windows.py --stop
if errorlevel 1 pause
