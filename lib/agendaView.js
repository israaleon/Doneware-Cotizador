// lib/agendaView.js
// N3-J — Agenda de servicios: agrupación por día y accesos «Hoy» / «Próximos». Solo presentación: PURA, sin React, sin red.
//
// ZONA HORARIA: la del NEGOCIO (Ciudad de México, lib/businessTime.js), sea cual sea la del equipo que mira: días, horas, «Hoy» y la agrupación.
// `tz` queda como parámetro solo para pruebas.
//
// Accesos (cada servicio cae en uno solo): «En curso» = ya empezó y no ha terminado; «Hoy» = empieza hoy y no está en curso; «Próximos» = de mañana en
// adelante; «Sin fecha»; «Pasados» = empezó antes de hoy y ya no continúa; «Todos».

import { BUSINESS_TZ } from './businessTime.js'

export const TABS = [
  { value: 'en_curso', label: 'En curso' },
  { value: 'hoy', label: 'Hoy' },
  { value: 'proximos', label: 'Próximos' },
  { value: 'sin_fecha', label: 'Sin fecha' },
  { value: 'pasados', label: 'Pasados' },
  { value: 'todos', label: 'Todos' },
]

// 'YYYY-MM-DD' del instante en la zona del negocio.
export function dayKey(instant, tz = BUSINESS_TZ) {
  const d = new Date(instant)
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz }).formatToParts(d)
  const get = (t) => parts.find((p) => p.type === t).value
  return `${get('year')}-${get('month')}-${get('day')}`
}

// Diferencia en días de calendario entre dos claves 'YYYY-MM-DD' (b - a).
function dayDiff(a, b) {
  const [ya, ma, da] = a.split('-').map(Number)
  const [yb, mb, db] = b.split('-').map(Number)
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000)
}

// Instantes de inicio y fin (ms). Sin duración, termina donde empieza.
function spanOf(startAt, durationMinutes) {
  const from = new Date(startAt).getTime()
  const mins = Number(durationMinutes)
  return { from, to: mins > 0 ? from + mins * 60000 : from }
}

// ¿Está ocurriendo ahora? Ya empezó, no ha terminado y sigue vigente: uno cancelado, ya marcado como realizado o de una contratación cancelada no lo está.
export function isRunning(service, now) {
  if (!service || !service.start_at) return false
  if (service.status === 'cancelado' || service.status === 'realizado' || service.quotes?.lifecycle_status === 'cancelado') return false
  const { from, to } = spanOf(service.start_at, service.duration_minutes)
  const t = new Date(now).getTime()
  return from <= t && t < to
}

// Días de calendario (zona del negocio) que abarca el servicio, en orden. Terminar justo a medianoche no ocupa el día siguiente.
export function daysOf(startAt, durationMinutes, tz = BUSINESS_TZ) {
  if (!startAt) return []
  const { from, to } = spanOf(startAt, durationMinutes)
  const first = dayKey(from, tz)
  const last = dayKey(to > from ? to - 1 : from, tz)
  const [y, m, d] = first.split('-').map(Number)
  const keys = [first]
  for (let i = 1; keys[keys.length - 1] < last && i <= 366; i += 1) keys.push(new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10))
  return keys
}

// 'en_curso' | 'hoy' | 'proximos' | 'pasados' | 'sin_fecha'
export function bucketOf(service, now, tz) {
  if (!service || !service.start_at) return 'sin_fecha'
  if (isRunning(service, now)) return 'en_curso'
  const diff = dayDiff(dayKey(now, tz), dayKey(service.start_at, tz))
  if (diff === 0) return 'hoy'
  return diff > 0 ? 'proximos' : 'pasados'
}

export function countsOf(services, now, tz) {
  const c = { en_curso: 0, hoy: 0, proximos: 0, sin_fecha: 0, pasados: 0, todos: (services || []).length }
  for (const s of services || []) c[bucketOf(s, now, tz)] += 1
  return c
}

export function filterByTab(services, tab, now, tz) {
  if (tab === 'todos' || !tab) return services
  return services.filter((s) => bucketOf(s, now, tz) === tab)
}

const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t)

