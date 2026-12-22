// Puente entre el aparato del hotel y Supabase.
//
// Usa la API REST directamente en vez del SDK: una dependencia menos y,
// para un aparato que debe sobrevivir semanas sin que nadie lo toque,
// el sondeo simple aguanta mejor los cortes de red que un WebSocket.
//
// La SERVICE KEY salta RLS, así que vive SOLO aquí, en el aparato.
// Nunca debe llegar al navegador.

const cola = [];              // eventos pendientes si se cae internet
let enviando = false;

export class Nube {
  /**
   * @param {object} op
   * @param {string} op.url         https://xxxx.supabase.co
   * @param {string} op.serviceKey  service_role key
   * @param {string} op.hotelId     uuid del hotel
   */
  constructor(op) {
    this.url = (op.url || '').replace(/\/$/, '');
    this.key = op.serviceKey;
    this.hotelId = op.hotelId;
    this.activa = !!(this.url && this.key && this.hotelId);
    this.ultimoError = null;
  }

  get cabeceras() {
    return {
      apikey: this.key,
      Authorization: 'Bearer ' + this.key,
      'Content-Type': 'application/json',
    };
  }

  /** Esta cámara de ESTE hotel: otro hotel puede tener una con el mismo id. */
  _camara(id) {
    return `camaras?id=eq.${encodeURIComponent(id)}&hotel_id=eq.${encodeURIComponent(this.hotelId)}`;
  }

  async _peticion(ruta, op = {}) {
    const r = await fetch(this.url + '/rest/v1/' + ruta, {
      ...op,
      headers: { ...this.cabeceras, ...(op.headers || {}) },
    });
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 160)}`);
    return r.status === 204 ? null : r.json().catch(() => null);
  }

  // ------------------------------------------------------------- latido
  /** Refresca el estado de la cámara. El dashboard lo ve por Realtime. */
  async latido(camaraId, est) {
    if (!this.activa) return;
    try {
      await this._peticion(this._camara(camaraId), {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          estado: est.estado,
          ultimo_latido: new Date().toISOString(),
          fps: est.fps, ms_inferencia: est.ms,
          personas: est.personas, pistas: est.pistas,
          entradas: est.entradas, salidas: est.salidas,
        }),
      });
      this.ultimoError = null;
    } catch (e) { this.ultimoError = e.message; }
  }

  // ------------------------------------------------------------- eventos
  /**
   * Encola y envía. Si no hay red, el evento queda en cola y se reintenta:
   * en vigilancia, perder un cruce es perder un dato que no se recupera.
   */
  evento(ev) {
    if (!this.activa) return;
    cola.push({
      hotel_id: this.hotelId,
      camara_id: ev.camara,
      tipo: ev.tipo,
      sentido: ev.sentido ?? null,
      pista: ev.pista ?? null,
      confianza: ev.confianza ?? null,
      aforo: ev.aforo ?? null,
      // Identidad: solo viaja el id, el nombre y el parecido. La huella
      // biométrica NO sale del aparato — en la nube no hay con qué
      // reconstruir una cara, y esa es la diferencia que hace defendible
      // el sistema frente a la Ley 29733.
      persona: ev.persona ?? null,
      persona_nombre: ev.personaNombre ?? null,
      similitud: ev.similitud ?? null,
      ts: ev.ts || new Date().toISOString(),
      datos: ev.datos ?? null,
    });
    this._vaciar();
  }

  async _vaciar() {
    if (enviando || !cola.length) return;
    enviando = true;
    try {
      // En lote: una petición por ráfaga en vez de una por evento.
      const lote = cola.splice(0, 50);
      try {
        await this._peticion('eventos', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(lote),
        });
        this.ultimoError = null;
      } catch (e) {
        // Devolvemos el lote al frente de la cola y reintentamos luego.
        cola.unshift(...lote);
        this.ultimoError = e.message;
        if (cola.length > 2000) cola.splice(0, cola.length - 2000);  // tope de memoria
        setTimeout(() => this._vaciar(), 10000);
      }
    } finally { enviando = false; }
    if (cola.length) setTimeout(() => this._vaciar(), 500);
  }

  get pendientes() { return cola.length; }

  // ------------------------------------------- solicitudes de transmisión
  /**
   * Sondea si alguien pidió ver una cámara en vivo.
   * @param {function} alCambiar (camaraId, quiereVideo) => void
   */
  vigilarVideo(alCambiar, cadaMs = 3000) {
    if (!this.activa) return;
    const previo = new Map();

    const revisar = async () => {
      try {
        const filas = await this._peticion(
          `camaras?hotel_id=eq.${this.hotelId}&select=id,video_solicitado,video_hasta`);
        for (const f of filas || []) {
          // La solicitud caduca sola: si el dashboard se cierra sin avisar,
          // el video se apaga en vez de quedarse emitiendo para nadie.
          const vigente = f.video_solicitado &&
            (!f.video_hasta || new Date(f.video_hasta) > new Date());
          if (previo.get(f.id) !== vigente) {
            previo.set(f.id, vigente);
            alCambiar(f.id, vigente);
          }
        }
      } catch (e) { this.ultimoError = e.message; }
    };

    revisar();
    return setInterval(revisar, cadaMs);
  }

  /** El aparato informa de dónde se puede ver el stream. */
  async estadoVideo(camaraId, estado, url = null) {
    if (!this.activa) return;
    try {
      await this._peticion(this._camara(camaraId), {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ video_estado: estado, video_url: url }),
      });
    } catch (e) { this.ultimoError = e.message; }
  }

  /** Da de alta la cámara si aún no existe (primer arranque del aparato). */
  async registrar(camaraId, nombre, ubicacion = null) {
    if (!this.activa) return;
    try {
      await this._peticion('camaras', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify([{ id: camaraId, hotel_id: this.hotelId, nombre, ubicacion }]),
      });
    } catch (e) { this.ultimoError = e.message; }
  }

  /**
   * Quita la cámara de la nube cuando se da de baja en el aparato.
   *
   * Sus EVENTOS no se tocan: son el histórico de aforo del hotel y no dejan
   * de ser ciertos porque la cámara se haya quitado. Por eso la tabla de
   * eventos no tiene clave foránea a camaras — si la tuviera, dar de baja
   * una cámara borraría meses de conteos.
   */
  async borrarCamara(camaraId) {
    if (!this.activa) return;
    try {
      await this._peticion(
        this._camara(camaraId),
        { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    } catch (e) { this.ultimoError = e.message; }
  }
}
