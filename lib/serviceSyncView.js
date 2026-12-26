// lib/serviceSyncView.js
// N3-J — estado de SINCRONIZACIÓN con Google Calendar de un servicio, distinto del estado del servicio (lib/serviceStatus.js).
//
// Función PURA: sin React, sin red, sin credenciales. Solo interpreta columnas que YA existen en `services`
// (status, start_at, google_event_id, sync_status, sync_error) para que Agenda, detalle, Mis cotizaciones y «Ver resumen»
// muestren lo mismo. No cambia ninguna regla de negocio ni toca Calendar.
//
// Regla de seguridad heredada: `services.sync_error` es TEXTO TÉCNICO NO CONFIABLE (Google, rutas, identificadores). Nunca se muestra:
// solo se CLASIFICA por los inicios fijos de los mensajes propios de lib/googleCalendar.js y se sustituye por un texto fijo de esta capa.

// Inicios fijos de los errores accionables de lib/googleCalendar.js (los mismos que reconoce lib/serviceApiMessages.js).
const NOT_CONNECTED_PREFIX = 'Todavía no conectaste tu Google Calendar'
const EXPIRED_PREFIX = 'No se pudo refrescar tu token de Google'

// 'not_connected' | 'connection_expired' | 'google_error' | 'unknown'
export function classifySyncError(text) {
  if (typeof text !== 'string' || text === '') return 'unknown'
  if (text.startsWith(NOT_CONNECTED_PREFIX)) return 'not_connected'
  if (text.startsWith(EXPIRED_PREFIX)) return 'connection_expired'
  return 'google_error'
}

const ACTIVE = ['agendado', 'confirmado']

// Devuelve { key, label, tone, attention, cause, hasEvent, title }.
//   key: 'none' | 'synced' | 'no_event' | 'error_no_event' | 'error_stale' | 'cleanup_pending' | 'cleanup_unverified'
//   label: texto corto del chip (null = no se muestra chip)
//   tone: 'rec' (verde) | 'can' (rojo) | 'cot' (ámbar) | 'neutral'
//   attention: true si la persona debería revisar algo
export function syncViewOf(service) {
  const s = service || {}
  const hasEvent = !!s.google_event_id
  const hasDate = !!s.start_at
  const cause = s.sync_status === 'error' ? classifySyncError(s.sync_error) : null
  const base = { cause, hasEvent }

  // Cancelado o sin fecha: no debe quedar evento en Google. Si queda (o no se pudo comprobar), está pendiente de retirar.
  if (s.status === 'cancelado' || !hasDate) {
    const lead = s.status === 'cancelado' ? 'El servicio está cancelado' : 'El servicio no tiene fecha'
    if (hasEvent) return { ...base, key: 'cleanup_pending', label: 'Evento por retirar', tone: 'cot', attention: true, title: `${lead}, pero su evento sigue en Google Calendar.` }
    if (s.sync_status === 'error' && (cause === 'google_error' || cause === 'unknown')) {
      return { ...base, key: 'cleanup_unverified', label: 'Por verificar', tone: 'cot', attention: true, title: `${lead}; falta comprobar que no quedara un evento sin registrar en Google Calendar.` }
    }
    return { ...base, key: 'none', label: null, tone: 'neutral', attention: false, title: '' }
  }
  if (s.sync_status === 'error') {
    return hasEvent
      ? { ...base, key: 'error_stale', label: 'Sin sincronizar', tone: 'can', attention: true, title: 'Google Calendar conserva la última versión sincronizada del evento; puede no coincidir con lo que ves en Donnie.' }
      : { ...base, key: 'error_no_event', label: 'Sin sincronizar', tone: 'can', attention: true, title: 'El servicio tiene fecha, pero todavía no existe su evento en Google Calendar.' }
  }
  if (hasEvent) return { ...base, key: 'synced', label: 'En Calendar', tone: 'rec', attention: false, title: 'El evento de Google Calendar está al día con el servicio.' }
  if (ACTIVE.includes(s.status)) {
    return { ...base, key: 'no_event', label: 'Solo en Donnie', tone: 'cot', attention: true, title: 'El servicio está guardado en Donnie, pero no tiene evento en Google Calendar.' }
  }
  return { ...base, key: 'none', label: null, tone: 'neutral', attention: false, title: '' }
}

// Chip con prefijo, para listas donde también hay un chip del estado del servicio («Servicio: …» / «Calendar: …»).
export function syncChipOf(service) {
  const v = syncViewOf(service)
  return v.label ? { text: `Calendar: ${v.label}`, tone: v.tone, key: v.key } : null
}

// N3-K1: ¿debe contar como «requiere atención» para quien mira? Calendar es opcional: un «Solo en Donnie» NO cuenta si la persona no tiene conexión
// registrada (nunca conectó o la quitó en Ajustes). Un permiso vencido o revocado conserva el registro y llega como error: sigue contando, igual que los
// retiros de eventos pendientes. Tampoco se excluye si el evento iría al calendario de otra persona.
// me = { id, connected } · { checking: true } mientras se consulta (no se anuncia algo que quizá se retire) · sin dato ({} o nada) se cuenta.
export function needsAttention(service, me) {
  const v = syncViewOf(service)
  if (v.key !== 'no_event' || !me) return v.attention
  if (me.checking) return false
  return !(me.connected === false && (!service.calendar_owner || service.calendar_owner === me.id))
}

// Resumen de varios servicios (Mis cotizaciones con más de un servicio): solo informa cuántos requieren atención.
export function syncAttentionCount(services, me) {
  return (services || []).filter((s) => needsAttention(s, me)).length
}

