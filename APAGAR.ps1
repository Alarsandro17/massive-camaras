# Cierra los procesos de MASSIVE CAMARAS que corren desde ESTA carpeta y espera a
# que terminen. Lo llaman APAGAR.cmd y ARRANCAR-TODO.cmd.
$dir = $PSScriptRoot.TrimEnd('\') + '\'
function Find-Node($nombres) {
  Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object {
    $linea = $_.CommandLine
    $linea -and ($nombres | Where-Object { $linea.IndexOf($dir + $_, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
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
  if ($p.Path -and $p.Path.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    $cerrados += $p.Id
  }
}
if ($cerrados) { Wait-Process -Id $cerrados -Timeout 10 -ErrorAction SilentlyContinue }
exit 0
