// lib/folio.js
import { supabase } from './supabaseClient'

// El folio siguiente sale del máximo folio de ese tipo y año, sin contadores que
// se puedan desincronizar. Lo calcula la base (next_quote_folio) porque también
// cuenta las cotizaciones eliminadas, que el navegador no ve: su folio no se reutiliza.
export async function nextFolio(status) {
  const { data, error } = await supabase.rpc('next_quote_folio', { p_status: status })
  if (error || !data) throw new Error('No se pudo calcular el folio. Revisa tu conexión e inténtalo de nuevo.')
  return data
}
