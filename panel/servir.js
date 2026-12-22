// Servidor estatico minimo para desarrollar el panel.
// En produccion esto no se usa: el panel se sube a Vercel tal cual.
const http=require('http'), fs=require('fs'), path=require('path');
const DIR=__dirname, PUERTO=Number(process.env.PANEL_PUERTO)||5173;
const TIPOS={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
http.createServer((req,res)=>{
  let p=decodeURIComponent(req.url.split('?')[0]);
  if(p==='/') p='/index.html';
  const f=path.join(DIR,p);
  if(!f.startsWith(DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(f,(e,d)=>{
    if(e){res.writeHead(404);return res.end('no encontrado');}
    // Sin esto el navegador se queda con una copia vieja y sigue enseniando
    // la version anterior del panel aunque el fichero ya haya cambiado.
    res.writeHead(200,{
      'Content-Type':TIPOS[path.extname(f)]||'application/octet-stream',
      'Cache-Control':'no-store, must-revalidate',
    });
    res.end(d);
  });
}).listen(PUERTO,'127.0.0.1',()=>console.log('panel en http://localhost:'+PUERTO));
