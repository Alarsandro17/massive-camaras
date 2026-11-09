// Prueba de la entrada RTMP (cámaras que envían, como una Dahua).
//
//   node test-entrada-rtmp.mjs
//
// Arranca SU PROPIO MediaMTX en puertos aparte (29350, 28554, 29997), así que
// se puede lanzar con el sistema real encendido o apagado. Al terminar para
// solo el proceso que arrancó; nunca toca el MediaMTX de verdad.
//
// Comprueba lo que de verdad puede fallar:
//   - que el nombre de servidor y el puerto se validen (un «rtmp://» pegado
//     en el campo, o un puerto fuera de rango, deja la cámara enviando a la nada)
//   - que la clave se conserve al editar y cambie solo si se pide
//   - que la clave no salga en lo que se le enseña al panel
//   - que una cámara que envía a su ruta se vea en la ruta pública
//   - que NO se pueda publicar en una ruta no declarada, ni en la pública
//   - que renovar la clave corte a quien enviaba con la vieja
//   - que quitar la cámara borre sus dos rutas

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { validar, publica, Medios, rutaEntrada, nuevaClaveEntrada, hijas360, filtro360, PARTES_360 } from './gestion.mjs';
import { hostValido, puertoValido, servidor, urlEntrada } from './entrada-rtmp.mjs';

const AQUI = path.dirname(new URL(import.meta.url).pathname.slice(1));
const MEDIAMTX = path.join(AQUI, 'mediamtx.exe');
const FFMPEG = path.join(AQUI, 'ffmpeg.exe');

let fallos = 0;
const ok = (cond, txt, extra = '') => {
  console.log(`  ${cond ? 'OK  ' : 'FALLA'}  ${txt}${extra ? '  ' + extra : ''}`);
  if (!cond) fallos++;
};
const esperar = ms => new Promise(r => setTimeout(r, ms));
/** Repite `fn` hasta que devuelva algo verdadero o se acabe el tiempo. */
async function hasta(fn, ms = 10000, paso = 250) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > fin) return v;
    await esperar(paso);
  }
}

// ------------------------------------------------------------ validaciones
console.log('\nNombre de servidor y puerto');
for (const h of ['camaras.midominio.pe', '200.1.2.3', 'localhost', 'a-b.c1.pe'])
  ok(hostValido(h), `acepta «${h}»`);
for (const h of ['', 'rtmp://x.pe', 'x.pe:1935', 'x.pe/live', 'a b.pe', '999.1.1.1', '1.2.3', '-a.pe', 'a'.repeat(64) + '.pe', null])
  ok(!hostValido(h), `rechaza «${h}»`);
for (const p of [1935, '1935', 1, 65535]) ok(puertoValido(p), `acepta puerto ${p}`);
for (const p of [0, 65536, 1.5, 'abc', '', -1]) ok(!puertoValido(p), `rechaza puerto «${p}»`);
ok(urlEntrada('x.pe', 1935, 'ent-ab') === 'rtmp://x.pe:1935/ent-ab', 'monta la dirección completa');

console.log('\nQué servidor se propone');
{
  let preguntas = 0;
  const falsa = async () => { preguntas++; return '200.10.20.30'; };

  let s = await servidor({ host: 'camaras.midominio.pe', puerto: 1936 }, { buscarIpPublica: falsa });
  ok(s.host === 'camaras.midominio.pe' && s.puerto === 1936 && s.origenHost === 'configurado',
     'el nombre guardado manda');
  ok(preguntas === 0, 'con nombre guardado no se pregunta la IP pública a nadie de fuera');

  s = await servidor({}, { buscarIpPublica: falsa });
  ok(s.host === '200.10.20.30' && s.origenHost === 'ip-publica' && s.puerto === 1935,
     'sin nombre se propone la IP pública, y el puerto por defecto es 1935');

  preguntas = 0;
  s = await servidor({ detectarIpPublica: false }, { buscarIpPublica: falsa });
  ok(preguntas === 0 && s.publica === null, 'detectarIpPublica:false no pregunta nada');
  ok(s.lan.every(d => /^\d+\.\d+\.\d+\.\d+$/.test(d.ip)), 'ofrece las IPs de la red local', s.lan.map(d => d.ip).join(' '));

  s = await servidor({ host: 'rtmp://mal', puerto: 99999 }, { buscarIpPublica: async () => null });
  ok(s.configurado === null && s.puerto === 1935, 'un nombre o puerto inválido guardado no se usa');
}

