# Cambios

## Sin publicar · rama `fase-1-tdd`

### Estabilidad y falsas identificaciones
- «Ver clips» y «Ver tramo» enseñan 20 s como mucho, desde que la persona llega. Antes
  salía la visita entera (hasta 55 min) y, al cambiar de trozo grabado, no se paraba.
- `APAGAR.cmd` cierra el sistema aunque se abriera con una ruta corta de Windows
  (`C:\Users\RUNNER~1`): no cerraba nada, y por eso fallaban las pruebas en GitHub.
- Un número nuevo pide 3 tomas buenas de la cara (2 si la persona se va). Antes nacía con 1
  o 2 y la misma persona acababa con varios números.
- La configuración de ejemplo es la de la Tapo C230: una sola conexión a la cámara, caras en
  3K, DirectML y detección a 640x640 (a 1280x736 con WebGPU iba a 1,5 fps). Los
  `servicio.config.json` que ya existen no cambian solos.
- `rostros.anchoRealMin` pasa de 80 a **33** en la configuración de ejemplo: con 80, la Tapo
  C230 no miraba ninguna cara a 3 m. Quien ya tenga su `servicio.config.json` debe cambiarlo.
- Una toma buena guardada ya no espera a otra que no llega: a los 3 s se intenta reconocer
  con ella (sin crear números nuevos). Antes podía tardar un minuto.
- Quien se tapa la cara delante de la cámara conserva su ID mientras no se le pierda de
  vista ni se cruce con otra persona.
- Con la cara tapada, a un registrado se le exige 0,60 (`rostros.umbralTapada`) y no se
  plantean dudas: una visitante con mascarilla salió como «¿p1?» con 0,48.
- A una cara tapada con mascarilla no se le da ID automático ni se aprende de ella: entre
  dos personas tapadas el parecido llegó a 0,53. A los registrados se les sigue buscando.
- Hasta 15 tomas por persona registrada (antes 10), para registrarla también con lentes y
  mascarilla a la vez.
- La cara se sigue comprobando mientras la persona esté en la imagen; antes se dejaba de
  mirar tras 8 tomas y un cambio de persona al cruzarse pasaba inadvertido.
- Una duda con un registrado («¿p1?») ya no tapa el número de quien se parece más a un
  visitante conocido.
- Umbral de visitantes de 0,55 a 0,50, medido con la C230: menos números repetidos.
- La ropa ya no basta para dar el ID de otro: con la cara nítida se pide un parecido de
  0,45 (antes 0,05), y un ID dado por la ropa no aprende caras hasta que la cara lo
  confirma. Dos personas a la vista tampoco comparten ID automático.
- Dos personas a la vista no pueden recibir el mismo nombre: se lo queda quien más se
  parece y la otra sigue sin nombre.
- El sistema corre sin ventanas (`vigilante.mjs`): cerrar una lo apagaba. Si un
  programa se cae, vuelve a arrancar. `APAGAR.cmd` para apagarlo.
- `rostros.umbral` pasa de 0,363 a **0,5** en la configuración de ejemplo: con 0,363
  una persona sin registrar habría recibido el nombre de otra en 9 de 16 decisiones.
- La cámara se encuentra sola cuando el router le cambia la dirección
  (`buscar-camara.mjs`). Se la reconoce por su identificador de red y la clave solo
  se envía a ese aparato.

### Avisos de reconocimiento
- Evento nuevo `persona_reconocida`, uno por visita, a la nube, los webhooks y la
  API. Antes, reconocer a alguien que no cruzaba la línea de conteo solo quedaba
  en el historial de la PC.

### Supabase
- **Un hotel podía leer los conteos por hora de otro** (`conteos_hora` se saltaba
  la seguridad por filas) y un usuario del panel podía cambiar cualquier dato de
  su cámara. Corregido en `nube/01-esquema.sql`; se puede volver a ejecutar sobre
  una base existente. `nube/comprobar-seguridad.sql` lo verifica.
- Dos hoteles ya pueden tener una cámara con el mismo id. **En bases creadas antes**
  la clave de `camaras` sigue siendo solo `id`: no cambia sola.
- `nube/conectar.mjs` guarda la conexión sin editar archivos; `panel/config.local.js`
  permite que cada instalación use su propio proyecto.

