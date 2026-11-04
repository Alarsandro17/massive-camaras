// MASSIVE CAMARAS · descriptor de apariencia por color de ropa
//
// POR QUÉ HACE FALTA: el rastreador solo sabe de posición y solape. Si una
// persona queda tapada un segundo por una columna, o el detector la pierde
// dos frames, la pista muere y al reaparecer nace otra con id nuevo. Para el
// conteo eso es una persona inventada; para la identidad, perder el hilo.
//
// Medido en la cámara real: cuatro ids distintos (#2, #5, #6, #7) para lo que
// muy probablemente era una sola persona.
//
// La solución es describir CÓMO SE VE cada persona y usarlo para reconocerla
// al reaparecer. Y la ropa es la señal correcta para este caso:
//
//   · funciona a cualquier distancia donde se vea a la persona — la cara no:
//     medimos que a 85 px de persona el rostro ya no se detecta
//   · funciona de espaldas, que es la mitad del tiempo en un pasillo
//   · no cuesta un modelo: son histogramas sobre píxeles que ya tenemos
//   · no es un dato biométrico, así que no arrastra la carga legal de la cara
//
// Lo que NO es: esto distingue a quien pasa AHORA de quien pasó hace un rato.
// No identifica a nadie entre días, ni sirve si dos personas van vestidas
// igual. Para eso está el reconocimiento facial.

const H_BINS = 12;          // tonos
const GRIS_BINS = 4;        // negro / gris oscuro / gris claro / blanco
const POR_BANDA = H_BINS + GRIS_BINS;
const BANDAS = 2;           // torso y piernas
export const LARGO = POR_BANDA * BANDAS;

// Un píxel con poca saturación no tiene tono fiable: el matiz de un gris es
// ruido. Esos van a los bins acromáticos, que son los que distinguen una
// camiseta negra de una blanca.
const S_MIN = 0.18;
const V_MIN = 0.12;

/**
 * Describe el aspecto de una persona.
 *
 * Recorta el centro de la caja a propósito: los bordes de una caja de
 * detección casi siempre llevan pared o suelo, y ese fondo contamina el
 * histograma. También salta la cabeza (pelo y piel varían con la luz y
 * distinguen poco) y los pies.
 *
 * @param {Buffer|Uint8Array} rgb  frame RGB plano (HWC)
 * @param {number} anchoF  ancho del frame
 * @param {number} altoF   alto del frame
 * @param {{x,y,w,h}} caja en coordenadas del frame
 * @returns {Float32Array|null} LARGO valores, o null si la caja es muy chica
 */
export function describir(rgb, anchoF, altoF, caja) {
  // Menos de 10 px de ancho no da estadística: el histograma sería ruido.
  if (caja.w < 10 || caja.h < 16) return null;

  const h = new Float32Array(LARGO);
  // Franja central: 20 % a cada lado fuera.
  const x0 = Math.max(0, Math.round(caja.x + caja.w * 0.20));
  const x1 = Math.min(anchoF, Math.round(caja.x + caja.w * 0.80));

  // Banda 0 = torso (20-55 % del alto), banda 1 = piernas (55-90 %).
  const tramos = [[0.20, 0.55], [0.55, 0.90]];

  for (let b = 0; b < BANDAS; b++) {
    const y0 = Math.max(0, Math.round(caja.y + caja.h * tramos[b][0]));
    const y1 = Math.min(altoF, Math.round(caja.y + caja.h * tramos[b][1]));
    const base = b * POR_BANDA;
    let n = 0;

    // Muestreamos de dos en dos píxeles: a esta escala el resultado es el
    // mismo y cuesta la cuarta parte.
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        const o = (y * anchoF + x) * 3;
        const r = rgb[o] / 255, g = rgb[o + 1] / 255, bl = rgb[o + 2] / 255;

        const max = r > g ? (r > bl ? r : bl) : (g > bl ? g : bl);
        const min = r < g ? (r < bl ? r : bl) : (g < bl ? g : bl);
        const v = max, s = max === 0 ? 0 : (max - min) / max;

        if (s < S_MIN || v < V_MIN) {
          // Acromático: lo que importa es si es oscuro o claro.
          const i = Math.min(GRIS_BINS - 1, Math.floor(v * GRIS_BINS));
          h[base + H_BINS + i]++;
        } else {
          const d = max - min;
          let t;
          if (max === r)      t = ((g - bl) / d + 6) % 6;
          else if (max === g) t = (bl - r) / d + 2;
          else                t = (r - g) / d + 4;
          const i = Math.min(H_BINS - 1, Math.floor((t / 6) * H_BINS));
          // Pesamos por saturación: un color vivo dice más que uno lavado.
          h[base + i] += s;
        }
        n++;
      }
    }
    // Normalizamos por banda, no en conjunto: así el torso y las piernas
    // pesan igual aunque uno ocupe más píxeles que el otro.
    if (n > 0) { let t = 0; for (let i = 0; i < POR_BANDA; i++) t += h[base + i];
                 if (t > 0) for (let i = 0; i < POR_BANDA; i++) h[base + i] /= t; }
  }
  return h;
}

/**
 * Parecido entre dos descriptores, de 0 a 1.
 *
 * Intersección de histogramas (suma de mínimos): simple, acotada, y tolerante
 * a que una parte del cuerpo quede tapada — lo que falta resta, pero lo que
 * coincide sigue sumando. Un parecido por coseno castigaría más esa oclusión
 * parcial, que es justo el caso que queremos sobrevivir.
 */
export function parecido(a, b) {
  if (!a || !b) return 0;
  let total = 0;
  for (let banda = 0; banda < BANDAS; banda++) {
    let s = 0;
    const base = banda * POR_BANDA;
    for (let i = 0; i < POR_BANDA; i++) s += Math.min(a[base + i], b[base + i]);
    total += s;
  }
  return total / BANDAS;
}

/**
 * Mezcla el descriptor nuevo con el acumulado de la pista.
 *
 * Una sola toma puede pillar a la persona a contraluz o medio tapada. El
 * promedio móvil se queda con lo estable y diluye esos frames malos; `peso`
 * bajo hace que un frame raro no estropee la referencia.
 */
export function mezclar(acumulado, nuevo, peso = 0.25) {
  if (!nuevo) return acumulado;
  if (!acumulado) return Float32Array.from(nuevo);
  for (let i = 0; i < LARGO; i++) acumulado[i] = acumulado[i] * (1 - peso) + nuevo[i] * peso;
  return acumulado;
}