// Etiqueta del día: «Hoy», «Mañana», «Ayer» o «Miércoles 24 de diciembre» (con año si no es el actual).
export function dayLabel(key, now, tz) {
  const diff = dayDiff(dayKey(now, tz), key)
  const [y, m, d] = key.split('-').map(Number)
  const noon = new Date(Date.UTC(y, m - 1, d, 12))
  const nowYear = Number(dayKey(now, tz).slice(0, 4))
  const long = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', ...(y !== nowYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(noon)
  const name = diff === 0 ? 'Hoy' : diff === 1 ? 'Mañana' : diff === -1 ? 'Ayer' : null
  return { title: name || cap(long), sub: name ? cap(long) : '' }
}

export function timeLabel(instant, tz = BUSINESS_TZ) {
  return new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz }).format(new Date(instant))
}

export function endLabel(service, tz) {
  const mins = Number(service && service.duration_minutes)
  if (!service || !service.start_at || !(mins > 0)) return ''
  return timeLabel(new Date(service.start_at).getTime() + mins * 60000, tz)
}

// Inicio y fin con su fecha, SOLO cuando el servicio empieza y termina en días distintos (hora del negocio). Mismo día, sin fecha o sin duración → null:
// ahí se conserva el formato compacto. No cambia nada de lo guardado.
export function multiDayRange(startAt, durationMinutes, tz = BUSINESS_TZ) {
  const mins = Number(durationMinutes)
  if (!startAt || !(mins > 0)) return null
  const from = new Date(startAt)
  const to = new Date(from.getTime() + mins * 60000)
  if (dayKey(from, tz) === dayKey(to, tz)) return null
  const long = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: tz })
  const short = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: tz })
  const side = (d) => ({ date: long.format(d), shortDate: short.format(d), time: timeLabel(d, tz) })
  return { start: side(from), end: side(to) }
}

export function rangeLines(range) {
  return range ? [`Inicia ${range.start.date}, ${range.start.time}`, `Termina ${range.end.date}, ${range.end.time}`] : []
}

// Horario completo para consultar (lista del día del calendario y «Ver resumen»): dos renglones si cambia de día; uno compacto si es el mismo.
export function scheduleLines(startAt, durationMinutes, tz = BUSINESS_TZ) {
  if (!startAt) return []
  const range = multiDayRange(startAt, durationMinutes, tz)
  if (range) return rangeLines(range)
  const date = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: tz }).format(new Date(startAt))
  const end = endLabel({ start_at: startAt, duration_minutes: durationMinutes }, tz)
  return [`${date}, ${timeLabel(startAt, tz)}${end ? ` a ${end}` : ''}`]
}

// Fecha y hora completas (mensajes).
export function dateTimeLabel(instant, tz = BUSINESS_TZ) {
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(new Date(instant))
}

// Grupos: primero «En curso»; después, por día de inicio: hoy y días futuros ascendentes; «Sin fecha»; días pasados (el más reciente primero).
// Devuelve [{ key, kind: 'running'|'day'|'none', title, sub, items }]. Dentro de un grupo, por inicio.
export function groupByDay(services, now, tz) {
  const byDay = new Map()
  const none = []
  const running = []
  for (const s of services || []) {
    if (!s.start_at) { none.push(s); continue }
    if (isRunning(s, now)) { running.push(s); continue }
    const k = dayKey(s.start_at, tz)
    if (!byDay.has(k)) byDay.set(k, [])
    byDay.get(k).push(s)
  }
  const today = dayKey(now, tz)
  const keys = [...byDay.keys()]
  const future = keys.filter((k) => k >= today).sort()
  const past = keys.filter((k) => k < today).sort().reverse()
  const byStart = (a, b) => new Date(a.start_at) - new Date(b.start_at)
  const mk = (k) => {
    const items = byDay.get(k).slice().sort(byStart)
    return { key: k, kind: 'day', ...dayLabel(k, now, tz), items }
  }
  const out = running.length ? [{ key: 'en-curso', kind: 'running', title: 'En curso', sub: 'Ya empezaron y no han terminado', items: running.sort(byStart) }] : []
  out.push(...future.map(mk))
  if (none.length) out.push({ key: 'sin-fecha', kind: 'none', title: 'Sin fecha', sub: 'Pendientes de agendar', items: none })
  return out.concat(past.map(mk))
}
