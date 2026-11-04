import { LineaConteo } from './tracker.mjs';
const W=640, H=360;
// Línea vertical en el centro: x=320
const nueva = () => new LineaConteo({x:0.5,y:0.05},{x:0.5,y:0.95});
const pista = (id,x) => ({ id, score:0.9, caja:{x:x-30,y:150,w:60,h:120} });  // centro en x

let fallos=0;
function caso(nombre, xs, espEnt, espSal){
  const l = nueva();
  let ev=[];
  for(const x of xs) ev.push(...l.revisar([pista(1,x)], W, H));
  const ok = l.entradas===espEnt && l.salidas===espSal;
  console.log(`  ${ok?'OK ':'MAL'}  ${nombre.padEnd(42)} ent=${l.entradas} sal=${l.salidas}  (esperado ${espEnt}/${espSal})`);
  if(!ok) fallos++;
}

console.log('\nlinea vertical x=320 dibujada de arriba abajo -> izquierda=entrada, derecha=salida\n');

// 1. Cruce real de izquierda a derecha
caso('cruza izq -> der  (termina en lado salida)', [200,250,300,340,400,480], 0, 1);

// 2. Cruce real de derecha a izquierda
caso('cruza der -> izq  (termina en lado entrada)', [480,400,340,300,250,200], 1, 0);

// 3. EL CASO QUE FALLABA: parado encima, temblando +-4 px
const tiembla=[]; for(let i=0;i<40;i++) tiembla.push(320 + (i%2?4:-4));
caso('parado encima, temblor de 4 px (40 frames)', tiembla, 0, 0);

// 4. Temblor justo en el borde de la banda
const borde=[]; for(let i=0;i<40;i++) borde.push(320 + (i%2?9:-9));
caso('parado, temblor de 9 px (dentro de banda)', borde, 0, 0);

// 5. Entra, se queda un rato parado dentro, y sigue
caso('se detiene EN la linea y continua', [200,260,318,322,319,321,380,460], 0, 1);

// 6. Ida y vuelta REAL (debe contar las dos)
caso('entra y vuelve a salir de verdad', [200,280,400,480,400,280,200], 1, 1);

// 7. Aparece ya a un lado: no cuenta hasta que cruce
caso('aparece a la derecha y se queda', [480,470,490,480], 0, 0);

// 8. Varias personas a la vez
const l = nueva();
for(const [xa,xb] of [[200,480],[260,420],[340,360],[400,280],[480,200]])
  l.revisar([pista(1,xa), pista(2,xb)], W, H);
const ok8 = l.entradas===1 && l.salidas===1;
console.log(`  ${ok8?'OK ':'MAL'}  ${'dos personas cruzandose'.padEnd(42)} ent=${l.entradas} sal=${l.salidas}  (esperado 1/1)`);
if(!ok8) fallos++;

// 9. El aforo nunca debe quedar negativo por temblor
const l9 = nueva();
for(let i=0;i<60;i++) l9.revisar([pista(7, 320 + (i%2?3:-3))], W, H);
const ok9 = (l9.entradas - l9.salidas) === 0;
console.log(`  ${ok9?'OK ':'MAL'}  ${'aforo tras 60 frames de temblor'.padEnd(42)} aforo=${l9.entradas-l9.salidas}  (esperado 0)`);
if(!ok9) fallos++;


// --- banda proporcional al tamano de la persona -------------------------
console.log('\nbanda proporcional (0.35 x ancho de caja):\n');
function casoAncho(nombre, anchoCaja, xs, espEnt, espSal){
  const l = nueva();
  const p = (id,x)=>({id, score:0.9, caja:{x:x-anchoCaja/2, y:150, w:anchoCaja, h:anchoCaja*2}});
  for(const x of xs) l.revisar([p(1,x)], W, H);
  const ok = l.entradas===espEnt && l.salidas===espSal;
  console.log(`  ${ok?'OK ':'MAL'}  ${nombre.padEnd(42)} ent=${l.entradas} sal=${l.salidas}  (esperado ${espEnt}/${espSal})`);
  if(!ok) fallos++;
}
// Persona CERCA (caja 85 px -> banda 30 px): el caso que fallaba en vivo
const temblorCerca=[]; for(let i=0;i<40;i++) temblorCerca.push(320+(i%2?14:-14));
casoAncho('cerca (85px), temblor de 14 px', 85, temblorCerca, 0, 0);
casoAncho('cerca (85px), cruce real',       85, [180,240,300,340,400,460], 0, 1);

// Persona LEJOS (caja 25 px -> banda 8.8, pero el suelo es 7.2) : debe seguir contando
const temblorLejos=[]; for(let i=0;i<40;i++) temblorLejos.push(320+(i%2?4:-4));
casoAncho('lejos (25px), temblor de 4 px',  25, temblorLejos, 0, 0);
casoAncho('lejos (25px), cruce real',       25, [280,300,315,325,340,360], 0, 1);

