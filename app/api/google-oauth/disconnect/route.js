// app/api/google-oauth/disconnect/route.js
// N3-K1 — «Reiniciar» en Ajustes → Conexiones: borra la conexión de Google Calendar GUARDADA EN DONNIE de quien lo pide, y nada más.
// NO llama a Google (el permiso concedido en la cuenta de Google sigue ahí; se retira desde Google), no toca eventos ni servicios y no puede borrar
// la conexión de otra persona: el usuario sale del token, nunca del cuerpo. `connectedAt` es la conexión que la persona tenía a la vista: si otra
// sesión conectó de nuevo entretanto, no se borra y se responde 409.
import { supabaseAdmin } from '@/lib/supabaseAdmin'

const instant = (v) => (v ? Date.parse(v) : null)

export async function POST(request) {
  try {
    const token = (request.headers.get('authorization') || '').replace('Bearer ', '')
    if (!token) return Response.json({ error: 'No autorizado.' }, { status: 401 })
    const { data: userData, error } = await supabaseAdmin.auth.getUser(token)
    if (error || !userData?.user) return Response.json({ error: 'Sesión inválida.' }, { status: 401 })
    const me = userData.user.id
    const seen = instant((await request.json().catch(() => ({})))?.connectedAt)

    const current = await supabaseAdmin.from('google_calendar_credentials').select('google_email, connected_at').eq('user_id', me).maybeSingle()
    if (current.error) return Response.json({ error: 'No se pudo consultar la conexión.' }, { status: 500 })
    if (!current.data) return Response.json({ removed: false })
    if (instant(current.data.connected_at) !== seen) {
      return Response.json({ error: 'La conexión cambió.', googleEmail: current.data.google_email || null, connectedAt: current.data.connected_at }, { status: 409 })
    }

    let query = supabaseAdmin.from('google_calendar_credentials').delete().eq('user_id', me)
    query = current.data.connected_at ? query.eq('connected_at', current.data.connected_at) : query.is('connected_at', null)
    const removed = await query.select('user_id')
    if (removed.error) return Response.json({ error: 'No se pudo desconectar la cuenta.' }, { status: 500 })
    if (!removed.data?.length) return Response.json({ error: 'La conexión cambió mientras se desconectaba.' }, { status: 409 })
    return Response.json({ removed: true })
  } catch {
    return Response.json({ error: 'No se pudo desconectar la cuenta.' }, { status: 500 })
  }
}