console.log('\nAlta, edición y lo que ve el panel');
{
  const v = validar({ id: 'Sede-Norte', nombre: 'Sede norte', origen: 'rtmp' }, []);
  ok(v.ok, 'alta RTMP sin dirección RTSP');
  const cam = v.cam;
  ok(cam.id === 'sede-norte' && cam.origen === 'rtmp', 'id en minúsculas y origen rtmp');
  ok(/^[0-9a-f]{16}$/.test(cam.claveEntrada), 'clave de 16 hex', cam.claveEntrada);
  ok(cam.rtspCamara === undefined, 'no tiene rtspCamara: no hay a dónde ir a buscarla');
  ok(cam.rtsp === 'rtsp://localhost:8554/sede-norte', 'el servicio lee de MediaMTX, por el id');
  ok(validar({ id: 'x1', nombre: 'x', origen: 'rtmp' }, [], null, { rtspBase: 'rtsp://localhost:18554' })
       .cam.rtsp === 'rtsp://localhost:18554/x1', 'la base RTSP se puede cambiar');

  ok(!validar({ id: 'otra', nombre: 'Otra', origen: 'rtsp' }, []).ok, 'una RTSP sigue exigiendo su dirección');
  ok(validar({ id: 'otra', nombre: 'Otra', rtsp: 'rtsp://u:p@1.2.3.4/s' }, []).cam.origen === 'rtsp',
     'sin origen es RTSP (compatible con lo de antes)');
  ok(!validar({ id: 'sede-norte', nombre: 'Dup', origen: 'rtmp' }, [cam]).ok, 'no repite identificador');

  const ed = validar({ id: 'sede-norte', nombre: 'Sede norte 2' }, [cam], 'sede-norte');
  ok(ed.ok && ed.cam.claveEntrada === cam.claveEntrada, 'editar conserva la clave (si no, la cámara deja de llegar)');
  ok(ed.cam.origen === 'rtmp', 'editar conserva el origen');
  const ed2 = validar({ id: 'sede-norte', nombre: 'x', origen: 'rtsp', rtsp: 'rtsp://a/b' }, [cam], 'sede-norte');
  ok(ed2.ok && ed2.cam.origen === 'rtmp' && !ed2.cam.rtspCamara, 'el origen no se cambia al editar');
  const ed3 = validar({ id: 'sede-norte', nombre: 'x', regenerarClave: true }, [cam], 'sede-norte');
  ok(ed3.ok && ed3.cam.claveEntrada !== cam.claveEntrada && /^[0-9a-f]{16}$/.test(ed3.cam.claveEntrada),
     'regenerarClave da una clave nueva');
  ok(nuevaClaveEntrada() !== nuevaClaveEntrada(), 'las claves no se repiten');

  const p = publica(cam);
  const texto = JSON.stringify(p);
  ok(!texto.includes(cam.claveEntrada) && !texto.includes('ent-'), 'lo que ve el panel NO lleva la clave');
  ok(p.origen === 'rtmp' && p.rtspVisible === null, 'el listado dice que es RTMP y no inventa una RTSP');
  ok(publica(validar({ id: 'otra', nombre: 'O', rtsp: 'rtsp://u:secreto@1.2.3.4/s' }, []).cam)
       .rtspVisible === 'rtsp://u:***@1.2.3.4/s', 'una RTSP sigue enseñándose sin contraseña');
}

