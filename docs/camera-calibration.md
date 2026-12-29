# Calibración de caras por distancia · Tapo C230 (Fase 3)

Objetivo: saber, con **medidas reales**, si el sistema reconoce a una persona
a 3, 4 y 5 m, y fijar `rostros.anchoRealMin` y el umbral con evidencia, sin
estimaciones.

| Objetivo | Valor |
|---|---|
| Reconocida a 3 m | ≥ 95 % de los fotogramas |
| Reconocida a 4 m | ≥ 90 % de los fotogramas |
| Identificaciones falsas | ≤ 1 % |
| Muestras mínimas por distancia | 30 fotogramas (10 s a 3 fps); con menos no hay veredicto |

"Desconocida" no es un fallo grave. "Falsa" (dice que es otra persona) sí lo es.

## Lo que ya está medido (18-dic-2026)

- La lupa recibe 3 fps **parejos** de la C230, entre 240 y 430 ms por fotograma,
  y nunca se quedó sin fotograma fresco. Antes del cambio a
  `-use_wallclock_as_timestamps` había fotogramas de hasta 789 ms y ráfagas
  de 9 ms (`pruebas/lupa.test.mjs`).
- El banco procesa los 3 fps completos: 60 fotogramas en 20 s, con RT-DETR por
  WebGPU. El 22-dic, con WebGPU, bajó a 1-2 fps (ver «Velocidad»).

## Primera medición con personas reales (22-dic-2026)

Dos personas (`p1` y `p2`), de una en una, en una sala de casa.
Primero `p1`, quieta y de frente. Cámara elevada y casi
horizontal. Registro y medición en la misma sesión, unos 40 s por distancia.

| | 3 m | 4 m | 5 m |
|---|---|---|---|
| Fotogramas | 93 | 91 | 90 |
| Cara detectada | 100 % | 100 % | 100 % |
| Ancho de la cara, mediana (p10) | 99 px (98) | 71 px (69) | 56 px (55) |
| Equivalente a 1920 | 66 | 47 | 37 |
| Calidad buena | 90,3 % | 72,5 % | 100 % |
| Similitud, mediana (mínimo) | 0,80 (0,70) | 0,68 (0,52) | 0,63 (0,51) |
| Reconocida, umbral 0,363 | 100 % | 100 % | 100 % |
| Reconocida, umbral 0,55 | 100 % | 97,8 % | 96,7 % |
| Brillo / nitidez, mediana | 85 / 55 | 67 / 40 | 83 / 683 |

- El ancho medido coincide con la ficha de la cámara (100, 75 y 60 px).
- Las falsas de `p1` no se midieron: cuando se grabó, `p2` aún no estaba registrada.
- A 4 m, `p1` tuvo 25 tomas «movidas» y `p2` ninguna, con el mismo brillo (67 y
  70). La luz no lo explica; la causa está sin averiguar.
- Un registro a oscuras se rechazó entero («poca luz», 16 de 16 fotogramas).
- La marca de registro era de 1,5 m, pero la cara midió 138 px: por el ancho a
  3 m, la persona estaba a unos 2,2 m.

### Segunda persona (`p2`), con `p1` también registrada

| | 3 m | 4 m | 5 m |
|---|---|---|---|
| Fotogramas (con cara) | 93 (93) | 86 (86) | 92 (85) |
| Ancho de la cara, mediana | 105 px | 74 px | 59 px |
| Calidad buena | 81 | 86 | 54 |
| Similitud propia, mediana (mínimo) | 0,71 (0,56) | 0,62 (0,55) | 0,49 (0,08) |
| Similitud con `p1`, máximo | 0,337 | 0,292 | **0,3628** |
| Reconocida, umbral 0,363 | 93 | 86 | 73 |
| Reconocida, umbral 0,45 | 93 | 86 | 58 |
| Reconocida, umbral 0,55 | 93 | 86 | 18 |
| Confundida con `p1` | 0 | 0 | 0 |

- **0 confusiones en 271 fotogramas**, con todos los umbrales. Son solo dos
  personas: no basta para dar por medido el objetivo de falsas.
- A 5 m, `p2` giró la cabeza (31 de 85 caras de perfil). Con las 54 tomas de
  buena calidad: 54 reconocidas con 0,363, 45 con 0,45 y 17 con 0,55.
