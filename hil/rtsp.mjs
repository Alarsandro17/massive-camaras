// MASSIVE CAMARAS · cuentas de la medición de una señal RTSP (pruebas con cámara)
//
// Funciones puras: no abren la cámara. La herramienta que sí la abre es
// hil/medir-rtsp.mjs; aquí está lo que se puede probar sin hardware.

/**
 * Cambia la contraseña de toda URL con credenciales (rtsp://usuario:clave@host)
 * por ***. Sirve para textos enteros: ffmpeg repite la URL en sus mensajes.
 * La clave puede llevar @: se toma hasta la última @ antes del host.
 */
export function ocultarClaves(texto) {
  return String(texto).replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^:/\s'"@]+):[^\s'"]*@(?=[^@\s'"/]+(?:[/:\s'"]|$))/gi, '$1:***@');
}

/** "15/1" → 15; "0/0" o vacío → null. */
export function fraccion(f) {
  if (typeof f !== 'string' || !f.includes('/')) return null;
  const [a, b] = f.split('/').map(Number);
  return b ? a / b : null;
}

/** La pista de vídeo de `ffprobe -show_streams -of json`, resumida. */
export function resumenVideo(json) {
  const v = (json?.streams || []).find(s => s.codec_type === 'video');
  if (!v) return null;
  return {
    codec: v.codec_name, perfil: v.profile ?? null,
    ancho: v.width, alto: v.height, pixFmt: v.pix_fmt ?? null,
    fpsNominal: fraccion(v.avg_frame_rate) ?? fraccion(v.r_frame_rate),
  };
}

const mediana = xs => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

/**
 * Lo que dice una tanda de paquetes de vídeo (`ffprobe -show_entries
 * packet=pts_time,size,flags`): cuántos fotogramas llegaron por segundo, a qué
 * bitrate, cada cuánto hay fotograma clave y cuántos huecos hubo (un hueco es
 * un salto entre fotogramas de más de 1,8 veces el normal: fotogramas perdidos
 * o retenidos, típico de un Wi-Fi saturado).
 */
export function estadisticaPaquetes(paquetes) {
  const p = (paquetes || [])
    .map(x => ({ t: Number(x.pts_time), b: Number(x.size) || 0, k: String(x.flags || '').startsWith('K') }))
    .filter(x => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t);
  if (p.length < 2) return null;
  const duracionSeg = p[p.length - 1].t - p[0].t;
  if (duracionSeg <= 0) return null;
  const deltas = [];
  for (let i = 1; i < p.length; i++) deltas.push(p[i].t - p[i - 1].t);
  const normal = mediana(deltas);
  const grandes = deltas.filter(d => d > normal * 1.8);
  const claves = p.filter(x => x.k).map(x => x.t);
  const bytes = p.reduce((s, x) => s + x.b, 0);
  return {
    fotogramas: p.length,
    duracionSeg,
    fpsEfectivo: p.length / duracionSeg,
    kbps: bytes * 8 / duracionSeg / 1000,
    gopSeg: claves.length > 1 ? (claves[claves.length - 1] - claves[0]) / (claves.length - 1) : null,
    intervaloNormalMs: normal * 1000,
    huecos: grandes.length,
    peorHuecoMs: Math.max(0, ...deltas) * 1000,
  };
}

/**
 * Ancho esperado de una cara, en píxeles, con un modelo de cámara estenopeica:
 * f = (ancho/2) / tan(FOV/2) y cara = f · tamaño / distancia.
 * @param {{distanciaM:number, anchoImagen:number, fovHGrados:number, caraM?:number}} op
 */
export function pixelesCara({ distanciaM, anchoImagen, fovHGrados, caraM = 0.16 }) {
  const f = (anchoImagen / 2) / Math.tan((fovHGrados * Math.PI / 180) / 2);
  return f * caraM / distanciaM;
}
