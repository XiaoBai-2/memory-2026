@echo off
cd /d "%~dp0"
title Memory 2026 - Baidu Netdisk Upload
node scripts\baidu-upload.mjs upload --with-docs
echo.
echo Press any key to close this window.
pause >nul
