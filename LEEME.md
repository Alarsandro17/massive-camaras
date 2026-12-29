# MASSIVE CÁMARAS · servicio de conteo y visitantes

Cuenta personas que cruzan una línea y reconoce a los visitantes que vuelven
(cara a menos de 4 m). Corre en una PC Windows junto a la cámara.

Para quien lo va a usar: [guía de entrega](docs/guia-de-entrega.md).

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
1. **`servicio.config.json`**, en `camaras`: cambia solo `rtspCamara`
   (`rtsp://usuario:clave@IP:554/stream1`), con la cuenta de cámara de la app Tapo.
   `rtsp` y `rtspAnalisis` se quedan como están: leen de MediaMTX, porque la Tapo se cae
   con varias conexiones. Ajusta la `linea` (0-1) a la puerta.
2. **`mediamtx.yml`**: cambia `CLAVE-DEL-BACKEND` y pon la misma clave en
   `servicio.config.json` → `medios.clave`.

Estos dos archivos tienen contraseñas y **no se suben a git**.

## Arrancar
`ARRANCAR-TODO.cmd` enciende MediaMTX, el servicio y el panel. Corren escondidos, sin
ventanas que se puedan cerrar por error, y si uno se cae vuelve solo (`vigilante.mjs`).
Para apagarlo: `APAGAR.cmd`. Para ver las tres ventanas: `ARRANCAR-TODO.cmd ventanas`.
- Panel: http://localhost:5173 (entra con tu usuario del panel).
- API: http://localhost:4000/api/v1/

Para que arranque solo al iniciar sesión en Windows (y `-Quitar` para dejarlo):
```powershell
powershell -ExecutionPolicy Bypass -File ARRANQUE-AUTOMATICO.ps1
```

El servicio guarda su registro en `registros/servicio-AAAA-MM-DD.log` (14 días;
`registro.dias` lo cambia y `registro.activo: false` lo apaga). Es texto, sin
fotos ni huellas y con las claves tapadas, pero **lleva los nombres de las
personas reconocidas**: no lo compartas.

## Conectar con Supabase (opcional)
1. En el SQL Editor de tu proyecto, ejecuta `nube/01-esquema.sql` y después
   `nube/comprobar-seguridad.sql` (tiene que decir `SEGURIDAD OK`).
2. En la PC del hotel: `node nube/conectar.mjs https://xxxx.supabase.co` y pega
   la clave secreta. Se guarda solo en `servicio.config.json`.
3. El panel: `panel/config.local.js` (ver `panel/LEEME.md`).

A la nube van conteos, estado de la cámara y el nombre de cada persona registrada
que se reconoce (evento `persona_reconocida`: quién, cámara, hora y parecido).
Nunca fotos ni huellas.

## Ajustes de reconocimiento (medidos, ver `TAREAS.md`)

| Ajuste | Valor | Por qué |
|---|---|---|
| `rostros.umbralTapada` | 0.6 | Parecido que se exige a un registrado con la cara tapada |
| `rostros.descubiertaMin` | 0.9 | Por debajo se da la cara por tapada y no recibe ID automático |
| `rostros.umbralVisitante` | 0.5 | Con 0.55 una persona recibió tres números; otras personas llegaron como mucho a 0.43 (C230) |
| `rostros.anchoRealMin` | 33 | Ancho mínimo de la cara, a 1920 de ancho. En la Tapo C230 la cara mide 67 px a 3 m y 48 a 4 m: con 80, el valor anterior, no se miraba a nadie a 3 m. En la Uniarch Panda se usaba 80 (unos 4 m). **Calíbralo en cada cámara**: párate a 4 m y mira el registro con `depurarCalidad: true` |
| `rostros.guardarFotos` | `true` | Con `false` reconoce igual, pero no guarda recortes de cara ni de cuerpo. Para no guardar **ninguna** imagen, además: `capturas.activo`, `clips.activo` y, en la cámara, `grabar`, los tres en `false` |
| `rostros.calidad.nitidezMin` | 10 | Con 25 se perdían caras útiles |
| Reconocer | 3 tomas o 2 buenas | Quien sale rápido del cuadro también se identifica |
| Número nuevo | 3 tomas buenas, o 2 si la persona se va | Con 1 o 2, la misma persona no se reconocía al volver y recibía otro número |

## Lo que no viene en el repositorio
Grabaciones, caras, clips, visitantes y respaldos. Son datos biométricos y
quedan solo en la PC donde se generaron. Una instalación nueva empieza vacía.
