// lib/arcoRequests.js — módulo «Solicitudes ARCO» (sitio DoneWare → Donnie). Lógica PURA: sin React, sin red, sin credenciales.
// Los datos viven en Supabase (tablas arco_*, ver fase-arco-migracion.sql); aquí solo hay etiquetas, plazos para mostrar, filtros y mensajes.
//
// Plazos (LFPDPPP 2025, art. 31): respuesta en 20 días hábiles desde la recepción (ampliable UNA vez: 40), ejecución en 15 días hábiles tras
// responder. La fecha límite la calcula SIEMPRE la base de datos (respeta los días inhábiles de arco_non_working_days); aquí solo se compara
// esa fecha contra «hoy» (zona America/Cancun) para colorear y rotular. Los «días» que se muestran son NATURALES (no hábiles).

export const RIGHTS = ['Acceso', 'Rectificación', 'Cancelación', 'Oposición', 'Revocación del consentimiento']

export const STATUS_LABEL = {
  nueva: 'Nueva', identidad_solicitada: 'Identidad solicitada', en_tramite: 'En trámite', respondida: 'Respondida', negada: 'Negada con motivo',
}
// Clases .badge existentes en globals.css: cot (azul), neutral (gris), rec (verde), can (rojo).
export const STATUS_BADGE = { nueva: 'cot', identidad_solicitada: 'neutral', en_tramite: 'neutral', respondida: 'rec', negada: 'can' }
export const OPEN_STATUSES = ['nueva', 'identidad_solicitada', 'en_tramite']
export const RESOLUTION_LABEL = { total: 'Atendida por completo', parcial: 'Atendida parcialmente', negada: 'No procede (negada)' }
export const CAPACITY_LABEL = { titular: 'Titular', representante: 'Representante' }
export const EVENT_LABEL = {
  recibida: 'Recibida', estatus: 'Cambio de estatus', nota: 'Nota', asignacion: 'Asignación', identidad: 'Identidad', ampliacion: 'Ampliación de plazo',
  respuesta: 'Respuesta', aviso: 'Aviso por correo', anonimizada: 'Datos eliminados', correo: 'Correo al solicitante',
}

export const isOpen = (status) => OPEN_STATUSES.includes(status)
export const isClosed = (status) => status === 'respondida' || status === 'negada'

// Fecha «de hoy» en Cancún (YYYY-MM-DD), independiente de la zona del navegador.
export function todayInCancun(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cancun', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const g = (t) => parts.find((p) => p.type === t).value
  return `${g('year')}-${g('month')}-${g('day')}`
}

// Diferencia en días naturales entre dos fechas YYYY-MM-DD (b - a).
export function dayDiff(a, b) {
  const [ya, ma, da] = String(a).slice(0, 10).split('-').map(Number) // tolera «YYYY-MM-DD» y «YYYY-MM-DDTHH…»
  const [yb, mb, db] = String(b).slice(0, 10).split('-').map(Number)
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000)
}

// Fecha límite vigente de respuesta (la ampliada, si la hay).
export const dueOn = (r) => (r && (r.extended_due_on || r.respond_due_on)) || null

// Estado del plazo de una solicitud para pintarlo: { kind: 'cerrada'|'vencida'|'hoy'|'pronto'|'ok', days, label }
export function dueState(r, today = todayInCancun()) {
  if (!r) return { kind: 'ok', days: 0, label: '—' }
  if (isClosed(r.status)) return { kind: 'cerrada', days: 0, label: r.status === 'negada' ? 'Negada' : 'Respondida' }
  const due = dueOn(r)
  if (!due) return { kind: 'ok', days: 0, label: '—' }
  const days = dayDiff(today, due)
  if (days < 0) return { kind: 'vencida', days, label: `Vencida hace ${-days} día${days === -1 ? '' : 's'}` }
  if (days === 0) return { kind: 'hoy', days, label: 'Vence hoy' }
  if (days <= 7) return { kind: 'pronto', days, label: `Vence en ${days} día${days === 1 ? '' : 's'}` }
  return { kind: 'ok', days, label: `Vence en ${days} días` }
}

