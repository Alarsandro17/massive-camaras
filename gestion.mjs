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
import crypto from 'node:crypto';

// ===================== CÁMARAS QUE ENVÍAN (RTMP) ============================
//
// Hay dos orígenes. Con RTSP el aparato va a buscar la cámara. Con RTMP es la
// cámara —una Dahua, por ejemplo— la que envía el vídeo al servidor, y por eso
// sirve para cámaras que están lejos y no se pueden alcanzar desde aquí.
//
// Una cámara RTMP son DOS rutas en MediaMTX, no una:
//
//   live/ent-<clave>   donde PUBLICA la cámara. Su nombre es el secreto: quien lo
//                 conoce puede enviar vídeo, así que es largo y aleatorio.
//   <id>          la de siempre, la que leen el servicio y el panel. Se alimenta
//                 de la anterior por RTSP local.
//
// Por qué no publicar directamente en <id>: el id es corto, se ve en el panel y
// viaja a la nube (el panel guarda dónde se ve cada cámara). Si fuera también
// la llave de entrada, cualquiera que viera el panel podría mandar vídeo falso
// a esa cámara. Separadas, lo que da acceso se queda en el aparato —igual que
// la contraseña RTSP— y a la nube solo va el id.
//
// Por qué una clave en la ruta y no usuario y contraseña: MediaMTX solo deja
// cambiar su lista de usuarios entera y sin poder leer las contraseñas que ya
// tiene, así que añadir un usuario por cámara obligaba a reescribir las demás
// a ciegas. Y la clave en la ruta es lo que cualquier cámara sabe poner: es lo
// que piden YouTube o Twitch, y lo que cabe en el campo «ruta» de una Dahua.
// En RTMP las dos cosas viajan igual de a la vista, así que no se pierde nada.
//
// La regla de mediamtx.yml que deja publicar solo en rutas ent-<16 hex> tiene
// que coincidir con esto. Y una ruta que no se declaró por API no existe para
// MediaMTX, así que nadie puede inventarse una y colar vídeo.

const LARGO_CLAVE_ENTRADA = 8;     // bytes → 16 caracteres hexadecimales (64 bits)

/** Clave nueva para la ruta de entrada. */
export const nuevaClaveEntrada = () => crypto.randomBytes(LARGO_CLAVE_ENTRADA).toString('hex');

/** Nombre de la ruta donde publica la cámara. Es el secreto: no se registra ni se manda a la nube. */
// Dos tramos, app/stream: es lo que esperan Larix, OBS y casi todas las cámaras.
// Con un solo tramo (rtmp://host/ent-…) rechazan la dirección por «sin app ni stream».
export const rutaEntrada = cam => `live/ent-${cam.claveEntrada}`;

// Los nombres de ruta llevan «/»: se codifica cada tramo, no el nombre entero.
const enc = nombre => String(nombre).split("/").map(encodeURIComponent).join("/");

// ===================== CÁMARA 360 EN 4 VISTAS ===============================
//
// Una cámara 360 entrega UNA imagen deformada (panorámica o de ojo de pez) y un
// detector de personas entrenado con imágenes normales falla en ella: las
// personas salen estiradas, torcidas o boca abajo. Hay que aplanarla primero.
//
// Se reparte en 4 vistas de 90° (frente, derecha, atrás, izquierda). Cada una
// es una cámara más del sistema —con su umbral y su línea de conteo, porque lo
// que es «entrada» en una vista no lo es en otra— y su vídeo lo produce ffmpeg
// con el filtro v360 y lo publica en su propia ruta RTMP interna. Así el
// servicio y el panel ven cuatro cámaras corrientes y no saben que existe el 360.
//
// La cámara madre solo RECIBE el vídeo: no se analiza ni sale en la lista.

export const PARTES_360 = ['Frente', 'Derecha', 'Atrás', 'Izquierda'];

const aGrados = r => r * 180 / Math.PI;
const aRad = g => g * Math.PI / 180;
const normalizar = g => ((g + 540) % 360) - 180;       // a [-180, 180)

/** Las 4 cámaras que salen de una 360. */
export function hijas360(padre, rtspBase = 'rtsp://localhost:8554') {
  const v = padre.vista360;
  return PARTES_360.map((parte, k) => {
    const id = `${padre.id}-${k + 1}`;
    return {
      id,
      nombre: `${padre.nombre} · ${parte}`,
      ubicacion: padre.ubicacion ?? null,
      origen: 'rtmp',                 // las alimenta nuestro propio ffmpeg
      claveEntrada: nuevaClaveEntrada(),
      rtsp: `${rtspBase}/${id}`,
      ancho: 640, alto: 360,          // 16:9, que es lo que produce el filtro
      fps: padre.fps ?? 5,
      umbral: padre.umbral ?? 0.5,
      linea: { a: { x: 0.5, y: 0.1 }, b: { x: 0.5, y: 0.9 }, margen: 0.03, confirmar: 2 },
      grupo: padre.id,
      parte: { nombre: parte, yaw: normalizar(v.giro + k * 90) },
    };
  });
}

