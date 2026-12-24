@echo off
REM ===========================================================================
REM MASSIVE CAMARAS - arranca el sistema completo en esta maquina.
REM
REM Corre escondido, sin ventanas que alguien pueda cerrar por error. Lo mantiene
REM vigilante.mjs: si uno de estos tres se cae, lo vuelve a abrir.
REM
REM   1. MediaMTX    servidor de medios. Abre UNA conexion a la camara y la
REM                  reparte. Es lo que permite que el servicio analice y el
REM                  panel muestre al mismo tiempo: la Tapo solo admite unas
REM                  pocas conexiones RTSP simultaneas, y abrir dos la tumba.
REM   2. Servicio    lee de MediaMTX, detecta, cuenta, graba clips.
REM   3. Panel       la web, en http://localhost:5173
REM
REM Para apagarlo: APAGAR.cmd. Lo que va pasando: carpeta registros.
REM
REM   ARRANCAR-TODO.cmd auto       sin abrir el navegador (arranque automatico)
REM   ARRANCAR-TODO.cmd ventanas   tres ventanas a la vista, para buscar fallos
REM ===========================================================================
cd /d "%~dp0"
set "MC_DIR=%~dp0"

echo.
echo   MASSIVE CAMARAS
echo   ---------------
echo.

REM Un mediamtx o un ffmpeg de una sesion anterior se queda con la camara y
REM con los puertos, y entonces nada funciona sin que se vea por que.
echo   Cerrando lo que hubiera abierto...
call "%~dp0APAGAR.cmd" callado
timeout /t 3 /nobreak >nul

if /i "%~1"=="ventanas" goto ventanas

echo   Encendiendo...
powershell -NoProfile -Command "Start-Process -WindowStyle Hidden -FilePath node -ArgumentList ([char]34 + $env:MC_DIR + 'vigilante.mjs' + [char]34) -WorkingDirectory $env:MC_DIR"
if /i "%~1"=="auto" exit /b 0
timeout /t 12 /nobreak >nul
goto listo

:ventanas
echo   [1/3] Servidor de medios...
start "MASSIVE - medios" cmd /k .\mediamtx.exe
REM MediaMTX tarda unos segundos en abrir la camara. Sin esta espera el
REM servicio arranca antes de que haya flujo y se pasa un rato reintentando.
timeout /t 7 /nobreak >nul
echo   [2/3] Servicio de deteccion...
start "MASSIVE - servicio" cmd /k node servicio.mjs
timeout /t 4 /nobreak >nul
echo   [3/3] Panel web...
start "MASSIVE - panel" cmd /k "cd panel && node servir.js"
timeout /t 3 /nobreak >nul

:listo
echo.
echo   Listo.
echo.
echo     Panel      http://localhost:5173
echo     API        http://localhost:4000/api/v1/
echo     Medios     http://localhost:8889
echo.
start "" http://localhost:5173

echo   Esta ventana ya puede cerrarse.
timeout /t 10 /nobreak >nul