### Arranque y registro
- `ARRANQUE-AUTOMATICO.ps1`: el sistema arranca solo al iniciar sesión, con las
  ventanas minimizadas. No necesita administrador; `-Quitar` lo deshace.
- El registro del servicio queda en `registros/`, un archivo por día, 14 días,
  20 MB por día como mucho y con las claves tapadas. Incluye un latido cada 5 min.
- Cerrar la ventana del servicio con la X ahora hace el cierre ordenado.

### Reconexión de la cámara
- **La cámara podía quedarse ciega para siempre, marcada «activa».** El lector de
  vídeo terminaba, pero el servicio esperaba al cierre de sus tuberías, y en
  Windows la lupa, lanzada en el mismo instante, podía haberlas heredado. Visto
  en la instalación real el 22-dic-2026: 3,5 min sin analizar, hasta cerrar la
  lupa a mano. Ahora basta con que el proceso termine (`procesos.mjs`). Vale para
  la cámara, la lupa, el giro 360 y la transmisión.

### Seguridad
- La API escucha solo en `127.0.0.1` por defecto (`host` en la config). Abrirla
  en la red sin `apiKey` impide arrancar el servicio. Antes escuchaba en todas
  las interfaces, sin clave.
- CORS: ya no es `*`. Solo los orígenes de `origenesPanel` (por defecto el
  panel en `localhost:5173` y `127.0.0.1:5173`) pueden usar la API desde un
  navegador; cualquier otro recibe 403.
- **Acción necesaria si se sirve el panel desde otra dirección:** añadirla a
  `origenesPanel` en `servicio.config.json`.

### Reconocimiento
- **La identidad ya no se hereda por la ropa.** Si se deja de ver a alguien 0,5 s
  o más, o se corta la cámara, se le retira el nombre hasta que la cara lo
  confirme. Antes, otra persona con el mismo uniforme quedaba anotada con el
  nombre de la anterior si no mostraba bien la cara. El conteo no cambia: la
  pista sigue siendo la misma.
  - Se nota en que el nombre tarda unos 2 s en volver tras una oclusión, y en
    que un cruce hecho en ese rato queda sin nombre.
  - Si la cara confirma a la misma persona, no se repite en el historial ni se
    vuelve a avisar de una duda.
  - A los visitantes ya no se les conserva el número por ser la misma pista tras
    perderlos; sus otras reglas de ropa y lugar no se han tocado.
  - Reiniciar el conteo ya no reutiliza números de pista (la siguiente persona
    recibía la identidad de la anterior).
- El nombre ya no desaparece del visor tras un parpadeo del detector.
- Lupa: lee la señal alta con `-use_wallclock_as_timestamps 1`. Con las marcas
  de tiempo de la Tapo C230, el filtro `fps=3` entregaba a tirones (hasta
  789 ms entre fotogramas); ahora llegan parejos, entre 240 y 430 ms. Medido
  con la cámara real.

### Rendimiento
- El detector de caras ya no acapara la CPU: ocupaba 16-17 núcleos en vacío.
  Era una causa de que se cortara el vídeo con la PC cargada.
- `proveedores` admite `{ "name": "dml", "deviceId": 1 }` para elegir tarjeta
  gráfica. En una PC con dos, `"dml"` a secas puede usar la integrada.

### Arranque
- `ARRANCAR-TODO.cmd` solo cierra el ffmpeg y el MediaMTX de su propia carpeta.
  Antes cerraba todos los de la PC, también los de otros programas.
- Llama a `.\mediamtx.exe`: así arranca aunque Windows tenga desactivada la
  búsqueda de programas en la carpeta actual.

### Privacidad
- El servidor local del panel escucha solo en esta PC. Antes, en toda la red.
- `rostros.guardarFotos: false` reconoce sin guardar recortes de cara ni de
  cuerpo. Por defecto sigue guardándolos.
- `mediamtx.ejemplo.yml`: MoQ apagado. Venía encendido y abría dos puertos a la
  red. **En una instalación existente hay que añadir `moq: no`** a `mediamtx.yml`.

### Pruebas
- `npm test` con `node --test`: envuelve las 9 pruebas existentes sin cambiarlas,
  añade comprobación de sintaxis, pruebas unitarias y de integración de la API,
  y dos pruebas `todo` que documentan el riesgo del umbral de registrados.
- CI en GitHub Actions (Windows) y `TESTING.md`.
