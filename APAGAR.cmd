@echo off
REM ===========================================================================
REM MASSIVE CAMARAS - apaga el sistema de ESTA carpeta.
REM
REM Primero el vigilante: si no, volveria a abrir lo que se cierra. Solo toca
REM procesos de MASSIVE CAMARAS, no otros node o ffmpeg que haya abiertos.
REM ===========================================================================
setlocal
set "MC_DIR=%~dp0"
powershell -NoProfile -Command "foreach ($q in 'vigilante\.mjs', 'servicio\.mjs|servir\.js') { Get-CimInstance Win32_Process -Filter ""name='node.exe'"" | Where-Object { $_.CommandLine -match ('([^\\/\w]|' + [regex]::Escape($env:MC_DIR) + '(panel\\)?)(' + $q + ')') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } }; Get-Process mediamtx,ffmpeg -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($env:MC_DIR, 'OrdinalIgnoreCase') } | Stop-Process -Force -ErrorAction SilentlyContinue"
if /i "%~1"=="callado" exit /b 0
echo.
echo   MASSIVE CAMARAS apagado. Para encenderlo: ARRANCAR-TODO.cmd
timeout /t 4 /nobreak >nul
