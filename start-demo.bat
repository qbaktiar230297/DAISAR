@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js не найден. Установите Node.js 22.13 или новее: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (echo Устанавливаю зависимости... & call npm install --omit=dev)
node --no-warnings scripts\demo.mjs --open
if errorlevel 1 pause
