// Banco de prueba del detector de personas.
//
// Pasa uno o varios vídeos por EL MISMO camino que el servicio (ffmpeg a 5 fps,
// 640x640 estirado, RT-DETR, confianza 0.5 para contar) y dice qué ve. Con --b
// compara contra otro modelo, u otro tamaño de entrada del mismo: si B ve más
// (un modelo mayor, o el mismo con más resolución), lo que solo ve B son casi
// siempre personas que A se pierde, y lo que solo ve A, falsas.
//
//   node banco.mjs <vídeo|carpeta> [...] [opciones]
//
//   --modelo <onnx>   modelo A (por defecto el de servicio.config.json)
//   --tam <AxH>       entrada de A (640x640, como el servicio)
//   --b <onnx|igual>  modelo B para comparar («igual»: el mismo que A)
//   --tamb <AxH>      entrada de B (la misma que A). P. ej. 1280x736 conserva
//                     la forma 16:9 y da el doble de detalle a lo pequeño
//   --desde <s>       segundo de inicio en cada vídeo (0)
//   --dur <s>         segundos por vídeo (todo)
//   --max <n>         como mucho n vídeos de cada carpeta (los últimos)
//   --fps <n>         fotogramas por segundo (5, como el servicio)
//   --umbral <x>      confianza para contar persona (0.5, como el servicio)
//   --n <n>           fotogramas en la hoja de contactos (12)
//   --cpu             sin WebGPU
//
// Deja en ./banco/ (no va al repositorio: lleva gente) una hoja de contactos
// .jpg y un .json con todas las detecciones. En la hoja, cada fotograma es el
// más interesante de su tramo del vídeo:
//   verde     A y B lo ven (o solo hay A)
//   rojo      solo B: A no lo ve o lo ve flojo (posible persona perdida)
//   amarillo  solo A (posible falsa)
//   gris      A lo ve flojo (entre 0.2 y el umbral): el rastreador lo usa
//             para seguir, pero no cuenta por sí solo

import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ort from 'onnxruntime-node';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const FFMPEG = path.join(AQUI, 'ffmpeg.exe'), FFPROBE = path.join(AQUI, 'ffprobe.exe');
const MIN = 0.2;          // lo mínimo que el servicio le pide al modelo
const PERSONA = 0;        // COCO en los RT-DETR de Hugging Face

// ------------------------------------------------------------- opciones
const op = { fps: 5, umbral: 0.5, desde: 0, dur: 0, n: 12, max: 0, tam: '640x640' };
const entradas = [];
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--cpu') op.cpu = true;
  else if (a.startsWith('--')) op[a.slice(2)] = process.argv[++i];
  else entradas.push(a);
}
for (const k of ['fps', 'umbral', 'desde', 'dur', 'n', 'max']) op[k] = Number(op[k]);
if (!entradas.length) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n\nimport')[0]);
  process.exit(1);
}
const medidas = s => {
  const m = /^(\d+)x(\d+)$/.exec(s || '');
  if (!m || m[1] % 32 || m[2] % 32) throw new Error(`tamaño «${s}»: AxH, múltiplos de 32`);
  return { w: +m[1], h: +m[2] };
};

const videos = entradas.flatMap(e => {
  if (!fs.statSync(e).isDirectory()) return [e];
  const t = fs.readdirSync(e).filter(f => /\.(mp4|mkv|mov|avi|webm|ts)$/i.test(f)).sort();
  return (op.max ? t.slice(-op.max) : t).map(f => path.join(e, f));
});

