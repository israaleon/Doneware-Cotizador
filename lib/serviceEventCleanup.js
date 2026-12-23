// SOLO servidor (rutas /api/services/*). Retira de Google Calendar el evento de un servicio que no debe tenerlo (cancelado o sin fecha).
// La referencia solo se puede soltar cuando Google CONFIRMA que el evento ya no existe.
import { deleteEvent, deleteUnrecordedEvent } from './googleCalendar'
import { classifySyncError } from './serviceSyncView'

// Nunca lanza. Devuelve { state, unrecorded, error }:
//   state 'none' nada que retirar | 'deleted' | 'already_gone' | 'pending' (no confirmado: conservar y reintentar)
//   unrecorded: se buscó un evento que pudo crearse sin que Donnie recibiera la respuesta (P2)
export async function retireServiceEvent(service) {
  const recorded = !!service.google_event_id
  const cause = service.sync_status === 'error' ? classifySyncError(service.sync_error) : null
  // Sin referencia, solo puede haber un evento huérfano si la última creación falló en Google (no por falta de conexión).
  const unrecorded = !recorded && !!service.calendar_owner && (cause === 'google_error' || cause === 'unknown')
  if (!recorded && !unrecorded) return { state: 'none', unrecorded: false, error: null }
  // Sin dueño del calendario no se puede borrar ni verificar el evento registrado.
  if (!service.calendar_owner) return { state: 'pending', unrecorded: false, error: null }
  try {
    const result = recorded
      ? await deleteEvent(service.calendar_owner, service.google_event_id)
      : await deleteUnrecordedEvent(service.calendar_owner, service.id)
    const confirmed = result === 'deleted' || result === 'already_gone' // un retorno inesperado nunca se toma por borrado
    return { state: confirmed ? result : 'pending', unrecorded, error: null }
  } catch (e) {
    return { state: 'pending', unrecorded, error: String((e && e.message) || '') }
  }
}
