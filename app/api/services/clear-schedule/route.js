// app/api/services/clear-schedule/route.js
// Se llama cuando un servicio pasa a "Pendiente de agendar": el cliente aún
// no define fecha, así que no debe quedar fecha ni evento en Google Calendar
// (a diferencia de "Cancelado", este estatus sí espera que más adelante se
// vuelva a agendar).
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { retireServiceEvent } from '@/lib/serviceEventCleanup'
import { apiError, loadQuoteForGuard, guardOperation, updateFailure, logApi } from '@/lib/serviceApiGuard'

export async function POST(request) {
  try {
    const authHeader = request.headers.get('authorization') || ''
    const token = authHeader.replace('Bearer ', '')
    if (!token) return Response.json({ error: 'No autorizado.' }, { status: 401 })
    const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token)
    if (userError || !userData?.user) return Response.json({ error: 'Sesión inválida.' }, { status: 401 })

    const { serviceId } = await request.json()
    if (!serviceId) return Response.json({ error: 'Falta serviceId.' }, { status: 400 })

    const { data: service, error: svcError } = await supabaseAdmin.from('services').select('*').eq('id', serviceId).single()
    if (svcError || !service) return Response.json({ error: 'No se encontró el servicio.' }, { status: 404 })

    // Fase 6.7C-1.3c / Etapa 2 — volver a "pendiente de agendar" sería REACTIVAR un servicio histórico: con la
    // contratación cancelada (o sin poder verificarla) se rechaza ANTES de borrar nada en Google Calendar.
    const { quote, unverified } = await loadQuoteForGuard(supabaseAdmin, service.quote_id)
    if (unverified) return apiError('CONTRACT_UNVERIFIED')
    const blocked = guardOperation('clear', service, quote)
    if (blocked) return apiError(blocked)

    // P1 — el servicio queda sin fecha, pero la referencia al evento solo se borra cuando Google confirma que ya no existe. Si no, se conserva (con el
    // servicio marcado) para reintentar el retiro: volver a llamar esta ruta es idempotente.
    const retired = await retireServiceEvent(service)
    const pending = retired.state === 'pending'
    const eventDeleted = retired.state === 'deleted' || retired.state === 'already_gone'

    const update = { status: 'pendiente_agendar', start_at: null, updated_at: new Date().toISOString() }
    if (!pending) Object.assign(update, { google_event_id: null, google_event_link: null, sync_status: 'no_agendado', sync_error: null })
    else Object.assign(update, { sync_status: 'error', sync_error: retired.error || service.sync_error || 'Google Calendar no confirmó la eliminación del evento.' })
    const saved = updateFailure(await supabaseAdmin.from('services').update(update).eq('id', serviceId).select('id'))

    if (saved) {
      // Si el evento ya se eliminó en Google pero la base no cambió, la discrepancia se reporta (no se oculta):
      // la fila sigue apuntando a un evento que ya no existe. Reintentar es seguro (deleteEvent tolera 404/410).
      const extra = eventDeleted ? { calendarDiscrepancy: 'event_deleted_db_unchanged' } : {}
      logApi('clear-schedule', { serviceId, apiCode: saved.code, dbCode: saved.dbCode, dbMessage: saved.dbMessage, discrepancy: extra.calendarDiscrepancy || null })
      return apiError(saved.code, extra)
    }

    return Response.json({ ok: true, ...(pending ? { calendarWarning: retired.unrecorded ? 'event_check_pending' : 'event_delete_failed' } : {}) })
  } catch (err) {
    return Response.json({ error: err.message || 'Error inesperado.' }, { status: 500 })
  }
}
