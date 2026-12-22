# Pruebas

## Cómo correrlas

```powershell
npm ci          # una vez (o INSTALAR.ps1, que además trae ffmpeg y MediaMTX)
npm test        # unitarias, integración y las pruebas heredadas
```

Runner: `node --test` (viene con Node 22; no hay que instalar nada). Las pruebas
viven en `pruebas/*.test.mjs`.

| Archivo | Nivel | Qué cubre |
|---|---|---|
| `pruebas/heredadas.test.mjs` | varias | Ejecuta los `test-*.mjs` de la raíz tal como están y exige código 0. Los que necesitan `ffmpeg.exe` o `mediamtx.exe` se **omiten** (con el motivo) si faltan. |
| `pruebas/sintaxis.test.mjs` | estática | `node --check` sobre todos los `.mjs`/`.js`. |
| `pruebas/api-seguridad.test.mjs` | unitaria | En qué interfaz escucha la API y qué orígenes pueden usarla. |
| `pruebas/api-servicio.test.mjs` | integración | Arranca `servicio.mjs` con una config temporal (sin cámaras ni nube) y le habla por HTTP. |
| `pruebas/lupa.test.mjs` | unitaria | Orden de ffmpeg de la lupa: reloj de llegada como marca de tiempo (la Tapo manda marcas que saltan atrás). |
| `pruebas/hil-rtsp.test.mjs` | unitaria | Cuentas de la medición RTSP: huecos por reloj, errores reales del decodificador, imagen vacía. |
| `pruebas/hil-caras.test.mjs` | unitaria | Cuentas del banco de caras: ancho real, reconocida / falsa / desconocida, personas sin registrar, resumen y veredicto contra los objetivos. |
| `pruebas/continuidad.test.mjs` | unitaria | La identidad no se hereda por la ropa al perder el seguimiento, con el rastreador real. |
| `pruebas/umbral-registrados.test.mjs` | unitaria | Riesgo del umbral de personas registradas. Dos pruebas `todo` hasta calibrar con la C230. |

`todo` = se ejecuta y se informa, pero no rompe `npm test`. Se usa solo para
riesgos documentados que esperan una decisión con datos.

## Pruebas con la cámara (hardware-in-the-loop)

No corren en CI ni en `npm test`:

```powershell
# Señal RTSP: códec, resolución, fps reales, bitrate, huecos, errores (stream1 y stream2)
npm run medir:rtsp -- --camara c230 --ambos --seg 60 --salida mediciones/c230.json

# Caras en un fotograma real
$env:CAM_RTSP = "rtsp://<cuenta-camara>@<IP>:554/stream1"; npm run test:hil
```

`--camara` lee la dirección de `servicio.config.json` (fuera de git); también
vale `$env:CAMERA_RTSP_URL`. La contraseña nunca se imprime ni se guarda
(`hil/rtsp.mjs` → `ocultarClaves`). `mediciones/` está en `.gitignore`.
Las cuentas de la medición tienen pruebas unitarias en `pruebas/hil-rtsp.test.mjs`.

Caras por distancia (3, 4 y 5 m), con personas que consienten: protocolo completo en
[docs/camera-calibration.md](docs/camera-calibration.md).

```powershell
npm run medir:caras -- --camara c230 --persona ana --enrolar
npm run medir:caras -- --camara c230 --persona ana --distancia 3
npm run medir:caras -- --camara c230 --persona d1 --desconocido --distancia 5   # sin registrar
npm run medir:caras -- --resumen
```

## Reglas

- **TDD:** primero la prueba, se ve fallar por la razón esperada (RED), luego el
  cambio mínimo (GREEN), luego se ordena (REFACTOR) con todo en verde.
- Cada error corregido deja una prueba que impida que vuelva.
- **Datos biométricos:** en el repositorio solo van imágenes sintéticas. Los
  vídeos y caras reales para calibrar o para E2E son de personas del equipo con
  consentimiento escrito y se guardan fuera de git.
- No se escriben resultados que no salieron de una ejecución real.

## CI

`.github/workflows/pruebas.yml`: Windows, Node 22, `INSTALAR.ps1` y `npm test`
en cada push y pull request.
