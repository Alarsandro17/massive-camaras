// Saber de verdad cuándo termina un proceso hijo (los ffmpeg que leen vídeo).

/**
 * Llama a `fn(codigo)` UNA vez cuando `proc` termina.
 *
 * No basta con 'close': espera a que nadie tenga abiertas las tuberías del
 * proceso, y en Windows otro proceso lanzado en el mismo instante desde otro
 * hilo (la lupa) puede haberlas heredado. Mientras ese viviera, 'close' no
 * llegaba y la cámara no se reconectaba nunca (22-dic-2026: 3,5 min ciega,
 * marcada «activa»). Tras 'exit' se da `graciaMs` para recoger lo último que
 * escribió, y luego se sueltan las tuberías y se avisa.
 */
export function alTerminar(proc, fn, graciaMs = 500) {
  let avisado = false, espera = null;
  const avisar = codigo => {
    if (avisado) return;
    avisado = true;
    clearTimeout(espera);
    fn(codigo);
  };
  proc.on('exit', codigo => {
    espera = setTimeout(() => {
      proc.stdout?.destroy();
      proc.stderr?.destroy();
      avisar(codigo);
    }, graciaMs);
  });
  proc.on('close', avisar);     // el final normal, y el programa que no existe
}
