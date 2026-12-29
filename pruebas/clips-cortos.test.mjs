// «Ver clips» reproducía la visita entera: medido el 29-dic-2026, la mitad pasaba de 34 s
// y la más larga duraba 55 min. Y al cambiar de trozo grabado (1 min) no se paraba nunca.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../panel/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const trozo = (desde, hasta) => {
  const i = html.indexOf(desde), f = html.indexOf(hasta, i);
  assert.ok(i > 0 && f > i, `no está en el panel: ${desde}`);
  return html.slice(i, f);
};
const T = Date.parse('2026-12-29T17:00:00Z');

/** El reproductor del panel, con un vídeo y una grabación de mentira. */
function panel(rec) {
  const v = { play: () => Promise.resolve(), pause() {}, removeAttribute() {}, load() {}, currentTime: 0 };
  const hora = {}, grab = { base: 'http://x', cam: 'c230', rec, alta: rec, baja: [] };
  const c = vm.createContext({ grab, Date, Math, encodeURIComponent, cargarGrabacion: async () => {}, moverCursor() {},
    $: s => (s === '#grabVideo' ? v : hora) });
  vm.runInContext(trozo('const CLIP_MS', '\n// Arrastrar mueve')
    + ';this.api = { tramoClip, reproducirEn };', c);
  const pedido = () => { const u = new URL(v.src); return { ini: Date.parse(u.searchParams.get('start')), seg: +u.searchParams.get('duration') }; };
  const acaba = async () => { v.currentTime = pedido().seg; await v.onended(); };
  return { ...c.api, v, grab, hora, pedido, acaba };
}
const seguido = [{ ini: T - 60000, fin: T + 3600000 }];

test('el clip de una visita larga dura 20 s y empieza cuando la persona llega', () => {
  const { tramoClip } = panel(seguido);
  const c = tramoClip(T, T + 55 * 60000);
  assert.equal(c.hasta - c.ini, 20000);
  assert.ok(c.ini < T && c.hasta > T + 5000, 'se la ve llegar y se le ve la cara');
});

test('el de una visita corta termina con la visita, no se estira', () => {
  const c = panel(seguido).tramoClip(T, T + 3000);
  assert.equal(c.hasta, T + 5000);
});

test('el vídeo que se pide dura lo que el clip, y al acabar se queda ahí', async () => {
  const p = panel(seguido), c = p.tramoClip(T, T + 600000);
  p.reproducirEn(c.ini, c.hasta);
  assert.deepEqual(p.pedido(), { ini: c.ini, seg: 20 });
  const antes = p.v.src;
  await p.acaba();
  assert.equal(p.v.src, antes);
});

test('si la grabación cambia de trozo a mitad del clip, sigue solo lo que falta', async () => {
  const p = panel([{ ini: T - 60000, fin: T }, { ini: T, fin: T + 60000 }]), c = p.tramoClip(T, T + 600000);
  p.reproducirEn(c.ini, c.hasta);
  assert.equal(p.pedido().seg, 8);
  await p.acaba();
  assert.equal(p.pedido().seg, 12);
  const antes = p.v.src;
  await p.acaba();
  assert.equal(p.v.src, antes, 'ya no sigue con el resto de la visita');
});

test('tocando la línea de tiempo se sigue viendo sin tope, como siempre', async () => {
  const p = panel([{ ini: T, fin: T + 60000 }, { ini: T + 60000, fin: T + 120000 }]);
  p.reproducirEn(T);
  assert.equal(p.pedido().seg, 60);
  await p.acaba();
  assert.equal(p.pedido().ini, T + 60050);
});
