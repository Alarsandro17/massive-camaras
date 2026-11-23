// Calibra el umbral de reconocimiento con las caras de ESTE sitio.
//
//   node calibrar.mjs
//
// Usa las huellas guardadas de los visitantes (reconocimiento/visitantes.json).
// Que cada visitante sea de verdad una persona distinta lo garantiza quien
// mira el panel: si hay dos que son la misma, unirlos antes con «Es el mismo
// que…»; si uno mezcla a dos, «Olvidar».
//
// Mide, como hace el servicio al buscar (la mejor coincidencia entre tomas):
//   · mismo: cada toma contra las DEMÁS tomas de su visitante
//   · otro:  cada toma contra las tomas de los OTROS visitantes
// El umbral bueno queda entre lo más bajo de «mismo» y lo más alto de «otro».

import fs from 'node:fs';

const d = JSON.parse(fs.readFileSync(new URL('./reconocimiento/visitantes.json', import.meta.url)));
const vis = (d.visitantes || []).map(v => ({
  id: v.id, nombre: v.alias || v.id,
  hs: v.huellas.map(h => Float32Array.from(Array.isArray(h) ? h : Object.values(h))),
}));
const cfg = JSON.parse(fs.readFileSync(new URL('./servicio.config.json', import.meta.url)));
const actual = cfg.rostros?.umbralVisitante ?? cfg.rostros?.umbral ?? 0.363;

const coseno = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]; };
const f = x => x == null ? '—' : x.toFixed(3);

const mismo = [], otro = [];
for (const v of vis) {
  for (let i = 0; i < v.hs.length; i++) {
    let m = -1;
    for (let j = 0; j < v.hs.length; j++) if (j !== i) m = Math.max(m, coseno(v.hs[i], v.hs[j]));
    if (m > -1) mismo.push({ s: m, v: v.nombre });
    for (const w of vis) if (w !== v) {
      let o = -1;
      for (const h of w.hs) o = Math.max(o, coseno(v.hs[i], h));
      otro.push({ s: o, v: v.nombre, w: w.nombre });
    }
  }
}

console.log(`Visitantes: ${vis.length} · tomas: ${vis.reduce((a, v) => a + v.hs.length, 0)} · umbral actual: ${actual}\n`);
for (const v of vis) console.log(`  ${v.nombre.padEnd(24)} ${v.hs.length} tomas`);

const ms = mismo.map(x => x.s), os = otro.map(x => x.s);
console.log(`\nMISMA persona (${ms.length} comparaciones)`);
if (ms.length) console.log(`  mínimo ${f(Math.min(...ms))} · 5 % más bajo ${f(pct(ms, 0.05))} · mediana ${f(pct(ms, 0.5))}`);
console.log(`DISTINTAS personas (${os.length} comparaciones)`);
if (os.length) console.log(`  mediana ${f(pct(os, 0.5))} · 99 % más alto ${f(pct(os, 0.99))} · máximo ${f(Math.max(...os))}`);

// Barra de texto: dónde cae cada grupo entre 0 y 1.
const barra = (xs, ch) => { const b = Array(40).fill(' '); for (const x of xs) b[Math.max(0, Math.min(39, Math.floor(x * 40)))] = ch; return b.join(''); };
console.log('\n  0' + ' '.repeat(18) + '0.5' + ' '.repeat(17) + '1');
if (ms.length) console.log('  ' + barra(ms, 'M') + '  M = misma persona');
if (os.length) console.log('  ' + barra(os, 'x') + '  x = distintas');
console.log('  ' + barra([actual], '|') + '  | = umbral actual');

if (!os.length || vis.length < 3) {
  console.log(`\nFaltan personas distintas para proponer un umbral (hay ${vis.length}; mínimo 3, mejor 5+).`);
  if (ms.length && Math.min(...ms) < actual)
    console.log(`Aviso: alguna toma tuya queda por debajo del umbral (${f(Math.min(...ms))}): esa toma sola no te reconocería.`);
  process.exit(0);
}
const bajoMismo = pct(ms, 0.05), altoOtro = Math.max(...os);
const peores = otro.sort((a, b) => b.s - a.s).slice(0, 3).map(x => `${x.v} ~ ${x.w} ${f(x.s)}`).join('; ');
console.log(`\nLos pares distintos más parecidos: ${peores}`);
if (altoOtro < bajoMismo) {
  const u = +(altoOtro + (bajoMismo - altoOtro) * 0.4).toFixed(3);   // más cerca de «otro»: no confundir pesa más
  console.log(`\nSeparan bien. Umbral propuesto: ${u}  (actual ${actual})`);
  console.log(`Para usarlo: "umbralVisitante": ${u} en la sección "rostros" de servicio.config.json`);
} else {
  console.log(`\nSe solapan: algún par de personas distintas (${f(altoOtro)}) se parece más que tomas de la misma (${f(bajoMismo)}).`);
  console.log('Revisa en el panel que esos visitantes sean de verdad personas distintas, o hace falta mejor imagen.');
}
