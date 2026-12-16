// lib/quoteDelete.js — eliminación integral desde el navegador: textos, llamada a quote_delete() y reintento de limpieza.
// La elegibilidad la decide la base (quote_delete); aquí solo se explica.

export const DELETE_REASON_MAX = 300

export const DELETE_ERRORS = {
  accepted: 'Esta cotización está aceptada. Cancela primero la contratación y después podrás eliminarla.',
  service_done: 'No se puede eliminar: tiene un servicio realizado.',
  changed: 'La cotización cambió mientras tanto (otra edición o renovación). Se actualizó la lista: revísala antes de eliminar.',
  reason_required: 'Escribe el motivo: es obligatorio en una cotización cancelada.',
  reason_too_long: `El motivo admite hasta ${DELETE_REASON_MAX} caracteres.`,
  not_found: 'La cotización ya no existe. Se actualizó la lista.',
  is_receipt: 'Un recibo no se elimina.',
  unknown_state: 'El estado de esta cotización no permite eliminarla.',
}

export const CLEANUP_ERRORS = {
  google_error: 'Google Calendar no confirmó el borrado del evento',
  google_sin_conexion: 'hay que volver a conectar Google Calendar en Ajustes',
  sin_propietario: 'no se sabe en qué calendario está el evento; bórralo en Google Calendar',
  storage_error: 'no se pudo borrar un archivo',
  storage_no_borrado: 'un archivo sigue guardado',
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// Qué explica el modal. services = filas { status, google_event_id } de la cotización.
export function deleteModalCopy(rec, { services = [], receipts = [] } = {}) {
  const cancelled = rec.lifecycle_status === 'cancelado'
  const events = services.filter((s) => s.google_event_id).length
  const disappears = [
    cancelled
      ? `Sale de Mis cotizaciones y de Inicio${receipts.length ? `, junto con su recibo (${receipts.map((r) => r.folio).join(', ')})` : ''} y sus servicios.`
      : `Sale de Mis cotizaciones y de Inicio${services.length ? ', junto con sus servicios' : ''}.`,
    'Su enlace para consultarla o aceptarla deja de funcionar. Ya no se podrá editar, renovar ni aceptar.',
  ]
  const keeps = [
    'En Clientes queda un registro informativo: folio, importes, fechas, quién la eliminó y por qué.',
    cancelled
      ? 'Se conservan el recibo, la evidencia de aceptación, sus documentos y la bitácora.'
      : 'Se conserva la bitácora. Los PDF que ya enviaste o descargaste siguen en poder de quien los tenga.',
  ]
  const cleanup = [
    cancelled ? 'No se borra ningún archivo.' : 'Se solicitará borrar los PDF guardados de esta cotización.',
    events ? `Se solicitará retirar ${plural(events, 'evento', 'eventos')} de Google Calendar.` : 'No tiene eventos de Google Calendar que retirar.',
    'Si algo no se puede borrar, quedará como «Limpieza pendiente» para reintentarlo.',
  ]
  return { cancelled, events, reasonRequired: cancelled, disappears, keeps, cleanup, blocked: services.some((s) => s.status === 'realizado') ? DELETE_ERRORS.service_done : '' }
}

// → { ok:true, pending } · { ok:false, code, message } · { ok:false, unknown:true, message } (no se sabe si se aplicó: reintentar con el MISMO requestId es seguro)
export async function requestQuoteDelete(client, { quoteId, requestId, revision = null, reason = '' }) {
  let res
  try {
    res = await client.rpc('quote_delete', { p_quote_id: quoteId, p_request_id: requestId, p_expected_revision: revision, p_reason: reason || null })
  } catch (e) {
    res = { data: null, error: { message: String((e && e.message) || e) } }
  }
  if (!res.error && res.data && typeof res.data === 'object') {
    const d = res.data
    if (d.ok) return { ok: true, pending: Number(d.pending) || 0, already: !!d.already, replay: !!d.replay }
    return { ok: false, code: d.code, message: DELETE_ERRORS[d.code] || 'No se pudo eliminar la cotización.' }
  }
  // Respuesta perdida o error: se pregunta a la base si quedó eliminada antes de afirmar nada.
  try {
    const info = await client.rpc('quote_deleted_info', { p_ids: [quoteId] })
    if (!info.error && Array.isArray(info.data)) {
      if (info.data.length) return { ok: true, pending: null, already: true, replay: false }
      return { ok: false, code: 'failed', message: 'No se eliminó la cotización. Inténtalo de nuevo.' }
    }
  } catch { /* sin conexión */ }
  return { ok: false, unknown: true, message: 'No se pudo confirmar si se eliminó. Pulsa «Eliminar cotización» otra vez: no se duplicará nada.' }
}

// Pide al servidor procesar la cola de esa cotización. → { ok, remaining } (ok:false = no se pudo saber)
export async function requestCleanup({ fetchImpl, accessToken, quoteId }) {
  try {
    const res = await fetchImpl('/api/quotes/cleanup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ quoteId }),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json || typeof json.remaining !== 'number') return { ok: false }
    return { ok: true, remaining: json.remaining }
  } catch {
    return { ok: false }
  }
}

export function deletedNotice(folio, { pending, cleanup }) {
  if (pending === 0) return { tone: 'ok', text: `${folio} se eliminó.` }
  if (cleanup && cleanup.ok && cleanup.remaining === 0) return { tone: 'ok', text: `${folio} se eliminó y la limpieza terminó.` }
  return { tone: 'warn', text: `${folio} se eliminó, pero la limpieza NO está completa. Revísala en «Limpieza pendiente».` }
}

export function cleanupSummary(item) {
  const parts = []
  if (item.files) parts.push(plural(item.files, 'archivo', 'archivos'))
  if (item.events) parts.push(plural(item.events, 'evento de Calendar', 'eventos de Calendar'))
  const why = (item.errors || []).map((c) => CLEANUP_ERRORS[c] || 'no se pudo completar')
  return { what: parts.join(' y ') || 'tareas', why: why.join('; ') }
}
