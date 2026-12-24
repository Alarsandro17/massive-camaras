// Mantiene en marcha MediaMTX, el servicio y el panel, sin ventanas: no hay nada
// que cerrar por error, y lo que se cae vuelve a arrancar solo.
//
// Lo abre ARRANCAR-TODO.cmd, escondido. Se apaga con APAGAR.cmd.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RegistroDisco } from './registro-disco.mjs';

const RAIZ = path.dirname(fileURLToPath(import.meta.url));
const VIDA_SANA = 60000;      // si aguantó esto, la siguiente caída empieza de cero

// Rutas completas: APAGAR.cmd reconoce por ellas los procesos de esta carpeta.
export const PARTES = [
  { nombre: 'medios', programa: path.join(RAIZ, 'mediamtx.exe'), args: [], cwd: RAIZ, pausa: 7000 },   // tarda en abrir la cámara
  { nombre: 'servicio', programa: process.execPath, args: [path.join(RAIZ, 'servicio.mjs')], cwd: RAIZ, pausa: 0 },
  { nombre: 'panel', programa: process.execPath, args: [path.join(RAIZ, 'panel', 'servir.js')], cwd: path.join(RAIZ, 'panel'), pausa: 0 },
];

/** Arranca un programa y lo vuelve a arrancar si termina: a los 2, 4, 8… hasta 60 s. */
export function mantener({ nombre, lanzar, log, espera = setTimeout, ahora = Date.now }) {
  let proc = null, fallos = 0, parado = false, reloj = null;
  const arrancar = () => {
    if (parado) return;
    const desde = ahora();
    let caido = false;
    const p = proc = lanzar();
    const alCaer = motivo => {
      if (caido) return;
      caido = true;
      if (parado) return;
      fallos = ahora() - desde >= VIDA_SANA ? 1 : fallos + 1;
      const seg = Math.min(60, 2 ** fallos);
      log(`${nombre} se cerró (${motivo}); vuelve en ${seg} s`);
      reloj = espera(arrancar, seg * 1000);
    };
    p.on('error', e => alCaer(e.message));
    p.on('exit', (c, s) => alCaer(s || `código ${c}`));
  };
  arrancar();
  return { parar() { parado = true; clearTimeout(reloj); proc?.kill(); } };
}

/** Abre un programa sin ventana. Sus últimas líneas solo se anotan si se cae. */
function abrir({ nombre, programa, args, cwd }, log) {
  const p = spawn(programa, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let cola = [];
  for (const s of [p.stdout, p.stderr])
    s.on('data', d => { cola = [...cola, ...String(d).split(/\r?\n/).filter(Boolean)].slice(-6); });
  p.on('exit', c => { if (c) for (const l of cola) log(`  ${nombre}: ${l.slice(0, 300)}`); });
  return p;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const disco = new RegistroDisco({ carpeta: path.join(RAIZ, 'registros') });
  const log = (...a) => { console.log(...a); disco.linea('vigilante:', ...a); };
  log(`en marcha (proceso ${process.pid})`);
  const vivos = [];
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { log(`apagando (${s})`); for (const v of vivos) v.parar(); process.exit(0); });
  for (const p of PARTES) {
    vivos.push(mantener({ nombre: p.nombre, lanzar: () => abrir(p, log), log }));
    if (p.pausa) await new Promise(r => setTimeout(r, p.pausa));
  }
}
