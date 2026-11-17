// lib/arcoApi.js — acceso a datos del módulo «Solicitudes ARCO» desde el navegador con la sesión del equipo (cliente anon + JWT del usuario).
// La LECTURA es directa (RLS: solo authenticated); TODA modificación pasa por las funciones arco_* (fase-arco-migracion.sql), que validan y
// dejan bitácora. Nada de service_role aquí.
import { supabase } from './supabaseClient'
import { interpretRpc } from './arcoRequests'

const rpc = async (name, args) => {
  try { return interpretRpc(await supabase.rpc(name, args)) }
  catch { return { ok: false, message: 'No se pudo confirmar la operación. Revisa tu conexión y vuelve a consultar antes de repetirla.' } }
}

export async function listArcoRequests() {
  const { data, error } = await supabase.from('arco_requests').select('*').order('received_at', { ascending: false }).limit(500)
  return error ? { ok: false, message: 'No se pudieron cargar las solicitudes.', rows: [] } : { ok: true, rows: data || [] }
}
export async function getArcoRequest(id) {
  const { data, error } = await supabase.from('arco_requests').select('*').eq('id', id).maybeSingle()
  return error ? { ok: false, message: 'No se pudo cargar la solicitud.', row: null } : { ok: true, row: data }
}
export async function listArcoEvents(id) {
  const { data, error } = await supabase.from('arco_request_events').select('*').eq('request_id', id).order('at', { ascending: true }).order('id', { ascending: true })
  return error ? { ok: false, rows: [] } : { ok: true, rows: data || [] }
}

export const fetchArcoBadge = async () => { const r = await rpc('arco_badge', {}); return r.ok ? r.data : null }
export const listArcoUsers = async () => { const r = await rpc('arco_assignable_users', {}); return r.ok ? (r.data || []) : [] }
export const getArcoSettings = async () => { const r = await rpc('arco_get_settings', {}); return r.ok ? r.data : null }
export const setArcoDefaultAssignee = (userId) => rpc('arco_set_default_assignee', { p_user: userId || null })

export const setArcoStatus = (id, status, note) => rpc('arco_set_status', { p_id: id, p_status: status, p_note: note || null })
export const respondArco = (id, resolution, notes) => rpc('arco_respond', { p_id: id, p_resolution: resolution, p_notes: notes })
export const addArcoNote = (id, text) => rpc('arco_add_note', { p_id: id, p_text: text })
export const assignArco = (id, userId) => rpc('arco_assign', { p_id: id, p_user: userId || null })
export const setArcoIdentity = (id, verified, note) => rpc('arco_set_identity', { p_id: id, p_verified: !!verified, p_note: note || null })
export const extendArco = (id, reason) => rpc('arco_extend', { p_id: id, p_reason: reason })
export const anonymizeArco = (id) => rpc('arco_anonymize', { p_id: id })

// Envía un correo al solicitante desde Donnie (POST /api/arco/send-reply → Apps Script). El destinatario y el asunto los fija el servidor.
// idEnvio: el MISMO valor en los reintentos evita que el correo se mande dos veces. Un tiempo agotado se comunica como resultado DESCONOCIDO.
export async function sendArcoReply(id, body, idEnvio) {
  const unknown = { ok: false, unknown: true, message: 'No se pudo confirmar el envío. Revisa la bitácora de la solicitud; puedes reintentar y no se duplicará si ya salió.' }
  try {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return { ok: false, message: 'Tu sesión expiró. Vuelve a iniciar sesión.' }
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 45000)
    let res
    try {
      res = await fetch('/api/arco/send-reply', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ id, body, idEnvio }) })
    } finally { clearTimeout(timer) }
    const j = await res.json().catch(() => null)
    if (res.ok && j && j.ok) return { ok: true, logged: j.logged !== false, warning: j.warning || '' }
    if (j && j.error) return { ok: false, unknown: j.code === 'SEND_FAILED', message: j.error }
    return unknown
  } catch { return unknown }
}
