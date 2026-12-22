# Hace que MASSIVE CAMARAS arranque solo al iniciar sesion en Windows.
#
#   Activar:   powershell -ExecutionPolicy Bypass -File ARRANQUE-AUTOMATICO.ps1
#   Quitar:    powershell -ExecutionPolicy Bypass -File ARRANQUE-AUTOMATICO.ps1 -Quitar
#   Ver sin tocar nada:  ... -Simular
#
# No necesita administrador: es una tarea de ESTE usuario. Por eso arranca
# cuando el usuario inicia sesion, no en la pantalla de bloqueo.
param([switch]$Quitar, [switch]$Simular)
$ErrorActionPreference = 'Stop'
$nombre = 'MASSIVE CAMARAS'

if ($Quitar) {
  if (Get-ScheduledTask -TaskName $nombre -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $nombre -Confirm:$false
  }
  Write-Host 'Arranque automatico quitado. Lo que este abierto sigue abierto.'
  exit 0
}

$carpeta = $PSScriptRoot
$usuario = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$accion = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\cmd.exe" `
  -Argument '/c .\ARRANCAR-TODO.cmd auto' -WorkingDirectory $carpeta
$disparador = New-ScheduledTaskTrigger -AtLogOn -User $usuario
$quien = New-ScheduledTaskPrincipal -UserId $usuario -LogonType Interactive -RunLevel Limited
# De fabrica una tarea no arranca con bateria, se cierra a los 3 dias y va con
# prioridad baja: las tres cosas dejarian la camara sin vigilar.
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 5 -MultipleInstances IgnoreNew

if ($Simular) {
  [ordered]@{
    nombre = $nombre; programa = $accion.Execute; argumentos = $accion.Arguments
    carpeta = $accion.WorkingDirectory; disparador = $disparador.CimClass.CimClassName
    usuario = $disparador.UserId; nivel = "$($quien.RunLevel)"
    noArrancaConBateria = $ajustes.DisallowStartIfOnBatteries
    seParaConBateria = $ajustes.StopIfGoingOnBatteries
    limite = $ajustes.ExecutionTimeLimit; prioridad = $ajustes.Priority
  } | ConvertTo-Json
  exit 0
}

Register-ScheduledTask -TaskName $nombre -Action $accion -Trigger $disparador -Principal $quien `
  -Settings $ajustes -Description "Abre $carpeta\ARRANCAR-TODO.cmd al iniciar sesion" -Force | Out-Null
Write-Host "Listo: $carpeta arrancara solo cuando $usuario inicie sesion."
