# Prepara camara-servidor en una PC nueva (Windows), después de descargar el repo.
# Uso, desde la carpeta del repo:   powershell -ExecutionPolicy Bypass -File .\INSTALAR.ps1
#
# 1. Instala las dependencias de Node (necesita Node 20 o más nuevo).
# 2. Descarga MediaMTX y ffmpeg (no van en el repo: pesan ~250 MB).
# 3. Crea servicio.config.json y mediamtx.yml desde los ejemplos, si no existen.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Falta Node.js 20+: https://nodejs.org' }
Write-Host '1/3 Dependencias de Node...'
npm ci

$tmp = Join-Path $env:TEMP 'camara-instalar'; New-Item -ItemType Directory -Force $tmp | Out-Null

if (-not (Test-Path .\mediamtx.exe)) {
  Write-Host '2/3 MediaMTX v1.21.0...'
  $zip = Join-Path $tmp 'mediamtx.zip'
  Invoke-WebRequest 'https://github.com/bluenviron/mediamtx/releases/download/v1.21.0/mediamtx_v1.21.0_windows_amd64.zip' -OutFile $zip
  Expand-Archive $zip -DestinationPath (Join-Path $tmp 'mediamtx') -Force
  Copy-Item (Join-Path $tmp 'mediamtx\mediamtx.exe') .
}
if (-not (Test-Path .\ffmpeg.exe)) {
  Write-Host '2/3 ffmpeg (gyan.dev, essentials)...'
  $zip = Join-Path $tmp 'ffmpeg.zip'
  Invoke-WebRequest 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' -OutFile $zip
  Expand-Archive $zip -DestinationPath (Join-Path $tmp 'ffmpeg') -Force
  $bin = Get-ChildItem (Join-Path $tmp 'ffmpeg') -Recurse -Filter ffmpeg.exe | Select-Object -First 1
  Copy-Item $bin.FullName .; Copy-Item (Join-Path $bin.DirectoryName 'ffprobe.exe') .
}

Write-Host '3/3 Configuración...'
if (-not (Test-Path .\servicio.config.json)) { Copy-Item .\servicio.config.ejemplo.json .\servicio.config.json; $nuevo = $true }
if (-not (Test-Path .\mediamtx.yml))         { Copy-Item .\mediamtx.ejemplo.yml .\mediamtx.yml; $nuevo = $true }

Write-Host ''
Write-Host 'Listo.'
if ($nuevo) {
  Write-Host 'Antes de arrancar, edita:'
  Write-Host '  - servicio.config.json: en "camaras", la dirección rtsp de tu cámara (usuario, clave e IP).'
  Write-Host '  - mediamtx.yml: cambia CLAVE-DEL-BACKEND (y pon la misma en servicio.config.json, medios.clave).'
}
Write-Host 'Para arrancar todo: ARRANCAR-TODO.cmd   ·   Panel: http://localhost:5173'
