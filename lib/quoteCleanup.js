// lib/quoteCleanup.js — SOLO servidor. Procesa la cola de limpieza de UNA cotización eliminada (quote_cleanup_tasks).
// No importa credenciales ni el cliente admin ni Google: quien llama se los pasa, así se prueba con sustitutos.
//
// Reglas: una tarea a la vez, con arrendamiento en la base; una tarea solo se cierra como «hecha» cuando el borrado se
// CONFIRMÓ (Google: borrado o 404/410; Storage: el archivo ya no aparece). Cualquier otra cosa queda «fallida» con un
// código de vocabulario fijo (nunca el mensaje crudo) y conserva sus referencias para reintentar.

const BUCKET = 'quote_documents'
const OPEN_STATES = ['pendiente', 'en_proceso', 'fallida']

async function call(admin, fn, args) {
  const { data, error } = await admin.rpc(fn, args)
  if (error) throw Object.assign(new Error('rpc ' + fn), { dbCode: error.code || null })
  return data
}

// null = confirmado; si no, el código de error.
async function removeFile(admin, path) {
  const cut = path.lastIndexOf('/')
  const dir = path.slice(0, cut)
  const name = path.slice(cut + 1)
  try {
    const bucket = admin.storage.from(BUCKET)
    const removed = await bucket.remove([path])
    if (removed.error) return 'storage_error'
    // Storage puede responder éxito sin haber borrado: se comprueba.
    const listed = await bucket.list(dir, { limit: 100, search: name })
    if (listed.error || !Array.isArray(listed.data)) return 'storage_error'
    return listed.data.some((o) => o.name === name) ? 'storage_no_borrado' : null
  } catch {
    return 'storage_error'
  }
}

async function removeEvent(deleteEvent, task) {
  if (!task.owner_id) return 'sin_propietario' // no se sabe en qué calendario está: ni se borra ni se da por borrado
  try {
    const result = await deleteEvent(task.owner_id, task.event_id)
    return result === 'deleted' || result === 'already_gone' ? null : 'google_error'
  } catch (e) {
    return /token de Google|conect/i.test(String((e && e.message) || '')) ? 'google_sin_conexion' : 'google_error'
  }
}

export async function runQuoteCleanup({ admin, deleteEvent, quoteId, maxTasks = 25, budgetMs = 8000, now = Date.now }) {
  const started = now()
  const tried = []
  let done = 0
  let failed = 0
  let swept = false
  while (tried.length < maxTasks && now() - started < budgetMs) {
    const claim = await call(admin, 'quote_cleanup_claim', { p_quote_id: quoteId, p_skip: tried })
    if (claim && claim.code === 'not_deleted') return { ok: false, code: 'not_deleted' }
    const task = claim && claim.task
    if (!task) {
      // Antes de terminar, se mira una vez más la carpeta: una subida en vuelo pudo llegar después de eliminar.
      if (swept) break
      swept = true
      if (!(await call(admin, 'quote_cleanup_sweep', { p_quote_id: quoteId }))) break
      continue
    }
    tried.push(task.id)
    const errorCode = task.kind === 'calendar' ? await removeEvent(deleteEvent, task) : await removeFile(admin, task.target)
    const closed = await call(admin, 'quote_cleanup_finish', { p_task_id: task.id, p_lease: task.lease, p_ok: !errorCode, p_error_code: errorCode })
    if (closed && !errorCode) done += 1
    else failed += 1
  }
  // El resultado sale de la base, no de lo que hizo esta pasada: mientras quede algo abierto NO está completa.
  const { data, error } = await admin.from('quote_cleanup_tasks').select('id').eq('quote_id', quoteId).in('status', OPEN_STATES)
  if (error || !Array.isArray(data)) throw new Error('estado de la cola')
  return { ok: true, done, failed, remaining: data.length }
}
