// lib/historialUrl.js — filtros con los que se puede ABRIR «Mis cotizaciones» desde fuera (tarjetas del resumen de Inicio). Lógica pura.
// Solo se admiten valores conocidos; cualquier otro se ignora y la lista abre como siempre.
const STATES = ['cotizacion', 'contratado', 'cancelado']

export const historialStateHref = (state) => `/historial?estado=${state}`
export const PENDING_SERVICES_HREF = '/historial?agendar=pendiente'

// params = URLSearchParams (o cualquier objeto con get). → { state: 'cotizacion'|'contratado'|'cancelado'|null, pendingServices: boolean }
export function historialFiltersFrom(params) {
  const state = params && params.get('estado')
  return { state: STATES.includes(state) ? state : null, pendingServices: !!params && params.get('agendar') === 'pendiente' }
}

// Cotizaciones que tienen al menos un servicio pendiente de agendar (mismo criterio services.status que cuenta Inicio).
export function pendingServiceQuotes(services) {
  const ids = new Set()
  let count = 0
  for (const s of services || []) {
    if (s.status !== 'pendiente_agendar') continue
    count += 1
    if (s.quote_id) ids.add(s.quote_id)
  }
  return { ids, count }
}
