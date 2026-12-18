# Cambios

## Sin publicar · rama `fase-1-tdd`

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
- Lupa: lee la señal alta con `-use_wallclock_as_timestamps 1`. Con las marcas
  de tiempo de la Tapo C230, el filtro `fps=3` entregaba a tirones (hasta
  789 ms entre fotogramas); ahora llegan parejos, entre 240 y 430 ms. Medido
  con la cámara real.

### Pruebas
- `npm test` con `node --test`: envuelve las 9 pruebas existentes sin cambiarlas,
  añade comprobación de sintaxis, pruebas unitarias y de integración de la API,
  y dos pruebas `todo` que documentan el riesgo del umbral de registrados.
- CI en GitHub Actions (Windows) y `TESTING.md`.
