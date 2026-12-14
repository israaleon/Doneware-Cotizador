// lib/quoteDrafts.js — N3-C.2 (ronda Donnie): borradores de cotización.
// Capa de datos y lógica del cliente. NO escribe en quotes/clients ni consume folio: todo pasa por las funciones quote_draft_* de la base
// (fase-n3c2-borradores-migracion.sql). Los borradores son privados por usuario y de guardado EXPLÍCITO (nunca hay autoguardado).
//
// Idempotencia y concurrencia (un upsert por sí solo no basta): cada guardado envía el id del borrador, la VERSIÓN esperada y un id de
// solicitud. El servidor serializa, detecta conflictos entre pestañas y reconoce reenvíos de una respuesta perdida (replay).
import { usesUsd } from './currency'

export const DRAFT_SCHEMA_VERSION = 1
// N3-C.3: un borrador que usa algo de USD se guarda como versión 2, para que una pestaña con la versión anterior no pueda abrirlo
// y publicar importes en dólares como pesos.
export const DRAFT_SCHEMA_VERSION_USD = 2
// Idioma: un borrador en inglés se guarda como versión 3, por la misma razón (una pestaña anterior no debe abrirlo y publicarlo como español).
export const DRAFT_SCHEMA_VERSION_LANG = 3
export const DRAFT_MAX_BYTES = 262144 // límite técnico de tamaño por borrador (256 KiB de JSON); lo exige también la base
export const DRAFT_PAGE_SIZE = 10

const newId = () => (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : fallbackUuid())
function fallbackUuid() {
  const b = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256)); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80
  const h = b.map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
export { newId as newDraftId }

export const byteSize = (obj) => new TextEncoder().encode(JSON.stringify(obj)).length

// ---------- Contenido del borrador ----------
// Todo el estado del formulario que da forma a la cotización: cliente, conceptos, precios, cantidades, tipo, condiciones y ORIGEN de la dirección de servicio.
// No se guarda estado de interfaz (filtros, paneles, desplegados) ni nada derivado.
export function buildPayload(f) {
  return {
    schema_version: f.draft && f.draft.docLang === 'en' ? DRAFT_SCHEMA_VERSION_LANG : (usesUsd(f.draft) ? DRAFT_SCHEMA_VERSION_USD : DRAFT_SCHEMA_VERSION),
    form: {
      draft: f.draft,
      clientMode: f.clientMode ?? 'nuevo',
      selectedClientId: f.selectedClientId ?? null,
      selectedAddressId: f.selectedAddressId ?? null,
      selectedContactId: f.selectedContactId ?? null,
      serviceAddress: {
        origin: f.serviceAddress?.origin ?? 'selected_client_address',
        otherAddressId: f.serviceAddress?.otherAddressId ?? null,
        manualAddress: f.serviceAddress?.manualAddress ?? '',
        pending: f.serviceAddress?.pending ?? null,
      },
    },
  }
}

// Valida y rehidrata un contenido guardado. Devuelve null si no es utilizable (versión desconocida o forma inválida): nunca se adivina.
export function readPayload(payload) {
  if (!payload || typeof payload !== 'object' || ![DRAFT_SCHEMA_VERSION, DRAFT_SCHEMA_VERSION_USD, DRAFT_SCHEMA_VERSION_LANG].includes(payload.schema_version)) return null
  const f = payload.form
  if (!f || typeof f !== 'object' || !f.draft || typeof f.draft !== 'object' || !f.draft.client || !Array.isArray(f.draft.items)) return null
  const sa = f.serviceAddress && typeof f.serviceAddress === 'object' ? f.serviceAddress : {}
  return {
    draft: f.draft,
    clientMode: f.clientMode === 'existente' ? 'existente' : 'nuevo',
    selectedClientId: f.selectedClientId || null,
    selectedAddressId: f.selectedAddressId || null,
    selectedContactId: f.selectedContactId || null,
    serviceAddress: {
      origin: ['selected_client_address', 'other_client_address', 'manual'].includes(sa.origin) ? sa.origin : 'selected_client_address',
      otherAddressId: sa.otherAddressId || null,
      manualAddress: typeof sa.manualAddress === 'string' ? sa.manualAddress : '',
      pending: sa.pending || null,
    },
  }
}

