// lib/googleCalendar.js — SOLO servidor.
import { supabaseAdmin } from './supabaseAdmin'
import { BUSINESS_TZ } from './businessTime'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'

export async function getValidAccessToken(userId) {
  const { data: creds } = await supabaseAdmin
    .from('google_calendar_credentials')
    .select('*')
    .eq('user_id', userId)
    .single()

  if (!creds || !creds.refresh_token) {
    throw new Error('Todavía no conectaste tu Google Calendar. Ve a Configuración → "Mi Google Calendar".')
  }

  if (creds.access_token && creds.expires_at && Date.now() < new Date(creds.expires_at).getTime() - 60000) {
    return creds.access_token
  }

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: creds.refresh_token,
    }),
  })
  const json = await res.json()
  if (!res.ok) {
    throw new Error('No se pudo refrescar tu token de Google (' + (json.error || res.status) + '). Vuelve a conectar tu calendario en Configuración.')
  }

  const expiresAt = new Date(Date.now() + json.expires_in * 1000).toISOString()
  await supabaseAdmin.from('google_calendar_credentials').update({
    access_token: json.access_token,
    expires_at: expiresAt,
  }).eq('user_id', userId)

  return json.access_token
}

function buildEventBody({ title, description, startAt, durationMinutes, location }) {
  const start = new Date(startAt)
  const end = new Date(start.getTime() + durationMinutes * 60000)
  return {
    summary: title,
    description,
    location: location || '',
    start: { dateTime: start.toISOString(), timeZone: BUSINESS_TZ },
    end: { dateTime: end.toISOString(), timeZone: BUSINESS_TZ },
  }
}

// Error de una llamada a eventos. `status` = código HTTP (null si no hubo respuesta legible). `ambiguous` = Google pudo haber aplicado el cambio
// (sin respuesta, 5xx o respuesta ilegible); un 4xx es un rechazo definitivo.
function calendarError(message, status) {
  const error = new Error(message)
  error.status = status ?? null
  error.ambiguous = !status || status >= 500
  return error
}

async function eventsRequest(token, method, path, body) {
  let res
  try {
    res = await fetch(`${EVENTS_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  } catch {
    throw calendarError('Google Calendar no respondió.', null)
  }
  const json = res.status === 204 ? {} : await res.json().catch(() => null)
  return { ok: res.ok, status: res.status, json }
}

const failureOf = (r, fallback) => calendarError(r.json?.error?.message || fallback, r.ok ? null : r.status)

// Identificador del evento DERIVADO del servicio: reintentar una creación cuyo resultado se perdió da con el mismo evento (Google responde 409) en vez
// de crear otro. Google solo admite a-v y 0-9 (base32hex); el UUID sin guiones es hexadecimal. `generation` > 0 solo si un id anterior ya no se puede usar.
const MAX_GENERATIONS = 20
export function serviceEventId(serviceId, generation = 0) {
  const hex = String(serviceId).toLowerCase().replace(/[^0-9a-f]/g, '')
  return `dn${hex}${generation ? `g${generation}` : ''}`
}

// Actualiza el evento. `status: 'confirmed'` revive uno que alguien borró en Google (queda como «cancelled»).
// Devuelve null si ya no existe (404/410, o sigue cancelado).
async function patchEvent(token, eventId, eventData) {
  const r = await eventsRequest(token, 'PATCH', `/${encodeURIComponent(eventId)}`, { ...buildEventBody(eventData), status: 'confirmed' })
  if (r.status === 404 || r.status === 410) return null
  if (!r.ok || !r.json) throw failureOf(r, 'Google Calendar rechazó la actualización del evento.')
  return r.json.status === 'cancelled' ? null : { eventId: r.json.id, eventLink: r.json.htmlLink }
}

// Crea el evento del servicio sin duplicar: si su id ya existe (respuesta perdida antes, o dos peticiones a la vez) se adopta ese evento.
async function createServiceEvent(token, serviceId, eventData, skipId) {
  for (let generation = 0; generation < MAX_GENERATIONS; generation += 1) {
    const id = serviceEventId(serviceId, generation)
    if (id === skipId) continue
    const r = await eventsRequest(token, 'POST', '', { ...buildEventBody(eventData), id })
    if (r.ok && r.json) return { eventId: r.json.id, eventLink: r.json.htmlLink, createdNow: true }
    if (r.status !== 409) throw failureOf(r, 'Google Calendar rechazó la creación del evento.')
    const existing = await patchEvent(token, id, eventData)
    if (existing) return { ...existing, createdNow: false }
  }
  throw calendarError('Google Calendar rechazó la creación del evento.', 409)
}

// Deja en Google UN evento al día para el servicio. outcome:
//   'updated' el evento registrado · 'created' uno nuevo · 'adopted' ya existía sin registrar · 'recreated' el registrado se había borrado en Google.
// allowRecreate=false cuando no se sabe en qué calendario estaba el evento registrado (crear otro podría duplicarlo).
export async function syncServiceEvent(userId, { serviceId, eventId, eventData, allowRecreate = true }) {
  const token = await getValidAccessToken(userId)
  if (eventId) {
    const updated = await patchEvent(token, eventId, eventData)
    if (updated) return { ...updated, outcome: 'updated', createdNow: false }
    if (!allowRecreate) throw calendarError('El evento ya no existe en este calendario.', 404)
  }
  const made = await createServiceEvent(token, serviceId, eventData, eventId)
  return { ...made, outcome: eventId ? 'recreated' : made.createdNow ? 'created' : 'adopted' }
}

// Retira el evento que pudo quedar en Google SIN registrarse (creación con respuesta perdida). 'deleted' | 'already_gone'; lanza si no se pudo comprobar.
export async function deleteUnrecordedEvent(userId, serviceId) {
  const token = await getValidAccessToken(userId)
  let misses = 0
  for (let generation = 0; generation < MAX_GENERATIONS && misses < 2; generation += 1) {
    const r = await eventsRequest(token, 'DELETE', `/${serviceEventId(serviceId, generation)}`)
    if (r.status === 404) { misses += 1; continue }   // nunca usado (o ya purgado)
    if (r.status === 410) continue                    // ya borrado: puede haber una generación posterior
    if (!r.ok) throw failureOf(r, 'Google Calendar rechazó la cancelación del evento.')
    return 'deleted'
  }
  return 'already_gone'
}

export async function deleteEvent(userId, eventId) {
  const token = await getValidAccessToken(userId)
  const res = await fetch(`${EVENTS_URL}/${eventId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  })
  // 404/410 significan "ya no existe" — no es un error para nuestros fines. Se distingue de un borrado real para que quien
  // llama pueda informarlo; cualquier otra respuesta de error lanza (nunca se interpreta como "eliminado").
  if (res.status === 404 || res.status === 410) return 'already_gone'
  if (!res.ok) {
    const json = await res.json().catch(() => ({}))
    throw new Error(json.error?.message || 'Google Calendar rechazó la cancelación del evento.')
  }
  return 'deleted'
}
