// Tamaño de entrada del detector de personas y paso a 640x640.
//
// Lo de siempre es 640x640: el 16:9 de la cámara aplastado, como hace el
// preprocesador de RT-DETR. Con la cámara alta y la gente lejos se queda
// corto. Medido con banco.mjs en la azotea (gente en un tejado de enfrente,
// cámara 2880x1620): a 1280x736 el modelo vio 4,4 veces más personas que a
// 640x640, y casi todo lo que veía 640x640 lo confirmaba 1280x736. Cuesta ~2
// veces más (75 → 150 ms por fotograma en la RTX 2060 con WebGPU).
//
// Se elige en servicio.config.json con "deteccion": { "tam": "1280x736" }.
// El resto del sistema (caras, ropa, clips, capturas) sigue trabajando con su
// fotograma de 640x640, que se saca del grande con reducir().

export const LADO = 640;

/** "AxH" -> { w, h }, o null si no vale (múltiplos de 32, de 320 a 1920). */
export function leerTam(texto) {
  const m = /^(\d+)x(\d+)$/.exec(String(texto ?? '').trim());
  if (!m) return null;
  const w = +m[1], h = +m[2];
  const bien = v => v % 32 === 0 && v >= 320 && v <= 1920;
  return bien(w) && bien(h) ? { w, h } : null;
}

/**
 * Promedia un fotograma RGB de w x h a lado x lado (por áreas: cada píxel de
 * salida es la media de los que caen en él, sin el dentado de saltarse filas).
 * Devuelve un búfer NUEVO cada vez: los clips y las capturas se quedan el
 * fotograma mientras lo escriben, así que no se puede reutilizar uno.
 */
export function reducir(src, w, h, lado = LADO) {
  const out = Buffer.allocUnsafe(lado * lado * 3);
  const fx = w / lado, fy = h / lado;
  for (let y = 0; y < lado; y++) {
    const ya = Math.floor(y * fy), yb = Math.max(ya + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < lado; x++) {
      const xa = Math.floor(x * fx), xb = Math.max(xa + 1, Math.floor((x + 1) * fx));
      let r = 0, g = 0, b = 0;
      for (let yy = ya; yy < yb; yy++) {
        for (let o = (yy * w + xa) * 3, fin = (yy * w + xb) * 3; o < fin; o += 3) {
          r += src[o]; g += src[o + 1]; b += src[o + 2];
        }
      }
      const n = (yb - ya) * (xb - xa), d = (y * lado + x) * 3;
      out[d] = (r / n + 0.5) | 0; out[d + 1] = (g / n + 0.5) | 0; out[d + 2] = (b / n + 0.5) | 0;
    }
  }
  return out;
}