- **0,55 es demasiado alto a 5 m** para `p2`, incluso con buenas tomas.
- **0,363 queda sin margen:** de perfil, `p2` llegó a 0,3628 con `p1`. Una persona
  sin registrar con ese parecido estaría al borde de una identificación falsa.
- Las tomas de perfil son las menos fiables, para reconocer y para confundir.

### `p2` a 5 m, tres rondas

Mismo registro cercano y umbral indicado; en las rondas 2 y 3, quieta y de frente.

| | Ronda 1 | Ronda 2 | Ronda 3 |
|---|---|---|---|
| Fotogramas (calidad buena) | 92 (54) | 88 (88) | 88 (88) |
| Ancho, tomas buenas de frente | 62 px | **54 px** | 60 px |
| Similitud, tomas buenas de frente | 0,55 | **0,44** | 0,55 |
| Reconocida, 0,363 / 0,4 / 0,45 | 73 / 72 / 58 | 75 / 62 / 30 | 88 / 88 / 88 |
| Confundida con `p1` | 0 | 0 | 0 |

- En total, a 5 m: 236 de 268 fotogramas con 0,363 (88 %).
- La ronda peor es la de la cara más chica. Por el ancho a 3 m, `p2` estaba más
  cerca de 6 m que de 5. Para `p2`, unos 55-60 px parecen el límite; `p1` se
  reconoció bien con 56. Son pocas rondas: es un indicio, no una regla.
- **Registrar también desde 3 m no ayudó** (ronda 3, mismos fotogramas): solo el
  registro cercano, 88 de 88; solo el de 3 m, 80; los dos juntos, 88. Se borró.
- Total de `p2`: **0 confusiones con `p1` en 447 fotogramas**.

### Servicio completo, `p1` entrando a ~5 m y caminando hacia la cámara

MediaMTX + `servicio.mjs` en una copia de prueba: `anchoRealMin` 33 (49,5 px
reales a 2880), umbral 0,363 sin cambios, DirectML, visitantes, capturas y clips
apagados, y `segMemoria` 0 para que cada pasada empiece de cero. ~5 fps.

| Pasada | Ancho de cara al decidir | Similitud al decidir | Desde que aparece hasta el nombre | Comprobaciones siguientes |
|---|---|---|---|---|
| 1 | 54-57 px | 0,72 | 1,8 s | 2 de 2 `p1` (mín. 0,52) |
| 2 | 52-55 px | 0,60 | 1,7 s | 3 de 3 `p1` (mín. 0,61) |
| 3 | 55-56 px | 0,58 | 1,7 s | 3 de 3 `p1` (mín. 0,78) |
| 4 | 56-57 px | 0,61 | 2,2 s | 4 de 4 `p1` (mín. 0,66) |

- **4 de 4 pasadas reconocidas al fondo**, antes de acercarse. Con el corte
  actual (120 px reales) ninguna de esas caras se habría mirado.
- Se detuvo un momento al entrar, así que la decisión es con la persona casi
  quieta; las comprobaciones siguientes son caminando.
- De espaldas o de perfil no se le puso nombre, que es lo correcto.
- Solo `p1`, una luz y una ropa. No mide falsas identificaciones.

### Instalación real, `p1` caminando (22-dic-2026, 17:23)

Servicio instalado (NVIDIA, 5 fps), cámara en su sitio, una sola pasada:

- Nombre correcto con parecido **0,68** y caras de **53-56 px reales** (~5 m por
  el ancho; la distancia no se midió con cinta).
- Nombre a los ~1,4 s de verse la primera cara y ~7 s desde que se detectó a la
  persona: las 11 primeras miradas salieron «sin cara». No se sabe si por ir de
  espaldas, de perfil o por poca luz (no se guardan fotos).
- Segunda pasada (19:27): otra vez `p1`, **0,69**, caras de 50-51 px, ~1 s desde la
  primera cara; el aviso llegó a Supabase.
- **Otra persona sin registrar (19:08): 0,314**, por debajo de 0,363 pero dentro del
  margen de duda («¿p1?»). Los máximos de `p2` (0,328) y `d1` (0,325; 0,342 con mala
  señal) también caen ahí: las tres caras sin registrar medidas quedan a menos de
  0,05 del umbral. No hay margen para bajarlo.