/** Filtro v360 de ffmpeg para una vista plana 640×360 mirando hacia `yaw`. */
export function filtro360(v, yaw) {
  const hfov = v.fov;
  // Para 16:9 el campo vertical sale del horizontal: con 100° de ancho, unos 67° de alto.
  const vfov = aGrados(2 * Math.atan(Math.tan(aRad(hfov) / 2) * 9 / 16));
  // Ojo de pez: casi todos cubren 180°. Sin decirlo, ffmpeg supone otra cosa y
  // la imagen sale recortada o con un círculo negro dentro.
  const entrada = v.tipo === 'fisheye' ? 'fisheye:ih_fov=180:iv_fov=180' : 'equirect';
  return `v360=input=${entrada}:output=flat:yaw=${yaw}:pitch=${v.inclinacion}` +
         `:h_fov=${hfov}:v_fov=${vfov.toFixed(1)}:w=640:h=360`;
}

/** Oculta la contraseña de una URL RTSP para poder enseñarla o registrarla. */
export function sinClave(url) {
  return String(url || '').replace(/\/\/([^:/@]+):[^@]*@/, '//$1:***@');
}

/**
 * Valida y normaliza lo que llega del panel.
 * @returns {{ok:true, cam:object} | {ok:false, error:string}}
 */
