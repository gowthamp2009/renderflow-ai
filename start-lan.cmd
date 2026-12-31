@echo off
REM Start the RenderFlow AI server so the Android app (and any device on the same Wi-Fi) can connect.
setlocal
cd /d "%~dp0"
set HOST=0.0.0.0
set PORT=8787
echo.
echo  RenderFlow AI - LAN mode (for the Android app)
echo  ------------------------------------------------
echo  Your PC's Wi-Fi address(es):
ipconfig | findstr /R /C:"IPv4"
echo.
echo  In the RenderFlow AI app on your phone, enter:
echo      http://^<PC-IP^>:8787
echo  Keep this window open while you use the app. Press Ctrl+C to stop.
echo.
node server/src/index.js
echo.
echo Server stopped.
pause
