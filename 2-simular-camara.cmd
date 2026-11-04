@echo off
REM Paso 2 · Simula una camara publicando por RTMP.
REM Sirve para montar y probar TODO el sistema sin comprar hardware.
REM Cuando tengas la camara real, usa 3-relevo-camara-real.cmd en su lugar.
cd /d "%~dp0"

set RUTA=hotel-plaza-lobby
set CLAVE=CLAVE-DEMO-CAMBIAR-EN-PRODUCCION

echo.
echo   Publicando patron de prueba en la ruta: %RUTA%
echo   Ctrl+C para detener.
echo.

ffmpeg.exe -hide_banner -re ^
  -f lavfi -i "testsrc2=size=1280x720:rate=15" ^
  -c:v libx264 -preset veryfast -tune zerolatency -pix_fmt yuv420p -g 30 -b:v 1500k ^
  -f flv "rtmp://localhost:1935/%RUTA%?user=%RUTA%&pass=%CLAVE%"
pause
