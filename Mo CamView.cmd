@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Chua cai Node.js. & pause & exit /b 1)
start "" conhost.exe --headless node server.js --open
