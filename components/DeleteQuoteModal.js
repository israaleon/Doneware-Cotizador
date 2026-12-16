// components/DeleteQuoteModal.js — confirmación de eliminación de una cotización: qué desaparece, qué se conserva y qué limpieza se solicita.
'use client'
import { useEffect, useRef, useState } from 'react'
import DonnieModal from './DonnieModal'
import { supabase } from '@/lib/supabaseClient'
import { DELETE_REASON_MAX, DELETE_ERRORS, deleteModalCopy, requestQuoteDelete } from '@/lib/quoteDelete'

// receipts = recibos de la cotización (para nombrarlos). onClose() sin eliminar · onDeleted({ pending }) · onStale() = hay que releer la lista.
export default function DeleteQuoteModal({ rec, receipts = [], onClose, onDeleted, onStale }) {
  const [info, setInfo] = useState({ status: 'loading', services: [] })
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [closed, setClosed] = useState(false) // rechazo definitivo: ya no se puede confirmar
  const busyRef = useRef(false)
  const requestRef = useRef(null) // el MISMO id en cada reintento: doble clic y respuesta perdida no duplican nada

  const [attempt, setAttempt] = useState(0)
  useEffect(() => { requestRef.current = crypto.randomUUID() }, [])
  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const { data, error: readError } = await supabase.from('services').select('status, google_event_id').eq('quote_id', rec.id)
        if (active) setInfo(readError ? { status: 'error', services: [] } : { status: 'ready', services: data || [] })
      } catch { if (active) setInfo({ status: 'error', services: [] }) }
    })()
    return () => { active = false }
  }, [rec.id, attempt])

  const copy = deleteModalCopy(rec, { services: info.services, receipts })
  const reasonMissing = copy.reasonRequired && !reason.trim()
  const blocked = closed || !!copy.blocked

  async function confirm() {
    if (busyRef.current || blocked || info.status !== 'ready') return
    if (reasonMissing) { setError(DELETE_ERRORS.reason_required); return }
    busyRef.current = true; setBusy(true); setError('')
    const r = await requestQuoteDelete(supabase, { quoteId: rec.id, requestId: requestRef.current, revision: rec.content_revision ?? null, reason: reason.trim() })
    busyRef.current = false; setBusy(false)
    if (r.ok) { onDeleted(r); return }
    setError(r.message)
    if (!r.unknown && r.code !== 'failed' && r.code !== 'reason_required' && r.code !== 'reason_too_long') { setClosed(true); onStale() }
  }

  return (
    <DonnieModal
      open id="dn-del-quote" tone="danger" icon="alert" busy={busy} onCancel={() => { if (!busyRef.current) onClose() }}
      title={`¿Eliminar ${rec.folio}?`}
      actions={<>
        <button type="button" className="dn-h-btn" data-autofocus onClick={onClose} disabled={busy}>{blocked ? 'Cerrar' : 'Conservar'}</button>
        {!blocked && <button type="button" className="dn-h-btn dn-h-danger" data-testid="del-confirm" onClick={confirm} disabled={busy || info.status !== 'ready'}>{busy ? 'Eliminando…' : 'Eliminar cotización'}</button>}
      </>}
    >
      <div className="dn-del-body" data-testid="del-body">
        {info.status === 'loading' && <p role="status">Comprobando sus servicios…</p>}
        {info.status === 'error' && (
          <p className="dn-modal-err" role="alert">No se pudieron comprobar sus servicios. <button type="button" className="dn-h-link" onClick={() => { setInfo({ status: 'loading', services: [] }); setAttempt((n) => n + 1) }}>Reintentar</button></p>
        )}
        {info.status === 'ready' && (copy.blocked ? <p className="dn-modal-err" role="alert">{copy.blocked}</p> : (
          <>
            <h4>Qué desaparece</h4>
            <ul>{copy.disappears.map((t) => <li key={t}>{t}</li>)}</ul>
            <h4>Qué se conserva</h4>
            <ul>{copy.keeps.map((t) => <li key={t}>{t}</li>)}</ul>
            <h4>Limpieza que se solicitará</h4>
            <ul>{copy.cleanup.map((t) => <li key={t}>{t}</li>)}</ul>
            <label className="dn-del-reason">
              <span>Motivo {copy.reasonRequired ? '(obligatorio)' : '(opcional)'}</span>
              <textarea rows={2} value={reason} maxLength={DELETE_REASON_MAX} onChange={(e) => { setReason(e.target.value); setError('') }} disabled={busy || closed} aria-required={copy.reasonRequired} />
            </label>
            <p className="dn-del-final">No se puede deshacer.</p>
          </>
        ))}
        {error && <p className="dn-modal-err" role="alert" data-testid="del-error">{error}</p>}
      </div>
    </DonnieModal>
  )
}
