@echo off
REM Paso 3 · Releva una camara ONVIF/RTSP real hacia el servidor.
REM Esto es EXACTAMENTE lo que hara el aparato en el hotel.
REM
REM  -c copy   NO transcodifica, solo reempaqueta: consumo de CPU minimo,
REM            asi un aparato puede relevar varias camaras a la vez.
REM  -an       descarta el audio. Grabar audio tiene restricciones legales
REM            mas estrictas que el video y no aporta nada al conteo.
REM  -fflags +genpts  regenera timestamps. Las Tapo emiten DTS desordenados
REM                   y sin esto la reproduccion se entrecorta.
cd /d "%~dp0"

REM ---- EDITA ESTAS LINEAS ----
set CAM_IP=192.168.18.33
if "%CAM_USER%"=="" set CAM_USER=USUARIO-DE-LA-CAMARA
if "%CAM_PASS%"=="" set CAM_PASS=CLAVE-DE-LA-CAMARA
REM stream2 = substream (el que alimenta la IA).  stream1 = principal.
set CAM_RUTA=/stream2

REM Otras marcas:
REM   Hikvision  /Streaming/Channels/102
REM   Dahua      /cam/realmonitor?channel=1^&subtype=1
REM   Uniview    /media/video2

set RUTA=hotel-plaza-lobby
set CLAVE=CLAVE-DEMO-CAMBIAR-EN-PRODUCCION

echo.
echo   Relevando  rtsp://%CAM_IP%%CAM_RUTA%
echo   hacia      rtmp://localhost:1935/%RUTA%
echo   Ctrl+C para detener.
echo.

:reintentar
ffmpeg.exe -hide_banner -loglevel warning ^
  -rtsp_transport tcp -fflags +genpts ^
  -i "rtsp://%CAM_USER%:%CAM_PASS%@%CAM_IP%:554%CAM_RUTA%" ^
  -an -c:v copy -f flv "rtmp://localhost:1935/%RUTA%?user=%RUTA%&pass=%CLAVE%"

echo.
echo   Relevo caido. Reintentando en 5 s...
timeout /t 5 /nobreak >nul
goto reintentar
