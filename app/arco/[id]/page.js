// app/arco/[id]/page.js — detalle y seguimiento de una solicitud ARCO. Todo cambio pasa por las funciones arco_* (validan y dejan bitácora).
// Los documentos de identidad NO se guardan aquí: se piden por correo y se eliminan al concluir la verificación; aquí solo queda la constancia.
'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  getArcoRequest, listArcoEvents, listArcoUsers, setArcoStatus, respondArco, addArcoNote, assignArco, setArcoIdentity, extendArco, anonymizeArco, sendArcoReply,
} from '@/lib/arcoApi'
import {
  STATUS_LABEL, STATUS_BADGE, RESOLUTION_LABEL, CAPACITY_LABEL, EVENT_LABEL, isOpen, isClosed, dueState, formatDate, formatDateTime, shortUser, mailtoToApplicant,
} from '@/lib/arcoRequests'
import { MAIL_TEMPLATES, buildBody, buildSubject, hasPlaceholders, suggestedTemplate, BODY_MAX } from '@/lib/arcoMailTemplates'

const RESOLUTION_HINT = {
  total: 'Se atendió todo lo solicitado. Explica qué se hizo y cómo se entregó o ejecutó.',
  parcial: 'Solo parte procede. Indica qué datos o tratamientos quedan fuera y POR QUÉ (art. 33 de la Ley).',
  negada: 'No procede. Indica la causa prevista en la Ley (p. ej. falta de acreditación, datos que no tenemos, derechos de terceros) y el motivo (art. 33).',
}

