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
process.exit(fallos?1:0);
