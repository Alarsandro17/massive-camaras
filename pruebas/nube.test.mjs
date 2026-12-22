// La clave del aparato salta la seguridad por filas de Supabase: si una
// petición no lleva su hotel, puede tocar la cámara de OTRO hotel que se llame
// igual («lobby» se repite en cualquier cadena).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Nube } from '../nube/nube.mjs';

async function conSupabase(fn) {
  const pedidos = [];
  const s = http.createServer((q, r) => {
    let t = ''; q.on('data', d => t += d).on('end', () => {
      pedidos.push({ metodo: q.method, url: new URL(q.url, 'http://x'), cuerpo: t && JSON.parse(t) });
      r.writeHead(204).end();
    });
  });
  await new Promise(ok => s.listen(0, '127.0.0.1', ok));
  try {
    await fn(new Nube({ url: `http://127.0.0.1:${s.address().port}`, serviceKey: 'de-prueba', hotelId: 'hotel-a' }), pedidos);
  } finally { s.closeAllConnections(); s.close(); }
}

test('todo cambio sobre una cámara va limitado a su hotel', () => conSupabase(async (nube, pedidos) => {
  await nube.latido('lobby', { estado: 'activa', fps: 5, ms: 20, personas: 0, pistas: 0, entradas: 0, salidas: 0 });
  await nube.estadoVideo('lobby', 'emitiendo', 'http://x');
  await nube.borrarCamara('lobby');
  assert.deepEqual(pedidos.map(p => p.metodo), ['PATCH', 'PATCH', 'DELETE']);
  for (const p of pedidos) {
    assert.equal(p.url.searchParams.get('id'), 'eq.lobby');
    assert.equal(p.url.searchParams.get('hotel_id'), 'eq.hotel-a', `${p.metodo} sin hotel`);
  }
}));

test('al dar de alta la cámara dice de qué hotel es', () => conSupabase(async (nube, pedidos) => {
  await nube.registrar('lobby', 'Lobby');
  assert.equal(pedidos[0].cuerpo[0].hotel_id, 'hotel-a');
}));

test('conectar: solo acepta la clave secreta, no la pública ni una anon antigua', async () => {
  const { revisarClave } = await import('../nube/conectar.mjs');
  const jwt = rol => 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ role: rol })).toString('base64url') + '.firma';
  assert.equal(revisarClave('sb_secret_abcdefghijklmnop'), null);
  assert.equal(revisarClave(jwt('service_role')), null);
  assert.match(revisarClave('sb_publishable_abcdef'), /pública/);
  assert.match(revisarClave(jwt('anon')), /pública/);
  assert.match(revisarClave('cualquier cosa'), /no parece/);
  assert.match(revisarClave(''), /no parece/);
});