- Dos pasadas de una persona no bastan para dar por cumplido el objetivo a 5 m.

**Fallos encontrados en el servicio:**
1. *Corregido.* El rastreador recuerda ~10 s a quien pierde (`segPerdido` 2 +
   `segMemoria` 8) y lo une por la ropa; la identidad se conservaba sin volver a
   mirar la cara. Ver `reconocimiento/continuidad.mjs`.
2. *Corregido.* El nombre desaparecía del visor aunque la identidad siguiera.
3. Sin corregir. Si el servicio arranca antes que MediaMTX, la cámara tarda ~80 s
   en recuperarse (`vigilarRutas` pasa cada 60 s).

Comparación de los dos servicios, antes y después del arreglo, sobre el mismo
vídeo sintético (figura dibujada con uniforme y caras de personas que no existen):

| La segunda persona, mismo uniforme | Antes | Después |
|---|---|---|
| Muestra la cara (0,15 de parecido) | Se corrige a los 2-3 s | Sin nombre desde el principio |
| Pasa con la cara movida y cruza la línea | **`salida · EMPLEADO-A`** | `salida`, sin nombre |
| Vuelve el empleado de verdad | Reconocido, entrada repetida | Reconocido, sin repetir |

Límites que quedan: si dos personas con el mismo uniforme se tapan y cambian de
lugar en menos de 0,5 s, el nombre puede pasar de una a otra hasta la siguiente
comprobación de cara (cada 2 s, solo las 8 primeras tomas buenas de cada pista).

### `d1`, persona sin registrar (registrados: `p1` y `p2`)

| | 5 m | 4 m | 3 m | 4 m, señal trabada |
|---|---|---|---|---|
| Fotogramas con cara (calidad buena) | 74 (74) | 59 (55) | 65 (65) | 42 (32) |
| Ancho de cara | 61 px | 76 px | 101 px | 78 px |
| Parecido con el registrado más cercano: mediana / máx. | 0,19 / 0,25 | 0,23 / 0,30 | 0,23 / 0,33 | 0,21 / 0,34 |
| Falsas por fotograma, umbral 0,363 | 0 | 0 | 0 | 0 |
| Decisiones: falsas / dudas «¿es p1?» / total | 0 / 0 / 37 | 0 / 0 / 28 | 0 / 3 / 32 | 0 / 1 / 18 |

- **0 falsas en 240 fotogramas y 115 decisiones.** Son de una sola persona y muy
  parecidos entre sí: no equivalen a 115 pruebas independientes ni demuestran
  que se cumpla el máximo del 1 % en un hotel.
- Hubo 4 dudas de 115 (parecido de 0,283 a 0,363). El servicio muestra «¿p1?» y
  no afirma nada. Con umbral 0,4 queda 1 duda, la de la señal trabada; pero
  `p2` a 5 m bajaría de 88 % a 83 % de fotogramas reconocidos.
- El ancho mínimo no fue el problema: a 5 m, con la cara más chica, el parecido
  ajeno fue el **más bajo**.
- La toma de 4 m se repitió porque el vídeo se detuvo hasta 3,7 s; en una revisión
  posterior estuvo ~25 s congelado. Más tarde se observó un corte en directo: la
  cámara dejó de enviar datos y perdió 3 de 20 pings (hasta 341 ms), y el router
  ninguno. Con la cámara junto al router siguió cayéndose (5 veces en 15 min), así
  que el Wi-Fi no era la única causa. En una caída posterior, el registro de
  MediaMTX mostró que era el servicio quien dejaba de leer: se quedaba sin CPU
  porque el detector de caras la acaparaba. Corregido; falta ver la cámara en su
  sitio original durante más tiempo.
- A 4 m la nitidez fue baja (34-36; 308 a 5 m y 491 a 3 m), también con buena
  señal. A `p1` le pasó igual a 4 m (40) y a `p2` no (320). Causa sin averiguar.

**Lectura:** no hay evidencia para subir ni bajar el umbral de 0,363. Bajar
`anchoRealMin` a 33 en la C230 no trajo falsas con `p2` ni con `d1`; antes de
llevarlo a un hotel hacen falta más desconocidos, sobre todo familiares de los
registrados.

### Pendiente

