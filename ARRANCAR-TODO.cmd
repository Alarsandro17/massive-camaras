@echo off
REM ===========================================================================
REM MASSIVE CAMARAS - arranca el sistema completo en esta maquina.
REM
REM Abre tres ventanas, en este orden, porque cada una necesita la anterior:
REM
REM   1. MediaMTX    servidor de medios. Abre UNA conexion a la camara y la
REM                  reparte. Es lo que permite que el servicio analice y el
REM                  panel muestre al mismo tiempo: la Tapo solo admite unas
REM                  pocas conexiones RTSP simultaneas, y abrir dos la tumba.
REM   2. Servicio    lee de MediaMTX, detecta, cuenta, graba clips.
REM   3. Panel       la web, en http://localhost:5173
REM
REM Para parar: cierra las tres ventanas, o Ctrl+C en cada una.
REM
REM Con "auto" (lo usa ARRANQUE-AUTOMATICO.ps1) las ventanas salen minimizadas
REM y no se abre el navegador.
REM ===========================================================================
cd /d "%~dp0"
set "MC_MIN="
if /i "%~1"=="auto" set "MC_MIN=/min"

echo.
echo   MASSIVE CAMARAS
echo   ---------------
echo.

REM Un mediamtx o un ffmpeg de una sesion anterior se queda con la camara y
REM con los puertos, y entonces nada funciona sin que se vea por que.
echo   Cerrando procesos de sesiones anteriores...
REM Solo los de ESTA carpeta: otro programa puede estar usando su propio ffmpeg.
set "MC_DIR=%~dp0"
powershell -NoProfile -Command "Get-Process mediamtx,ffmpeg -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($env:MC_DIR, 'OrdinalIgnoreCase') } | Stop-Process -Force -ErrorAction SilentlyContinue" >nul 2>&1

REM Solo los node de ESTE proyecto, para no tumbar otro trabajo que este
REM abierto. (wmic ya no viene en Windows 11; de ahi el powershell.)
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter ""name='node.exe'"" | Where-Object { $_.CommandLine -match 'servicio\.mjs|servir\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1

timeout /t 3 /nobreak >nul

echo   [1/3] Servidor de medios...
start "MASSIVE - medios" %MC_MIN% cmd /k .\mediamtx.exe
REM MediaMTX tarda unos segundos en abrir la camara. Sin esta espera el
REM servicio arranca antes de que haya flujo y se pasa un rato reintentando.
timeout /t 7 /nobreak >nul

echo   [2/3] Servicio de deteccion...
start "MASSIVE - servicio" %MC_MIN% cmd /k node servicio.mjs
timeout /t 4 /nobreak >nul

echo   [3/3] Panel web...
start "MASSIVE - panel" %MC_MIN% cmd /k "cd panel && node servir.js"
timeout /t 3 /nobreak >nul

echo.
echo   Listo.
echo.
echo     Panel      http://localhost:5173
echo     API        http://localhost:4000/api/v1/
echo     Medios     http://localhost:8889
echo.
if not defined MC_MIN start "" http://localhost:5173

echo   Esta ventana ya puede cerrarse.
timeout /t 10 /nobreak >nul
