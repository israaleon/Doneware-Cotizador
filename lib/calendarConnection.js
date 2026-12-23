// lib/calendarConnection.js
// N3-J — conexión con Google Calendar ANTES de guardar un servicio. Solo lectura: no crea, cambia ni borra nada en Calendar ni en la base.
//
// `fetchCalendarConnection` consulta /api/google-oauth/connection (ruta de solo lectura). `describeConnection` es PURA: convierte la respuesta en el
// texto y el tono de la franja «Google Calendar». «Conectado» significa que hay una conexión REGISTRADA; que el permiso siga vigente solo se
// confirma al sincronizar (un token revocado se descubre al usarlo), y la franja lo dice así.
import { fetchServiceApi } from './serviceRequest'

const SETTINGS_HREF = '/configuracion'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Devuelve { ok: true, me: {connected, email}, owner: null | {isMe, connected, email, known} } o { ok: false }. Nunca lanza.
export async function fetchCalendarConnection(accessToken, serviceId) {
  try {
    const q = serviceId && UUID_RE.test(String(serviceId)) ? `?serviceId=${encodeURIComponent(serviceId)}` : ''
    const res = await fetchServiceApi(`/api/google-oauth/connection${q}`, { method: 'GET', headers: { Authorization: `Bearer ${accessToken}` } }, 10000)
    const b = res && res.body
    if (!res || !res.ok || !b || !b.me || typeof b.me.connected !== 'boolean') return { ok: false }
    return { ok: true, me: { connected: b.me.connected, email: b.me.email || null }, owner: b.owner && typeof b.owner === 'object' ? b.owner : null }
  } catch {
    return { ok: false }
  }
}

// Contexto que usa lib/serviceSyncView.js para nombrar de quién es el calendario.
export function syncContextOf(conn) {
  if (!conn || !conn.ok) return null
  const o = conn.owner
  if (o && o.isMe === false) return { ownerIsMe: false, ownerLabel: o.email || null }
  return { ownerIsMe: true, ownerLabel: conn.me.email || null }
}

// Franja informativa. Devuelve { tone: 'ok'|'warn'|'neutral', text, note, action } donde action = null | { label, href }.
//   hasEvent: el servicio ya tiene evento (se actualizará) en vez de crearse.
export function describeConnection(conn, { hasEvent = false } = {}) {
  if (!conn || !conn.ok) {
    return { tone: 'neutral', text: 'No se pudo comprobar la conexión con Google Calendar.', note: 'Puedes guardar: el servicio no se pierde si Calendar falla.', action: null }
  }
  const owner = conn.owner
  const otherPerson = !!owner && owner.isMe === false
  const connected = otherPerson ? owner.connected === true : conn.me.connected === true
  const who = otherPerson ? (owner.email || 'otra persona del equipo') : (conn.me.email || '')
  const verb = hasEvent ? 'actualizará' : 'creará'

  if (connected && !otherPerson) {
    return { tone: 'ok', text: `Google Calendar conectado${who ? `: ${who}` : ''}. El evento se ${verb} en tu calendario.`, note: 'Que la conexión siga vigente se confirma al sincronizar.', action: null }
  }
  if (connected && otherPerson) {
    return { tone: 'ok', text: `El evento de este servicio está en el calendario de ${who}, que está conectado. Los cambios se enviarán a ese calendario.`, note: 'Que la conexión siga vigente se confirma al sincronizar.', action: null }
  }
  if (!otherPerson) {
    return { tone: 'warn', text: 'Tu Google Calendar no está conectado.', note: 'Puedes guardar el servicio; el evento se creará cuando conectes tu cuenta y reintentes la sincronización.', action: { label: 'Conectar mi Google Calendar', href: SETTINGS_HREF } }
  }
  return { tone: 'warn', text: `El evento de este servicio está en el calendario de ${who}, y esa conexión con Google Calendar no está activa.`, note: 'Esa persona debe conectarla en Ajustes → «Mi Google Calendar». Conectar tu cuenta no lo resuelve; puedes guardar sin perder el servicio.', action: null }
}