- Más personas SIN registrar (solo se midió a una): es lo que decide el umbral.
- Más personas caminando sin detenerse, otra luz, otro día y la altura de instalación.

**Velocidad con vídeo 3K en vivo** (RTX 5070 Laptop, 12 s por opción): DirectML
2,6 fps, WebGPU 1,25 fps, CPU 0,67 fps. Sin vídeo, los tres rondan los 100 ms por
imagen. Estas mediciones usaron DirectML.

**En el servicio completo**, con la C230 en vivo y la misma PC (15 s por opción,
sin repetir; la última, 30 s más):

| `proveedores` | `deteccion.tam` | fps | ms entre fotogramas, mediana / p95 |
|---|---|---|---|
| WebGPU | 1280x736 (el ejemplo hasta el 29-dic-2026) | 1,5 | 544 / 1471 |
| DirectML | 1280x736 | 2,1 | 429 / 791 |
| DirectML | 640x640 | 5,1-5,9 | 162 / 321 |

**Con dos tarjetas gráficas** (Intel integrada y RTX 5070), `"dml"` usaba la
integrada: 209 ms por detección frente a 36 ms en la NVIDIA, con la misma salida
y otro programa usando las dos. Se elige con `{ "name": "dml", "deviceId": 1 }`.
El número depende de cada PC. La primera detección tardó 8 s.

| PC en uso, 640x640, 45-55 s | fps | CPU del servicio |
|---|---|---|
| Integrada, detector de caras sin límite de hilos | 1,9 | 32 % |
| NVIDIA, sin límite de hilos | 2,7 | 49 % |
| NVIDIA, 4 hilos sin giro | 4,7 | 0,5 % |

La carga de los demás programas no fue igual en las tres medidas.

El rastreador está pensado para 5 fps. Todas las pruebas a 5 m se hicieron con
DirectML a 640. Desde el 29-dic-2026 la configuración de ejemplo trae esa misma
combinación, porque es la de la C230; 1280x736 se eligió para otra cámara y otra PC.
Falta comparar cuánta gente lejana detecta cada tamaño.

## ⚠ Hallazgo: el corte de distancia del servicio

`servicio.mjs` no identifica caras más chicas que `anchoRealMin` (80) px **a
escala 1920**. Con la C230 a 2880 de ancho, eso equivale a **120 px reales**.
Según la ficha de la cámara (75–86° de campo horizontal), una cara de 16 cm
mide unos 100 px a 3 m, 75 px a 4 m y 60 px a 5 m. Con el valor actual, **el
servicio no identificaría a nadie más allá de ~2–2,5 m**.

El valor 80 se midió en otra cámara, donde correspondía a 4 m. El LEEME ya
pide calibrarlo por cámara. **No se cambia hasta tener estas mediciones**:
bajar el corte sin evidencia trae duplicados y mezclas (regla: no bajar
umbrales sin evidencia). El resumen del banco marca con ⚠ las distancias que
el corte actual eliminaría.

## Antes de empezar

1. **Consentimiento.** 2 o 3 personas que acepten. Se les explica que:
   - Se guarda una huella numérica de su cara, no una foto.
   - Queda solo en esta PC, en `mediciones/`, que está fuera de git.
   - Se borra al terminar (último paso).

   Cada una usa un **alias** (`ana`, `p1`…), nunca su nombre real. Hacen falta
   al menos 2 personas para medir identificaciones falsas.
2. **Cámara.** A la altura a la que irá instalada en el hotel; si aún no se
   sabe, a 2,2 m. Inclinada hacia abajo como máximo 15°, mirando a un pasillo
   o espacio libre de al menos 6 m. Nada delante del lente: ni la caja ni
   cables. Anotar la altura y la inclinación en la tabla de resultados.
3. **Marcas en el suelo** con cinta métrica, medidas en horizontal desde la
   vertical del lente: **1,5 m** (enrolar), **3 m**, **4 m** y **5 m**.
4. **Campo de visión** (para comprobar la ficha). En la marca de 3 m, alguien
   camina de lado hasta salir de la imagen por cada borde, mirando la vista en
   vivo de la app Tapo. Se marcan los dos puntos y se mide la distancia `W`
   entre ellos. FOV = 2·atan(W / 6) (con `W` en metros, a 3 m).
5. **Luz** normal del lugar. Si hay ventana detrás de la persona, anotarlo: el
   contraluz oscurece la cara.

