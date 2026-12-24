# MASSIVE CÁMARAS · Guía de entrega

Versión piloto con una cámara · 24 de diciembre de 2026

## Qué es

Un programa que mira una cámara, detecta a las personas y avisa cuando reconoce a
alguien registrado, también con lentes de sol, gorra o mascarilla. Corre en una PC con
Windows conectada a la misma red que la cámara (Tapo C230).

**Es un piloto.** Sirve para demostrarlo y probarlo en un lugar controlado. Todavía no
está medido con suficientes personas como para que un hotel dependa de él.

## Uso diario

| Para | Haz esto |
|---|---|
| Encenderlo | Nada: arranca solo al iniciar sesión en Windows. A mano: `ARRANCAR-TODO.cmd` |
| Verlo | Abre http://localhost:5173 en esa PC y entra con tu usuario |
| Apagarlo | `APAGAR.cmd` |

- Corre escondido, sin ventanas. Tarda alrededor de medio minuto en dar imagen, y unos
  segundos más en poder reconocer a distancia.
- Comprobado reiniciando la PC el 24-dic-2026: encendió solo, con video y panel, en menos
  de un minuto desde que Windows arrancó.
- Si uno de sus programas se cae, vuelve a abrirse solo.
- Si el router le cambia la dirección a la cámara, la busca y se reconecta sola.
- La PC debe quedar encendida, con la sesión iniciada y sin suspenderse.

## Qué significa cada resultado

| En pantalla | Significa | Qué hacer |
|---|---|---|
| Un nombre | Se parece lo suficiente a esa persona registrada | Confirmarlo mirando a la persona |
| `¿nombre?` | Duda: se parece, pero no lo suficiente | En «Identificaciones» → «Confirmar coincidencias»: «Sí, es…» o «No es nadie registrado» |
| `Visitante 12` | ID automático: no sabe el nombre, pero ya vio ese rostro o lo acaba de guardar | Nada. Si vuelve, recibe el mismo número |
| Sin nombre ni ID | Todavía no le vio bien la cara | Nada. Es un resultado válido |

> **El sistema avisa; decide una persona.** No debe usarse para abrir puertas, negar la
> entrada, cobrar ni acusar a nadie sin que alguien lo confirme.

## ID automático

Cuando ve bien un rostro nuevo, le da un número sin que nadie haga nada. Si la persona
vuelve, busca su rostro entre los guardados y le pone el mismo número.

- Los recuerda **14 días desde la última visita** (hasta 500 personas) y después los borra.
- En «Identificaciones» se ven las visitas, se unen dos números de la misma persona y se
  borra a alguien con «Olvidar a este visitante».
- Probado en vivo el 24-dic-2026: dos personas, dos pasadas cada una, conservaron su número.
- **Necesita la cara descubierta.** Gorra o lentes de sol no molestan; con mascarilla no da
  número, para no ponerle a alguien el de otra persona. A los registrados sí los busca.
- Si se tapa delante de la cámara conserva su número, hasta que salga de la imagen o se
  cruce con otra persona. Si entra ya tapada, sale sin número.
- Una misma persona puede acabar con dos números. También puede confundir a dos personas
  muy parecidas.
- Se apaga con `"visitantes": false` en `servicio.config.json`, dentro de `rostros`.

> **Guarda el rostro de todo el que se vea bien**, no solo de los clientes: también
> visitas, proveedores, empleados y menores. La aceptación debe ser de cada persona; la
> firma del hotel no cubre a sus huéspedes. Antes de usarlo con público: cámara apuntando
> solo donde pasan quienes aceptaron, cartel visible y revisión de un abogado.

## Hasta dónde llega

**Funciona mejor así:** a unos 3 metros, con luz de frente, mirando a la cámara unos
segundos.

Medido el 23 y 24 de diciembre a 3 metros, **con una sola persona registrada**:

| Llevaba | La reconoció, sobre el total de decisiones |
|---|---|
| Nada | 18 de 18 |
| Lentes de sol | 22 de 22 |
| Gorra | 22 de 22 |
| Mascarilla, registrada también con mascarilla | 22 de 22 |

Las tres primeras filas se midieron con el límite de parecido anterior (0,363). Con el
actual (0,50) todas las tomas con lentes de sol y con gorra quedan por encima.

Con otra persona **no registrada**, su parecido más alto fue 0,43 sin nada y 0,27 con
mascarilla. Con el límite actual no recibe el nombre; sin mascarilla puede salir como duda.

**No está asegurado:**
- El conteo de entradas, salidas y aforo: la línea hay que ajustarla en cada sitio. En el
  piloto no lo está y el número no es correcto.
- Mascarilla a 5 metros: en la prueba no puso ningún nombre.
- A contraluz o casi a oscuras: no encuentra la cara.
- Familiares o personas muy parecidas: sin medir.
- Un porcentaje de acierto para un hotel: son dos personas, un lugar y dos días.

Detalle de las mediciones: [camera-calibration.md](camera-calibration.md).

## Registrar y borrar personas

- **Solo con su permiso**, y si es menor de edad, también el de su padre, madre o tutor.
- El panel **aún no tiene un botón para registrar**: lo hace el equipo técnico.
- Quien use mascarilla debe registrarse con ella y sin ella; si además usa lentes de sol,
  también con las dos cosas a la vez.
- Para borrar a alguien, en la PC del sistema (cambia `ID` por su identificador):

```powershell
Invoke-RestMethod -Method Delete http://127.0.0.1:4000/api/v1/personas/ID
```

Eso quita su registro facial de la PC. Los avisos ya enviados a Supabase se borran allí.

## Qué datos guarda

| Dato | Dónde está |
|---|---|
| Registro facial (números, no fotos) | Solo en la PC |
| Rostros con ID automático (números, no fotos) | Solo en la PC, 14 días desde la última visita |
| Rostros de las dudas sin resolver (números) | Solo en la PC, hasta que alguien responde |
| Avisos: nombre, parecido, cámara y hora | En la PC y en Supabase |
| Fotos, clips y grabación | Apagados en esta instalación |

El análisis de las caras se hace en la PC. A internet no se envían rostros.
`servicio.config.json` y `mediamtx.yml` tienen contraseñas: no los compartas.

## Si algo falla

| Pasa esto | Prueba esto |
|---|---|
| No abre el panel | `ARRANCAR-TODO.cmd` y espera un minuto |
| Cámara sin imagen | Mira que tenga corriente y que el modo privacidad de la app Tapo esté apagado. Espera dos minutos |
| No reconoce a alguien | Más luz de frente, más cerca y mirando a la cámara |
| Sigue igual | Envía al equipo técnico el archivo de hoy de la carpeta `registros` (lleva nombres: no lo publiques) |

## Pendiente después de esta entrega

1. Medir con más personas, familiares incluidos, a 4 y 5 metros y con otra luz.
2. Botón para registrar personas desde el panel.
3. Que los avisos no se pierdan si la PC se apaga sin internet: hoy esperan en memoria.
4. Unirlo con el sistema del hotel (alertas y huéspedes). **Aún no están conectados.**
