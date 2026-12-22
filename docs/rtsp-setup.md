# RTSP · Tapo C230

Estado: **señal medida con escena real** (18-dic-2026, 60 s por señal, habitación
sin personas). Falta medir con gente en movimiento (Fase 3).

## Conexión

| Dato | Valor |
|---|---|
| IP | `192.168.18.171` desde el 22-dic-2026; antes `.150` (Wi-Fi 2.4 GHz, red Teddy2.4Ghz). **Ya cambió una vez**: reservarla en el router. |
| Puertos | 554 (RTSP) y 2020 (ONVIF) abiertos |
| Alta | `rtsp://<cuenta-camara>:<clave>@192.168.18.171:554/stream1` |
| Baja | `…/stream2` |
| Cuenta | La "Cuenta de la cámara" de la app Tapo (Ajustes avanzados), no la cuenta Tapo. Sin ella: `401 Unauthorized`. |
| Ping desde la PC (cable, misma red) | 30/30, media 12 ms, máximo 175 ms (picos típicos del Wi-Fi) |

La URL con clave va **solo** en `servicio.config.json` (fuera de git), en
`rtspCamara`. Ningún otro archivo la necesita.

## Lo que entrega la cámara (medido)

Herramienta: `npm run medir:rtsp -- --camara c230 --ambos --seg 60`.
Escena: habitación sin personas, cámara en "3K" en la app, modo privacidad apagado.

| | stream1 | stream2 |
|---|---|---|
| Códec | H.264 High, yuv420p | H.264 High, yuv420p |
| Resolución | **2880 × 1620** ✅ | 640 × 360 |
| fps anunciados | 20 | 15 |
| fps que llegan (reloj de la PC) | **20,0** | 15,0 |
| Bitrate (escena quieta) | **647 kbps** | 40 kbps |
| Bits por píxel y fotograma | 0,007 | 0,011 |
| Fotograma clave | cada 2,0 s | cada 2,0 s |
| Errores del decodificador | **0** | 0 |
| Parones (> 1,8 × intervalo normal) | 69 en ~57 s (6 % de los fotogramas) | 147 en ~57 s |
| Peor parón | **554 ms** | 418 ms |
| Tiempo hasta la primera respuesta | 4,0 s | 4,5 s |

Con la cámara en modo privacidad la imagen es negra: stream1 baja a 32 kbps
y la herramienta lo avisa (`aviso`).

Conclusiones:
- **La 3K llega completa por RTSP y a 20 fps reales**, más que los 15 de la ficha.
- **Ningún fotograma dañado** en 60 s de cada señal: el Wi-Fi no pierde datos.
  Lo que hace es **retenerlos**: 6 % de los fotogramas llegan tarde, con
  parones de hasta medio segundo. Al servicio no le afecta, porque el
  rastreador tolera 2 s sin ver a alguien y la lupa acepta fotogramas de hasta
  1,5 s. Pero conviene vigilarlo con varias cámaras en la misma red.
- **Compresión fuerte: 647 kbps para 3K.** Con una escena quieta es normal,
  porque H.264 apenas manda cambios. El riesgo está en el movimiento: si la
  cámara limita su bitrate, una cara que camina sale con bloques o
  emborronada justo cuando importa. **Hay que medirlo con gente caminando**
  (Fase 3); la app Tapo no deja fijar el bitrate.
- **Las marcas de tiempo de la Tapo no son fiables:** saltan hacia atrás
  (1,44 s → 1,07 s). Por eso `ffmpeg -f null` llena el registro de avisos
  `non monotonically increasing dts` que **no** son fotogramas dañados. La
  herramienta mide los parones con el reloj de la PC y cuenta solo errores del
  decodificador. La lectura de conteo del servicio ya usa `-fflags +genpts`
  (`servicio.mjs:956`). **La lupa no lo usa** y además filtra con `fps=3`, que
  depende de esas marcas: puede soltar o repetir fotogramas de forma irregular.
  Se verifica en la Fase 3.

### Ubicación actual (para la Fase 3)

La cámara está sobre una superficie baja, inclinada hacia arriba, y su propia
caja tapa el borde izquierdo de la imagen. Para medir caras a 3–5 m hay que
ponerla **a la altura de la cara (1,5–1,8 m), casi horizontal, mirando a un
espacio de al menos 5 m** por donde la gente camine hacia ella. TAREAS.md ya
midió que la altura de la cámara es lo que más cambia el parecido (0,75–0,88
frente a 0,48–0,59).

## Configuración en el servicio

Una sola conexión a la cámara, la de MediaMTX. El resto lee de MediaMTX:

```jsonc
{
  "id": "c230",
  "rtspCamara":   "rtsp://<cuenta>:<clave>@192.168.18.171:554/stream1",
  "rtsp":         "rtsp://localhost:8554/c230",
  "rtspAnalisis": "rtsp://localhost:8554/c230",
  "ancho": 640, "alto": 360, "fps": 5,
  "analisis": { "ancho": 2880, "alto": 1620, "fps": 3 }
}
```

- `analisis.ancho: 2880`: sin esto la lupa reduce la imagen a 1920
  (`servicio.mjs`, valor por defecto) y se pierde un tercio del detalle de la cara.
- `stream2` no se usa. Abrirlo sería una segunda conexión por el Wi-Fi, y la
  Tapo admite pocas. Se reconsidera solo si `stream1` se corta.

## Pendiente

1. Repetir con gente caminando: bitrate con movimiento y nitidez de las caras.
2. Prueba de estabilidad de 1 h (cortes, reconexiones).
3. Latencia de extremo a extremo: cronómetro en pantalla frente a la cámara,
   comparando la hora mostrada con la hora del fotograma recibido.
