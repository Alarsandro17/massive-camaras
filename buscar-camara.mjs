// Encuentra una cámara que cambió de dirección en la red local.
//
// Los routers reparten direcciones y una cámara wifi puede volver con otra tras
// cualquier corte. Se la reconoce por su identificador de red (MAC), aprendido
// mientras funcionaba: la clave solo se manda al aparato que lo tiene.
import net from 'node:net';
import { execFile } from 'node:child_process';

const PRIVADA = /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$/;
const HOST = /^(rtsps?:\/\/(?:[^@/]*@)?)([^:/?#]+)(?::(\d+))?/i;

const partes = url => { const m = HOST.exec(url || ''); return m ? { ip: m[2], puerto: Number(m[3]) || 554 } : null; };
const normal = mac => mac.toLowerCase().split(/[-:]/).map(x => x.padStart(2, '0')).join('-');

/** El identificador de red de `ip` según la salida de `arp -a`, o null. */
export function macDe(ip, tabla) {
  for (const l of String(tabla).split('\n')) {
    if (!l.split(/[\s()]+/).includes(ip)) continue;
    const m = /\b[0-9a-f]{1,2}(?:[-:][0-9a-f]{1,2}){5}\b/i.exec(l);
    if (m) return normal(m[0]);
  }
  return null;
}

/** La misma URL en otra dirección, sin tocar usuario, clave, puerto ni ruta. */
export const cambiarHost = (url, ip) => url.replace(HOST, (t, antes, _h, puerto) => antes + ip + (puerto ? ':' + puerto : ''));

const abreTCP = (ip, puerto) => new Promise(ok => {
  const s = net.connect({ host: ip, port: puerto });
  const fin = v => { s.destroy(); ok(v); };
  s.setTimeout(1500, () => fin(false));
  s.on('connect', () => fin(true)).on('error', () => fin(false));
});
const arpSistema = () => new Promise(ok =>
  execFile('arp', ['-a'], { windowsHide: true, timeout: 5000, encoding: 'latin1' }, (e, out) => ok(e ? '' : out)));

/** Aprende el identificador de una cámara que está funcionando. */
export async function aprenderMac(url, { arp = arpSistema } = {}) {
  const p = partes(url);
  return p && PRIVADA.test(p.ip) ? macDe(p.ip, await arp()) : null;
}

/**
 * ¿En qué dirección está ahora? Recorre su misma red (los 254 vecinos).
 * @returns {Promise<string|null>} la dirección nueva; null si no cambió o no aparece
 */
export async function buscarCamara({ url, mac, abre = abreTCP, arp = arpSistema }) {
  const p = partes(url);
  if (!mac || !p || !PRIVADA.test(p.ip)) return null;
  const quien = normal(mac);
  // Sigue ahí: el problema es otro (clave, cámara ocupada…).
  if (await abre(p.ip, p.puerto) && macDe(p.ip, await arp()) === quien) return null;
  const base = p.ip.slice(0, p.ip.lastIndexOf('.') + 1);
  const ips = Array.from({ length: 254 }, (_, i) => base + (i + 1)).filter(ip => ip !== p.ip);
  const abiertas = (await Promise.all(ips.map(async ip => (await abre(ip, p.puerto)) && ip))).filter(Boolean);
  if (!abiertas.length) return null;
  const tabla = await arp();
  return abiertas.find(ip => macDe(ip, tabla) === quien) ?? null;
}
