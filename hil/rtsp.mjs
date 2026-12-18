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
 * Intervalos entre instantes ya ordenados (en la unidad que vengan): el normal
 * (mediana), cuántos son huecos (> 1,8 veces el normal) y el peor.
 */
function intervalos(t) {
  const d = [];
  for (let i = 1; i < t.length; i++) d.push(t[i] - t[i - 1]);
  const normal = mediana(d);
  return { normal, huecos: d.filter(x => x > normal * 1.8).length, peor: Math.max(0, ...d) };
}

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
  const iv = intervalos(p.map(x => x.t));
  const claves = p.filter(x => x.k).map(x => x.t);
  const bytes = p.reduce((s, x) => s + x.b, 0);
  return {
    fotogramas: p.length,
    duracionSeg,
    fpsEfectivo: p.length / duracionSeg,
    kbps: bytes * 8 / duracionSeg / 1000,
    gopSeg: claves.length > 1 ? (claves[claves.length - 1] - claves[0]) / (claves.length - 1) : null,
    intervaloNormalMs: iv.normal * 1000,
    huecos: iv.huecos,
    peorHuecoMs: iv.peor * 1000,
  };
}

/**
 * Lo mismo, pero con la hora de LLEGADA de cada fotograma decodificado (ms de
 * reloj de la PC). Las marcas de tiempo de la Tapo saltan hacia atrás y no
 * sirven para medir huecos; el reloj sí.
 */
export function estadisticaLlegadas(tiemposMs) {
  const t = [...(tiemposMs || [])].sort((a, b) => a - b);
  if (t.length < 2 || t[t.length - 1] === t[0]) return null;
  const duracionSeg = (t[t.length - 1] - t[0]) / 1000;
  const iv = intervalos(t);
  return {
    fotogramas: t.length, duracionSeg, fpsReloj: t.length / duracionSeg,
    intervaloNormalMs: iv.normal, huecos: iv.huecos, peorHuecoMs: iv.peor,
  };
}

/**
 * Errores reales del decodificador (fotogramas dañados: paquetes perdidos).
 * Se descartan los avisos del muxer «null» sobre marcas de tiempo no
 * crecientes, que la Tapo provoca siempre y no dañan ningún fotograma.
 */
export function erroresDecodificacion(lineas) {
  return (lineas || []).filter(l => /^\s*\[(h264|hevc|h265)\s@/i.test(l)).length;
}

/**
 * Aviso si la señal trae tan pocos bits por píxel que la imagen tiene que estar
 * vacía: modo privacidad, lente tapado o escena negra. Medido en la C230 con
 * el modo privacidad: 3K a 34 kbps (0,0004 bits/píxel/fotograma); una escena
 * real ronda 0,02. Devuelve el texto del aviso o null.
 */
export function avisoImagen(anuncia, llega) {
  if (!anuncia?.ancho || !anuncia?.alto || !llega?.kbps || !llega?.fpsEfectivo) return null;
  const bpp = llega.kbps * 1000 / (llega.fpsEfectivo * anuncia.ancho * anuncia.alto);
  return bpp < 0.003
    ? `imagen casi vacía (${bpp.toFixed(4)} bits/píxel): ¿modo privacidad activo, lente tapado o escena a oscuras? Las cifras no representan una escena real`
    : null;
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
