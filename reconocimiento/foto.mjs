// MASSIVE CAMARAS · registrar a una persona a partir de una foto
//
// Alternativa al alta en vivo: en vez de ponerse delante de la cámara, se sube
// una foto. Sirve para registrar a quien no está, y para tomar una foto buena
// (de frente, con luz) en vez de la que dé la cámara del pasillo.
//
// La foto NO se guarda. Se decodifica en memoria, se saca la huella numérica de
// la cara y se descarta; es lo mismo que hace el alta en vivo. Que el aparato no
// almacene imágenes de personas es una decisión del proyecto (ver capturas.mjs).
//
// Lo que esto NO hace: comprobar que quien aparece en la foto es quien dice ser.
// Compara caras; no valida identidad. Y no distingue una cara real de una foto
// puesta delante de la cámara (no hay detección de vida).

import { spawn } from 'node:child_process';

export const LADO = 640;
const MAX_BYTES = 6 * 1024 * 1024;

/** data:image/jpeg;base64,... → Buffer. Lanza un error legible si no vale. */
export function decodificarImagen(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) throw new Error('la imagen debe ser JPEG, PNG o WebP');
  const bytes = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (!bytes.length) throw new Error('la imagen llegó vacía');
  if (bytes.length > MAX_BYTES) throw new Error('la imagen pesa demasiado (máximo 6 MB)');
  return bytes;
}

/**
 * Imagen → RGB 640×640 con bandas negras, igual que `aLetterbox` hace con un
 * fotograma de vídeo. Es el espacio en el que el detector de caras y el que saca
 * la huella esperan trabajar; sacar la huella de otro espacio daba un vector que
 * no se parecía ni a la misma persona.
 *
 * Lo hace ffmpeg, que ya está en el aparato y entiende JPEG, PNG y WebP.
 */
export function fotoALetterbox(bytes, ffmpeg, { ms = 10000 } = {}) {
  return new Promise((ok, mal) => {
    const ff = spawn(ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-i', 'pipe:0', '-frames:v', '1',
      '-vf', `scale=${LADO}:${LADO}:force_original_aspect_ratio=decrease,` +
             `pad=${LADO}:${LADO}:(ow-iw)/2:(oh-ih)/2:black,format=rgb24`,
      '-f', 'rawvideo', '-',
    ]);
    const trozos = []; let err = '';
    const reloj = setTimeout(() => { try { ff.kill(); } catch {} mal(new Error('la imagen tardó demasiado en leerse')); }, ms);

    ff.stdout.on('data', d => trozos.push(d));
    ff.stderr.on('data', d => { err += d; });
    // Si ffmpeg rechaza la imagen cierra la entrada antes de leerla toda y
    // escribir da EPIPE; el error de verdad es el de ffmpeg, no este.
    ff.stdin.on('error', () => {});
    ff.on('error', e => { clearTimeout(reloj); mal(new Error('no se pudo ejecutar ffmpeg: ' + e.message)); });
    ff.on('close', () => {
      clearTimeout(reloj);
      const rgb = Buffer.concat(trozos);
      if (rgb.length !== LADO * LADO * 3)
        return mal(new Error('no se pudo leer la imagen' + (err ? ': ' + err.trim().split('\n')[0].slice(0, 100) : '')));
      ok(new Uint8Array(rgb.buffer, rgb.byteOffset, rgb.length));
    });
    ff.stdin.end(bytes);
  });
}

/**
 * Elige la cara que se registra y rechaza las fotos que darían una mala huella.
 * @param {Array<{caja:{x:number,y:number,w:number,h:number}}>} caras
 * @returns la cara elegida, o lanza un error que se le puede mostrar a quien subió la foto
 */
export function elegirCara(caras) {
  if (!caras.length)
    throw new Error('no se ve ninguna cara en la foto: usa una de frente, con buena luz');
  const area = c => c.caja.w * c.caja.h;
  const ord = [...caras].sort((a, b) => area(b) - area(a));
  // Dos caras de tamaño parecido: no se sabe de cuál se habla. Registrar la
  // equivocada es peor que pedir otra foto.
  if (ord[1] && area(ord[1]) > area(ord[0]) * 0.35)
    throw new Error('hay más de una cara en la foto: usa una donde salga solo la persona');
  // Una cara de pocos píxeles da una huella floja, y una huella floja luego
  // confunde a esa persona con otra.
  if (ord[0].caja.w < 56)
    throw new Error('la cara se ve muy pequeña: acerca la foto o recórtala');
  return ord[0];
}
