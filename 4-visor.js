// Paso 4 · Sirve visor.html en http://localhost:3000
// Hace falta un origen http:// real: desde file:// el navegador bloquea las
// peticiones al servidor de medios por CORS.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PUERTO = 3000;
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

// --- Credenciales de la API: viven AQUI, en el servidor. Nunca en el navegador.
const MTX_API = 'http://127.0.0.1:9997';
const MTX_USER = 'backend';
const MTX_PASS = 'CLAVE-DEL-BACKEND';

// La API de MediaMTX no admite peticiones del navegador (apiAllowOrigins viene
// vacio a proposito). Es correcto: se consulta servidor a servidor. Este
// endpoint hace de intermediario, que es como funciona en produccion.
function camaras(res) {
  const auth = 'Basic ' + Buffer.from(`${MTX_USER}:${MTX_PASS}`).toString('base64');
  http.get(`${MTX_API}/v3/paths/list`, { headers: { Authorization: auth } }, r => {
    let d = '';
    r.on('data', c => d += c);
    r.on('end', () => {
      let salida;
      try {
        const j = JSON.parse(d);
        salida = j.status === 'error' ? { error: j.error } : {
          total: j.itemCount,
          camaras: j.items.map(p => ({
            nombre: p.name,
            enLinea: p.ready,
            fuente: p.source ? p.source.type : null,
            lectores: p.readers.length,
            kb: Math.round(p.bytesReceived / 1024),
          })),
        };
      } catch (e) { salida = { error: 'respuesta ilegible: ' + e.message }; }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(salida));
    });
  }).on('error', e => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'servidor de medios inalcanzable: ' + e.code }));
  });
}

http.createServer((req, res) => {
  // ONNX Runtime necesita SharedArrayBuffer para usar varios hilos de WASM,
  // y el navegador solo lo habilita con aislamiento de origen cruzado.
  // Sin estas dos cabeceras la inferencia corre en un solo hilo (varias veces más lenta).
  // 'credentialless' en vez de 'require-corp': habilita los hilos igual, pero
  // sigue admitiendo recursos de otros orígenes sin cabecera CORP — necesario
  // porque el video llega de MediaMTX, que es otro puerto.
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

  if (req.url.split('?')[0] === '/api/camaras') return camaras(res);
  const rel = req.url === '/' ? '/visor.html' : req.url.split('?')[0];
  const file = path.join(__dirname, path.normalize(rel).replace(/^([.]{2}[/\\])+/, ''));
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('No encontrado'); }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PUERTO, () => {
  console.log('\n  Visor listo:  http://localhost:' + PUERTO + '\n');
});
