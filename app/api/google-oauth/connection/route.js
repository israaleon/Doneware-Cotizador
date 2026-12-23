// app/api/google-oauth/connection/route.js
// N3-J — SOLO LECTURA. Dice si hay una conexión de Google Calendar registrada para quien consulta y, si se pasa ?serviceId=, para el DUEÑO del calendario
// donde vive (o vivirá) el evento de ese servicio. El dueño se resuelve igual que /api/services/sync-calendar: service.calendar_owner || quien consulta.
// No llama a Google, no escribe nada y NUNCA devuelve tokens: solo conectado sí/no y el correo de la cuenta de Google conectada (para identificar
// qué conexión requiere atención cuando el calendario es de otra persona del equipo).
import { supabaseAdmin } from '@/lib/supabaseAdmin'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function connectionOf(userId) {
  const { data } = await supabaseAdmin
    .from('google_calendar_credentials')
    .select('google_email, connected_at, refresh_token')
    .eq('user_id', userId)
    .maybeSingle()
  return { connected: !!(data && data.connected_at && data.refresh_token), email: (data && data.google_email) || null }
}

export async function GET(request) {
  try {
    const authHeader = request.headers.get('authorization') || ''
    const token = authHeader.replace('Bearer ', '')
    if (!token) return Response.json({ error: 'No autorizado.' }, { status: 401 })
    const { data: userData, error } = await supabaseAdmin.auth.getUser(token)
    if (error || !userData?.user) return Response.json({ error: 'Sesión inválida.' }, { status: 401 })
    const me = userData.user.id

    const mine = await connectionOf(me)
    const serviceId = new URL(request.url).searchParams.get('serviceId')
    if (!serviceId || !UUID_RE.test(serviceId)) return Response.json({ me: mine, owner: null })

    const { data: service } = await supabaseAdmin.from('services').select('calendar_owner').eq('id', serviceId).maybeSingle()
    if (!service) return Response.json({ me: mine, owner: null })
    const ownerId = service.calendar_owner || me
    if (ownerId === me) return Response.json({ me: mine, owner: { isMe: true, ...mine } })
    return Response.json({ me: mine, owner: { isMe: false, ...(await connectionOf(ownerId)) } })
  } catch {
    return Response.json({ error: 'No se pudo comprobar la conexión.' }, { status: 500 })
  }
}