console.log('\nCámara 360 en 4 vistas');
{
  const v = validar({ id: 'sala', nombre: 'Sala', origen: 'rtmp', vista360: { tipo: 'fisheye', giro: 30, inclinacion: -90, fov: 95 } }, []);
  ok(v.ok && v.cam.vista360.tipo === 'fisheye' && v.cam.vista360.giro === 30 && v.cam.vista360.inclinacion === -90, 'alta con vista 360', JSON.stringify(v.cam.vista360));
  const d = validar({ id: 'sala2', nombre: 'S', origen: 'rtmp', vista360: { tipo: 'raro', giro: 999, inclinacion: -999, fov: 5 } }, []);
  ok(d.cam.vista360.tipo === 'equirect' && d.cam.vista360.giro === 180 && d.cam.vista360.inclinacion === -90 && d.cam.vista360.fov === 60,
     'tipo desconocido cae a panorámica y los valores se acotan', JSON.stringify(d.cam.vista360));
  ok(!validar({ id: 'a'.repeat(29), nombre: 'L', origen: 'rtmp', vista360: {} }, []).ok, 'id de 29 caracteres no cabe con el sufijo -1…-4');
  ok(validar({ id: 'normal', nombre: 'N', origen: 'rtmp' }, []).cam.vista360 === undefined, 'sin la opción, no hay vista 360');
  const ed = validar({ id: 'sala', nombre: 'Sala 2', vista360: { tipo: 'equirect', giro: 90 } }, [v.cam], 'sala');
  ok(ed.cam.vista360.giro === 30, 'editar no cambia la vista 360 (se decide al crear)');

  const hs = hijas360(v.cam, 'rtsp://localhost:8554');
  ok(hs.length === 4 && hs.map(h => h.id).join() === 'sala-1,sala-2,sala-3,sala-4', 'salen 4 hijas con sufijo');
  ok(hs.map(h => h.parte.nombre).join() === PARTES_360.join(), 'frente, derecha, atrás, izquierda');
  ok(hs.map(h => h.parte.yaw).join() === '30,120,-150,-60', 'cada vista gira 90° a partir del giro', hs.map(h => h.parte.yaw).join(','));
  ok(new Set(hs.map(h => h.claveEntrada)).size === 4, 'cada hija tiene su propia clave');
  ok(hs.every(h => h.grupo === 'sala' && h.origen === 'rtmp' && h.rtsp === 'rtsp://localhost:8554/' + h.id), 'las hijas son cámaras RTMP del grupo');
  ok(hs.every(h => h.ancho === 640 && h.alto === 360), 'vistas 16:9');
  const eh = validar({ id: 'sala-1', nombre: 'Frente' }, hs, 'sala-1');
  ok(eh.ok && eh.cam.grupo === 'sala' && eh.cam.parte.yaw === 30, 'editar una hija conserva su grupo y hacia dónde mira');
  const pub = JSON.stringify(publica(hs[0]));
  ok(!pub.includes(hs[0].claveEntrada) && JSON.parse(pub).grupo === 'sala', 'el panel ve el grupo pero no la clave');

  const fp = filtro360({ tipo: 'equirect', fov: 100, inclinacion: 0 }, 90);
  ok(/^v360=input=equirect:output=flat:yaw=90:pitch=0:h_fov=100:v_fov=67\.\d:w=640:h=360$/.test(fp), 'filtro de panorámica', fp);
  const fo = filtro360({ tipo: 'fisheye', fov: 100, inclinacion: -90 }, -150);
  ok(fo.includes('input=fisheye:ih_fov=180:iv_fov=180') && fo.includes('yaw=-150') && fo.includes('pitch=-90'), 'filtro de ojo de pez con 180° de entrada', fo);
}

