@echo off
REM ===========================================================================
REM MASSIVE CAMARAS - apaga el sistema de ESTA carpeta (ver APAGAR.ps1).
REM ===========================================================================
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0APAGAR.ps1"
if /i "%~1"=="callado" exit /b 0
echo.
echo   MASSIVE CAMARAS apagado. Para encenderlo: ARRANCAR-TODO.cmd
timeout /t 4 /nobreak >nul
