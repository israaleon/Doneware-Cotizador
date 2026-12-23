// lib/serviceFormRules.js
// N3-J — reglas PURAS del formulario de servicio (detalle): qué se puede guardar y qué operación corresponde. Sin React, sin red.
//
// Reglas nuevas respecto a antes:
//   1) «Agendado» y «Confirmado» exigen fecha y hora (sin fecha no hay evento que sincronizar: la etiqueta no significaría nada).
//   2) Quitar la fecha de un servicio ya agendado NO deja el evento vivo en Google: pasa por /api/services/clear-schedule (ruta existente: borra la
//      fecha y el evento y deja el servicio «Pendiente de agendar»).
//   3) Un servicio «Realizado» conserva su fecha (es histórico).
// Estas reglas son de pantalla; la base no las impone (no se cambia SQL en esta entrega).

export const NEEDS_DATE = ['agendado', 'confirmado']

export const MSG_NEEDS_DATE = 'Para marcar el servicio como «Agendado» o «Confirmado» captura la fecha y la hora. Si todavía no hay fecha, déjalo en «Pendiente de agendar».'
export const MSG_DONE_KEEPS_DATE = 'Un servicio «Realizado» conserva su fecha. Para quitarla, primero cámbialo a «Pendiente de agendar».'

// form = { status, startAt } (startAt: valor de <input type="datetime-local"> o ''). service = fila actual de `services`.
// Devuelve { ok: true } o { ok: false, field, message }.
export function validateServiceForm(form, service) {
  const hasDate = !!(form && form.startAt)
  if (form && NEEDS_DATE.includes(form.status) && !hasDate) return { ok: false, field: 'startAt', message: MSG_NEEDS_DATE }
  if (form && form.status === 'realizado' && !hasDate && service && service.start_at) return { ok: false, field: 'startAt', message: MSG_DONE_KEEPS_DATE }
  return { ok: true }
}

// Al vaciar la fecha, un estado que exige fecha pasa a «Pendiente de agendar» (la pantalla lo cambia y lo avisa).
export function statusAfterDateChange(status, newStartAt) {
  if (!newStartAt && NEEDS_DATE.includes(status)) return 'pendiente_agendar'
  return status
}

// Qué operación corresponde al guardar. 'cancel' | 'clear' | 'update'
//   cancel : estado «Cancelado» → /api/services/cancel
//   clear  : «Pendiente de agendar» elegido desde otro estado, o fecha quitada de un servicio que ya tenía → /api/services/clear-schedule
//   update : UPDATE directo + sincronización si hay fecha
export function planSave(service, form) {
  if (form.status === 'cancelado') return 'cancel'
  if (form.status === 'pendiente_agendar' && service.status !== 'pendiente_agendar') return 'clear'
  if (!form.startAt && service.start_at && service.status !== 'pendiente_agendar' && service.status !== 'realizado') return 'clear'
  return 'update'
}

// ¿Es una reprogramación? (había evento y cambió la fecha). `current` = valor datetime-local actual del servicio.
export function isReschedule(service, form, currentLocal) {
  return !!service.google_event_id && !!form.startAt && form.startAt !== currentLocal
}

// Campos que NO son de agenda (para guardarlos después de limpiar la fecha, sin perder lo que la persona capturó).
export function nonScheduleChanged(service, form, durationMinutes) {
  return (service.service_type || '') !== form.serviceType
    || (service.address || '') !== form.address
    || (service.notes || '') !== form.notes
    || Number(service.duration_minutes) !== Number(durationMinutes)
}
