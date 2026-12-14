# Tareas — reconocimiento de visitantes (07-dic-2026)

## Hechas hoy
- [x] 129/130, 160/161/162, 154/155, 173→118: unidos.
- [x] Una cara solo se asigna a la persona cuya cabeza encaja (`esSuya`): un niño delante ya no se lleva la cara de su madre.
- [x] La misma pista no crea un visitante nuevo cuando cambia la cara (160 → 161).
- [x] Reaparece en el mismo sitio en ≤ 15 s con ropa ≥ 0.6 → la misma persona (154/155).
- [x] Sugerencia en zona de duda: cara 0.55–0.66 contra su mejor candidato (118/173).
- [x] «Misma ropa el mismo día» exige cara ≥ 0.45 (fuera niño/mujer 155~160).
- [x] Ropa parecida (≥ 0.75) + cara ≥ 0.4 en ≤ 10 min → sugerencia (160/163/164).
- [x] Datos de prueba ChokePoint fuera de git.

- [x] Prueba con ChokePoint: 25 personas entran (día 1) y vuelven (día 2), 3 cámaras.
- [x] Mejoras aplicadas (medidas): cada toma buena se compara por separado; nitidez ≥ 10 (antes 25).
- [x] Panel: «▶ Ver en video» en cada candidato de «¿Es alguna de estas personas?».
- [x] Servicio reiniciado con todo.

## Pendiente (fuera del software)
- [ ] Cámara a la altura de la cara junto a la puerta: es lo que separa los 0.75–0.88 de ChokePoint de los 0.48–0.59 de la tienda.

## Resultados (vuelven reconocidos · confundidos)
| Cámara ChokePoint | Antes | Ahora |
|---|---|---|
| C1 (frente, sobre la puerta) | 23/25 · 0 | 25/25 · 0 |
| C2 (frente, otro ángulo) | 23/25 · 0 | 25/25 · 0 |
| C3 (de lado) | 0/25 · 0 | 0/25 · 0 (la cara casi nunca pasa el filtro) |

Margen en ChokePoint: misma persona 0.75–0.88; otra persona como mucho 0.56.
En la tienda: misma persona 0.48–0.59; otra persona hasta 0.64 → el límite es la imagen.
Banco de pruebas: `camara/pruebas-chokepoint/` (evaluar.mjs, cachear.mjs, decidir.mjs, v2.mjs, margen.mjs).
