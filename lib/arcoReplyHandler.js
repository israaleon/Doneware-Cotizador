// lib/arcoReplyHandler.js — SOLO servidor. Lógica de POST /api/arco/send-reply (enviar un correo al solicitante ARCO desde Donnie).
// Recibe sus dependencias (fábrica de cliente con la sesión del usuario, env, fetch, log): no importa credenciales ni crea clientes,
// así se puede probar con falsos. No usa service_role: todo va con la sesión del usuario (RLS).
//
// Garantías:
//   * Solo usuarios con sesión válida de Donnie.
//   * El DESTINATARIO sale de la base de datos (arco_requests.applicant_email); nunca de lo que envíe el navegador.
//   * El asunto lo fija el servidor («ARCO <folio> — …»); el navegador solo manda el texto del cuerpo.
//   * Se rechaza el envío mientras queden espacios [[…]] sin completar, un cuerpo vacío o > 6000 caracteres, y las solicitudes anonimizadas.
//   * La clave compartida con el Apps Script (ARCO_MAIL_KEY) solo existe en el servidor.
//   * Cada intento (enviado o no) deja constancia en la bitácora de la solicitud con la sesión del usuario (arco_log_email).
//   * Un mismo idEnvio no duplica el correo (el script lo recuerda 6 h): reintentar tras un fallo de red es seguro.
import { buildSubject, hasPlaceholders, BODY_MAX } from './arcoMailTemplates'

const json = (body, status = 200) => Response.json(body, { status })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const SEND_TIMEOUT_MS = 25000

export async function handleSendReply(request, deps) {
  const { userClient, env, fetchImpl, log = () => {} } = deps
  try {
    const token = (request.headers.get('authorization') || '').replace(/^Bearer /i, '').trim()
    if (!token) return json({ error: 'No autorizado.', code: 'UNAUTHORIZED' }, 401)
    // Todo se hace con la SESIÓN del usuario (clave pública + su token): no se necesita service_role. Supabase valida el token y, por RLS,
    // solo un usuario del equipo (authenticated) puede leer arco_requests.
    const db = userClient(token)
    const { data: userData, error: userError } = await db.auth.getUser(token)
    if (userError || !userData?.user) return json({ error: 'Sesión inválida. Vuelve a iniciar sesión.', code: 'UNAUTHORIZED' }, 401)

    let payload
    try { payload = await request.json() } catch { return json({ error: 'Solicitud no válida.', code: 'BAD_REQUEST' }, 400) }
    const id = String(payload?.id || '')
    const body = String(payload?.body ?? '').trim()
    const idEnvio = String(payload?.idEnvio || '').slice(0, 60)
    if (!UUID.test(id)) return json({ error: 'Falta la solicitud.', code: 'BAD_REQUEST' }, 400)
    if (!body) return json({ error: 'Escribe el mensaje.', code: 'EMPTY_BODY' }, 400)
    if (body.length > BODY_MAX) return json({ error: `El mensaje es demasiado largo (máximo ${BODY_MAX} caracteres).`, code: 'BODY_TOO_LONG' }, 400)
    if (hasPlaceholders(body)) return json({ error: 'Completa o borra los espacios entre [[corchetes]] antes de enviar.', code: 'PLACEHOLDERS' }, 400)

    const url = env.ARCO_MAIL_URL, key = env.ARCO_MAIL_KEY
    if (!url || !key || !/^https:\/\/script\.google\.com\//.test(url)) {
      return json({ error: 'El envío de correo aún no está configurado en el servidor (ARCO_MAIL_URL / ARCO_MAIL_KEY).', code: 'NOT_CONFIGURED' }, 503)
    }

    const { data: reqRow, error: readError } = await db.from('arco_requests').select('id, folio, applicant_email, lang, anonymized_at').eq('id', id).maybeSingle()
    if (readError) return json({ error: 'No se pudo leer la solicitud.', code: 'DB_ERROR' }, 500)
    if (!reqRow) return json({ error: 'No se encontró la solicitud.', code: 'NOT_FOUND' }, 404)
    if (reqRow.anonymized_at) return json({ error: 'Los datos de esta solicitud ya fueron eliminados; no se puede escribir al solicitante.', code: 'ANONYMIZED' }, 409)

    const subject = buildSubject(reqRow)
    let sent = false, note = ''
    try {
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), SEND_TIMEOUT_MS)
      let res
      try {
        res = await fetchImpl(url, {
          method: 'POST', redirect: 'follow', signal: ctl.signal, headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ accion: 'responder_arco', clave: key, folio: reqRow.folio, para: reqRow.applicant_email, asunto: subject, cuerpo: body, idEnvio }),
        })
      } finally { clearTimeout(timer) }
      const out = await res.json().catch(() => null)
      if (out && out.ok === true) sent = true
      else note = out && out.error ? `El Apps Script respondió «${String(out.error).slice(0, 60)}»` : 'Respuesta ilegible del Apps Script'
    } catch {
      note = 'Sin confirmación del Apps Script (red o tiempo agotado); el correo pudo haberse enviado'
    }

    // Constancia en la bitácora, con la sesión del usuario (actor correcto). Un fallo aquí NO deshace un envío ya hecho.
    let logged = true
    try {
      const { data: logData, error: logError } = await db.rpc('arco_log_email', { p_id: id, p_ok: sent, p_subject: subject, p_body: body, p_note: sent ? null : note })
      if (logError || (logData && logData.ok === false)) { logged = false; log('arco-reply', { id, step: 'log', code: logError?.code || logData?.error }) }
    } catch { logged = false }

    if (sent) return json({ ok: true, sent: true, logged, ...(logged ? {} : { warning: 'El correo se envió, pero no se pudo registrar en la bitácora. Anótalo como nota.' }) })
    log('arco-reply', { id, step: 'send', note })
    return json({ error: `No se pudo confirmar el envío del correo. ${logged ? 'Quedó anotado en la bitácora. ' : ''}Puedes reintentar: no se duplicará si ya se había enviado.`, code: 'SEND_FAILED', logged }, 502)
  } catch (err) {
    log('arco-reply', { step: 'unexpected', message: String(err?.message || err).slice(0, 120) })
    return json({ error: 'Error inesperado al enviar el correo.', code: 'UNEXPECTED' }, 500)
  }
}