// ------------------------------------------------------ con MediaMTX de verdad
console.log('\nCon un MediaMTX real');
if (!fs.existsSync(MEDIAMTX) || !fs.existsSync(FFMPEG)) {
  console.log('  (se salta: faltan mediamtx.exe o ffmpeg.exe junto a este archivo)');
} else {
  const P = { rtmp: 29350, rtsp: 28554, api: 29997 };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtx-rtmp-'));
  const yml = path.join(dir, 'mtx.yml');
  const LOCAL = `["127.0.0.1/32", "::1/128"]`;
  // La misma política que mediamtx.yml: leer solo desde la propia máquina o la
  // red local, y publicar en rutas ent-<16 hex> desde cualquier sitio.
  fs.writeFileSync(yml, `
logLevel: warn
api: yes
apiAddress: 127.0.0.1:${P.api}
rtmp: yes
rtmpAddress: :${P.rtmp}
rtsp: yes
rtspAddress: :${P.rtsp}
rtpAddress: :28000
rtcpAddress: :28001
webrtc: no
hls: no
srt: no
moq: no
authInternalUsers:
  - user: any
    ips: ${LOCAL}
    permissions:
      - action: read
  - user: backend
    pass: clave-de-prueba
    ips: ${LOCAL}
    permissions:
      - action: api
  - user: any
    permissions:
      - action: publish
        path: "~^live/ent-[0-9a-f]{16}$"
paths:
`);

  const mtx = spawn(MEDIAMTX, [yml], { stdio: ['ignore', 'ignore', 'pipe'], cwd: dir });
  let errMtx = '';
  mtx.stderr.on('data', d => { errMtx += d; });
  const publicadores = [];
  const publicar = ruta => {
    const ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-re',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p', '-g', '20',
      '-an', '-f', 'flv', `rtmp://127.0.0.1:${P.rtmp}/${ruta}`], { stdio: 'ignore' });
    const r = { ff, salio: false, codigo: null };
    ff.on('exit', c => { r.salio = true; r.codigo = c; });
    publicadores.push(r);
    return r;
  };

  try {
    const medios = new Medios({
      api: `http://127.0.0.1:${P.api}`, usuario: 'backend', clave: 'clave-de-prueba',
      rtsp: `rtsp://127.0.0.1:${P.rtsp}`,
    });
    // Ojo: estado() se traga los errores de conexión (devuelve «no existe»),
    // así que no sirve para saber si la API ya contesta. _peticion sí lanza.
    const listo = await hasta(async () => {
      try { await medios._peticion('GET', '/v3/paths/list'); return true; } catch { return false; }
    }, 8000);
    ok(listo, 'MediaMTX de prueba arrancó', listo ? '' : errMtx.slice(0, 200));
    if (!listo) throw new Error('sin MediaMTX no se puede seguir');

    const cam = validar({ id: 'ext-prueba', nombre: 'Externa', origen: 'rtmp' }, [], null,
                        { rtspBase: `rtsp://127.0.0.1:${P.rtsp}` }).cam;
    const ruta = rutaEntrada(cam);

    await medios.declarar(cam);
    await medios.declarar(cam);   // idempotente: reintentar no puede romper
    ok(true, 'declarar dos veces no falla');

    let e = await medios.estadoEntrada(cam);
    ok(e.existe && !e.publicando, 'antes de que envíe: la ruta existe y espera');
    ok(!(await medios.estado(cam.id)).enLinea, 'y la pública todavía no tiene imagen');

    const cámara = publicar(ruta);
    e = await hasta(async () => { const x = await medios.estadoEntrada(cam); return x.publicando && x; });
    ok(!!e, 'la cámara publica en su ruta y se ve que llegó');
    ok(e && e.pistas.includes('H264'), 'llega H264', e && e.pistas.join(','));
    ok(e && /^(127\.0\.0\.1|::1)$/.test(e.desde || ''), 'se sabe desde qué IP llega', e && String(e.desde));

    const pub = await hasta(async () => (await medios.estado(cam.id)).enLinea);
    ok(pub, 'la ruta pública (la que lee el servicio y el panel) tiene imagen');

    // Publicar donde no se debe
    const noDeclarada = publicar('live/ent-0000000000000000');
    await hasta(() => noDeclarada.salio, 6000);
    ok(noDeclarada.salio && noDeclarada.codigo !== 0, 'una ruta ent- que no se declaró por API se rechaza');
    const enPublica = publicar(cam.id);
    await hasta(() => enPublica.salio, 6000);
    ok(enPublica.salio && enPublica.codigo !== 0, 'no se puede publicar directamente en la ruta pública');

    // Renovar la clave
    const ed = validar({ id: cam.id, nombre: 'Externa', regenerarClave: true }, [cam], cam.id,
                       { rtspBase: `rtsp://127.0.0.1:${P.rtsp}` }).cam;
    await medios.declarar(ed);
    await medios.quitarRuta(rutaEntrada(cam));
    await hasta(() => cámara.salio, 8000);
    ok(cámara.salio, 'renovar la clave corta a la cámara que enviaba con la vieja');
    ok(!(await medios.estadoEntrada(cam)).existe, 'la ruta con la clave vieja ya no existe');
    ok((await medios.estadoEntrada(ed)).existe, 'la ruta con la clave nueva sí');
    const conVieja = publicar(ruta);
    await hasta(() => conVieja.salio, 6000);
    ok(conVieja.salio && conVieja.codigo !== 0, 'con la clave vieja ya no se puede publicar');

    // Quitar la cámara
    await medios.quitar(ed);
    ok(!(await medios.estado(ed.id)).existe, 'quitar borra la ruta pública');
    ok(!(await medios.estadoEntrada(ed)).existe, 'quitar borra también la de entrada');
  } catch (err) {
    ok(false, 'la prueba con MediaMTX terminó mal', err.message);
  } finally {
    for (const r of publicadores) { try { r.ff.kill(); } catch {} }
    try { mtx.kill(); } catch {}          // solo el que arrancamos nosotros
    await esperar(300);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

console.log(fallos ? `\n${fallos} comprobación(es) fallaron.\n` : '\nTodo bien.\n');
process.exit(fallos ? 1 : 0);
