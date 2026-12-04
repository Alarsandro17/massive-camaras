// La ropa de una persona: foto de cuerpo entero y una «huella de color».
//
// La cara es lo que identifica a alguien de un día para otro, pero a veces no
// basta: se le ve de lado, de lejos o borrosa, y el parecido de la cara se
// queda en la zona dudosa. Dentro del MISMO día la ropa casi no cambia, así
// que sirve para desempatar: cara algo parecida + misma ropa hoy = la misma
// persona. Entre días distintos la ropa no dice nada y no se usa.
//
// La huella de color es un histograma HSV de dos zonas de la caja de la
// persona: el torso (polo, casaca) y las piernas (pantalón, falda). Se ignoran
// los bordes de la caja, donde entra el fondo.
//
// Como las caras, las fotos de cuerpo son datos de personas: se quedan en el
// aparato, se podan solas y la carpeta está fuera del repositorio.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { Almacen } from '../almacen.mjs';

const BH = 8, BS = 2, BV = 4;            // 64 casillas: el tono manda
const N = BH * BS * BV;

/** Día local «2026-12-04»: la ropa solo vale dentro del mismo día. */
export function diaLocal(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function zona(rgb, ancho, alto, x0, y0, x1, y1) {
  const h = new Float32Array(N);
  x0 = Math.max(0, Math.round(x0)); x1 = Math.min(ancho, Math.round(x1));
  y0 = Math.max(0, Math.round(y0)); y1 = Math.min(alto, Math.round(y1));
  const paso = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 40));  // ~40×40 muestras
  let n = 0;
  for (let y = y0; y < y1; y += paso)
    for (let x = x0; x < x1; x += paso) {
      const o = (y * ancho + x) * 3;
      const r = rgb[o] / 255, g = rgb[o + 1] / 255, b = rgb[o + 2] / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
      let hue = 0;
      if (d > 0) hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      const s = max ? d / max : 0;
      // Grises (poca saturación): el tono no significa nada, van todos a la casilla 0 de tono.
      const ih = s < 0.2 ? 0 : Math.min(BH - 1, Math.floor(hue / 6 * BH));
      const is = s < 0.2 ? 0 : 1;
      const iv = Math.min(BV - 1, Math.floor(max * BV));
      h[(ih * BS + is) * BV + iv]++; n++;
    }
  if (!n) return null;
  for (let i = 0; i < N; i++) h[i] /= n;
  return h;
}

/**
 * Huella de color de la ropa de la persona en `caja` (coordenadas de `rgb`).
 * null si la persona sale demasiado pequeña o cortada para fiarse.
 */
export function descriptorRopa(rgb, ancho, alto, caja) {
  if (!caja || caja.h < 60 || caja.w < 20) return null;
  // Si la caja toca el borde de abajo, faltan las piernas: solo el torso.
  const cortada = caja.y + caja.h >= alto - 2;
  const x0 = caja.x + caja.w * 0.2, x1 = caja.x + caja.w * 0.8;
  const sup = zona(rgb, ancho, alto, x0, caja.y + caja.h * 0.22, x1, caja.y + caja.h * 0.52);
  const inf = cortada ? null : zona(rgb, ancho, alto, x0, caja.y + caja.h * 0.56, x1, caja.y + caja.h * 0.9);
  if (!sup) return null;
  return { sup: Array.from(sup, v => +v.toFixed(4)), inf: inf ? Array.from(inf, v => +v.toFixed(4)) : null };
}

const bhatta = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.sqrt(a[i] * b[i]); return s; };

/** 0 = nada que ver, 1 = mismos colores. Con las dos zonas si ambas las tienen. */
export function parecidoRopa(a, b) {
  if (!a?.sup || !b?.sup) return null;
  const s = bhatta(a.sup, b.sup);
  if (!a.inf || !b.inf) return +s.toFixed(3);
  return +((s + bhatta(a.inf, b.inf)) / 2).toFixed(3);
}

export class Cuerpos extends Almacen {
  /**
   * @param {object} op  { dir, ffmpeg, maximo, dias, alto, enUso }
   */
  constructor(op = {}) {
    super(op.dir, op.maximo ?? 600, op.dias ?? 14, { enUso: op.enUso });
    this.ffmpeg = op.ffmpeg;
    this.alto = op.alto ?? 320;
    this.enCurso = 0;
  }

  /**
   * Foto de cuerpo entero (de la cabeza a los pies) de la persona en `caja`.
   * @param {Uint8Array} rgb  fotograma RGB24
   * @returns {string|null}   archivo, o null si se descartó
   */
  guardar(rgb, ancho, alto, caja, meta = {}) {
    if (this.enCurso >= 2 || !caja) return null;
    const mx = caja.w * 0.12, my = caja.h * 0.05;
    let x = Math.max(0, Math.floor(caja.x - mx)), y = Math.max(0, Math.floor(caja.y - my));
    let w = Math.min(ancho - x, Math.ceil(caja.w + 2 * mx)), h = Math.min(alto - y, Math.ceil(caja.h + 2 * my));
    w -= w % 2; h -= h % 2;
    if (w < 16 || h < 32) return null;
    const ts = meta.ts || new Date().toISOString();
    const archivo = `${meta.camara}-${ts.replace(/[:.]/g, '-')}-p${meta.pista}-cuerpo.jpg`;
    this.enCurso++;
    const ff = spawn(this.ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${ancho}x${alto}`, '-i', '-',
      '-vf', `crop=${w}:${h}:${x}:${y},scale=-2:${Math.min(this.alto, Math.max(h, 160))}:flags=lanczos`,
      '-frames:v', '1', '-q:v', '4', '-y', path.join(this.dir, archivo),
    ]);
    ff.on('close', () => { this.enCurso--; });
    ff.on('error', () => { this.enCurso--; });
    ff.stdin.on('error', () => {});
    ff.stdin.end(Buffer.from(rgb));
    this.anotar({ archivo, ts, camara: meta.camara ?? null, pista: meta.pista ?? null });
    return archivo;
  }
}
