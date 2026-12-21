@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 即将把 release 里的离线版发布包上传到百度网盘。
echo 首次使用会引导你填写 AppKey、SecretKey 并扫码授权；令牌只保存在本机。
echo.
node scripts\baidu-upload.mjs upload --with-docs
echo.
echo 按任意键关闭窗口。
pause >nul
