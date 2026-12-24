// MASSIVE CAMARAS · visitantes: personas sin nombre que el sistema reconoce
//
// La mayoría de la gente que pasa por delante de una cámara no está registrada
// ni lo va a estar. Aun así es útil saber que «es la misma persona de hace un
// rato» o «este ya vino tres veces esta semana». Para eso, a cada cara nueva se
// le da un identificador propio —Visitante 1, Visitante 2…— y se guarda su
// huella. Si vuelve, se la reconoce por ese número.
//
// Si alguien quiere, puede GUARDAR el rostro de un visitante con un nombre: sus
// huellas pasan al registro de personas y desde entonces se le reconoce por su
// nombre (ver la ruta POST /api/v1/visitantes/:id/guardar).
//
// PRIVACIDAD. Esto guarda la huella de gente que no ha dado su nombre ni su
// permiso, así que se recorta lo que se puede:
//  - solo números (la huella), nunca la imagen;
//  - pocas huellas por visitante (las justas para reconocerlo);
//  - se olvida sola a quien no vuelve en `dias` (14 por defecto);
//  - se queda en el aparato, como el resto de datos de caras.
// Que haga falta avisar en el local de que hay reconocimiento facial es una
// cuestión legal (Ley 29733) que este código no resuelve.

import fs from 'node:fs';
import path from 'node:path';
import { parecidoRopa, diaLocal } from './ropa.mjs';

const coseno = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

export class Visitantes {
  /**
   * @param {string} archivo  JSON donde persistir
   * @param {object} op
   * @param {number} op.dias      se olvida a quien no vuelve en estos días (def. 14)
   * @param {number} op.maximo    visitantes que se conservan como mucho (def. 500)
   * @param {number} op.tomasMax  huellas por visitante (def. 12: de frente, de lado, con más y menos luz)
   */
  static REBAJA_MAX = 0.06;
  // Desde aquí dos ropas se consideran «la misma» (0-1, Bhattacharyya).
  /** Cara en zona de duda: se sugiere solo con su mejor candidato. */
  static CARA_DUDA = 0.55;
  static ROPA_MISMA = 0.88;
  /**
   * Lo mínimo que debe parecerse una cara NÍTIDA para aceptar lo que dice la
   * ropa. Medido con la C230 (22 al 24-dic-2026): dos personas distintas llegaron
   * a 0,43. Con 0,05, que es lo que había, una cara de 0,12 recibió el ID de otra.
   */
  static CARA_CON_ROPA = 0.45;

  constructor(archivo, { dias = 14, maximo = 500, tomasMax = 12, segVisita = 300, umbralRepetido = 0.45 } = {}) {
    // Una «visita» nueva solo si pasó este rato desde la última vez que se le vio.
    // Sin esto, cada vez que el rastreador perdía a la persona un instante (al
    // agacharse, contra un fondo oscuro) sumaba una visita: medido, 23 en un rato.
    this.segVisita = segVisita;
    // Desde aquí se avisa en el panel «¿repetido?» (pares que conviene revisar).
    this.umbralRepetido = umbralRepetido;
    this.archivo = archivo;
    this.dias = dias;
    this.maximo = maximo;
    this.tomasMax = tomasMax;
    this.items = new Map();
    this.siguiente = 1;
    try {
      const d = JSON.parse(fs.readFileSync(archivo, 'utf8'));
      this.siguiente = d.siguiente || 1;
      for (const v of d.visitantes || []) this.items.set(v.id, { ...v, huellas: v.huellas.map(h => Float32Array.from(h)) });
    } catch { /* no existe todavía */ }
    this._podar();
  }

