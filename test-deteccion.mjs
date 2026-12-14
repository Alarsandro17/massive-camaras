// Prueba del tamaño de entrada del detector (deteccion.mjs).
//
//   node test-deteccion.mjs
//
// Con deteccion.tam el detector recibe, p. ej., 1280x736, y el resto del
// sistema (caras, ropa, clips, capturas) un 640x640 sacado de ahí con
// reducir(). Lo que tiene que cumplirse: que ese 640x640 sea el mismo dibujo
// (nada desplazado: las cajas del detector y las caras se cruzan por
// posición), que no meta dentado, que sea rápido para ir a 5 fps, y que un
// tamaño mal escrito no tumbe nada.

import { leerTam, reducir, LADO } from './deteccion.mjs';

let fallos = 0;
const ok = (c, t, x = '') => { console.log(`  ${c ? 'OK   ' : 'FALLA'} ${t}${x ? '  ' + x : ''}`); if (!c) fallos++; };

console.log('leerTam');
ok(JSON.stringify(leerTam('1280x736')) === '{"w":1280,"h":736}', '1280x736 vale');
ok(JSON.stringify(leerTam(' 960x544 ')) === '{"w":960,"h":544}', 'admite espacios');
for (const malo of [undefined, '', '1280', '1280x720', '100x100', '4096x2304', '1280×736', 'axb'])
  ok(leerTam(malo) === null, `rechaza ${JSON.stringify(malo)}`);

/** Imagen sintética: R = x, G = y (escalados a 0-255), B = tablero de 1 px. */
function sintetica(w, h) {
  const b = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 3;
    b[o] = Math.round(255 * x / (w - 1)); b[o + 1] = Math.round(255 * y / (h - 1)); b[o + 2] = (x + y) % 2 ? 255 : 0;
  }
  return b;
}

console.log('reducir');
for (const [w, h] of [[1280, 736], [960, 544], [640, 640]]) {
  const src = sintetica(w, h);
  const t0 = performance.now();
  const r = reducir(src, w, h);
  const ms = performance.now() - t0;
  ok(r.length === LADO * LADO * 3, `${w}x${h} → ${LADO}x${LADO}`);
  // Los gradientes tienen que llegar en su sitio: un desplazamiento movería
  // las cajas respecto a la imagen que ven las caras y la ropa.
  let peor = 0;
  for (let y = 0; y < LADO; y += 7) for (let x = 0; x < LADO; x += 7) {
    const o = (y * LADO + x) * 3;
    const esperaR = 255 * ((x + 0.5) * w / LADO - 0.5) / (w - 1);
    const esperaG = 255 * ((y + 0.5) * h / LADO - 0.5) / (h - 1);
    peor = Math.max(peor, Math.abs(r[o] - esperaR), Math.abs(r[o + 1] - esperaG));
  }
  ok(peor <= 2.5, `${w}x${h}: el dibujo no se desplaza`, `error máx ${peor.toFixed(2)} niveles`);
  // El tablero de 1 px, al reducir a la mitad, debe quedar gris (media), no
  // en franjas blancas y negras (lo que daría saltarse columnas).
  if (w === 2 * LADO) {
    let raros = 0;
    for (let i = 2; i < r.length; i += 3) if (r[i] < 100 || r[i] > 155) raros++;
    ok(raros === 0, `${w}x${h}: sin dentado`, `${raros} píxeles fuera del gris`);
  }
  ok(ms < 60, `${w}x${h}: rápido para 5 fps`, `${ms.toFixed(1)} ms`);
}
const igual = sintetica(LADO, LADO);
ok(reducir(igual, LADO, LADO).equals(igual), '640x640 sale idéntico');
const a = reducir(sintetica(1280, 736), 1280, 736), b = reducir(sintetica(1280, 736), 1280, 736);
ok(a !== b && a.equals(b), 'búfer nuevo en cada llamada (los clips se lo quedan)');

console.log(fallos ? `\n${fallos} comprobación(es) fallaron.\n` : '\nTodo bien.\n');
process.exit(fallos ? 1 : 0);
