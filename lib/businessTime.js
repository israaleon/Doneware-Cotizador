// Zona horaria del NEGOCIO para los servicios: Ciudad de México, sea cual sea la zona del equipo que captura o mira.
// «10:00» capturado desde cualquier equipo son las 10:00 de Ciudad de México. Los instantes guardados (timestamptz) no cambian: solo cómo se
// interpretan y se muestran. PURA: sin React, sin red. El desfase se calcula con Intl (no se fija -06:00), así respeta el horario de verano histórico.

export const BUSINESS_TZ = 'America/Mexico_City'

const WALL = new Intl.DateTimeFormat('en-US', { timeZone: BUSINESS_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

// Reloj de pared de Ciudad de México en ese instante, expresado como milisegundos «como si fuera UTC».
function wallOf(ms) {
  const p = {}
  for (const { type, value } of WALL.formatToParts(new Date(ms))) p[type] = value
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second))
}
const offsetAt = (ms) => wallOf(ms) - Math.floor(ms / 1000) * 1000

// Instante → 'YYYY-MM-DDTHH:mm' (hora de Ciudad de México), el formato del campo de fecha y hora. '' si no hay fecha.
export function toBusinessInput(instant) {
  if (instant === null || instant === undefined || instant === '') return ''
  const ms = new Date(instant).getTime()
  return Number.isNaN(ms) ? '' : new Date(wallOf(ms)).toISOString().slice(0, 16)
}

// 'YYYY-MM-DDTHH:mm' (hora de Ciudad de México) → instante ISO en UTC. null si el texto no es una fecha válida.
export function fromBusinessInput(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value || '')
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number)
  const naive = Date.UTC(y, mo - 1, d, h, mi)
  if (new Date(naive).toISOString().slice(0, 16) !== value) return null
  const first = naive - offsetAt(naive)
  return new Date(naive - offsetAt(first)).toISOString()
}

// Instante que se debe GUARDAR: si la persona no tocó la fecha, se conserva exactamente el que ya tenía el servicio (sin redondear segundos).
export function instantFromInput(value, previous) {
  if (!value) return null
  if (previous && toBusinessInput(previous) === value) return previous
  return fromBusinessInput(value)
}