## Medición

Todo desde la carpeta del repo. La cámara se toma de `servicio.config.json`.

```powershell
npm run medir:caras -- --camara c230 --persona ana --enrolar
```

`ana` se para en la marca de 1,5 m, de frente y quieta, 15 s. Si salen menos
de 3 tomas buenas, el programa se niega a enrolar y dice por qué (poca luz,
perfil, movida…).

Después, para cada distancia:

```powershell
npm run medir:caras -- --camara c230 --persona ana --distancia 3
```

30 s en la marca, mirando hacia la cámara, con movimientos naturales de cabeza
(sin quedarse rígida). Repetir con `--distancia 4` y `--distancia 5`.
Durante la medición, **nadie más** dentro de la imagen: los fotogramas con
dos personas se descartan.

Repetir el enrolamiento y las 3 distancias con cada persona.

### Personas sin registrar

Es la prueba que decide el umbral: aquí todo parecido por encima del umbral es
una identificación **falsa**. La persona **no se enrola**; tiene que haber al
menos otra registrada con quien confundirla. Se mide a 5, 4 y 3 m:

```powershell
npm run medir:caras -- --camara c230 --persona d1 --desconocido --distancia 5
```

Da las falsas por fotograma y **al decidir**, que es lo que hace el servicio:
promedia 2 tomas buenas (o 3 en total). También cuenta las dudas «¿es X?», hasta
0,08 por debajo del umbral. De la persona no se guarda huella ni imagen, solo
los parecidos y las medidas de la cara.

La herramienta no cuenta a quien asoma por el 40 % inferior de la imagen (quien
maneja la PC junto a la cámara).

## Resultados

```powershell
npm run medir:caras -- --resumen
```

Por cada umbral (por defecto el de registrados, 0.363, y el de visitantes,
0.55) y cada distancia muestra:
- % de fotogramas con cara;
- ancho de la cara en px reales y su equivalente a 1920;
- % de calidad buena y los motivos de las malas;
- similitud mediana y p10 con su propia referencia;
- % reconocida y % de identificaciones falsas;
- **CUMPLE / NO CUMPLE**.

Para comparar otros umbrales con las mismas muestras, sin volver a medir:
`--umbral 0.4,0.45,0.5`.

Las muestras de cada sesión se agregan a `mediciones/caras.jsonl`. Contienen
números (ancho, similitudes, calidad), nunca huellas ni imágenes.

| Fecha | Altura cámara | Inclinación | FOV medido | Personas | Luz | Notas |
|---|---|---|---|---|---|---|
| | | | | | | |

## Al terminar

```powershell
npm run medir:caras -- --borrar-referencias
```

Borra las huellas de referencia. `mediciones/caras.jsonl` se puede conservar
(no tiene datos biométricos) o borrarse con la carpeta.

## Qué se decide con estos datos

1. **`anchoRealMin` de la C230:** el ancho p10 a la mayor distancia que cumple
   el objetivo sin falsas.
2. **Umbral de registrados** (decisión pendiente desde la Fase 0: 0.363 o
   0.55): el más alto que sigue cumpliendo a 3 y 4 m con 0 % de falsas.
3. Si 4–5 m no llegan: probar `deteccion.tam` 1280×736, otro ángulo de la
   cámara o más luz. Cambiar de modelo se hace solo con una prueba comparativa.

Lo siguiente, en fases posteriores: caminando hacia la cámara, de 6 m a 2 m;
lentes, gorra y mascarilla (Fase 6).

## Rostro tapado a 3 m (23-dic-2026, `p1`, de día, 15 s por prenda)

| Prenda | Parecido medio | Peor decisión | Decisiones con nombre | Duda | Sin nombre |
|---|---|---|---|---|---|
| Ninguna | 0,75 | 0,71 | 18 de 18 | 0 | 0 |
| Lentes de sol | 0,61 | 0,56 | 22 de 22 | 0 | 0 |
| Gorra | 0,59 | 0,51 | 22 de 22 | 0 | 0 |
| **Mascarilla** | **0,41** | 0,26 | **16 de 23 (70 %)** | 5 | 2 |

- Caras de 96-102 px reales, detectadas en el 100 % de los fotogramas.
- La mascarilla **no cumple** el 95 %. Bajar el umbral no es la solución: caras sin
  registrar ya llegan a 0,342.