console.log(fallos ? `\n${fallos} FALLOS\n` : '\nTodo correcto\n');
// --- temblor de ANCHO de caja: el fallo medido en la camara real --------
// El detector devuelve a veces una tira estrecha en vez de la persona
// entera. La caja pasa del 48% del ancho al 16%, y el centro salta 106 px.
// La banda muerta no lo para porque el salto es mayor que la banda: lo que
// lo para es exigir que el cambio de lado se repita.
console.log('\ntemblor de ancho de caja (caso real: 4 cruces falsos en 1 s):\n');

function casoAnchoVariable(nombre, confirmar, espEnt, espSal){
  const l = new LineaConteo({x:0.5,y:0.05},{x:0.5,y:0.95}, 0.02, 0.35, confirmar, 0.5);
  // Persona quieta a la izquierda. Su caja alterna entre ancha (centro a la
  // izquierda) y una tira pegada a su borde derecho (centro a la derecha).
  // Ella no se ha movido. Numeros elegidos para que CADA caja quede fuera de
  // SU propia banda, que es cuando la banda muerta ya no filtra nada.
  const ancha    = {x: 45, y:153, w:310, h:205};   // centro 200, banda 108
  const estrecha = {x:305, y:153, w:103, h:205};   // centro 356, banda 36
  for(let i=0;i<24;i++)
    l.revisar([{id:8,score:0.8,caja: i%4===2?estrecha:ancha}], W, H);
  const ok = l.entradas===espEnt && l.salidas===espSal;
  console.log(`  ${ok?'OK ':'MAL'}  ${nombre.padEnd(42)} ent=${l.entradas} sal=${l.salidas}  (esperado ${espEnt}/${espSal})`);
  if(!ok) fallos++;
}

casoAnchoVariable('sin confirmacion: cuenta cruces falsos', 1, 6, 6);
casoAnchoVariable('con confirmacion (2 frames): no cuenta', 2, 0, 0);

// Y una persona que cruza DE VERDAD sigue contando con confirmacion puesta.
const l10 = new LineaConteo({x:0.5,y:0.05},{x:0.5,y:0.95}, 0.02, 0.35, 2, 0.5);
for(const x of [200,250,300,340,400,460,500,520]) l10.revisar([pista(1,x)], W, H);
const ok10 = l10.entradas===0 && l10.salidas===1;
console.log(`  ${ok10?'OK ':'MAL'}  ${'cruce real con confirmacion puesta'.padEnd(42)} ent=${l10.entradas} sal=${l10.salidas}  (esperado 0/1)`);
if(!ok10) fallos++;


// --- pistas flojas: el rastreador las conserva, la linea no las cuenta --
// Medido en la camara real: 11 cruces en 50 s con la sala VACIA, todos de
// pistas con confianza 0,20-0,38, mientras el resumen decia a la vez
// "0 personas ahora" y "5 pistas activas".
console.log('\npistas de poca confianza (umbral 0.5):\n');

function casoFloja(nombre, score, espEnt, espSal){
  const l = new LineaConteo({x:0.5,y:0.05},{x:0.5,y:0.95}, 0.02, 0.35, 2, 0.5);
  for(const x of [200,250,300,340,400,460,500,520])
    l.revisar([{id:1, score, caja:{x:x-30,y:150,w:60,h:120}}], W, H);
  const ok = l.entradas===espEnt && l.salidas===espSal;
  console.log(`  ${ok?'OK ':'MAL'}  ${nombre.padEnd(42)} ent=${l.entradas} sal=${l.salidas}  (esperado ${espEnt}/${espSal})`);
  if(!ok) fallos++;
}

casoFloja('pista floja (0.30) no cuenta', 0.30, 0, 0);
casoFloja('pista firme (0.80) si cuenta', 0.80, 0, 1);

// Una pista que empieza floja y se afirma YA cruzada no debe inventar un
// cruce: mientras era floja no se anoto ningun lado del que venir.
const l11 = new LineaConteo({x:0.5,y:0.05},{x:0.5,y:0.95}, 0.02, 0.35, 2, 0.5);
for(const [x,sc] of [[200,0.3],[260,0.3],[320,0.3],[400,0.9],[460,0.9],[520,0.9]])
  l11.revisar([{id:1,score:sc,caja:{x:x-30,y:150,w:60,h:120}}], W, H);
const ok11 = l11.entradas===0 && l11.salidas===0;
console.log(`  ${ok11?'OK ':'MAL'}  ${'floja que se afirma ya cruzada: no inventa'.padEnd(42)} ent=${l11.entradas} sal=${l11.salidas}  (esperado 0/0)`);
if(!ok11) fallos++;

console.log(fallos ? `\n${fallos} fallo(s)\n` : '\nTodo correcto\n');
process.exit(fallos?1:0);
