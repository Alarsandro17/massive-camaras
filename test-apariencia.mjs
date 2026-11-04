// El descriptor debe distinguir ropa distinta y reconocer la misma.
import { describir, parecido, LARGO } from './apariencia.mjs';
const W=200,H=400;

/** Pinta una persona sintetica: torso de un color, piernas de otro. */
function persona(torso, piernas, ruido=0){
  const f=new Uint8Array(W*H*3);
  for(let y=0;y<H;y++) for(let x=0;x<W;x++){
    const o=(y*W+x)*3;
    const c = y < H*0.18 ? [200,170,150]        // cabeza
            : y < H*0.58 ? torso : piernas;
    const r = ruido ? (Math.sin(x*7.3+y*3.1)*ruido)|0 : 0;
    f[o]  =Math.max(0,Math.min(255,c[0]+r));
    f[o+1]=Math.max(0,Math.min(255,c[1]+r));
    f[o+2]=Math.max(0,Math.min(255,c[2]+r));
  }
  return f;
}
const caja={x:0,y:0,w:W,h:H};
const d=(t,p,r=0)=>describir(persona(t,p,r),W,H,caja);

let fallos=0;
const ok=(c,m)=>{console.log((c?'  OK  ':'  MAL ')+m); if(!c)fallos++;};

const ROJO=[200,40,40], AZUL=[40,60,190], NEGRO=[20,20,22],
      BLANCO=[235,235,230], VERDE=[40,160,70], GRIS=[128,128,128];

console.log('\n  descriptor de', LARGO, 'numeros (12 tonos + 4 grises, x2 bandas)\n');

// 1. La misma ropa, dos tomas con ruido -> muy parecido
const a=d(ROJO,AZUL,0), b=d(ROJO,AZUL,18);
ok(parecido(a,b)>0.8, `misma ropa (con ruido): ${parecido(a,b).toFixed(3)}  (espera >0.8)`);

// 2. Ropa distinta -> poco parecido
const c=d(VERDE,NEGRO);
ok(parecido(a,c)<0.4, `rojo/azul vs verde/negro: ${parecido(a,c).toFixed(3)}  (espera <0.4)`);

// 3. Negro vs blanco: ambos acromaticos, deben distinguirse igual
const n=d(NEGRO,NEGRO), bl=d(BLANCO,BLANCO);
ok(parecido(n,bl)<0.3, `todo negro vs todo blanco: ${parecido(n,bl).toFixed(3)}  (espera <0.3)`);

// 4. Gris medio vs negro: mas dificil, pero deben separarse
const g=d(GRIS,GRIS);
ok(parecido(n,g)<0.5, `negro vs gris medio: ${parecido(n,g).toFixed(3)}  (espera <0.5)`);

// 5. Mismo torso, piernas distintas -> parecido intermedio (no confundir)
const e=d(ROJO,NEGRO);
const v=parecido(a,e);
ok(v>0.35 && v<0.75, `mismo torso, otras piernas: ${v.toFixed(3)}  (espera 0.35-0.75)`);

// 6. Cajas muy chicas -> null, no ruido
ok(describir(persona(ROJO,AZUL),W,H,{x:0,y:0,w:8,h:10})===null, 'caja de 8x10 px -> null');

// 7. Umbral por defecto (0.55): separa bien los dos casos
console.log('');
console.log(`  con umbral 0.55: misma ropa ${parecido(a,b)>0.55?'SE RECONOCE':'falla'} · `+
            `ropa distinta ${parecido(a,c)<0.55?'NO se confunde':'FALLA'}`);

console.log(fallos?`\n  ${fallos} FALLOS\n`:'\n  Todo correcto\n');
process.exit(fallos?1:0);
