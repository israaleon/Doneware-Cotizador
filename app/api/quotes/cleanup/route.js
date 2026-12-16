// app/api/quotes/cleanup/route.js — reintenta la limpieza pendiente de UNA cotización eliminada (Calendar y archivos).
// Lo que se borra sale exclusivamente de la cola en la base: el navegador solo dice de qué cotización.
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { deleteEvent } from '@/lib/googleCalendar'
import { runQuoteCleanup } from '@/lib/quoteCleanup'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request) {
  try {
    const token = (request.headers.get('authorization') || '').replace('Bearer ', '')
    if (!token) return Response.json({ error: 'No autorizado.' }, { status: 401 })
    const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token)
    if (userError || !userData?.user) return Response.json({ error: 'Sesión inválida.' }, { status: 401 })

    const body = await request.json().catch(() => null)
    const quoteId = body && body.quoteId
    if (typeof quoteId !== 'string' || !UUID.test(quoteId)) return Response.json({ error: 'Falta la cotización.' }, { status: 400 })

    const result = await runQuoteCleanup({ admin: supabaseAdmin, deleteEvent, quoteId })
    if (!result.ok) return Response.json({ error: 'La cotización no está eliminada: no hay nada que limpiar.', code: result.code }, { status: 409 })
    return Response.json(result)
  } catch (err) {
    console.error('[api/quotes/cleanup]', JSON.stringify({ dbCode: err && err.dbCode ? err.dbCode : null }))
    return Response.json({ error: 'No se pudo procesar la limpieza. Lo pendiente se conserva; inténtalo de nuevo.' }, { status: 500 })
  }
}