- Límites: una persona, una pasada, una distancia, sin prendas combinadas. Las pausas
  para cambiarse fueron de 11 s.
- **Sin medir:** cuánto se parece a `p1` una persona sin registrar con mascarilla. Hasta
  medirlo no se sabe si un nombre dado a alguien con mascarilla es fiable.

## Reconocimientos sin supervisar (22-dic-2026, noche)

El servicio dio el nombre `p1` dos veces fuera de las pruebas: 19:43 (0,53; 2 tomas
buenas) y 20:10 (0,49; 1 buena de 3), con la persona acercándose a la cámara.

- **Probables, no confirmados:** `p1` dice que pudo haber pasado por ahí; no hay fotos y nadie lo vio.
  No cuentan como aciertos ni como fallos en las métricas.
- A favor: en 623 tomas buenas de `p2` y `d1`, el máximo parecido con `p1` es 0,342.
- En contra: son solo dos personas, y ninguna es familiar de `p1`, que sepamos.
- Pendiente: medir a quienes conviven con `p1`, con su permiso y sin registrarlos.

## Falsa identificación y mascarilla (24-dic-2026, 3 m)

**El umbral 0,363 no es seguro con esta cámara.** Una persona sin registrar (`d2`), sin
nada puesto, superó 0,363 contra `p1` en **9 de 16 decisiones** (máximo 0,427; las 11
tomas buenas, todas por encima). Muchas tomas salieron movidas (35 de 46). El servicio
instalado llegó a llamar `p1` a dos personas a la vez (09:57:32; 0,397 y 0,593). Otra ronda del mismo día, etiquetada también
`d2` y descartada, quedó en 0,21 como máximo.

Decisiones de `p1` que conservarían el nombre al subir el umbral:

| Umbral | `d2` tomado por `p1` | `p1` sin nada, 3-5 m | Lentes de sol, 3 m | Gorra, 3 m | Mascarilla, 3 m |
|---|---|---|---|---|---|
| 0,363 | 56 % | 100 % | 100 % | 100 % | 70-73 % |
| 0,45 | 0 % | 100 % | 100 % | 100 % | 14-35 % |
| 0,50 | 0 % | 100 % | 100 % | 100 % | 0-13 % |
| 0,55 | 0 % | 97-100 % | 100 % | 82 % | 0 % |

**Registrar también con mascarilla** (`p1m`, 5 tomas, solo en referencias de prueba):
`p1` con mascarilla pasa de 16/22 a 22/22, mínimo 0,656. Registro y medición con menos
de un minuto de diferencia. `d2` con mascarilla, contra `p1` + `p1m`: 23 decisiones,
máximo **0,270**. Hay 0,39 de separación, y el umbral 0,5 queda en medio: activado en
la instalación el 24-dic. Límites: una sola persona ajena con mascarilla, el mismo día,
la misma luz y un solo tipo de mascarilla en el registro.

**Luz:** a contraluz y con mascarilla, 0 tomas útiles; con la luz encendida, cara en el
100 % de los fotogramas.

**En vivo con la versión instalada (10:47):** `p1` entró con mascarilla y recibió su
nombre con **0,758**, caras de 94-117 px (~3 m), 3 s después de la primera cara. La
primera decisión no dio nombre; la segunda sí. A ~5 m (51-63 px, de perfil, movida),
6 caras vistas en otra pasada y ningún nombre: con mascarilla no se promete esa distancia.

**Dos personas a la vez, en vivo (11:16, versión instalada):** 40 s, 200 lecturas, las
200 con dos personas a la vista. `p1` conservó su nombre todo el rato (0,745 al
identificarse) y la otra persona, sin registrar, nunca recibió nombre ni duda; en toda
su visita se decidió más de 30 veces. Ninguna lectura con el nombre repetido.
- La regla de nombre único **no llegó a actuar**: nadie se pareció lo bastante a `p1`.
  Sigue comprobada solo con pruebas automáticas.
- Los números de pista no cambiaron en los 40 s: no consta que se cruzaran.
- Antes de medir, a las 11:15:51, una pista que se llamaba `p1` dio 0,20 y el servicio
  le retiró el nombre. La pista había pasado de una persona a la otra. Hasta que se vio
  esa cara, el nombre pudo estar unos segundos sobre la persona equivocada.

