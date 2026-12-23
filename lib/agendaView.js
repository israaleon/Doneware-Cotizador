// lib/agendaView.js
// N3-J — Agenda de servicios: agrupación por día y accesos «Hoy» / «Próximos». Solo presentación: PURA, sin React, sin red.
//
// ZONA HORARIA: la del NEGOCIO (Ciudad de México, lib/businessTime.js), sea cual sea la del equipo que mira: días, horas, «Hoy» y la agrupación.
// `tz` queda como parámetro solo para pruebas.
//
// Accesos: «Hoy» = hoy; «Próximos» = de mañana en adelante; «Sin fecha»; «Pasados» = antes de hoy; «Todos».

import { BUSINESS_TZ } from './businessTime.js'

export const TABS = [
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

// 'hoy' | 'proximos' | 'pasados' | 'sin_fecha'
export function bucketOf(service, now, tz) {
  if (!service || !service.start_at) return 'sin_fecha'
  const diff = dayDiff(dayKey(now, tz), dayKey(service.start_at, tz))
  if (diff === 0) return 'hoy'
  return diff > 0 ? 'proximos' : 'pasados'
}

export function countsOf(services, now, tz) {
  const c = { hoy: 0, proximos: 0, sin_fecha: 0, pasados: 0, todos: (services || []).length }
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

// Fecha y hora completas (mensajes).
export function dateTimeLabel(instant, tz = BUSINESS_TZ) {
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(new Date(instant))
}

// Grupos por día. Orden: hoy y días futuros ascendentes; «Sin fecha»; días pasados (el más reciente primero).
// Devuelve [{ key, kind: 'day'|'none', title, sub, items }]. Dentro de un día, por hora.
export function groupByDay(services, now, tz) {
  const byDay = new Map()
  const none = []
  for (const s of services || []) {
    if (!s.start_at) { none.push(s); continue }
    const k = dayKey(s.start_at, tz)
    if (!byDay.has(k)) byDay.set(k, [])
    byDay.get(k).push(s)
  }
  const today = dayKey(now, tz)
  const keys = [...byDay.keys()]
  const future = keys.filter((k) => k >= today).sort()
  const past = keys.filter((k) => k < today).sort().reverse()
  const mk = (k) => {
    const items = byDay.get(k).slice().sort((a, b) => new Date(a.start_at) - new Date(b.start_at))
    return { key: k, kind: 'day', ...dayLabel(k, now, tz), items }
  }
  const out = future.map(mk)
  if (none.length) out.push({ key: 'sin-fecha', kind: 'none', title: 'Sin fecha', sub: 'Pendientes de agendar', items: none })
  return out.concat(past.map(mk))
}
