@echo off
chcp 65001 >nul
cd /d "%~dp0"
where python >nul 2>&1
if errorlevel 1 (
    echo Python이 설치되어 있지 않습니다. https://www.python.org 에서 설치 후 다시 실행하세요.
    pause
    exit /b 1
)
python server.py
pause
