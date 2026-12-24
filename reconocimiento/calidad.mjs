// MASSIVE CAMARAS · ¿sirve esta cara para crear un visitante?
//
// Una toma mala (mano delante, de perfil, a oscuras, movida) da una huella que
// no se parece a la de esa misma persona de frente. Si con ella se crea un
// visitante, la misma persona acaba siendo tres «visitantes» distintos
// (medido: una sola persona en la sala dio los visitantes 1, 6, 7, 8, 9 y 10).
//
// Por eso hay dos listones: cualquier toma sirve para RECONOCER a alguien ya
// visto, pero solo una buena sirve para dar de alta a alguien NUEVO.

/**
 * @param {Uint8Array} rgb   letterbox RGB, lado x lado
 * @param {number} lado
 * @param {{caja:{x,y,w,h}, puntos:number[][], score:number}} cara  de YuNet
 * @param {object} lim
 * @returns {{ok:boolean, motivos:string[], frontal:number, brillo:number, nitidez:number}}
 */
export function calidadCara(rgb, lado, cara, lim = {}) {
  const {
    scoreMin = 0.8,     // YuNet duda cuando hay una mano o pelo delante
    anchoMin = 42,      // px en el letterbox de 640 (medido: a 2-3 m, ~45-50)
    frontalMin = 0.55,  // 1 = de frente, 0 = de perfil
    brilloMin = 55,     // luma media 0-255 dentro de la cara
    nitidezMin = 25,    // varianza del laplaciano: baja = movida o desenfocada
  } = lim;
  const motivos = [];

  // De frente: la nariz cae a medio camino entre los ojos. De perfil se va a
  // un lado. Puntos de YuNet: ojo der., ojo izq., nariz, boca der., boca izq.
  const [o1, o2, nariz] = cara.puntos;
  const dx = o2[0] - o1[0];
  const r = Math.abs(dx) > 1 ? (nariz[0] - o1[0]) / dx : 0;
  const frontal = Math.max(0, 1 - Math.abs(r - 0.5) * 2);

  // Brillo y nitidez sobre la parte central de la cara (sin fondo).
  const x0 = Math.max(1, Math.round(cara.caja.x + cara.caja.w * 0.2));
  const x1 = Math.min(lado - 2, Math.round(cara.caja.x + cara.caja.w * 0.8));
  const y0 = Math.max(1, Math.round(cara.caja.y + cara.caja.h * 0.2));
  const y1 = Math.min(lado - 2, Math.round(cara.caja.y + cara.caja.h * 0.8));
  // Si la imagen viene ampliada (la lupa), un píxel real ocupa `paso`
  // píxeles: la nitidez se mide a ese paso o toda cara ampliada parecería
  // movida (medido: 114 de 144 caras de la calle rechazadas por eso).
  const p = Math.max(1, Math.round(cara.paso || 1));
  const Y = (x, y) => { const o = (y * lado + x) * 3; return 0.299 * rgb[o] + 0.587 * rgb[o + 1] + 0.114 * rgb[o + 2]; };
  let n = 0, suma = 0, sl = 0, sl2 = 0;
  for (let y = Math.max(y0, p); y < Math.min(y1, lado - 1 - p); y += p)
    for (let x = Math.max(x0, p); x < Math.min(x1, lado - 1 - p); x += p) {
      const v = Y(x, y);
      const lap = 4 * v - Y(x - p, y) - Y(x + p, y) - Y(x, y - p) - Y(x, y + p);
      suma += v; sl += lap; sl2 += lap * lap; n++;
    }
  const brillo = n ? suma / n : 0;
  const nitidez = n ? sl2 / n - (sl / n) ** 2 : 0;

  if (cara.score < scoreMin) motivos.push('cara tapada o dudosa');
  if (cara.caja.w < anchoMin) motivos.push('cara pequeña');
  if (frontal < frontalMin) motivos.push('de perfil');
  if (brillo < brilloMin) motivos.push('poca luz');
  if (nitidez < nitidezMin) motivos.push('movida');
  return { ok: !motivos.length, motivos, frontal: +frontal.toFixed(2), brillo: Math.round(brillo), nitidez: Math.round(nitidez) };
}

/** Seguridad de YuNet por debajo de la cual se da la cara por tapada (medido con la C230). */
export const DESCUBIERTA_MIN = 0.9;

/**
 * ¿Se ve la cara sin mascarilla? Con ella YuNet baja de ~0,935 a ~0,87; gorra y
 * lentes de sol no lo bajan. Tapadas, dos personas distintas se parecen tanto como
 * una consigo misma, así que ahí no se puede dar ni reconocer un ID automático.
 * @param {number[]} seguridades  la del detector en cada toma; decide la mediana
 */
export function caraDescubierta(seguridades, corte = DESCUBIERTA_MIN) {
  if (!seguridades.length) return false;
  const s = [...seguridades].sort((a, b) => a - b);
  return s[(s.length - 1) >> 1] >= corte;
}
