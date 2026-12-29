# Cierra los procesos de MASSIVE CAMARAS que corren desde ESTA carpeta y espera a
# que terminen. Lo llaman APAGAR.cmd y ARRANCAR-TODO.cmd.
# GetFullPath pasa las rutas cortas de Windows (C:\Users\RUNNER~1) a la larga: sin
# eso, lo abierto con una y buscado con la otra no coincidia y no se cerraba nada.
function Get-RutaLarga($ruta) { try { [IO.Path]::GetFullPath($ruta) } catch { $ruta } }
$dir = (Get-RutaLarga $PSScriptRoot).TrimEnd('\') + '\'
function Find-Node($nombres) {
  Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object {
    $partes = [regex]::Matches([string]$_.CommandLine, '"([^"]+)"|(\S+)') | ForEach-Object { $_.Groups[1].Value + $_.Groups[2].Value }
    $rutas = @($partes | Where-Object { $_ -match '^([a-z]:|\\)[\\/].*\.m?js$' } | ForEach-Object { Get-RutaLarga $_ })
    $nombres | Where-Object { $rutas -contains ($dir + $_) }
  }
}
$cerrados = @()
# Primero el vigilante: si no, volveria a abrir lo que se cierra.
foreach ($grupo in @(@('vigilante.mjs'), @('servicio.mjs', 'panel\servir.js'))) {
  foreach ($p in @(Find-Node $grupo)) {
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    $cerrados += $p.ProcessId
  }
}
foreach ($p in @(Get-Process mediamtx, ffmpeg -ErrorAction SilentlyContinue)) {
  if ($p.Path -and (Get-RutaLarga $p.Path).StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    $cerrados += $p.Id
  }
}
if ($cerrados) { Wait-Process -Id $cerrados -Timeout 10 -ErrorAction SilentlyContinue }
exit 0
