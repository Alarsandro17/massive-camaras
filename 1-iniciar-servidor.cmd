@echo off
REM Paso 1 · Arranca el servidor de transmision.
REM Dejalo abierto: esta ventana ES el servidor.
cd /d "%~dp0"
echo.
echo   MediaMTX · servidor de transmision
echo   ----------------------------------
echo   Entradas : RTMP :1935  ^|  RTSP :8554
echo   Salidas  : WebRTC :8889  ^|  HLS :8888
echo   API      : :9997  (usuario backend)
echo.
echo   Ctrl+C para detener.
echo.
mediamtx.exe
pause
