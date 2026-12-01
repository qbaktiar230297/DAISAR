@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js не найден. Установите Node.js 22.13 или новее: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (echo Устанавливаю зависимости... & call npm install --omit=dev)
echo Запускаю DAISAR (боевой режим). После запуска откройте http://localhost:3001
start "" cmd /c "timeout /t 3 >nul & start http://localhost:3001"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-old.ps1"
node --no-warnings server\index.js
pause
