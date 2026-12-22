// El servidor del panel es para esta PC: la página llama a la API y al vídeo en
// localhost, así que abrirla desde otro equipo de la red no sirve de nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PANEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'panel');
const puertoLibre = () => new Promise(ok => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const conecta = (host, port) => new Promise(ok => {
  const s = net.connect({ host, port });
  s.setTimeout(2000, () => { s.destroy(); ok(false); });
  s.once('connect', () => { s.destroy(); ok(true); }).once('error', () => ok(false));
});

test('el panel responde en esta PC y no en la dirección de red', async t => {
  const puerto = await puertoLibre();
  const p = spawn(process.execPath, ['servir.js'], { cwd: PANEL, env: { ...process.env, PANEL_PUERTO: String(puerto) } });
  try {
    await new Promise((ok, mal) => { p.stdout.once('data', ok); p.once('exit', c => mal(new Error('salió con ' + c))); });
    assert.equal((await fetch(`http://localhost:${puerto}/`)).status, 200);
    const ip = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal)?.address;
    if (!ip) return t.diagnostic('sin red: no se comprueba la dirección de red');
    assert.equal(await conecta(ip, puerto), false, `el panel escucha en ${ip}`);
  } finally { p.removeAllListeners('exit'); p.kill(); }
});