// ---------- Errores ----------
// Convierte lo que devuelve supabase-js en un código estable para la interfaz. «retryable»: reintentar el MISMO guardado es seguro (idempotente).
export function classifyError(error) {
  if (!error) return null
  const code = String(error.code || '')
  const msg = String(error.message || error)
  if (code === '28000' || /^PGRST30[123]$/.test(code) || /jwt|expired|not authenticated|sesión requerida/i.test(msg)) return { code: 'auth', message: 'Tu sesión caducó. Inicia sesión de nuevo y vuelve a intentarlo.', retryable: false }
  if (code === '54000') return { code: 'too_large', message: 'El borrador es demasiado grande para guardarse (límite 256 KiB).', retryable: false }
  if (code === '22023') return { code: 'invalid', message: 'El borrador contiene datos que no se pueden guardar.', retryable: false }
  if (code === 'PGRST202' || code === '42883' || code === '42P01') return { code: 'unavailable', message: 'Los borradores no están disponibles todavía en este entorno.', retryable: false }
  if (/fetch|network|timeout|aborted|failed to load|conexi/i.test(msg) || code === '') return { code: 'network', message: 'No se pudo conectar. Revisa tu conexión e inténtalo de nuevo.', retryable: true }
  return { code: 'server', message: 'No se pudo completar la operación. Inténtalo de nuevo.', retryable: true }
}

// ---------- Acceso a la base (funciones quote_draft_*) ----------
// api = { rpc(name, args) → Promise<{data, error}> }; por defecto, el cliente de Supabase. Se inyecta en las pruebas.
async function defaultRpc(name, args) {
  const { supabase } = await import('@/lib/supabaseClient')
  return supabase.rpc(name, args)
}
export function createDraftApi(rpc = defaultRpc) {
  const call = async (name, args) => {
    let res
    try { res = await rpc(name, args) } catch (e) { return { ok: false, ...classifyError(e) } }
    if (res.error) return { ok: false, ...classifyError(res.error) }
    const d = res.data
    if (!d || typeof d !== 'object') return { ok: false, code: 'server', message: 'Respuesta inesperada del servidor.', retryable: true }
    return d
  }
  return {
    saveDraft: ({ id, expectedVersion, requestId, payload, quoteType, clientName, sourceQuoteId, baseContentRevision }) => call('quote_draft_save', {
      p_id: id, p_expected_version: expectedVersion, p_request_id: requestId, p_payload: payload,
      p_quote_type: quoteType || null, p_client_name: clientName || null, p_source_quote_id: sourceQuoteId || null, p_base_content_revision: baseContentRevision || null,
    }),
    listDrafts: ({ page = 1, pageSize = DRAFT_PAGE_SIZE } = {}) => call('quote_draft_list', { p_limit: pageSize, p_offset: (Math.max(1, page) - 1) * pageSize }),
    getDraft: (id) => call('quote_draft_get', { p_id: id }),
    deleteDraft: (id, expectedVersion = null) => call('quote_draft_delete', { p_id: id, p_expected_version: expectedVersion }),
    deleteAllDrafts: () => call('quote_draft_delete_all', {}),
    reserveDraftQuote: (id, quoteId) => call('quote_draft_reserve_quote', { p_id: id, p_quote_id: quoteId }),
    markDraftPublished: (id, quoteId) => call('quote_draft_mark_published', { p_id: id, p_quote_id: quoteId }),
  }
}

