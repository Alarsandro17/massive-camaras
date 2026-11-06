// MASSIVE CAMARAS · alta y baja de cámaras en caliente
//
// Hasta ahora las cámaras se declaraban a mano en servicio.config.json y
// había que reiniciar el aparato. Eso vale para una instalación que hace un
// técnico; no vale para un hotel que añade una cámara en recepción un
// martes por la tarde.
//
// ===================== LO QUE HAY QUE ENTENDER DE ESTO ====================
//
// Añadir una cámara son DOS cosas, no una:
//
//   1. Decirle a MediaMTX que abra la cámara y la reparta.
//   2. Decirle al servicio que analice lo que MediaMTX reparte.
//
// El orden importa y la separación también. La cámara solo admite unas
// pocas conexiones RTSP a la vez —una Tapo se cae con dos—, así que quien
// la abre es MediaMTX y nadie más. El servicio lee de MediaMTX, igual que
// el panel. Si el servicio abriera la cámara por su cuenta, el panel se
// quedaría sin vídeo o tumbaría la cámara.
//
// ===================== DÓNDE VIVE LA CONTRASEÑA ==========================
//
// La URL RTSP lleva usuario y contraseña de la cámara. Eso se queda en
// servicio.config.json, en el aparato. NO sube a Supabase, no sale en la
// API de listado, y el panel nunca la recibe de vuelta: cuando se edita una
// cámara, si el campo va vacío se conserva la que había.
//
// Es la misma regla que el resto del sistema: lo que identifica o da acceso
// se queda en el hotel; a la nube van números.

import fs from 'node:fs';
import path from 'node:path';

/** Oculta la contraseña de una URL RTSP para poder enseñarla o registrarla. */
export function sinClave(url) {
  return String(url || '').replace(/\/\/([^:/@]+):[^@]*@/, '//$1:***@');
}

/**
 * Valida y normaliza lo que llega del panel.
 * @returns {{ok:true, cam:object} | {ok:false, error:string}}
 */
export function validar(cuerpo, existentes, editando = null) {
  const id = String(cuerpo.id || '').trim().toLowerCase();

  // El id acaba siendo una ruta de MediaMTX, una clave primaria en Postgres
  // y un trozo de URL. Restringirlo aquí evita tres clases de problema a la
  // vez, incluido que alguien meta "../" y escriba donde no debe.
  if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(id))
    return { ok: false, error: 'El identificador debe tener entre 2 y 31 caracteres: letras sin tilde, números y guiones, empezando por letra o número.' };

  if (existentes.some(c => c.id === id && c.id !== editando))
    return { ok: false, error: `Ya hay una cámara con el identificador "${id}".` };

  const nombre = String(cuerpo.nombre || '').trim();
  if (!nombre) return { ok: false, error: 'Falta el nombre.' };

  const rtsp = String(cuerpo.rtsp || '').trim();
  const previa = editando ? existentes.find(c => c.id === editando) : null;
  // Al editar, dejar la URL vacía significa «no la toques»: el panel nunca
  // recibe la contraseña, así que no puede devolverla.
  const url = rtsp || previa?.rtspCamara || '';
  if (!url) return { ok: false, error: 'Falta la dirección RTSP de la cámara.' };
  if (!/^rtsps?:\/\//i.test(url))
    return { ok: false, error: 'La dirección debe empezar por rtsp:// o rtsps://' };

  const num = (v, def, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };

  return { ok: true, cam: {
    id,
    nombre,
    ubicacion: String(cuerpo.ubicacion || '').trim() || null,
    // rtspCamara = la de verdad, con credenciales. Es la que se le da a
    // MediaMTX y la única que se guarda en disco.
    rtspCamara: url,
    // rtsp = de dónde LEE el servicio: siempre de MediaMTX, nunca de la
    // cámara. Esta es la regla que impide dos conexiones a la cámara.
    rtsp: `rtsp://localhost:8554/${id}`,
    ancho: num(cuerpo.ancho, 640, 160, 1920),
    alto:  num(cuerpo.alto,  360, 120, 1080),
    fps:   num(cuerpo.fps,   5,   1,   15),
    umbral: num(cuerpo.umbral, 0.5, 0.1, 0.95),
    linea: cuerpo.linea || { a: { x: 0.5, y: 0.1 }, b: { x: 0.5, y: 0.9 },
                             margen: 0.03, confirmar: 2 },
  } };
}

/**
 * Habla con la API de MediaMTX para crear y borrar rutas sin reiniciarlo.
 *
 * MediaMTX guarda estos cambios en memoria, no en mediamtx.yml. Es lo que
 * queremos: la fuente de la verdad es servicio.config.json, y al arrancar
 * se vuelven a declarar todas. Si fuera al revés tendríamos dos ficheros
 * que pueden contradecirse.
 */