export function formatDate(value) {
  if (!value) return '—'
  const s = String(value)
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00-05:00`) : new Date(s)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('es-MX', { timeZone: 'America/Cancun', day: '2-digit', month: 'short', year: 'numeric' })
}
export function formatDateTime(value) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('es-MX', { timeZone: 'America/Cancun', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// Nombre corto del responsable a partir de su correo.
export const shortUser = (email) => (email ? String(email).split('@')[0] : 'Sin asignar')

// Filtros de la lista. f = { status: 'abiertas'|'todas'|<estatus>, right: ''|<derecho>, assignee: 'todas'|'mias'|'sin'|<uuid>, text: '' }
export function filterRequests(list, f = {}, userId = null) {
  const t = String(f.text || '').trim().toLowerCase()
  return (list || []).filter((r) => {
    const st = f.status || 'abiertas'
    if (st === 'abiertas' && !isOpen(r.status)) return false
    if (st !== 'abiertas' && st !== 'todas' && r.status !== st) return false
    if (f.right && !(r.rights || []).includes(f.right)) return false
    const as = f.assignee || 'todas'
    if (as === 'mias' && r.assigned_to !== userId) return false
    if (as === 'sin' && r.assigned_to) return false
    if (as !== 'todas' && as !== 'mias' && as !== 'sin' && r.assigned_to !== as) return false
    if (t && !`${r.folio} ${r.applicant_name} ${r.applicant_email} ${r.data_subject_name || ''}`.toLowerCase().includes(t)) return false
    return true
  })
}

// Resumen para las fichas de la lista.
export function summarize(list, today = todayInCancun()) {
  const s = { abiertas: 0, nuevas: 0, vencidas: 0, porVencer: 0 }
  for (const r of list || []) {
    if (!isOpen(r.status) || r.anonymized_at) continue
    s.abiertas++
    if (r.status === 'nueva') s.nuevas++
    const k = dueState(r, today).kind
    if (k === 'vencida') s.vencidas++
    else if (k === 'hoy' || k === 'pronto') s.porVencer++
  }
  return s
}

// Mensajes de error (códigos de las funciones arco_* y errores de red / Postgres). Nunca se muestra texto crudo de la base.
const ERROR_MESSAGES = {
  estatus_no_valido: 'Ese estatus no es válido.',
  solicitud_cerrada: 'La solicitud ya está cerrada; no admite más cambios.',
  solicitud_anonimizada: 'Los datos de esta solicitud ya fueron eliminados.',
  nota_vacia: 'Escribe la nota.',
  nota_muy_larga: 'El texto es demasiado largo (máximo 1,500 caracteres).',
  resolucion_no_valida: 'Elige cómo se resolvió la solicitud.',
  falta_motivo: 'Explica el motivo o el resultado (al menos 10 caracteres). Si es una negativa, la Ley exige informar el motivo.',
  falta_justificacion: 'Escribe la justificación de la ampliación (al menos 10 caracteres).',
  ya_ampliada: 'El plazo ya se amplió una vez; la Ley solo permite una ampliación.',
  usuario_no_existe: 'Ese usuario no existe.',
  solo_cerradas: 'Solo se pueden anonimizar solicitudes cerradas.',
}
export function describeArcoError(code) {
  return ERROR_MESSAGES[code] || 'No se pudo completar la operación. Inténtalo de nuevo.'
}
// Convierte la respuesta de una función arco_* (data, error) en { ok, message }. Un error de red/sesión no se confunde con un rechazo de negocio.
export function interpretRpc(res) {
  const { data, error } = res || {}
  if (error) {
    if (error.code === '28000' || /No autenticado/i.test(error.message || '')) return { ok: false, message: 'Tu sesión expiró. Vuelve a iniciar sesión.' }
    if (error.code === 'P0002') return { ok: false, message: 'La solicitud ya no existe.' }
    if (error.code === '42501') return { ok: false, message: 'No tienes permiso para esta operación.' }
    return { ok: false, message: 'No se pudo confirmar la operación. Revisa tu conexión y vuelve a consultar antes de repetirla.' }
  }
  if (data && data.ok === false) return { ok: false, message: describeArcoError(data.error), code: data.error }
  return { ok: true, data }
}

// Correo de ayuda al solicitante (se abre en el cliente de correo del equipo; no se envía nada desde Donnie).
export function mailtoToApplicant(r, kind = 'identidad') {
  if (!r || !r.applicant_email || r.anonymized_at) return ''
  const en = r.lang === 'en'
  const subject = `ARCO ${r.folio}`
  const rep = r.capacity === 'representante'
  const bodiesEs = {
    identidad: `Hola ${r.applicant_name}:\n\nRecibimos tu solicitud de derechos ARCO con folio ${r.folio}. Para atenderla necesitamos verificar tu identidad. Por favor responde este correo, conservando el folio en el asunto, con:\n- Copia legible de una identificación oficial vigente${rep ? ' del titular y de quien presenta la solicitud, y el documento que acredite la representación (por ejemplo, carta poder firmada)' : ''}.\n\nUsaremos estos documentos solo para verificar tu identidad y los eliminaremos al concluir la verificación.\n\nSaludos,\nDoneWare Systems`,
  }
  const bodiesEn = {
    identidad: `Hello ${r.applicant_name},\n\nWe received your ARCO rights request with tracking number ${r.folio}. To handle it we need to verify your identity. Please reply to this email, keeping the tracking number in the subject, with:\n- A legible copy of a valid official ID${rep ? ' of the data subject and of the person submitting the request, and the document proving the representation (for example, a signed power-of-attorney letter)' : ''}.\n\nWe will use these documents only to verify your identity and delete them when verification ends.\n\nBest regards,\nDoneWare Systems`,
  }
  const body = (en ? bodiesEn : bodiesEs)[kind] || ''
  return `mailto:${encodeURIComponent(r.applicant_email).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
