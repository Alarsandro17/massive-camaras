// MASSIVE CAMARAS · entrada RTMP: el nombre del servidor que se le da a la cámara
//
// Hay dos maneras de traer una cámara al sistema:
//
//   RTSP  El aparato va a BUSCAR la cámara. Hace falta que la vea: misma red,
//         o un puerto abierto en el sitio de la cámara.
//   RTMP  La cámara ENVÍA el vídeo al servidor. Es la que sirve para una
//         cámara en otro sitio (otra sede, una obra, la casa de alguien): la
//         cámara sale sola a internet y no hay que abrir nada donde está.
//
// Para RTMP la cámara pregunta una sola cosa: «¿a dónde envío?». La respuesta
// es una dirección rtmp://SERVIDOR:PUERTO/RUTA, y este módulo decide qué poner
// en SERVIDOR.
//
// ===================== QUÉ NOMBRE SE PUEDE DAR ===========================
//
// Depende de desde dónde llegue la cámara, y no hay forma de adivinarlo:
//
//   • Mismo local que el aparato      → la IP de la red (192.168.x.x).
//   • Otra red, por internet          → un nombre o IP PÚBLICA, y que el
//                                       router de aquí reenvíe el puerto 1935
//                                       a esta máquina.
//
// Lo mejor es un nombre (camaras.midominio.pe, o uno de DDNS) y no una IP:
// la IP pública de una casa u oficina cambia sin avisar, y la cámara se
// quedaría enviando a un sitio donde ya no hay nadie.
//
// Por eso el nombre se puede GUARDAR (entradaRtmp.host en servicio.config.json).
// Mientras no esté guardado, se propone la IP pública detectada o, si no hay,
// la de la red local; y el panel enseña las dos para que se elija.

import os from 'node:os';

// Nombre de dominio (etiquetas de 1 a 63 caracteres) o IPv4. IPv6 se deja
// fuera a propósito: los campos «servidor» de las cámaras casi nunca lo
// aceptan y un campo que no se entiende es peor que uno que no se ofrece.
const ETIQUETA = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const RE_DOMINIO = new RegExp(`^${ETIQUETA}(?:\\.${ETIQUETA})*$`, 'i');
const RE_IPV4 = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

export function hostValido(h) {
  const s = String(h ?? '').trim();
  if (!s || s.length > 253) return false;
  // 1.2.3 o 999.1.1.1 también casan con "dominio"; si parece IP, tiene que serlo.
  if (/^[\d.]+$/.test(s)) return RE_IPV4.test(s);
  return RE_DOMINIO.test(s);
}

export function puertoValido(p) {
  const n = Number(p);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

/** rtmp://servidor:puerto/ruta */
export function urlEntrada(host, puerto, ruta) {
  return `rtmp://${host}:${puerto}/${ruta}`;
}

/** Direcciones IPv4 de esta máquina en redes reales (sin loopback ni 169.254). */
export function direccionesLan() {
  const privada = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  const lista = [];
  for (const [nombre, ifaces] of Object.entries(os.networkInterfaces())) {
    for (const i of ifaces || []) {
      if (i.family !== 'IPv4' && i.family !== 4) continue;
      if (i.internal) continue;
      // 169.254.x.x es lo que se asigna una tarjeta cuando no encontró DHCP:
      // no lleva a ningún sitio.
      if (i.address.startsWith('169.254.')) continue;
      lista.push({ nombre, ip: i.address, privada: privada(i.address) });
    }
  }
  // Las privadas primero: son las de la red del local, no las de una VPN.
  return lista.sort((a, b) => Number(b.privada) - Number(a.privada));
}

// La IP pública no está en ninguna tarjeta de red: el router la tiene, no esta
// máquina. La única forma de saberla es preguntarle a alguien de fuera. Se
// pregunta solo cuando hace falta (al abrir los datos de conexión), se guarda
// 10 minutos, y si falla se recuerda el fallo 1 minuto para que un panel sin
// internet no espere 3 s en cada refresco.
let memoria = { ip: null, hasta: 0 };

export async function ipPublica({ url = 'https://api.ipify.org', ttlMs = 600_000 } = {}) {
  if (Date.now() < memoria.hasta) return memoria.ip;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
    const t = (await r.text()).trim();
    if (r.ok && RE_IPV4.test(t)) {
      memoria = { ip: t, hasta: Date.now() + ttlMs };
      return t;
    }
  } catch { /* sin internet o servicio caído: seguimos sin ella */ }
  memoria = { ip: null, hasta: Date.now() + 60_000 };
  return null;
}

/**
 * Qué servidor se le da a la cámara.
 * @param {{host?:string, puerto?:number, detectarIpPublica?:boolean}} cfg
 *        sección entradaRtmp de servicio.config.json
 */
export async function servidor(cfg = {}, { buscarIpPublica = ipPublica } = {}) {
  const puerto = puertoValido(cfg.puerto) ? Number(cfg.puerto) : 1935;
  const configurado = hostValido(cfg.host) ? String(cfg.host).trim() : null;
  const lan = direccionesLan();
  // Quien no quiere que esta máquina pregunte su IP a un servicio de fuera
  // lo apaga con detectarIpPublica:false. Y si ya hay nombre guardado no hace
  // falta preguntar nada.
  const publica = (configurado || cfg.detectarIpPublica === false) ? null : await buscarIpPublica();

  let host, origenHost;
  if (configurado)    { host = configurado;   origenHost = 'configurado'; }
  else if (publica)   { host = publica;       origenHost = 'ip-publica'; }
  else if (lan[0])    { host = lan[0].ip;     origenHost = 'red-local'; }
  else                { host = 'localhost';   origenHost = 'ninguno'; }

  return { host, puerto, origenHost, configurado, publica, lan };
}