export class Medios {
  constructor({ api = 'http://localhost:9997', usuario, clave } = {}) {
    this.api = api.replace(/\/$/, '');
    this.auth = usuario ? 'Basic ' + Buffer.from(`${usuario}:${clave}`).toString('base64') : null;
  }

  /**
   * @param {number[]} tolerar  estados que NO son error para quien llama y que
   *   por tanto se devuelven en vez de lanzar. Sin esto, `declarar` no podía
   *   actualizar una ruta existente: MediaMTX contesta 400 "path already
   *   exists" y el error saltaba aquí, de modo que el PATCH de más abajo era
   *   código inalcanzable. Se notaba al cambiar la IP de una cámara ya dada
   *   de alta, que es justo lo que pasa cuando el router le da otra.
   */
  async _peticion(metodo, ruta, cuerpo, tolerar = []) {
    const r = await fetch(this.api + ruta, {
      method: metodo,
      headers: {
        'Content-Type': 'application/json',
        ...(this.auth ? { Authorization: this.auth } : {}),
      },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    if (r.status === 401 || r.status === 403)
      throw new Error('MediaMTX rechazó las credenciales de la API. Revisa el usuario "backend" en mediamtx.yml.');
    if (!r.ok && r.status !== 404 && !tolerar.includes(r.status)) {
      let d = ''; try { d = (await r.json()).error || ''; } catch {}
      throw new Error(`MediaMTX respondió ${r.status}${d ? ': ' + d : ''}`);
    }
    return r;
  }

  /** Crea o reemplaza la ruta. Idempotente a propósito: reintentar no rompe. */
  async declarar(cam) {
    const conf = {
      source: cam.rtspCamara,
      rtspTransport: 'tcp',       // UDP se pierde en wifi y la imagen se rompe
      sourceOnDemand: false,      // queremos el flujo abierto para analizar
    };
    const r = await this._peticion(
      'POST', `/v3/config/paths/add/${encodeURIComponent(cam.id)}`, conf, [400, 409]);
    if (r.status === 400 || r.status === 409)   // ya existía: la actualizamos
      await this._peticion('PATCH', `/v3/config/paths/patch/${encodeURIComponent(cam.id)}`, conf);
  }

  async quitar(id) {
    await this._peticion('DELETE', `/v3/config/paths/delete/${encodeURIComponent(id)}`);
  }

  /** ¿Está llegando imagen de verdad? Es lo que el panel quiere saber. */
  async estado(id) {
    try {
      const r = await this._peticion('GET', `/v3/paths/get/${encodeURIComponent(id)}`);
      if (r.status === 404) return { existe: false, enLinea: false };
      const d = await r.json();
      return { existe: true, enLinea: !!d.ready, lectores: (d.readers || []).length };
    } catch { return { existe: false, enLinea: false }; }
  }
}

/**
 * Guarda el fichero de configuración sin perderlo si algo va mal a mitad.
 *
 * Escritura atómica: primero a un temporal, luego rename. Un corte de luz
 * en el momento justo dejaba antes un servicio.config.json truncado, y eso
 * es un aparato que no vuelve a arrancar.
 */
export function guardarConfig(ruta, cfg) {
  const tmp = ruta + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, ruta);
}

/** Copia de seguridad antes de tocar nada, por si hay que volver atrás. */
export function respaldar(ruta) {
  try {
    const dir = path.join(path.dirname(ruta), 'respaldos');
    fs.mkdirSync(dir, { recursive: true });
    const sello = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(ruta, path.join(dir, `servicio.config.${sello}.json`));

    // Nos quedamos con las diez últimas: suficiente para deshacer un error
    // reciente, y no una carpeta que crece sola para siempre.
    const viejos = fs.readdirSync(dir).filter(f => f.startsWith('servicio.config.')).sort().reverse();
    for (const f of viejos.slice(10)) { try { fs.unlinkSync(path.join(dir, f)); } catch {} }
  } catch { /* no poder respaldar no es motivo para impedir el cambio */ }
}

/** Lo que se le puede enseñar al panel: todo menos la contraseña. */
export function publica(cam) {
  return {
    id: cam.id, nombre: cam.nombre, ubicacion: cam.ubicacion ?? null,
    rtspVisible: sinClave(cam.rtspCamara || cam.rtsp),
    ancho: cam.ancho, alto: cam.alto, fps: cam.fps, umbral: cam.umbral,
    linea: cam.linea,
  };
}
