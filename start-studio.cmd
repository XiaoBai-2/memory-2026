@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Memory 2026 - Studio

if not exist node_modules (
  echo Installing dependencies for the first run...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo Dependency installation failed. Check Node.js and your network.
    pause
    exit /b 1
  )
)

call npm run studio
if errorlevel 1 pause
endlocal
