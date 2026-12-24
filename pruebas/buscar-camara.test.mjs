// La cámara cambia de dirección cuando el router quiere (24-dic-2026: .143 → .162
// → .143 en una mañana). El servicio debe encontrarla por su identificador de red
// (MAC) y nunca mandar la clave a otro aparato.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { macDe, cambiarHost, buscarCamara } from '../buscar-camara.mjs';

const MAC = 'b8-fb-b3-00-00-01';
const URL_CAM = 'rtsp://hotel:cl%40ve$&1@192.168.18.162:554/stream1';
const WIN = `
Interfaz: 192.168.18.208 --- 0x9
  Dirección de Internet          Dirección física      Tipo
  192.168.18.1          98-3f-60-00-00-02     dinámico
  192.168.18.143        B8-FB-B3-00-00-01     dinámico
  192.168.18.162        b8-fb-b3-00-00-01     dinámico
`;
const red = (abiertas, tabla = WIN) => ({ abre: async ip => abiertas.includes(ip), arp: async () => tabla });

test('macDe lee la tabla de Windows y la de Linux', () => {
  assert.equal(macDe('192.168.18.143', WIN), MAC);
  assert.equal(macDe('10.0.0.5', '? (10.0.0.5) at b8:fb:b3:0:0:1 [ether] on eth0'), MAC);
  assert.equal(macDe('192.168.18.14', WIN), null);       // no confundir con .143
});

test('cambiarHost conserva usuario, clave, puerto y ruta tal cual', () => {
  assert.equal(cambiarHost(URL_CAM, '192.168.18.143'), 'rtsp://hotel:cl%40ve$&1@192.168.18.143:554/stream1');
  assert.equal(cambiarHost('rtsp://192.168.1.9/a@b', '192.168.1.7'), 'rtsp://192.168.1.7/a@b');
});

test('encuentra la cámara en su dirección nueva aunque la vieja siga en la tabla', async () => {
  assert.equal(await buscarCamara({ url: URL_CAM, mac: MAC, ...red(['192.168.18.1', '192.168.18.143']) }), '192.168.18.143');
});

test('otro aparato con video no vale: sin el mismo identificador, null', async () => {
  assert.equal(await buscarCamara({ url: URL_CAM, mac: MAC, ...red(['192.168.18.1']) }), null);
});

test('si sigue en su dirección no hay nada que cambiar y no se recorre la red', async () => {
  let miradas = 0;
  const abre = async ip => { miradas++; return ip === '192.168.18.162'; };
  assert.equal(await buscarCamara({ url: URL_CAM, mac: MAC, abre, arp: async () => WIN }), null);
  assert.equal(miradas, 1);
});

test('fuera de una red privada, o sin identificador, no busca', async () => {
  const abre = async () => assert.fail('no debía mirar la red');
  for (const o of [{ url: 'rtsp://u:c@8.8.8.8/x', mac: MAC }, { url: 'rtsp://u:c@camara.local/x', mac: MAC }, { url: URL_CAM, mac: null }])
    assert.equal(await buscarCamara({ ...o, abre, arp: async () => WIN }), null);
});
