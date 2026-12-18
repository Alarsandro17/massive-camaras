// MASSIVE CAMARAS · quién puede hablar con la API del aparato
//
// La API da acceso a cosas delicadas: la dirección RTSP con contraseña, caras,
// visitantes, borrar datos. Antes escuchaba en TODAS las interfaces, sin clave
// por defecto y con CORS «*»: cualquiera en la misma Wi-Fi del hotel, o
// cualquier web abierta en el navegador de esta PC, podía usarla.
//
// Ahora:
//  - escucha en 127.0.0.1 salvo que la config diga otra cosa (`host`), y
//    exponerla en la red exige `apiKey`;
//  - solo los orígenes del panel (`origenesPanel`) pueden usarla desde un
//    navegador. Las peticiones sin cabecera Origin (curl, otro servidor, una
//    <img> del panel) no son de una web ajena y siguen funcionando.

export const ORIGENES_PANEL = ['http://localhost:5173', 'http://127.0.0.1:5173'];

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * Interfaz en la que escucha la API.
 * @param {{host?: string, apiKey?: string}} cfg
 * @returns {string}
 * @throws si se pide exponerla en la red sin apiKey
 */
export function hostEscucha(cfg = {}) {
  const host = cfg.host ?? '127.0.0.1';
  if (typeof host !== 'string' || !host.trim()) throw new Error('config: "host" tiene que ser texto, p. ej. "127.0.0.1"');
  if (!LOOPBACK.has(host) && !cfg.apiKey)
    throw new Error(`config: la API no se abre en "${host}" sin "apiKey": cualquiera en la red podría ver las cámaras y las caras`);
  return host;
}

const sinBarra = o => String(o).replace(/\/+$/, '');

/**
 * Qué hacer con una petición según su cabecera Origin.
 * @param {string|undefined} origen  req.headers.origin
 * @param {{origenesPanel?: string[]}} cfg
 * @returns {{permitido: boolean, cabeceras: Record<string,string>}}
 */
export function politicaCors(origen, cfg = {}) {
  if (origen === undefined || origen === '') return { permitido: true, cabeceras: {} };
  const lista = (cfg.origenesPanel ?? ORIGENES_PANEL).map(sinBarra);
  if (!lista.includes(sinBarra(origen))) return { permitido: false, cabeceras: {} };
  return {
    permitido: true,
    cabeceras: {
      'Access-Control-Allow-Origin': origen,
      Vary: 'Origin',
      'Access-Control-Allow-Headers': 'Content-Type, X-API-Key, Authorization',
      // Sin esto el navegador rechaza el PUT y el DELETE del panel (editar y
      // quitar cámaras, guardar el servidor RTMP).
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    },
  };
}