export function validar(cuerpo, existentes, editando = null, { rtspBase = 'rtsp://localhost:8554' } = {}) {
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

  const previa = editando ? existentes.find(c => c.id === editando) : null;

  // El origen es lo que ES la cámara, no un ajuste: una RTSP se busca, una
  // RTMP espera. Cambiarlo al editar dejaría una ruta de MediaMTX huérfana y
  // una dirección que ya no significa nada; para eso se quita y se vuelve a
  // dar de alta. Lo anterior a esta pantalla no tiene `origen` y es RTSP.
  const origen = previa ? (previa.origen || 'rtsp')
                        : (cuerpo.origen === 'rtmp' ? 'rtmp' : 'rtsp');

  let url = '';
  if (origen === 'rtsp') {
    const rtsp = String(cuerpo.rtsp || '').trim();
    // Al editar, dejar la URL vacía significa «no la toques»: el panel nunca
    // recibe la contraseña, así que no puede devolverla.
    url = rtsp || previa?.rtspCamara || '';
    if (!url) return { ok: false, error: 'Falta la dirección RTSP de la cámara.' };
    if (!/^rtsps?:\/\//i.test(url))
      return { ok: false, error: 'La dirección debe empezar por rtsp:// o rtsps://' };
  }

  const num = (v, def, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
  };

  // Cámara 360: se da de alta UNA vez y el sistema la reparte en 4 vistas.
  // Solo al crear: cambiarlo después dejaría hijas huérfanas o a medias.
  let vista360 = previa?.vista360 ?? null;
  if (!previa && cuerpo.vista360) {
    const v = cuerpo.vista360;
    const tipo = v.tipo === 'fisheye' ? 'fisheye' : 'equirect';
    const n = (x, def, min, max) => { const k = Number(x); return Number.isFinite(k) ? Math.min(max, Math.max(min, k)) : def; };
    // Con las hijas el id gana un sufijo (-1…-4) y tiene que seguir cabiendo.
    if (id.length > 28)
      return { ok: false, error: 'En una cámara 360 el identificador puede tener hasta 28 caracteres.' };
    vista360 = {
      tipo,
      giro: n(v.giro, 0, -180, 180),            // desde dónde empieza la primera vista
      inclinacion: n(v.inclinacion, 0, -90, 90), // cámara de techo: mirar hacia abajo
      fov: n(v.fov, 100, 60, 120),               // apertura de cada vista; 90 las deja justas, más solapa
    };
  }

  const base = {
    id,
    nombre,
    ubicacion: String(cuerpo.ubicacion || '').trim() || null,
    origen,
    // rtsp = de dónde LEE el servicio: siempre de MediaMTX, nunca de la
    // cámara. Esta es la regla que impide dos conexiones a la cámara.
    rtsp: `${rtspBase}/${id}`,
    ancho: num(cuerpo.ancho, 640, 160, 1920),
    alto:  num(cuerpo.alto,  360, 120, 1080),
    fps:   num(cuerpo.fps,   5,   1,   15),
    umbral: num(cuerpo.umbral, 0.5, 0.1, 0.95),
    linea: cuerpo.linea || { a: { x: 0.5, y: 0.1 }, b: { x: 0.5, y: 0.9 },
                             margen: 0.03, confirmar: 2 },
  };

  // Las hijas de una 360 se editan como cualquier cámara, pero no pueden
  // perder de qué grupo son ni hacia dónde miran.
  if (previa?.grupo) { base.grupo = previa.grupo; base.parte = previa.parte; }
  if (vista360) base.vista360 = vista360;

  if (origen === 'rtmp') {
    // La clave se conserva al editar: cambiarla corta a la cámara hasta que
    // alguien reescriba la dirección en ella. Solo se renueva si se pide
    // (se filtró, o se quiere echar a una cámara que ya no es de uno).
    const conservar = previa?.claveEntrada && !cuerpo.regenerarClave;
    return { ok: true, cam: { ...base,
      claveEntrada: conservar ? previa.claveEntrada : nuevaClaveEntrada() } };
  }

  // rtspCamara = la de verdad, con credenciales. Es la que se le da a
  // MediaMTX y la única que se guarda en disco.
  // rtspAnalisis (señal alta, solo para caras) se conserva al editar.
  const extra = previa?.rtspAnalisis ? { rtspAnalisis: previa.rtspAnalisis, analisis: previa.analisis } : {};
  return { ok: true, cam: { ...base, rtspCamara: url, ...extra } };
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
  constructor({ api = 'http://localhost:9997', usuario, clave, rtsp = 'rtsp://localhost:8554' } = {}) {
    this.api = api.replace(/\/$/, '');
    this.auth = usuario ? 'Basic ' + Buffer.from(`${usuario}:${clave}`).toString('base64') : null;
    // Dónde ofrece MediaMTX su RTSP. Una cámara RTMP se lee de aquí misma:
    // la ruta pública se alimenta de la ruta de entrada por esta dirección.
    this.rtsp = rtsp.replace(/\/$/, '');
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

  /** Crea o reemplaza una ruta. Idempotente a propósito: reintentar no rompe. */
  async _ruta(nombre, conf) {
    const r = await this._peticion(
      'POST', `/v3/config/paths/add/${enc(nombre)}`, conf, [400, 409]);
    if (r.status === 400 || r.status === 409)   // ya existía: la actualizamos
      await this._peticion('PATCH', `/v3/config/paths/patch/${enc(nombre)}`, conf);
  }

  /**
   * Grabación mixta: la ruta `<id>-baja` es una copia reducida (960×540,
   * 10 fps, ~400 kb/s) que se graba SIEMPRE, para no perder nada. La ruta
   * normal, en alta, se graba en trozos de 1 min y el servicio borra los
   * trozos sin gente (ver podarAlta en servicio.mjs).
   *
   * El ffmpeg que la produce cuelga de la ruta PRINCIPAL con runOnReady:
   * MediaMTX lo arranca cuando la cámara tiene imagen y lo para cuando se
   * corta. Antes iba en runOnInit de la ruta baja y, con la cámara apagada,
   * se relanzaba cada 5 s contra un 404 toda la noche.
   */
  _comandoBaja(cam) {
    return [
      './ffmpeg.exe', '-hide_banner', '-loglevel', 'error',
      '-rtsp_transport', 'tcp', '-i', `${this.rtsp}/${cam.id}`,
      '-an', '-vf', 'scale=960:540,fps=10',
      '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency',
      '-b:v', '400k', '-maxrate', '600k', '-bufsize', '800k', '-g', '20',
      '-f', 'rtsp', '-rtsp_transport', 'tcp', `${this.rtsp}/${cam.id}-baja`,
    ].join(' ');
  }

  /**
   * La ruta baja va ANTES que la principal: en cuanto la principal tiene
   * imagen lanza el ffmpeg que publica en ella. runOnInit se vacía a propósito:
   * un PATCH solo cambia lo que se le manda, y las rutas declaradas antes lo
   * llevaban puesto.
   * @returns {object} lo que hay que añadir a la ruta principal
   */
  async _prepararBaja(cam) {
    if (cam.grabar === false) {
      await this._peticion('DELETE', `/v3/config/paths/delete/${encodeURIComponent(cam.id + '-baja')}`);
      return { runOnReady: '' };
    }
    await this._ruta(`${cam.id}-baja`, { source: 'publisher', record: true, runOnInit: '', runOnInitRestart: false });
    return { runOnReady: this._comandoBaja(cam), runOnReadyRestart: true };
  }

  async declarar(cam) {
    const lectura = {
      rtspTransport: 'tcp',       // UDP se pierde en wifi y la imagen se rompe
      sourceOnDemand: false,      // queremos el flujo abierto para analizar
      ...(await this._prepararBaja(cam)),
    };

    if (cam.origen === 'rtmp') {
      // Primero la de entrada, para que exista cuando la pública vaya a por
      // ella. `publisher` = no tiene fuente propia, espera a que alguien
      // publique.
      await this._ruta(rutaEntrada(cam), { source: 'publisher' });
      await this._ruta(cam.id, { ...lectura, record: cam.grabar !== false, recordSegmentDuration: '1m', source: `${this.rtsp}/${rutaEntrada(cam)}` });
      return;
    }

    // Grabación continua de 24 h (ver pathDefaults en mediamtx.yml). Se puede
    // apagar por cámara con "grabar": false.
    await this._ruta(cam.id, { ...lectura, record: cam.grabar !== false, recordSegmentDuration: '1m', source: cam.rtspCamara });
  }

  /** @param {string|object} cam  el id, o la cámara entera (una RTMP lleva dos rutas) */
  async quitar(cam) {
    const c = typeof cam === 'string' ? { id: cam } : cam;
    await this._peticion('DELETE', `/v3/config/paths/delete/${encodeURIComponent(c.id)}`);
    await this._peticion('DELETE', `/v3/config/paths/delete/${encodeURIComponent(c.id + '-baja')}`).catch(() => {});
    if (c.origen === 'rtmp' && c.claveEntrada) await this.quitarRuta(rutaEntrada(c));
  }

  /**
   * ¿Tiene MediaMTX esta ruta en su configuración? Lanza si MediaMTX no
   * contesta (para no confundir «no está» con «no se pudo preguntar»).
   */
  async configurada(nombre) {
    const r = await this._peticion('GET', `/v3/config/paths/get/${enc(nombre)}`);
    return r.status !== 404;
  }

  /** Borra una ruta suelta. Al borrar la de entrada se corta a quien esté publicando. */
  async quitarRuta(nombre) {
    await this._peticion('DELETE', `/v3/config/paths/delete/${enc(nombre)}`);
  }

  /**
   * ¿Está la cámara enviando de verdad a su ruta de entrada?
   *
   * Es distinto de `estado()`: ese dice si hay imagen en la ruta pública, y
   * una cámara RTMP puede estar enviando y tardar unos segundos en que la
   * pública la recoja. Para la persona que acaba de teclear la dirección en
   * la Dahua, lo útil es saber si LLEGÓ, y de dónde.
   */
  async estadoEntrada(cam) {
    try {
      const r = await this._peticion('GET', `/v3/paths/get/${enc(rutaEntrada(cam))}`);
      if (r.status === 404) return { existe: false, publicando: false };
      const d = await r.json();
      const publicando = !!d.ready && d.source?.type === 'rtmpConn';

      let desde = null;
      if (publicando && d.source.id) {
        // La IP desde la que llega confirma que es LA cámara (y no otra
        // cosa) y ayuda a ver por qué red está saliendo.
        try {
          const c = await (await this._peticion('GET',
            `/v3/rtmpconns/get/${encodeURIComponent(d.source.id)}`)).json();
          desde = String(c.remoteAddr || '').replace(/^\[(.*)\]:\d+$/, '$1').replace(/:\d+$/, '') || null;
        } catch { /* es un dato de cortesía */ }
      }
      return {
        existe: true, publicando,
        pistas: d.tracks || [],
        bytes: d.inboundBytes ?? d.bytesReceived ?? 0,
        desde,
      };
    } catch { return { existe: false, publicando: false }; }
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

/**
 * Lo que se le puede enseñar al panel: todo menos la contraseña RTSP y la
 * clave de entrada RTMP. Esas se piden aparte, y solo cuando alguien las mira.
 */
export function publica(cam) {
  const rtmp = cam.origen === 'rtmp';
  return {
    id: cam.id, nombre: cam.nombre, ubicacion: cam.ubicacion ?? null,
    origen: rtmp ? 'rtmp' : 'rtsp',
    grupo: cam.grupo ?? null,
    parte: cam.parte?.nombre ?? null,
    vista360: cam.vista360 ? { tipo: cam.vista360.tipo, giro: cam.vista360.giro } : null,
    rtspVisible: rtmp ? null : sinClave(cam.rtspCamara || cam.rtsp),
    ancho: cam.ancho, alto: cam.alto, fps: cam.fps, umbral: cam.umbral,
    linea: cam.linea,
  };
}