// ---------- Guardado de UN borrador (id, versión y reintentos seguros) ----------
// El id se genera una sola vez (al primer guardado) y la versión es la que devolvió el servidor. Un guardado fallido por red se REINTENTA con el mismo
// id de solicitud y la misma versión esperada: si el servidor ya lo había aplicado, responde «replay» sin duplicar ni incrementar la versión.
// Si entre el fallo y el reintento la persona cambió el contenido, primero se resuelve el intento pendiente (para conocer su resultado) y después se envía el nuevo.
export function createDraftSaver(api, { id = null, version = 0 } = {}) {
  let curId = id, curVersion = version
  let pending = null // { key, args }
  const keyOf = (a) => JSON.stringify([a.id, a.expectedVersion, a.payload, a.quoteType, a.clientName])
  const apply = (res) => { curVersion = res.version; pending = null }

  async function send(args) {
    const res = await api.saveDraft(args)
    if (res.ok) { apply(res); return { ok: true, version: res.version, replay: !!res.replay, id: curId } }
    if (res.code === 'id_unavailable') { curId = null; curVersion = 0; pending = null } // el id ya pertenece a otra persona: se generará otro al reintentar
    else if (res.retryable === false || ['version_conflict', 'not_found', 'already_published', 'source_draft_exists'].includes(res.code)) pending = null
    return res
  }

  return {
    get id() { return curId },
    get version() { return curVersion },
    get hasPending() { return !!pending },
    // fields: { payload, quoteType, clientName, sourceQuoteId, baseContentRevision }
    async save(fields) {
      if (!curId) curId = newId()
      if (pending) {
        const stale = pending.args
        if (keyOf({ ...fields, id: curId, expectedVersion: curVersion }) !== pending.key) {
          const prev = await send(stale) // conocer el resultado del intento anterior antes de enviar el nuevo
          if (!prev.ok) return prev
        }
      }
      const args = { id: curId, expectedVersion: curVersion, requestId: pending && pending.key === keyOf({ ...fields, id: curId, expectedVersion: curVersion }) ? pending.args.requestId : newId(), ...fields }
      pending = { key: keyOf(args), args }
      return send(args)
    },
    // Conflicto de versión: «Reemplazar con esta versión» = guardar encima de la versión vigente (acción explícita de la persona).
    adoptVersion(v) { curVersion = v; pending = null },
    // El borrador ya no existe (se eliminó en otra pestaña): «Guardar como nuevo» vuelve a crearlo con versión 0.
    recreate() { curVersion = 0; pending = null },
    forget() { curId = null; curVersion = 0; pending = null },
  }
}

// ---------- Lápida local (defensa extra contra publicar dos veces) ----------
// Tras publicar, si el servidor no alcanza a marcar/eliminar el borrador, este registro del NAVEGADOR impide reanudarlo en este equipo. La fuente de verdad sigue siendo la base.
const TOMB = (id) => `dn_draft_published_${id}`
export function rememberPublished(id, quoteId, storage = globalThis.localStorage) { try { storage.setItem(TOMB(id), String(quoteId)) } catch { /* sin almacenamiento: solo se pierde esta defensa extra */ } }
export function wasPublishedHere(id, storage = globalThis.localStorage) { try { return storage.getItem(TOMB(id)) } catch { return null } }
export function forgetPublished(id, storage = globalThis.localStorage) { try { storage.removeItem(TOMB(id)) } catch { /* nada */ } }

// ---------- Tras publicar: cerrar el borrador sin poder crear otra cotización por accidente ----------
// Orden deliberado: (1) lápida LOCAL inmediata (no depende de la red), (2) marcar «publicado» en el servidor, (3) eliminar. Marcar y eliminar son INDEPENDIENTES: si marcar falla igual se
// intenta eliminar (basta con que una de las dos cierre el borrador). Si ninguna llega, la cotización YA está publicada (no se revierte) y el borrador queda bloqueado: en este navegador por la
// lápida y en cualquier otro por la cotización vinculada con revisión publicada (ver decideResume; el vínculo se exige ANTES de publicar en app/cotizar/page.js).
export async function finishDraftAfterPublish(api, draftId, quote, storage = globalThis.localStorage) {
  rememberPublished(draftId, quote.id, storage)
  const marked = await api.markDraftPublished(draftId, quote.id)
  const del = await api.deleteDraft(draftId)
  if (del.ok || del.code === 'not_found') { forgetPublished(draftId, storage); return { ok: true, markedPublished: !!marked.ok } }
  return {
    ok: false, markedPublished: !!marked.ok,
    warning: 'La cotización ' + (quote.folio || '') + ' se publicó, pero no se pudo ' + (marked.ok ? 'eliminar' : 'cerrar') + ' su borrador. No lo reanudes para publicar de nuevo: elimínalo desde Borradores.',
  }
}