export default function ArcoDetallePage() {
  const { id } = useParams()
  const router = useRouter()
  const [r, setR] = useState(null)
  const [events, setEvents] = useState([])
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [note, setNote] = useState('')
  const [identityNote, setIdentityNote] = useState('')
  const [extReason, setExtReason] = useState('')
  const [resolution, setResolution] = useState('total')
  const [respNotes, setRespNotes] = useState('')
  const [mailKey, setMailKey] = useState('')      // plantilla elegida ('' = aún no se elige)
  const [mailBody, setMailBody] = useState('')
  const [mailDirty, setMailDirty] = useState(false)
  const [mailSending, setMailSending] = useState(false)
  const [mailConfirm, setMailConfirm] = useState(false) // confirmación en pantalla (los cuadros nativos pueden estar bloqueados)
  const [mailMsg, setMailMsg] = useState(null)         // resultado del envío, junto al botón
  const [mailId, setMailId] = useState('')        // mismo idEnvio en los reintentos: el correo no se duplica

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([getArcoRequest(id), listArcoEvents(id)])
    if (!a.ok) setMsg({ ok: false, text: a.message })
    setR(a.row); setEvents(b.rows); setLoading(false)
  }, [id])
  useEffect(() => {
    let alive = true
    ;(async () => {
      const [a, b] = await Promise.all([getArcoRequest(id), listArcoEvents(id)])
      if (!alive) return
      if (!a.ok) setMsg({ ok: false, text: a.message })
      setR(a.row); setEvents(b.rows); setLoading(false)
    })()
    listArcoUsers().then((u) => { if (alive) setUsers(u) })
    return () => { alive = false }
  }, [id])

  const emailOf = useMemo(() => Object.fromEntries(users.map((u) => [u.id, u.email])), [users])

  // Ejecuta una operación, muestra el resultado y vuelve a leer (la base es la fuente de verdad).
  async function run(fn, okText, after) {
    if (busy) return
    setBusy(true); setMsg(null)
    const res = await fn()
    setMsg(res.ok ? { ok: true, text: okText } : { ok: false, text: res.message })
    if (res.ok && after) after(res)
    await load()
    setBusy(false)
  }

  if (loading) return <div className="muted" style={{ padding: 20 }}>Cargando…</div>
  if (!r) return (
    <div>
      <button className="btn ghost small" onClick={() => router.push('/arco')}>← Solicitudes ARCO</button>
      <div className="panel" style={{ marginTop: 14 }}>{msg?.text || 'No se encontró la solicitud.'}</div>
    </div>
  )

  const closed = isClosed(r.status)
  const anonymized = !!r.anonymized_at
  const d = dueState(r)
  const mailto = mailtoToApplicant(r)

  return (
    <div>
      <button className="btn ghost small" onClick={() => router.push('/arco')}>← Solicitudes ARCO</button>
      <h2 className="pagetitle" style={{ marginTop: 12 }}>
        {r.folio} <span className={`badge ${STATUS_BADGE[r.status]}`} style={{ verticalAlign: 'middle' }}>{(STATUS_LABEL[r.status] || r.status).toUpperCase()}</span>
      </h2>
      <div className="pagesub">
        Recibida el {formatDateTime(r.received_at)} · <span className={`arco-due ${d.kind}`}>{d.label}</span>
        {isOpen(r.status) ? <> (límite {formatDate(r.extended_due_on || r.respond_due_on)}{r.extended ? ', plazo ampliado' : ''})</> : null}
      </div>
      {msg && <div className={`arco-msg ${msg.ok ? 'ok' : 'err'}`} role="status" style={{ marginTop: 12 }}>{msg.text}</div>}

      <div className="arco-grid" style={{ marginTop: 14 }}>
        <div>
          <div className="panel">
            <h3>Solicitud</h3>
            <dl className="arco-dl">
              <dt>Solicitante</dt><dd>{r.applicant_name}</dd>
              <dt>Calidad</dt><dd>{CAPACITY_LABEL[r.capacity]}{r.capacity === 'representante' ? ` de ${r.data_subject_name || '—'}` : ''}</dd>
              <dt>Correo</dt><dd>{anonymized ? r.applicant_email : <a href={`mailto:${r.applicant_email}`}>{r.applicant_email}</a>}</dd>
              <dt>Teléfono</dt><dd>{r.applicant_phone || '—'}</dd>
              <dt>Derechos</dt><dd>{(r.rights || []).join(', ')}{r.access_all ? ' — pide acceso a TODOS sus datos' : ''}</dd>
              <dt>Descripción</dt><dd className="arco-pre">{r.description || (anonymized ? '(eliminada)' : '(sin descripción)')}</dd>
              <dt>Idioma</dt><dd>{r.lang === 'en' ? 'Inglés' : 'Español'}</dd>
              <dt>Aviso mostrado</dt><dd>versión {r.notice_version || '—'}</dd>
              <dt>Origen</dt><dd className="cell-ell">{r.origin || '—'}</dd>
              <dt>Identidad</dt><dd>{r.identity_verified_at ? `Verificada el ${formatDateTime(r.identity_verified_at)}${emailOf[r.identity_verified_by] ? ' por ' + shortUser(emailOf[r.identity_verified_by]) : ''}` : 'Pendiente de verificar'}</dd>
              {closed && <><dt>Resolución</dt><dd>{RESOLUTION_LABEL[r.resolution]} — {formatDateTime(r.responded_at)}</dd></>}
              {closed && r.resolution_notes && <><dt>Motivo / resultado</dt><dd className="arco-pre">{r.resolution_notes}</dd></>}
              {closed && r.execute_due_on && <><dt>Hacerla efectiva antes de</dt><dd>{formatDate(r.execute_due_on)} (15 días hábiles tras responder)</dd></>}
              {r.extended && <><dt>Ampliación</dt><dd className="arco-pre">{r.extension_reason || '(eliminada)'}</dd></>}
            </dl>
            {mailto && !closed && (
              <div className="arco-actions"><a className="btn ghost small" href={mailto}>Escribir al solicitante pidiendo identificación</a></div>
            )}
          </div>

          <div className="panel">
            <h3>Bitácora</h3>
            <ul className="arco-timeline">
              {events.map((e) => (
                <li key={e.id}>
                  <div><span className="k">{EVENT_LABEL[e.kind] || e.kind}</span> <span className="w">· {formatDateTime(e.at)}{e.actor ? ` · ${shortUser(emailOf[e.actor])}` : ' · sistema'}</span></div>
                  {e.detail ? <div className="arco-pre">{e.detail}</div> : null}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div>
          {!anonymized && (
            <div className="panel">
              <h3>Gestión</h3>

              <div className="arco-block" style={{ borderTop: 0, paddingTop: 0, marginTop: 0 }}>
                <h4>Responsable</h4>
                <select aria-label="Responsable" value={r.assigned_to || ''} disabled={busy} onChange={(e) => run(() => assignArco(r.id, e.target.value || null), 'Responsable actualizado.')}>
                  <option value="">Sin asignar</option>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.email}</option>)}
                </select>
              </div>

              {isOpen(r.status) && (
                <div className="arco-block">
                  <h4>Estatus</h4>
                  <div className="arco-actions" style={{ marginTop: 0 }}>
                    {['identidad_solicitada', 'en_tramite'].filter((s) => s !== r.status).map((s) => (
                      <button key={s} className="btn ghost small" disabled={busy} onClick={() => run(() => setArcoStatus(r.id, s), `Estatus: ${STATUS_LABEL[s]}.`)}>Marcar «{STATUS_LABEL[s]}»</button>
                    ))}
                    {r.status !== 'nueva' && <button className="btn ghost small" disabled={busy} onClick={() => run(() => setArcoStatus(r.id, 'nueva'), 'Estatus: Nueva.')}>Volver a «Nueva»</button>}
                  </div>
                </div>
              )}

              <div className="arco-block">
                <h4>Identidad y representación</h4>
                <div className="arco-hint">No se guardan documentos aquí: bórralos del correo al concluir la verificación. Solo se anota la constancia.</div>
                <input type="text" aria-label="Nota de la verificación" placeholder="Qué se verificó (p. ej. INE vigente)" value={identityNote} onChange={(e) => setIdentityNote(e.target.value)} maxLength={300} />
                <div className="arco-actions">
                  {!r.identity_verified_at
                    ? <button className="btn teal small" disabled={busy} onClick={() => run(() => setArcoIdentity(r.id, true, identityNote), 'Identidad marcada como verificada.', () => setIdentityNote(''))}>Marcar identidad verificada</button>
                    : <button className="btn ghost small" disabled={busy} onClick={() => run(() => setArcoIdentity(r.id, false, identityNote), 'Verificación retirada.', () => setIdentityNote(''))}>Retirar verificación</button>}
                </div>
              </div>

              <div className="arco-block">
                <h4>Agregar nota</h4>
                <textarea rows={2} aria-label="Nota" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1500} />
                <div className="arco-actions"><button className="btn ghost small" disabled={busy || !note.trim()} onClick={() => run(() => addArcoNote(r.id, note), 'Nota agregada.', () => setNote(''))}>Guardar nota</button></div>
              </div>

              {isOpen(r.status) && !r.extended && (
                <div className="arco-block">
                  <h4>Ampliar el plazo (una sola vez)</h4>
                  <div className="arco-hint">La Ley permite ampliar una vez, por un periodo igual, si las circunstancias lo justifican (el plazo pasa a 40 días hábiles). Avisa al solicitante el motivo antes de que venza el plazo original.</div>
                  <textarea rows={2} aria-label="Justificación de la ampliación" value={extReason} onChange={(e) => setExtReason(e.target.value)} maxLength={1500} />
                  <div className="arco-actions">
                    <button className="btn ghost small" disabled={busy || extReason.trim().length < 10}
                      onClick={() => { if (window.confirm('La ampliación solo puede hacerse UNA vez. ¿Ampliar el plazo de respuesta?')) run(() => extendArco(r.id, extReason), 'Plazo ampliado.', () => setExtReason('')) }}>Ampliar plazo</button>
                  </div>
                </div>
              )}

              {isOpen(r.status) && (
                <div className="arco-block">
                  <h4>Responder y cerrar</h4>
                  <select aria-label="Resolución" value={resolution} onChange={(e) => setResolution(e.target.value)}>
                    {Object.entries(RESOLUTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  <div className="arco-hint">{RESOLUTION_HINT[resolution]}</div>
                  <textarea rows={4} aria-label="Motivo o resultado" value={respNotes} onChange={(e) => setRespNotes(e.target.value)} maxLength={1500} />
                  {!r.identity_verified_at && <div className="arco-hint" style={{ color: 'var(--red)' }}>La identidad aún no está marcada como verificada. Si no se logró acreditar, la respuesta correcta es «No procede» por falta de acreditación.</div>}
                  <div className="arco-actions">
                    <button className="btn teal small" disabled={busy || respNotes.trim().length < 10}
                      onClick={() => { if (window.confirm('Se cerrará la solicitud con esta resolución. Recuerda comunicar la respuesta al solicitante por correo. ¿Continuar?')) run(() => respondArco(r.id, resolution, respNotes), 'Solicitud cerrada. Comunica la respuesta al solicitante por correo.', () => setRespNotes('')) }}>Cerrar solicitud</button>
                  </div>
                </div>
              )}

              {closed && (
                <div className="arco-block">
                  <h4>Retención</h4>
                  <div className="arco-hint">Cuando concluya el periodo de conservación del aviso de privacidad (24 meses desde que se respondió, criterio del responsable), elimina los datos personales de esta solicitud. Quedan solo el folio, los derechos, las fechas y la resolución. No se puede deshacer.</div>
                  <div className="arco-actions">
                    <button className="btn ghost small" disabled={busy}
                      onClick={() => { if (window.confirm('Se borrarán el nombre, correo, teléfono, descripción y notas de esta solicitud. No se puede deshacer. ¿Continuar?')) run(() => anonymizeArco(r.id), 'Datos personales eliminados.') }}>Eliminar datos personales</button>
                  </div>
                </div>
              )}
            </div>
          )}
          {!anonymized && (
            <div className="panel">
              <h3>Responder al solicitante por correo</h3>
              <div className="arco-hint">Se envía desde donewarecontacto@gmail.com y las respuestas llegan allí. No se envían archivos adjuntos: para Acceso, pega los datos en el mensaje. Cada envío queda en la bitácora.</div>
              <dl className="arco-dl" style={{ marginBottom: 10 }}>
                <dt>Para</dt><dd>{r.applicant_email}</dd>
                <dt>Asunto</dt><dd>{buildSubject(r)}</dd>
              </dl>
              <select aria-label="Plantilla del correo" value={mailKey} disabled={mailSending}
                onChange={(e) => {
                  const k = e.target.value
                  if (mailDirty && !window.confirm('Cambiar de plantilla reemplaza lo que escribiste. ¿Continuar?')) return
                  setMailKey(k); setMailBody(k ? buildBody(k, r) : ''); setMailDirty(false); setMailId(''); setMailConfirm(false); setMailMsg(null)
                }}>
                <option value="">Elige una plantilla…</option>
                {MAIL_TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.label}{t.key === suggestedTemplate(r) ? ' (sugerida)' : ''}</option>)}
              </select>
              {mailMsg && <div className={`arco-msg ${mailMsg.ok ? 'ok' : 'err'}`} role="status" style={{ marginTop: 8 }}>{mailMsg.text}</div>}
              {mailKey && (
                <>
                  <textarea rows={14} aria-label="Mensaje" style={{ marginTop: 8 }} value={mailBody} maxLength={BODY_MAX} disabled={mailSending}
                    onChange={(e) => { setMailBody(e.target.value); setMailDirty(true) }} />
                  <div className="arco-hint">
                    {mailBody.length} / {BODY_MAX} caracteres.
                    {hasPlaceholders(mailBody) ? <span style={{ color: 'var(--red)' }}> Completa o borra los espacios entre [[corchetes]] para poder enviar.</span> : null}
                  </div>
                  <div className="arco-actions">
                    {!mailConfirm ? (
                      <button className="btn teal small" disabled={mailSending || !mailBody.trim() || hasPlaceholders(mailBody)}
                        onClick={() => { setMailMsg(null); setMailConfirm(true) }}>Enviar correo</button>
                    ) : (
                      <>
                        <span style={{ alignSelf: 'center' }}>Se enviará este correo a <b>{r.applicant_email}</b>.</span>
                        <button className="btn teal small" disabled={mailSending}
                          onClick={async () => {
                            setMailSending(true); setMailMsg(null)
                            const idEnvio = mailId || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2))
                            setMailId(idEnvio)
                            const res = await sendArcoReply(r.id, mailBody, idEnvio)
                            setMailConfirm(false)
                            if (res.ok) { setMailMsg({ ok: true, text: res.warning || 'Correo enviado al solicitante y registrado en la bitácora.' }); setMailKey(''); setMailBody(''); setMailDirty(false); setMailId('') }
                            else { setMailMsg({ ok: false, text: res.message }); if (!res.unknown) setMailId('') }
                            await load()
                            setMailSending(false)
                          }}>{mailSending ? 'Enviando…' : 'Sí, enviar'}</button>
                        <button className="btn ghost small" disabled={mailSending} onClick={() => setMailConfirm(false)}>Cancelar</button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          {anonymized && <div className="panel"><h3>Gestión</h3><div className="muted">Los datos personales de esta solicitud ya fueron eliminados el {formatDateTime(r.anonymized_at)}.</div></div>}
        </div>
      </div>
    </div>
  )
}
