# RTSP · Tapo C230

Estado: **medición parcial** (18-dic-2026). La cámara estaba en modo privacidad,
así que el formato de la señal está confirmado, pero bitrate, nitidez y
compresión con una escena real están **pendientes**.

## Conexión

| Dato | Valor |
|---|---|
| IP | `192.168.18.150` (Wi-Fi 2.4 GHz, red Teddy2.4Ghz). Fijarla en el router para que no cambie. |
| Puertos | 554 (RTSP) y 2020 (ONVIF) abiertos |
| Alta | `rtsp://<cuenta-camara>:<clave>@192.168.18.150:554/stream1` |
| Baja | `…/stream2` |
| Cuenta | La "Cuenta de la cámara" de la app Tapo (Ajustes avanzados), no la cuenta Tapo. Sin ella: `401 Unauthorized`. |
| Ping desde la PC (cable, misma red) | 30/30, media 12 ms, máximo 175 ms (picos típicos del Wi-Fi) |

La URL con clave va **solo** en `servicio.config.json` (fuera de git), en
`rtspCamara`. Ningún otro archivo la necesita.

## Lo que entrega la cámara (medido)

Herramienta: `npm run medir:rtsp -- --camara c230 --ambos --seg 60`.

| | stream1 | stream2 |
|---|---|---|
| Códec | H.264 High, yuv420p | H.264 High, yuv420p |
| Resolución | **2880 × 1620** ✅ | 640 × 360 |
| fps anunciados | 20 | 15 |
| fps que llegan (reloj de la PC, 15 s) | 20,05 | 15,06 |
| Fotograma clave | cada 2,0 s | cada 2,0 s |
| Errores del decodificador | 0 | 0 |
| Tiempo hasta la primera respuesta | 3,5–4,3 s | 1,7–4,2 s |
| Bitrate | ⚠ 32 kbps: **no representativo** (imagen negra del modo privacidad) | ⚠ 4 kbps: ídem |

Conclusiones con lo medido:
- **La 3K llega completa por RTSP.** No hace falta tocar nada en la app para
  la resolución.
- **20 fps en stream1**, no los 15 por defecto de la ficha.
- **Las marcas de tiempo de la Tapo no son fiables:** saltan hacia atrás
  (1,44 s → 1,07 s). Por eso `ffmpeg -f null` llena el registro de avisos
  `non monotonically increasing dts` que **no** son fotogramas dañados. La
  herramienta mide los huecos con el reloj de la PC y cuenta solo errores del
  decodificador. La lectura de conteo del servicio ya usa `-fflags +genpts`
  (`servicio.mjs:956`). **La lupa no lo usa** y además filtra con `fps=3`, que
  depende de esas marcas: puede soltar o repetir fotogramas de forma irregular.
  Se verifica en la Fase 3.
- Los fotogramas llegan algo a tirones: unos 18 parones de más de 1,8 veces el
  intervalo normal en 15 s, el peor de 149 ms. Hay que repetirlo con escena
  real, que es cuando el Wi-Fi tiene que mover bits de verdad.

## Configuración en el servicio

Una sola conexión a la cámara, la de MediaMTX. El resto lee de MediaMTX:

```jsonc
{
  "id": "c230",
  "rtspCamara":   "rtsp://<cuenta>:<clave>@192.168.18.150:554/stream1",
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

1. **Apagar el modo privacidad** en la app Tapo y repetir 60 s con gente en la
   escena: bitrate real, parones y errores.
2. Calidad "Mejor calidad" en la app; comprobar el bitrate resultante.
3. Prueba de estabilidad de 1 h (cortes, reconexiones).
4. Latencia de extremo a extremo: cronómetro en pantalla frente a la cámara,
   comparando la hora mostrada con la hora del fotograma recibido.