## ID automático: umbral de visitantes 0,55 → 0,50 (24-dic-2026)

En vivo, con `p1` y otras dos personas, una de ellas recibió tres números. Parecido
máximo entre esos números: 0,4964, 0,50 y 0,56; con la otra persona, 0,25-0,32.

Tomas buenas guardadas del 22 al 24-dic:

| Umbral | Misma persona, otra sesión (`p2b` contra `p2`, n = 88) | Personas distintas (n = 626) |
|---|---|---|
| 0,55 | 45 % | 0 % |
| 0,50 | 91 % | 0 % (máximo 0,43) |
| 0,45 | 100 % | 0 % |

Se elige 0,50 y no 0,45 por quedar lejos del 0,43. Límites: cuatro personas, una cámara,
tres días; una pareja de números de la prueba en vivo (0,4964) seguiría sin unirse sola
en la primera decisión. En otra cámara, con peor imagen, dos personas distintas llegaron
a 0,64: hay que medirlo en cada instalación.

**Confirmado en vivo (11:42-11:45, versión instalada, umbral 0,50):** dos personas, de a
una, dos pasadas cada una, a ~3 m.

| Hora | Resultado | Parecido |
|---|---|---|
| 11:42:45 | Visitante 5, nuevo | - |
| 11:43:07 | Visitante 4 (visto antes de reiniciar) | 0,671 |
| 11:44:39 | Visitante 5 | 0,625 |
| 11:45:14 | Visitante 4 | 0,523 |

Ningún número repetido ni cambiado. Entre las caras guardadas de los dos, parecido máximo
0,36; no hay mezcla. La última pasada habría dado un número nuevo con 0,55. Límites: dos
personas, unos dos minutos entre pasadas, misma ropa y misma luz.

En la misma prueba el aforo quedó en 2 con la sala vacía: con la cámara en esta posición,
entrar en la imagen contaba como salida y salir de ella como entrada. La línea de conteo
no está ajustada a este sitio.

**Las dos personas juntas (11:47-11:49):** `Visitante 4` recibió su número (0,739). La otra
persona salió como «¿p1?» (0,431) durante 48 s, cuando su cara daba **0,844** contra
`Visitante 5`: la duda con un registrado se miraba antes y tapaba al visitante. Corregido
(`dudaVigente`). Los números de pista no cambiaron: no consta que el cruce se probara.

**`p1` y `Visitante 4` juntos, familiares y con cruce (11:56):** `p1` 0,680 y `Visitante 4`
0,682 al entrar. En el cruce (11:56:42) `p1` se perdió de vista y se confirmó otra vez por
la cara (0,717); `Visitante 4` conservó su número. Parecido entre los dos: 0,29. Tras el
cruce la cara de `Visitante 4` no se volvió a comprobar: se dejaba de mirar al completar 8
tomas. Corregido después (`tocaMirar`); falta repetir el cruce con la corrección.

## Lentes y mascarilla a la vez (24-dic-2026, 3 m)

Sin registro propio, `p1` da 0,36 y el sistema le creó un número nuevo. Con cinco tomas
registradas con las dos prendas (`p1ml`), medido un minuto después:

| Contra `p1ml` | n | Mediana | Extremo |
|---|---|---|---|
| `p1`, lentes y mascarilla | 59 | 0,67 | mín. 0,39; 52 de 59 sobre 0,50 |
| `p1`, solo tomas nítidas | 19 | - | mín. 0,55 |
| Familiar de `p1`, lentes y mascarilla | 44 | 0,18-0,25 | **máx. 0,34** |
| Visitantes 4 y 5, sin nada | - | - | máx. 0,20 y 0,27 |

En las decisiones del familiar (21), ninguna falsa ni dudosa con 0,50. Límites: una sola
persona ajena, los mismos lentes, mismo día y misma luz. Con ID automático no se resuelve:
el familiar recibió otro número al taparse, y entre dos personas tapadas el parecido llegó a
0,46, cerca del mínimo de 0,50.

**En vivo con las 15 tomas (12:10):** `p1` descubierto, 0,717. Al ponerse lentes y mascarilla la
cara dejó de coincidir (0,34), se le volvió a identificar y salió `p1` con **0,644** un
segundo después, con 2 tomas buenas.