  _guardar() {
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
    const tmp = this.archivo + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({
      version: 1, siguiente: this.siguiente,
      visitantes: [...this.items.values()].map(v => ({ ...v, huellas: v.huellas.map(h => Array.from(h)) })),
    }));
    fs.renameSync(tmp, this.archivo);
  }

  _podar() {
    const limite = Date.now() - this.dias * 86400000;
    for (const [id, v] of this.items) if (Date.parse(v.ultima) < limite) this.items.delete(id);
    if (this.items.size > this.maximo) {
      // Sobran: se van los que hace más que no vienen.
      const orden = [...this.items.values()].sort((a, b) => Date.parse(a.ultima) - Date.parse(b.ultima));
      for (const v of orden.slice(0, this.items.size - this.maximo)) this.items.delete(v.id);
    }
  }

  /**
   * Umbral para un visitante concreto. Si una persona confirmó en el panel que
   * dos caras eran suyas, ya se sabe hasta dónde se le parece «él mismo» con
   * esta cámara: se le reconoce con un poco menos de parecido (nunca más de
   * REBAJA_MAX por debajo del general, para no confundirlo con otros).
   */
  umbralDe(v, umbral) {
    if (v.minConfirmado == null) return umbral;
    return Math.max(umbral - Visitantes.REBAJA_MAX, Math.min(umbral, v.minConfirmado - 0.02));
  }

  /** El visitante más parecido si supera SU umbral, o null. */
  buscar(huella, umbral, excluir = null) {
    let mejor = null;
    const ex = excluir ? this.items.get(excluir) : null;
    const no = excluir ? new Set([excluir, ...(ex?.distintos || []), ...(ex?.juntos || [])]) : null;
    for (const v of this.items.values()) {
      if (no?.has(v.id)) continue;
      let s = -1;
      for (const h of v.huellas) s = Math.max(s, coseno(huella, h));
      if (s < this.umbralDe(v, umbral)) continue;
      if (!mejor || s > mejor.similitud) mejor = { visitante: v, similitud: s };
    }
    if (!mejor) return null;
    mejor.similitud = +mejor.similitud.toFixed(4);
    return mejor;
  }

  /** Lo más que se parece `huella` a alguna toma del visitante `id`. */
  similitudCon(id, huella) {
    const v = this.items.get(id);
    let s = -1;
    for (const h of v?.huellas || []) s = Math.max(s, coseno(huella, h));
    return s;
  }

  /** Tomas que guarda: más para quien se confirmó (se le conoce de más ángulos). */
  _tope(v) { return v.minConfirmado != null ? this.tomasMax * 2 : this.tomasMax; }

  /** Si sobran tomas, se quita la más redundante (la que más se parece a otra). */
  _recortar(v) {
    while (v.huellas.length > this._tope(v)) {
      let peor = 0, max = -2;
      for (let i = 0; i < v.huellas.length; i++)
        for (let j = 0; j < v.huellas.length; j++)
          if (i !== j) { const s = coseno(v.huellas[i], v.huellas[j]); if (s > max) { max = s; peor = i; } }
      v.huellas.splice(peor, 1);
    }
  }

  /** Una cara que no se parece a nadie: visitante nuevo. */
  nuevo(huella, meta = {}) {
    const n = this.siguiente++;
    const ahora = meta.ts || new Date().toISOString();
    const v = {
      id: `v${n}`, numero: n, alias: `Visitante ${n}`,
      huellas: [Float32Array.from(huella)],
      primera: ahora, ultima: ahora, veces: 1,
      camara: meta.camara ?? null, captura: meta.captura ?? null,
      cara: meta.cara ?? null, caraTam: meta.caraTam ?? 0, clip: meta.clip ?? null,
    };
    this._anotarRopa(v, meta);
    this.items.set(v.id, v);
    this._podar();
    this._guardar();
    return publico(v);
  }

  /**
   * La ropa de hoy (y la foto de cuerpo entero). Solo se guarda la de hoy y
   * ayer: entre días la ropa cambia y no sirve para reconocer a nadie.
   */
  _anotarRopa(v, meta) {
    const dia = diaLocal(meta.ts ? Date.parse(meta.ts) : Date.now());
    const ayer = diaLocal(Date.now() - 86400000);
    if (meta.ropa) v.ropa = [...(v.ropa || []).filter(r => r.dia >= ayer), { dia, ...meta.ropa }].slice(-6);
    if (meta.cuerpo) { v.cuerpo = meta.cuerpo; v.cuerpoDia = dia; }
  }

  /** Lo que más se parece `ropa` a la ropa que llevaba el visitante ese día (null si no hay). */
  ropaDelDia(v, ropa, dia) {
    let m = null;
    for (const r of v.ropa || []) if (r.dia === dia) { const p = parecidoRopa(r, ropa); if (p != null && (m == null || p > m)) m = p; }
    return m;
  }

  /** Lo que más se parece la ropa de dos visitantes un mismo día (null si nunca coincidieron). */
  ropaEntre(a, b) {
    let m = null;
    for (const r of a.ropa || []) { const p = this.ropaDelDia(b, r, r.dia); if (p != null && (m == null || p > m)) m = p; }
    return m;
  }

  /**
   * Desempate por la ropa: la cara se parece algo (≥ umbralCara, por debajo
   * del umbral normal) a alguien visto HOY con la misma ropa (≥ minRopa).
   */
  buscarPorRopa(huella, umbralCara, ropa, dia, minRopa) {
    if (!ropa) return null;
    let mejor = null;
    for (const v of this.items.values()) {
      const pr = this.ropaDelDia(v, ropa, dia);
      if (pr == null || pr < minRopa) continue;
      let s = -1;
      for (const h of v.huellas) s = Math.max(s, coseno(huella, h));
      if (s < umbralCara) continue;
      if (!mejor || s > mejor.similitud) mejor = { visitante: v, similitud: +s.toFixed(4), ropa: pr };
    }
    return mejor;
  }

  /** El mismo visitante vuelve a aparecer. */
  visto(id, huella, similitud, meta = {}) {
    const v = this.items.get(id);
    if (!v) return null;
    const ahora = meta.ts || new Date().toISOString();
    if (Date.parse(ahora) - Date.parse(v.ultima) > this.segVisita * 1000) v.veces++;
    v.ultima = ahora;
    if (meta.camara) v.camara = meta.camara;
    // La cara más grande vista es la que mejor se reconoce a simple vista.
    // Una coincidencia dudosa cuenta la visita pero NO se aprende: si fuera
    // otra persona, su cara y su huella contaminarían la ficha y atraerían
    // más errores. Tampoco cambia la foto ni el clip de la ficha: pasó con el
    // Visitante 41, que acabó enseñando la escena de una cara borrosa
    // emparejada con él (la foto de esa visita sigue en el historial).
    if (meta.aprender === false) { this._guardar(); return publico(v); }
    if (meta.captura) v.captura = meta.captura;
    if (meta.clip) v.clip = meta.clip;
    this._anotarRopa(v, meta);
    if (meta.cara && (meta.caraTam ?? 0) >= (v.caraTam ?? 0) * 0.9) { v.cara = meta.cara; v.caraTam = meta.caraTam ?? 0; }
    // Se guarda la huella nueva solo si aporta: si es casi igual a una que ya
    // tiene (otra toma de frente con la misma luz) no ayuda a reconocerlo
    // mejor y solo ocupa. Una de otro ángulo o con otra luz, sí.
    if (similitud < 0.8) {
      v.huellas.push(Float32Array.from(huella));
      this._recortar(v);
    }
    this._guardar();
    return publico(v);
  }

  /**
   * La persona sigue en cámara y se le ve mejor la cara: se suma la huella (si
   * aporta) y se cambia el recorte por el más grande. NO cuenta como otra visita.
   */
  mejorar(id, huella, similitud, meta = {}) {
    const v = this.items.get(id);
    if (!v) return null;
    if (similitud < 0.8) {
      v.huellas.push(Float32Array.from(huella));
      this._recortar(v);
    }
    if (meta.cara && (meta.caraTam ?? 0) > (v.caraTam ?? 0)) { v.cara = meta.cara; v.caraTam = meta.caraTam; }
    if (meta.clip) v.clip = meta.clip;
    v.ultima = meta.ts || new Date().toISOString();
    this._guardar();
    return publico(v);
  }

  /**
   * Una nota informal sobre un visitante: «huésped de la 204», «repartidor».
   * NO es un nombre ni un registro: en un hotel no se identifica formalmente a
   * nadie, solo se cuenta. Vacía, la quita.
   */
  etiquetar(id, texto) {
    const v = this.items.get(id);
    if (!v) return null;
    const t = String(texto ?? '').trim().slice(0, 40);
    v.etiqueta = t || null;
    this._guardar();
    return publico(v);
  }

  /** Cómo se le muestra: su etiqueta si la tiene, si no su número. */
  static rotulo(v) { return v.etiqueta ? `${v.alias} · ${v.etiqueta}` : v.alias; }

  /**
   * El conteo que de verdad le importa a un hotel: cuántas personas distintas
   * se han visto desde `desde`, y de ellas cuántas eran nuevas y cuántas ya
   * habían venido antes.
   */
  resumen(desde) {
    const t = Date.parse(desde);
    let unicos = 0, nuevos = 0;
    for (const v of this.items.values()) {
      if (Date.parse(v.ultima) < t) continue;
      unicos++;
      if (Date.parse(v.primera) >= t) nuevos++;
    }
    return { desde, unicos, nuevos, vuelven: unicos - nuevos };
  }

  /**
   * `origen` era en realidad `destino` (lo dice alguien desde el panel): sus
   * tomas pasan a `destino`, que así aprende a reconocer esa cara también en
   * esas condiciones, y `origen` desaparece.
   */
  unir(origenId, destinoId) {
    const o = this.items.get(origenId), d = this.items.get(destinoId);
    if (!o || !d || o === d) return null;
    // Lo que una persona acaba de confirmar: estas caras, aunque se parecían
    // solo «tanto», son la misma. Se guarda el parecido más bajo confirmado
    // para reconocerla a ese nivel la próxima vez (ver umbralDe).
    let m = -1;
    for (const a of o.huellas) for (const b of d.huellas) m = Math.max(m, coseno(a, b));
    const prev = [d.minConfirmado, o.minConfirmado, m].filter(x => x != null && x > -1);
    d.minConfirmado = +Math.min(...prev).toFixed(4);
    d.confirmaciones = (d.confirmaciones || 0) + (o.confirmaciones || 0) + 1;
    d.huellas.push(...o.huellas);
    this._recortar(d);
    if (Date.parse(o.primera) < Date.parse(d.primera)) d.primera = o.primera;
    if (Date.parse(o.ultima) > Date.parse(d.ultima)) {
      d.ultima = o.ultima; d.captura = o.captura ?? d.captura; d.clip = o.clip ?? d.clip; d.camara = o.camara ?? d.camara;
    }
    if (!d.cara || (o.caraTam ?? 0) > (d.caraTam ?? 0) * 1.3) { d.cara = o.cara ?? d.cara; d.caraTam = o.caraTam ?? d.caraTam; }
    if (!d.etiqueta && o.etiqueta) d.etiqueta = o.etiqueta;
    if (o.ropa) d.ropa = [...(d.ropa || []), ...o.ropa].slice(-8);
    if (o.cuerpo && (!d.cuerpo || Date.parse(o.ultima) > Date.parse(d.ultima))) { d.cuerpo = o.cuerpo; d.cuerpoDia = o.cuerpoDia; }
    if (o.juntos) d.juntos = [...new Set([...(d.juntos || []), ...o.juntos])].filter(x => x !== d.id).slice(-60);
    for (const w of this.items.values())
      if (w.juntos?.includes(origenId)) w.juntos = [...new Set(w.juntos.map(x => x === origenId ? d.id : x))].filter(x => x !== w.id);
    if (o.distintos) d.distintos = [...new Set([...(d.distintos || []), ...o.distintos])].filter(x => x !== d.id);
    this.items.delete(origenId);
    this._guardar();
    return publico(d);
  }

  /**
   * Parecido entre dos visitantes: la media de las 3 mejores coincidencias
   * entre sus tomas (una sola toma buena por casualidad no basta).
   */
  parecido(a, b) {
    const ss = [];
    for (const h of a.huellas) for (const k of b.huellas) ss.push(coseno(h, k));
    ss.sort((x, y) => y - x);
    const top = ss.slice(0, 3);
    return top.length ? top.reduce((x, y) => x + y, 0) / top.length : -1;
  }

  /**
   * Los visitantes que más se parecen a `id`, para que una persona confirme
   * si es el mismo. Se omiten los que ya se marcaron como «no es el mismo».
   */
  parecidos(id, n = 5, minimo = 0.2) {
    const v = this.items.get(id);
    if (!v) return null;
    const no = new Set(v.distintos || []);
    return [...this.items.values()]
      .filter(w => w !== v && !no.has(w.id) && !this.separados(v, w))
      .map(w => ({ ...publico(w), similitud: +this.parecido(v, w).toFixed(3), ropa: this.ropaEntre(v, w) }))
      .filter(w => w.similitud >= minimo)
      .sort((x, y) => y.similitud - x.similitud).slice(0, n);
  }

  /**
   * Vistos a la vez en la misma imagen: prueba de que son personas distintas.
   * Nunca se unen solos ni se sugieren como repetidos. Devuelve si cambió algo.
   */
  juntos(ids) {
    let cambio = false;
    for (const a of ids) for (const b of ids) {
      if (a === b) continue;
      const x = this.items.get(a);
      if (!x || (x.juntos || []).includes(b)) continue;
      x.juntos = [...(x.juntos || []), b].slice(-60);
      cambio = true;
    }
    if (cambio) this._guardar();
    return cambio;
  }

  /** ¿Hay algo que pruebe que `a` y `b` son personas distintas? */
  separados(a, b) {
    return (a.distintos || []).includes(b.id) || (b.distintos || []).includes(a.id) ||
           (a.juntos || []).includes(b.id) || (b.juntos || []).includes(a.id);
  }

  /**
   * La misma persona que el rastreador acaba de perder: en vez de dar de alta
   * un visitante nuevo, se reconoce al que se fue hace un momento. Pasaba con
   * caras de perfil o borrosas (117/118, 120/121): la cara sola no se parecía
   * a la anterior, pero era la misma persona, con la misma ropa, en el mismo
   * sitio, segundos después.
   *
   * @param {{id:string}[]} recientes  candidatos que ya cumplen tiempo y sitio
   *        (los filtra el servicio, que sabe dónde y cuándo se vio a cada uno)
   * @param {object} ropa       descriptor de la ropa de ahora
   * @param {string} dia
   * @param {Float32Array} huella  la cara de ahora
   * @param {boolean} caraBuena    la toma de ahora es buena
   */
  reaparecido(recientes, ropa, dia, huella, caraBuena, minRopa = Visitantes.ROPA_MISMA) {
    if (!ropa) return null;
    let mejor = null;
    for (const { id } of recientes) {
      const v = this.items.get(id);
      if (!v) continue;
      const pr = this.ropaDelDia(v, ropa, dia);
      if (pr == null || pr < minRopa) continue;
      let s = -1;
      for (const h of v.huellas) s = Math.max(s, coseno(huella, h));
      // Con la cara nítida manda la cara: es otra persona vestida igual
      // (uniformes, hermanos).
      if (caraBuena && s < Visitantes.CARA_CON_ROPA) continue;
      if (!mejor || pr > mejor.ropa) mejor = { visitante: v, similitud: +s.toFixed(4), ropa: +pr.toFixed(3) };
    }
    return mejor;
  }

  /**
   * La pista que ya era el visitante `id` y nunca se perdió: ¿lo sigue siendo?
   * El rastreador puede cambiar de persona cuando dos se cruzan, así que una
   * cara nítida de otro lo desmiente.
   */
  mismaPista(id, huella, caraBuena) {
    const v = this.items.get(id);
    if (!v) return null;
    const s = this.similitudCon(id, huella);
    return caraBuena && s < Visitantes.CARA_CON_ROPA ? null : { visitante: v, similitud: +s.toFixed(4) };
  }

  /**
   * Se le puso el ID por la ropa y ahora se le ve bien la cara: 'confirma' (es él,
   * ya se puede aprender), 'suelta' (es otro) o 'espera' (ni una cosa ni la otra:
   * conserva el ID, pero su cara no se aprende).
   */
  trasRopa(id, huella, umbralAprender) {
    const s = this.similitudCon(id, huella);
    return s >= umbralAprender ? 'confirma' : s < Visitantes.CARA_CON_ROPA ? 'suelta' : 'espera';
  }

  /** Confirmado por una persona: `a` y `b` NO son el mismo; no volver a sugerirlo. */
  distinto(a, b) {
    const x = this.items.get(a), y = this.items.get(b);
    if (!x || !y || x === y) return false;
    x.distintos = [...new Set([...(x.distintos || []), b])];
    y.distintos = [...new Set([...(y.distintos || []), a])];
    this._guardar();
    return true;
  }

  obtener(id) { return this.items.get(id) || null; }

  /** Fotos (cara y cuerpo) que alguna ficha sigue enseñando: no se podan por número. */
  archivos() {
    const s = new Set();
    for (const v of this.items.values()) { if (v.cara) s.add(v.cara); if (v.cuerpo) s.add(v.cuerpo); }
    return s;
  }

  olvidar(id) {
    const ok = this.items.delete(id);
    if (ok) this._guardar();
    return ok;
  }

  /** Lo más reciente primero, sin huellas. */
  listar(n = 50) {
    return [...this.items.values()]
      .sort((a, b) => Date.parse(b.ultima) - Date.parse(a.ultima))
      .slice(0, n).map(v => {
        // Posible repetido: cara bastante parecida, o algo parecida y con la
        // misma ropa el mismo día.
        const p = (this.parecidos(v.id, 4, 0.3) || []).find((w, i) =>
          w.similitud >= this.umbralRepetido ||
          // Su MEJOR parecido, aunque no llegue: en esta cámara la misma persona
          // puede quedar en 0.55-0.65 (118/173: 0.59). Se pregunta, no se une.
          (i === 0 && w.similitud >= Visitantes.CARA_DUDA) || (w.ropa != null && w.ropa >= Visitantes.ROPA_MISMA && w.similitud >= 0.45))
          || this._mismaRopaCerca(v);
        return { ...publico(v), repetido: p ? { id: p.id, alias: p.alias, numero: p.numero, similitud: p.similitud, ropa: p.ropa } : null };
      });
  }

  /**
   * Duda para el panel: la misma ropa el mismo día y vistos con menos de
   * 10 min de diferencia, aunque la cara no ayude (perfil, borrosa). No se
   * une sola: se pregunta en «Confirmar coincidencias».
   */
  _mismaRopaCerca(v, minutos = 10) {
    if (!v.ropa?.length) return null;
    let m = null;
    for (const w of this.items.values()) {
      if (w === v || this.separados(v, w) || !w.ropa?.length) continue;
      const dt = Math.min(Math.abs(Date.parse(v.primera) - Date.parse(w.ultima)),
                          Math.abs(Date.parse(w.primera) - Date.parse(v.ultima)));
      if (dt > minutos * 60000) continue;
      const r = this.ropaEntre(v, w);
      // Misma ropa clara, o ropa parecida (el recorte arrastra a quien está al
      // lado) con algo de cara: 160/164, 1 min, ropa 0.81 y cara 0.48.
      if (r == null || (r < Visitantes.ROPA_MISMA && !(r >= 0.75 && this.parecido(v, w) >= 0.4))) continue;
      if (!m || r > m.ropa) m = { id: w.id, alias: w.alias, numero: w.numero, similitud: +this.parecido(v, w).toFixed(3), ropa: r };
    }
    return m;
  }

  get tamano() { return this.items.size; }
}

/** Todo menos las huellas. */
export function publico(v) {
  const { huellas, ropa, distintos, ...resto } = v;
  return { ...resto, tomas: huellas.length, ropaHoy: (ropa || []).some(r => r.dia === diaLocal()) };
}
