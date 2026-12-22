# MASSIVE CÁMARAS · servicio de conteo y visitantes

Cuenta personas que cruzan una línea y reconoce a los visitantes que vuelven
(cara a menos de 4 m). Corre en una PC Windows junto a la cámara.

## Instalar en otra PC

Necesitas **Windows 10/11**, **Node.js 20+** y, mejor, una tarjeta gráfica.
Sin tarjeta gráfica funciona igual, pero más lento.

```powershell
cd massive-camaras
powershell -ExecutionPolicy Bypass -File .\INSTALAR.ps1
```

El instalador:
- instala las dependencias de Node;
- descarga MediaMTX y ffmpeg;
- crea `servicio.config.json` y `mediamtx.yml` desde los ejemplos.

Los modelos (`modelos/`: RT-DETR, YuNet y SFace, todos Apache 2.0) ya vienen
en el repositorio.

## Configurar
1. **`servicio.config.json`**, en `camaras`: pon la dirección RTSP de tu cámara
   en `rtsp`, `rtspCamara` y `rtspAnalisis`
   (`rtsp://usuario:clave@IP:554/stream1`). Ajusta la `linea` (0-1) a la puerta.
2. **`mediamtx.yml`**: cambia `CLAVE-DEL-BACKEND` y pon la misma clave en
   `servicio.config.json` → `medios.clave`.

Estos dos archivos tienen contraseñas y **no se suben a git**.

## Arrancar
`ARRANCAR-TODO.cmd` abre MediaMTX, el servicio y el panel.
- Panel: http://localhost:5173 (entra con tu usuario del panel).
- API: http://localhost:4000/api/v1/

## Ajustes de reconocimiento (medidos, ver `TAREAS.md`)

| Ajuste | Valor | Por qué |
|---|---|---|
| `rostros.umbralVisitante` | 0.55 | Con 0.60 ya hay duplicados; otras personas llegan como mucho a 0.32 |
| `rostros.anchoRealMin` | 80 | Cara ≥ 80 px a 1920 de ancho, que es unos 4 m en la cámara de prueba. **Calíbralo en cada cámara**: párate a 4 m y mira el registro con `depurarCalidad: true` |
| `rostros.guardarFotos` | `true` | Con `false` reconoce igual, pero no guarda recortes de cara ni de cuerpo. Para no guardar **ninguna** imagen, además: `capturas.activo`, `clips.activo` y, en la cámara, `grabar`, los tres en `false` |
| `rostros.calidad.nitidezMin` | 10 | Con 25 se perdían caras útiles |
| Decisión | 3 tomas o 2 buenas | Quien sale rápido del cuadro también se identifica |

## Lo que no viene en el repositorio
Grabaciones, caras, clips, visitantes y respaldos. Son datos biométricos y
quedan solo en la PC donde se generaron. Una instalación nueva empieza vacía.