// ---------- Texto por causa ----------
// ctx = información de conexión (lib/calendarConnection.js), opcional:
//   { ownerIsMe: boolean|null, ownerLabel: string|null }  — de quién es el calendario donde vive (o vivirá) el evento.
// Nunca incluye texto técnico del error original.
const SETTINGS = 'Ajustes → «Mi Google Calendar»'

function whose(ctx) {
  if (ctx && ctx.ownerIsMe === false) return { other: true, label: ctx.ownerLabel || 'otra persona del equipo' }
  return { other: false, label: null }
}

// opts.hasEvent === true: el evento ya existe y reintentar lo ACTUALIZA (no puede duplicarlo); si no, reintentar lo CREA y conviene revisar antes.
export function describeSyncCause(cause, ctx, opts) {
  const w = whose(ctx)
  if (cause === 'not_connected') {
    return w.other
      ? `El evento corresponde al calendario de ${w.label}, y esa conexión con Google Calendar no está activa. Esa persona debe conectarla en ${SETTINGS}; conectar tu cuenta no lo resuelve.`
      : `Tu cuenta de Google Calendar no está conectada. Conéctala en ${SETTINGS} y vuelve a intentarlo.`
  }
  if (cause === 'connection_expired') {
    return w.other
      ? `La conexión de ${w.label} con Google Calendar venció o fue revocada. Esa persona debe volver a conectarla en ${SETTINGS}; conectar tu cuenta no lo resuelve.`
      : `Tu conexión con Google Calendar venció o fue revocada. Vuelve a conectarla en ${SETTINGS}.`
  }
  if (cause === 'google_error') {
    return opts && opts.hasEvent
      ? 'Google Calendar no aceptó el último cambio o no respondió. Puedes reintentar: se actualizará el mismo evento (o se volverá a crear si se borró), sin duplicarlo.'
      : 'Google Calendar no aceptó el último cambio o no respondió. Puedes reintentar: si Google ya había creado el evento, se recupera ese mismo, sin crear otro.'
  }
  return 'No se pudo confirmar la última sincronización con Google Calendar. Revisa el evento antes de volver a intentarlo.'
}

// Aviso persistente del detalle de un servicio (después de recargar). null = nada que avisar.
//   { level: 'error'|'warning', title, text, canRetry, needsConnection }
export function describeSyncNotice(service, ctx) {
  const v = syncViewOf(service)
  if (v.key === 'error_no_event' || v.key === 'error_stale') {
    const lead = v.key === 'error_stale'
      ? 'Los cambios de este servicio se guardaron en Donnie, pero Google Calendar conserva la última versión sincronizada del evento (fecha, hora o datos anteriores).'
      : 'El servicio está guardado y tiene fecha, pero todavía no se creó su evento en Google Calendar.'
    return {
      level: 'error', title: 'Sin sincronizar con Google Calendar',
      text: `${lead} ${describeSyncCause(v.cause, ctx, { hasEvent: v.hasEvent })}`,
      canRetry: true, needsConnection: v.cause === 'not_connected' || v.cause === 'connection_expired',
    }
  }
  if (v.key === 'no_event') {
    if (ctx && ctx.notConnected) {
      return {
        level: 'warning', title: 'Guardado solo en Donnie',
        text: `El servicio no tiene evento en Google Calendar porque tu cuenta no está conectada. Para sincronizarlo, conéctala en Ajustes → Conexiones y pulsa «Reintentar sincronización».`,
        canRetry: false, needsConnection: true,
      }
    }
    return {
      level: 'warning', title: 'Sin evento en Google Calendar',
      text: 'El servicio tiene fecha, pero nunca se creó su evento. Pulsa «Reintentar sincronización» para crearlo.',
      canRetry: true, needsConnection: false,
    }
  }
  if (v.key === 'cleanup_pending' || v.key === 'cleanup_unverified') {
    const lead = service.status === 'cancelado' ? 'El servicio está cancelado' : 'El servicio quedó sin fecha'
    const needsConnection = v.cause === 'not_connected' || v.cause === 'connection_expired'
    const what = v.key === 'cleanup_pending'
      ? `${lead}, pero no se confirmó que su evento se eliminara de Google Calendar. La referencia se conservó: reintenta el retiro o elimina el evento a mano.`
      : `${lead}, y no se pudo comprobar si quedó un evento sin registrar en Google Calendar. Reintenta la comprobación o revisa tu calendario.`
    return {
      level: 'warning', title: v.key === 'cleanup_pending' ? 'Evento por retirar' : 'Evento por verificar',
      text: needsConnection ? `${what} ${describeSyncCause(v.cause, ctx, { hasEvent: v.hasEvent })}` : what,
      canRetry: false, canRetryCleanup: true, needsConnection,
    }
  }
  return null
}

// Mensaje inmediato cuando una REPROGRAMACIÓN quedó guardada en Donnie pero Google Calendar no se actualizó.
// prev/next = instantes ISO (o null). fmt = (iso) => texto. Siempre dice cuál fecha tiene cada uno.
export function describeRescheduleFailure({ prev, next, cause, ctx, fmt }) {
  const f = typeof fmt === 'function' ? fmt : (x) => String(x)
  const head = prev && next
    ? `La nueva fecha se guardó en Donnie (${f(next)}), pero Google Calendar todavía conserva la fecha anterior (${f(prev)}).`
    : 'Los cambios se guardaron en Donnie, pero Google Calendar todavía conserva la versión anterior del evento.'
  return `${head} ${describeSyncCause(cause, ctx, { hasEvent: true })}`
}