// ---------- Crear la cotización de un borrador SIN poder duplicarla: reservar → localizar → crear ----------
// La identidad (uuid) de la cotización se RESERVA en el servidor (en el propio borrador) ANTES de insertar la fila de quotes con ESE id. Así, ante una respuesta perdida, una recarga, o un
// reintento desde otra sesión/navegador del mismo usuario, la cotización ya iniciada se LOCALIZA por su id y se reutiliza (y la clave primaria impide una segunda fila con él, incluso si dos
// sesiones intentan insertarla a la vez: la perdedora recibe «duplicado» y la reutiliza). No depende de la memoria de la pantalla ni de la lápida local.
//   fetchRow(id) → { row, error }     createRow(id|null) → { row, message, duplicate }   (createRow consume el folio e inserta; solo se llama si la fila NO existe)
// Resultado: { ok:true, row, quoteId, reused } o { ok:false, kind: reserve_failed | read_failed | already_published | create_failed, ... }. Sin borrador (draftId nulo) no hay reserva.
export async function ensureDraftQuoteRow({ api, draftId, reservedId = null, genId = newId, fetchRow, createRow }) {
  let quoteId = null
  if (draftId) {
    let wanted = reservedId || genId()
    let rs = await api.reserveDraftQuote(draftId, wanted)
    // 'id_unavailable' = el id ya es de una cotización existente o está reservado por otro borrador (con uuid aleatorio casi imposible): se prueba UNA vez con otro id; el servidor no explica por qué.
    if (!rs.ok && rs.code === 'id_unavailable') { wanted = genId(); rs = await api.reserveDraftQuote(draftId, wanted) }
    if (rs.ok) quoteId = rs.linked_quote_id || wanted
    else if (rs.code === 'already_linked') quoteId = rs.linked_quote_id // otra sesión ya reservó: se ADOPTA su id (convergen en una sola cotización)
    else if (rs.code === 'not_found') quoteId = null // el borrador ya no existe: no hay nada que reservar
    else return { ok: false, kind: 'reserve_failed', code: rs.code || 'error', message: rs.message || '' }
  }
  const found = async () => {
    const f = await fetchRow(quoteId)
    if (f.error) return { ok: false, kind: 'read_failed', quoteId, message: f.error.message || '' }
    if (!f.row) return null
    return f.row.content_revision ? { ok: false, kind: 'already_published', quoteId, row: f.row } : { ok: true, row: f.row, quoteId, reused: true }
  }
  if (quoteId) { const r = await found(); if (r) return r }
  const c = await createRow(quoteId)
  if (c.row) return { ok: true, row: c.row, quoteId, reused: false }
  if (quoteId && c.duplicate) { const r = await found(); if (r) return r; return { ok: false, kind: 'read_failed', quoteId, message: 'duplicado sin fila legible' } }
  return { ok: false, kind: 'create_failed', quoteId, message: c.message || '' }
}

// ---------- ¿Se puede reanudar este borrador? ----------
// Entradas: el borrador leído, la lápida local (id de cotización o null), el contenido ya validado (readPayload), y las filas relacionadas ya consultadas:
//   sourceRow: undefined = no es edición · null = la cotización de origen no existe · fila = existe; sourceEditable: si esa cotización aún se puede editar;
//   linkedRow: undefined/null = no hay cotización vinculada · fila = existe (con content_revision si ya está publicada).
// Salida: { kind } con ok | published | invalid | source_missing | source_locked. Solo 'ok' abre el formulario.
export function decideResume({ draft, localTomb = null, form = null, sourceRow, sourceEditable = true, linkedRow }) {
  if (draft.status === 'published' || localTomb) return { kind: 'published', quoteId: draft.published_quote_id || localTomb || null }
  if (!form) return { kind: 'invalid' }
  if (draft.source_quote_id) {
    if (sourceRow === null || sourceRow === undefined) return { kind: 'source_missing' }
    if (!sourceEditable) return { kind: 'source_locked' }
    const baseChanged = !!(draft.base_content_revision && String(sourceRow.content_revision || '') !== String(draft.base_content_revision))
    return { kind: 'ok', baseChanged, linked: null }
  }
  if (draft.linked_quote_id && linkedRow) {
    if (linkedRow.content_revision) return { kind: 'published', quoteId: linkedRow.id || draft.linked_quote_id, orphan: true } // se publicó pero el borrador no alcanzó a marcarse
    return { kind: 'ok', baseChanged: false, linked: linkedRow } // creada, sin publicar: el formulario reutiliza esa fila (no crea otra)
  }
  return { kind: 'ok', baseChanged: false, linked: null }
}