function sondear(v) {
  const j = JSON.parse(execFileSync(FFPROBE, ['-v', 'quiet', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height:format=duration', '-of', 'json', v], { encoding: 'utf8' }));
  return { ancho: j.streams[0].width, alto: j.streams[0].height, dur: Number(j.format.duration) || 0 };
}

// --------------------------------------------------------------- modelos
async function sesion(ruta) {
  for (const ep of op.cpu ? ['cpu'] : ['webgpu', 'cpu']) {
    try {
      const s = await ort.InferenceSession.create(ruta, { executionProviders: [ep], graphOptimizationLevel: 'all' });
      if (!s.outputNames.includes('logits') || !s.outputNames.includes('pred_boxes'))
        throw new Error(`salidas ${s.outputNames.join(',')}: se esperaba logits y pred_boxes (formato Hugging Face)`);
      return { s, ep };
    } catch (e) {
      if (ep === 'cpu' || /salidas/.test(e.message)) throw e;
      console.log(`  ${path.basename(ruta)}: WebGPU no disponible, uso CPU`);
    }
  }
}

function modelo(ses, ruta, tam) {
  const { w, h } = medidas(tam);
  return { ...ses, w, h, tam, nombre: `${path.basename(ruta)}@${tam}`, ms: [],
           buf: new Float32Array(3 * w * h), bytes: w * h * 3 };
}

/** RGB HWC uint8 -> CHW float32 en [0,1] (sin normalizar: así lo exportó HF). */
function aTensor(m, rgb) {
  const p = m.w * m.h, b = m.buf;
  for (let i = 0; i < p; i++) {
    const j = i * 3;
    b[i] = rgb[j] / 255; b[p + i] = rgb[j + 1] / 255; b[2 * p + i] = rgb[j + 2] / 255;
  }
  return new ort.Tensor('float32', b, [1, 3, m.h, m.w]);
}

async function detectar(m, rgb) {
  const tensor = aTensor(m, rgb);
  const t0 = performance.now();
  const out = await m.s.run({ [m.s.inputNames[0]]: tensor });
  m.ms.push(performance.now() - t0);
  const lg = out.logits.data, bx = out.pred_boxes.data;
  const nQ = out.logits.dims[1], nC = out.logits.dims[2];
  const d = [];
  for (let q = 0; q < nQ; q++) {
    const s = 1 / (1 + Math.exp(-lg[q * nC + PERSONA]));
    if (s < MIN) continue;
    const o = q * 4, w = bx[o + 2], h = bx[o + 3];
    d.push({ s, x: bx[o] - w / 2, y: bx[o + 1] - h / 2, w, h });   // normalizadas 0-1
  }
  return d;
}

// ------------------------------------------------------------ fotogramas
/** Saca fotogramas RGB de w x h, de uno en uno, respetando la contrapresión. */
function lector(video, w, h) {
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (op.desde) args.push('-ss', String(op.desde));
  if (op.dur) args.push('-t', String(op.dur));
  args.push('-i', video, '-an', '-vf', `fps=${op.fps},scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
  const ff = spawn(FFMPEG, args);
  ff.stderr.on('data', () => {});   // los fMP4 de MediaMTX avisan de tonterías al cortar
  const it = ff.stdout[Symbol.asyncIterator](), tam = w * h * 3;
  let acc = Buffer.alloc(0), fin = false;
  return async () => {
    while (acc.length < tam && !fin) {
      const { value, done } = await it.next();
      if (done) fin = true; else acc = acc.length ? Buffer.concat([acc, value]) : value;
    }
    if (acc.length < tam) return null;
    const f = acc.subarray(0, tam);
    acc = acc.subarray(tam);
    return f;
  };
}

// ------------------------------------------------------------ comparar
const iou = (a, b) => {
  const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (iw <= 0 || ih <= 0) return 0;
  const i = iw * ih;
  return i / (a.w * a.h + b.w * b.h - i);
};
/** Emparejado voraz por IoU >= 0.5. Devuelve lo que queda sin pareja. */
function emparejar(A, B) {
  const pares = [];
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) {
    const v = iou(A[i], B[j]);
    if (v >= 0.5) pares.push([v, i, j]);
  }
  pares.sort((p, q) => q[0] - p[0]);
  const ua = new Set(), ub = new Set();
  for (const [, i, j] of pares) if (!ua.has(i) && !ub.has(j)) { ua.add(i); ub.add(j); }
  return { ambos: ua.size, soloA: A.filter((_, i) => !ua.has(i)), soloB: B.filter((_, j) => !ub.has(j)) };
}

// --------------------------------------------------------------- dibujar
function rect(img, W, H, c, col, g = 2) {
  const cx = v => Math.max(0, Math.min(W - 1, Math.round(v * W)));
  const cy = v => Math.max(0, Math.min(H - 1, Math.round(v * H)));
  const x0 = cx(c.x), y0 = cy(c.y), x1 = cx(c.x + c.w), y1 = cy(c.y + c.h);
  // Grosor en proporción: la hoja se ve a 640 de ancho y aplastada a 16:9.
  const gx = Math.max(1, Math.round(g * W / 640)), gy = Math.max(1, Math.round(g * H / 360));
  const pon = (x, y) => { const k = (y * W + x) * 3; img[k] = col[0]; img[k + 1] = col[1]; img[k + 2] = col[2]; };
  for (let y = y0; y <= y1; y++) {
    if (y - y0 < gy || y1 - y < gy) for (let x = x0; x <= x1; x++) pon(x, y);
    else for (let k = 0; k < gx; k++) { pon(Math.min(x1, x0 + k), y); pon(Math.max(x0, x1 - k), y); }
  }
}
const VERDE = [40, 220, 60], ROJO = [235, 40, 40], AMARILLO = [250, 210, 0], GRIS = [160, 160, 160];

function hoja(destino, celdas, W, H, altoVista) {
  const cols = Math.min(4, celdas.length), filas = Math.ceil(celdas.length / cols);
  return new Promise((ok, mal) => {
    const ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', '-',
      '-vf', `scale=640:${altoVista},tile=${cols}x${filas}:padding=4:color=white`,
      '-frames:v', '1', '-q:v', '3', destino]);
    let err = '';
    ff.stderr.on('data', d => { err += d; });
    ff.on('error', mal);
    ff.on('close', c => c === 0 ? ok() : mal(new Error(err.trim() || `ffmpeg salió con ${c}`)));
    for (const c of celdas) ff.stdin.write(c.img);
    ff.stdin.end();
  });
}

// ------------------------------------------------------------------ main
const cfg = JSON.parse(fs.readFileSync(path.join(AQUI, 'servicio.config.json'), 'utf8'));
const rutaA = op.modelo ? path.resolve(op.modelo) : path.join(AQUI, cfg.modelo);
const rutaB = !op.b ? null : op.b === 'igual' ? rutaA : path.resolve(op.b);
const sA = await sesion(rutaA);
const A = modelo(sA, rutaA, op.tam);
const B = rutaB ? modelo(rutaB === rutaA ? sA : await sesion(rutaB), rutaB, op.tamb || op.tam) : null;
for (const m of [A, B].filter(Boolean)) {       // calentar (WebGPU compila al principio)
  for (let i = 0; i < 3; i++) await detectar(m, new Uint8Array(m.bytes));
  m.ms.length = 0;
}
const mismoTam = B && B.tam === A.tam;

const info = videos.map(v => {
  const p = sondear(v);
  return { v, ...p, efectiva: Math.max(0, Math.min(op.dur || Infinity, p.dur - op.desde)) };
});
const totalEst = Math.max(1, Math.round(info.reduce((s, x) => s + x.efectiva, 0) * op.fps));
const altoVista = Math.round(640 * info[0].alto / info[0].ancho / 2) * 2;
console.log(`${videos.length} vídeo(s), ~${(totalEst / op.fps / 60).toFixed(1)} min, ${info[0].ancho}x${info[0].alto}` +
  ` · A=${A.nombre} (${A.ep})${B ? ` · B=${B.nombre} (${B.ep})` : ''}`);

// La hoja se dibuja sobre el fotograma con más detalle de los dos.
const lienzo = B && B.w * B.h > A.w * A.h ? 'B' : 'A';
const LW = (lienzo === 'B' ? B : A).w, LH = (lienzo === 'B' ? B : A).h;

const tramos = new Array(op.n).fill(null);   // el fotograma más interesante de cada tramo
const cuadros = [];
const nuevo = () => ({ pers: 0, conGente: 0, flojas: 0, hist: new Array(8).fill(0) });
const est = { n: 0, A: nuevo(), B: nuevo(), ambos: 0, soloA: 0, soloBfloja: 0, soloBnada: 0 };
const histo = (h, ds) => { for (const d of ds) h[Math.min(7, Math.floor((d.s - MIN) / 0.1))]++; };
const r4 = v => Math.round(v * 1e4) / 1e4;
const pack = ds => ds.map(d => [r4(d.x), r4(d.y), r4(d.w), r4(d.h), r4(d.s)]);
let idx = 0, tAviso = Date.now();

for (const x of info) {
  const leerA = lector(x.v, A.w, A.h);
  const leerB = B && !mismoTam ? lector(x.v, B.w, B.h) : null;
  for (let i = 0; ; i++) {
    const fa = await leerA();
    const fb = leerB ? await leerB() : fa;
    if (!fa || !fb) break;
    const t = op.desde + i / op.fps;
    const dA = await detectar(A, fa), dB = B ? await detectar(B, fb) : [];
    const fA = dA.filter(d => d.s >= op.umbral), fB = dB.filter(d => d.s >= op.umbral);
    const flojasA = dA.filter(d => d.s < op.umbral);
    est.n++;
    for (const [k, todas, firmes] of [['A', dA, fA], ['B', dB, fB]]) {
      est[k].pers += firmes.length; est[k].conGente += firmes.length > 0;
      est[k].flojas += todas.length - firmes.length; histo(est[k].hist, todas);
    }
    let cmp = null, interes = flojasA.length * 0.5 + fA.length * 0.01;
    if (B) {
      cmp = emparejar(fA, fB);
      // Lo que B ve firme y A no: ¿A lo tenía flojo o ni eso?
      const floja = cmp.soloB.filter(b => flojasA.some(a => iou(a, b) >= 0.5));
      est.ambos += cmp.ambos; est.soloA += cmp.soloA.length;
      est.soloBfloja += floja.length; est.soloBnada += cmp.soloB.length - floja.length;
      interes = cmp.soloB.length * 2 + cmp.soloA.length + fA.length * 0.01;
    }
    cuadros.push({ v: path.basename(x.v), t: r4(t), a: pack(dA), ...(B ? { b: pack(dB) } : {}) });

    const k = Math.min(op.n - 1, Math.floor(idx++ / totalEst * op.n));
    if (!tramos[k] || interes > tramos[k].interes) {
      const img = Buffer.from(lienzo === 'B' ? fb : fa);
      for (const d of flojasA) if (!B || !cmp.soloB.some(b => iou(b, d) >= 0.5)) rect(img, LW, LH, d, GRIS, 1);
      for (const d of fA) rect(img, LW, LH, d, B && cmp.soloA.includes(d) ? AMARILLO : VERDE);
      for (const d of cmp?.soloB ?? []) rect(img, LW, LH, d, ROJO);
      tramos[k] = { interes, img, v: path.basename(x.v), t, a: fA.length, flojas: flojasA.length,
                    soloA: cmp?.soloA.length, soloB: cmp?.soloB.length };
    }
    if (Date.now() - tAviso > 15000) {
      tAviso = Date.now();
      console.log(`  … ${idx}/${totalEst} fotogramas`);
    }
  }
}

// ------------------------------------------------------------- informe
const media = xs => xs.reduce((s, v) => s + v, 0) / (xs.length || 1);
const p95 = xs => [...xs].sort((a, b) => a - b)[Math.floor(0.95 * (xs.length - 1))] ?? 0;
const pc = (a, b) => b ? (100 * a / b).toFixed(1) + ' %' : '—';
console.log(`\n${est.n} fotogramas analizados (umbral ${op.umbral})`);
for (const [k, m] of [['A', A], ['B', B]]) {
  if (!m) continue;
  const e = est[k];
  console.log(`\n${k} · ${m.nombre} · ${m.ep}: ${media(m.ms).toFixed(0)} ms de media, ${p95(m.ms).toFixed(0)} ms p95`);
  console.log(`  personas por fotograma: ${(e.pers / est.n).toFixed(2)} · fotogramas con alguien: ${pc(e.conGente, est.n)}`);
  console.log(`  detecciones flojas (${MIN}–${op.umbral}): ${e.flojas} (${(e.flojas / est.n).toFixed(2)} por fotograma)`);
  console.log('  confianza  ' + e.hist.map((c, i) => `${(MIN + i / 10).toFixed(1)}+:${c}`).join('  '));
}
if (B) {
  const { ambos, soloA, soloBfloja, soloBnada } = est;
  console.log(`\nA frente a B (B como referencia, IoU ≥ 0.5):`);
  console.log(`  coinciden ${ambos} · solo A ${soloA} · solo B ${soloBfloja + soloBnada} ` +
              `(A la tenía floja: ${soloBfloja}, A no la vio: ${soloBnada})`);
  console.log(`  A recupera ${pc(ambos, ambos + soloBfloja + soloBnada)} de lo que ve B; ` +
              `de lo que cuenta A, ${pc(ambos, ambos + soloA)} lo confirma B`);
}

const dir = path.join(AQUI, 'banco');
fs.mkdirSync(dir, { recursive: true });
const ahora = new Date();
const sello = new Date(ahora - ahora.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace(/[T:]/g, '-');
const celdas = tramos.filter(Boolean);
const jpg = path.join(dir, `${sello}.jpg`), json = path.join(dir, `${sello}.json`);
await hoja(jpg, celdas, LW, LH, altoVista);
fs.writeFileSync(json, JSON.stringify({ videos: info.map(x => x.v), modeloA: A.nombre, modeloB: B?.nombre ?? null,
  fps: op.fps, umbral: op.umbral, resumen: est,
  ms: { A: Math.round(media(A.ms)), B: B ? Math.round(media(B.ms)) : null }, hoja: celdas.map(({ img, interes, ...r }) => r), cuadros }));
console.log(`\nhoja de contactos: ${jpg}`);
celdas.forEach((c, i) => console.log(`  ${String(i + 1).padStart(2)}. ${c.v} @ ${c.t.toFixed(1)} s · A ${c.a}` +
  (c.flojas ? ` (+${c.flojas} flojas)` : '') + (B ? ` · solo A ${c.soloA} · solo B ${c.soloB}` : '')));
console.log(`detecciones: ${json}`);
