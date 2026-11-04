// Lo que de verdad importa: que alguien tapado un momento siga siendo
// la misma persona al reaparecer, y que dos personas NO se confundan.
import { Tracker } from './tracker.mjs';
import { describir } from './apariencia.mjs';
const W=640,H=360,DT=0.2;

function lienzo(gente){   // gente = [{x, torso, piernas, w, h}]
  const f=new Uint8Array(W*H*3);
  for(let i=0;i<f.length;i+=3){ f[i]=60;f[i+1]=62;f[i+2]=58; }   // fondo
  for(const g of gente){
    const w=g.w||70, h=g.h||190, y0=80;
    for(let y=y0;y<y0+h;y++) for(let x=g.x|0;x<(g.x|0)+w;x++){
      if(x<0||x>=W||y<0||y>=H) continue;
      const o=(y*W+x)*3, t=(y-y0)/h;
      const c = t<0.18 ? [200,170,150] : t<0.58 ? g.torso : g.piernas;
      f[o]=c[0];f[o+1]=c[1];f[o+2]=c[2];
    }
  }
  return f;
}
const det=(g)=>({score:0.9, caja:{x:g.x,y:80,w:g.w||70,h:g.h||190}});

function correr(pasos, op={}){
  const tr=new Tracker({alto:0.5,bajo:0.2,iouMin:0.15,segPerdido:2,...op});
  const vistos=new Set(); let ultimas=[];
  for(const gente of pasos){
    const f=lienzo(gente);
    const dets=gente.map(g=>{
      const d=det(g);
      d.ropa=describir(f,W,H,d.caja);
      return d;
    });
    ultimas=tr.actualizar(dets,DT);
    for(const p of ultimas) vistos.add(p.id);
  }
  return {ids:vistos, tr, ultimas};
}

let fallos=0;
const ok=(c,m)=>{console.log((c?'  OK  ':'  MAL ')+m); if(!c)fallos++;};
const ROJO=[200,40,40], AZUL=[40,60,190], VERDE=[40,160,70], NEGRO=[25,25,28];

console.log('\n  --- una persona que queda tapada y vuelve ---\n');

// Camina, desaparece 15 frames (3 s, mas que segPerdido=2), reaparece.
const pasos=[];
for(let i=0;i<8;i++)  pasos.push([{x:100+i*18, torso:ROJO, piernas:AZUL}]);
for(let i=0;i<15;i++) pasos.push([]);                       // tapada
for(let i=0;i<8;i++)  pasos.push([{x:280+i*18, torso:ROJO, piernas:AZUL}]);

const sinReid=correr(pasos,{parecidoMin:2});   // umbral imposible = reid apagado
const conReid=correr(pasos);
console.log(`  sin re-identificacion: ${sinReid.ids.size} ids  ->  ${[...sinReid.ids].join(', ')}`);
console.log(`  con re-identificacion: ${conReid.ids.size} ids  ->  ${[...conReid.ids].join(', ')}`);
ok(sinReid.ids.size===2, 'sin reid se parte en 2 ids (el problema original)');
ok(conReid.ids.size===1, 'con reid sigue siendo 1 sola persona');
ok(conReid.tr.resucitadas>=1, `pistas resucitadas: ${conReid.tr.resucitadas}`);

console.log('\n  --- dos personas con ropa distinta ---\n');
const dos=[];
for(let i=0;i<10;i++) dos.push([
  {x:80+i*14,  torso:ROJO,  piernas:AZUL},
  {x:400-i*14, torso:VERDE, piernas:NEGRO},
]);
const r2=correr(dos);
console.log(`  ids creados: ${r2.ids.size} -> ${[...r2.ids].join(', ')}`);
ok(r2.ids.size===2, 'no se mezclan: siguen siendo 2 personas');

console.log('\n  --- dos personas que se CRUZAN (una tapa a la otra) ---\n');
const cruce=[];
for(let i=0;i<7;i++)  cruce.push([{x:100+i*30, torso:ROJO, piernas:AZUL},
                                  {x:460-i*30, torso:VERDE,piernas:NEGRO}]);
for(let i=0;i<3;i++)  cruce.push([{x:290, torso:ROJO, piernas:AZUL}]);  // se tapan
for(let i=0;i<7;i++)  cruce.push([{x:310+i*30, torso:ROJO, piernas:AZUL},
                                  {x:250-i*30, torso:VERDE,piernas:NEGRO}]);
const r3=correr(cruce);
console.log(`  ids creados: ${r3.ids.size} -> ${[...r3.ids].join(', ')}`);
console.log(`  resucitadas: ${r3.tr.resucitadas}`);
ok(r3.ids.size<=3, `tras cruzarse no se multiplican los ids (${r3.ids.size} <= 3)`);

console.log(fallos?`\n  ${fallos} FALLOS\n`:'\n  Todo correcto\n');
process.exit(fallos?1:0);
