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

### Pruebas
- `npm test` con `node --test`: envuelve las 9 pruebas existentes sin cambiarlas,
  añade comprobación de sintaxis, pruebas unitarias y de integración de la API,
  y dos pruebas `todo` que documentan el riesgo del umbral de registrados.
- CI en GitHub Actions (Windows) y `TESTING.md`.
