// Conecta ESTA instalación con su Supabase, sin editar archivos a mano.
//
//   node nube/conectar.mjs https://xxxx.supabase.co [id-del-hotel]
//
// Pide la clave secreta (no se ve al pegarla), comprueba que funciona y solo
// entonces la guarda en servicio.config.json, que está fuera de git.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

/** null si vale; si no, qué tiene de malo (sin repetir la clave). */
export function revisarClave(k) {
  if (/^sb_secret_\S{10,}$/.test(k)) return null;
  if (/^sb_publishable_/.test(k)) return 'esa es la clave pública (publishable); hace falta la secreta (Secret keys)';
  try {
    const rol = JSON.parse(Buffer.from(k.split('.')[1], 'base64url').toString()).role;
    if (rol === 'service_role') return null;
    if (rol) return `esa es la clave pública (${rol}); hace falta la secreta`;
  } catch { /* no es un JWT */ }
  return 'no parece una clave secreta de Supabase: empieza por sb_secret_';
}

function pedirOculto(texto) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  return new Promise(ok => {
    rl.question(texto, r => { rl.close(); process.stdout.write('\n'); ok(r.trim()); });
    rl._writeToOutput = () => {};           // lo que se teclea o pega no se muestra
  });
}

async function principal() {
  const [url = '', hotelId = '11111111-1111-1111-1111-111111111111'] = process.argv.slice(2);
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url)) throw new Error('uso: node nube/conectar.mjs https://xxxx.supabase.co [id-del-hotel]');
  const ruta = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'servicio.config.json');
  const cfg = JSON.parse(fs.readFileSync(ruta, 'utf8'));

  const clave = await pedirOculto('Pega la clave secreta (no se verá) y pulsa Enter: ');
  const mal = revisarClave(clave);
  if (mal) throw new Error(mal);

  const base = url.replace(/\/$/, '');
  const r = await fetch(`${base}/rest/v1/hoteles?id=eq.${encodeURIComponent(hotelId)}&select=nombre`,
    { headers: { apikey: clave, Authorization: 'Bearer ' + clave } });
  if (!r.ok) throw new Error(`Supabase la rechazó (${r.status}): revisa que sea de este proyecto`);
  const [hotel] = await r.json();
  if (!hotel) throw new Error(`en ese proyecto no existe el hotel ${hotelId}: ejecuta antes nube/01-esquema.sql`);

  cfg.supabase = { ...cfg.supabase, url: base, serviceKey: clave, hotelId };
  fs.writeFileSync(ruta + '.tmp', JSON.stringify(cfg, null, 2));
  fs.renameSync(ruta + '.tmp', ruta);
  console.log(`Conectado a «${hotel.nombre}». Cierra y vuelve a abrir ARRANCAR-TODO.cmd para que empiece a enviar.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  principal().catch(e => { console.error('NO SE GUARDÓ NADA: ' + e.message); process.exitCode = 1; });