## ID automático y caras tapadas (24-dic-2026)

A las 12:12 `p1`, con gorra, lentes y mascarilla, dio 0,17 contra sus tomas, recibió
`Visitante 8` y 26 s después el servicio lo unió a `Visitante 7`, que era su familiar
tapado: **0,53** entre dos personas distintas. El 0,50 se midió con caras descubiertas.

La seguridad de YuNet delata la mascarilla. Tomas que pasan cada corte:

| Tomas | n | 0,88 | 0,90 | 0,92 |
|---|---|---|---|---|
| Descubierta, nítida | 932 | 100 % | 94 % | 79 % |
| Gorra / lentes de sol, nítida | 87 | 100 % | 100 % | 100 % |
| Mascarilla, nítida | 134 | 55 % | 36 % | 0 % |
| Lentes y mascarilla, nítida | 38 | 45 % | 8 % | 0 % |

Con 0,90 en la mediana de las tomas: una cara tapada no recibe ni enseña ID automático; a
los registrados se les sigue buscando. Límites: a veces una mascarilla sola pasa, y en una
sesión con otra persona sin nada puesto (`descartada-d2`) solo pasó el 12 %: alguien así
se quedaría sin ID. `rostros.descubiertaMin` lo ajusta en cada instalación.

**En vivo con la corrección (12:16):** con gorra, lentes y mascarilla el detector no encontró la
cara durante 39 s y la persona quedó sin nombre ni número. Al quitarse la gorra salió `p1`
con 0,750, en 2 tomas buenas. No se creó ningún visitante. La regla de cara tapada no llegó
a actuar: no hubo cara que juzgar; queda comprobada con pruebas automáticas.

## Mínimo para caras tapadas (24-dic-2026)

A las 12:20 y 12:21 el familiar de `p1`, con la cara tapada, salió como «¿p1?» (0,477 y
0,4435; no llegó a darle el nombre). Solo se parecía a las tomas de `p1` con lentes y
mascarilla (0,48); con las otras diez, 0,20 como máximo. En la medición de las 12:06 había
dado 0,34: una sola sesión se quedó corta.

| Cara tapada, decisión con 2 tomas nítidas | n | Mediana | 0,50 | 0,60 | 0,65 |
|---|---|---|---|---|---|
| `p1`, mascarilla | 41 | 0,70 | 100 % | 100 % | 93 % |
| `p1`, lentes y mascarilla | 18 | 0,68 | 100 % | 100 % | 67 % |
| Otras dos personas | 63 | 0,15-0,22 | 0 % | 0 % | 0 % |

Con la cara tapada se piden **0,60** (`rostros.umbralTapada`) y no se plantean dudas. De 748
caras nítidas de registrados sin mascarilla, 1 perdería el nombre. Límites: `p1` se midió el
mismo día de su registro; en vivo, tapado, dio 0,644, con poco margen.

## Taparse delante de la cámara (24-dic-2026)

`Visitante 4` salió con 0,780 a las 12:25:15; al taparse dio 0,29 y a las 12:25:26 perdió el
número sin haberse movido del sitio. Ahora lo conserva si la cara está tapada y, desde que se
la confirmó, ni se la perdió de vista ni se cruzó con nadie (cajas solapadas más de un 20 %).
De la cara tapada no se aprende. A las 12:30:37 una toma de `p1` tapado dio 0,47 y pasó por
descubierta: perdió el nombre sin salir. Ahora, si al volver a mirarlo está tapado y no se le
perdió de vista ni se cruzó, se le devuelve. Límite: ese 20 % es una elección prudente, no una medida.

**En vivo (12:33 a 12:38):** `p1` se tapó (0,40) y conservó el nombre. Al salir y volver tapado entró con
otra pista (`#2`) y quedó sin nombre, como se busca. En la misma prueba, una persona al fondo
recibió `Visitante 9` con una sola toma buena de 60 px reales; contra `Visitante 5` dio 0,41.

**Al descubrirse tardó (12:41):** sentado, `p1` pasó casi cuatro minutos sin que el detector le
encontrara la cara. A las 12:41:34 dio una toma buena, pero se esperó a otra y salió `p1`
55 s después (0,643). Ahora se intenta a los 3 s con lo guardado, solo para reconocer.
