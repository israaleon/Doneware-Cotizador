'use client'
// Renovar vigencia — publica una versión nueva (mismo registro, folio y enlace) con el contenido intacto y una nueva fecha de vencimiento.
// La lógica vive en lib/quoteRenewal.js (probada); aquí solo se arma la pantalla. La renovación se da por hecha ÚNICAMENTE cuando la
// publicación confirma contra la base; ante un error o una respuesta perdida se ofrece «Verificar resultado» (solo lectura) antes de reintentar.
import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { publishQuoteRevision } from '@/lib/quotePublication'
import { triggerPdfDownload } from '@/lib/pdf'
import { renewQuoteValidity, recoverRenewal } from '@/lib/quoteRenewal'
import { sentenceList } from '@/lib/settingsStatus'
import { formatYmdEs, addDaysYmd, fetchServerToday, instantOfDay, todayMX } from '@/lib/quoteValidity'
import { daysBetween, quotePdfFilename } from '@/lib/quoteRenewalInfo'

const QUICK = [15, 30, 60]

export default function RenewValidity({ rec, config, onClose, onDone }) {
  const [days, setDays] = useState(() => String(Number(config && config.valid_days) > 0 ? config.valid_days : 15))
  const [today, setToday] = useState(() => todayMX()) // lo confirma el servidor al abrir y otra vez al publicar
  const [phase, setPhase] = useState('form') // form | working | done | error | unknown
  const [message, setMessage] = useState('')
  const [result, setResult] = useState(null)
  const busyRef = useRef(false)
  const baseRevisionRef = useRef(rec.content_revision)
  const busy = phase === 'working'
  const target = addDaysYmd(today, days) || ''
  const valid = !!target

  useEffect(() => {
    let alive = true
    fetchServerToday((name) => supabase.rpc(name)).then((r) => { if (alive) setToday(r.today) })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busyRef.current) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const snapshot = rec.company_snapshot
  const snapshotGaps = snapshot ? [['terms', 'términos y condiciones'], ['bank_info', 'datos de pago']].filter(([k]) => !String(snapshot[k] ?? '').trim()).map(([, label]) => label) : []

  async function run() {
    if (busyRef.current || !valid) return
    busyRef.current = true
    setPhase('working'); setMessage('')
    const server = await fetchServerToday((name) => supabase.rpc(name))
    if (server.today !== today) {
      busyRef.current = false
      setToday(server.today); setPhase('error'); setMessage('La fecha de hoy cambió. Revisa la nueva fecha de vencimiento y confirma otra vez; no se publicó nada.')
      return
    }
    const r = await renewQuoteValidity({ row: rec, targetYmd: target, config, publish: publishQuoteRevision, now: instantOfDay(today) })
    busyRef.current = false
    if (r.ok) { setResult(r); setPhase('done'); return }
    setMessage(r.message || 'La renovación no se completó.')
    setPhase(r.unknown ? 'unknown' : 'error')
  }

  async function verify() {
    if (busyRef.current) return
    busyRef.current = true
    setPhase('working'); setMessage('')
    const rec2 = await recoverRenewal({
      quoteId: rec.id, baseRevision: baseRevisionRef.current, targetYmd: target,
      fetchRow: async (id) => { const { data } = await supabase.from('quotes').select('id, lifecycle_status, content_revision, valid_until').eq('id', id).maybeSingle(); return data },
    })
    busyRef.current = false
    if (rec2.state === 'published') { setResult({ validUntil: rec2.row.valid_until, blob: null }); setPhase('done'); return }
    if (rec2.state === 'not_published') { setMessage('La renovación NO llegó a publicarse: la versión anterior sigue igual. Puedes volver a intentarlo sin riesgo de duplicar.'); setPhase('error'); return }
    if (rec2.state === 'changed') { setMessage('La cotización cambió mientras tanto (otra edición o una aceptación). Cierra esta ventana y revisa su estado en Mis cotizaciones.'); setPhase('error'); return }
    setMessage('No se pudo consultar el estado de la cotización. Revisa tu conexión e inténtalo de nuevo.'); setPhase('unknown')
  }

  function finish() { if (phase === 'done' && onDone) onDone(); onClose() }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="rv-title" data-testid="renew-dialog" className="dn-backdrop"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,20,27,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busyRef.current) finish() }}>
      <div className="panel" style={{ width: 'min(560px, 100%)', maxHeight: '90vh', overflow: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <h3 id="rv-title" style={{ margin: 0 }}>Renovar vigencia · {rec.folio}</h3>
          <button className="btn ghost small" onClick={finish} disabled={busy}>Cerrar</button>
        </div>
        <div className="muted" style={{ margin: '6px 0 12px' }} data-testid="renew-previous">{rec.client_name} · vigencia anterior: <strong>venció el {formatYmdEs(rec.valid_until)}</strong></div>

        {phase !== 'done' && (
          <>
            {snapshotGaps.length > 0 && (
              <div className="dn-q-gap" role="status" data-testid="renew-gaps">
                <p style={{ margin: 0 }}><b>Sin {sentenceList(snapshotGaps)}.</b> Esta cotización se publicó sin esa información: el PDF y el enlace renovados se generarán igual, sin ella. Para agregarla usa «Editar cotización».</p>
              </div>
            )}
            <p style={{ marginTop: 0 }}>Se publicará una <strong>versión nueva</strong> con el mismo contenido y la nueva vigencia, marcada como «Cotización renovada». El folio y el enlace son los mismos; el PDF nuevo reemplaza al vigente (los anteriores se conservan como historial).</p>
            <div className="field">
              <label htmlFor="rv-dias">Nueva vigencia: días desde hoy</label>
              <input id="rv-dias" type="number" min="1" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} disabled={busy} data-testid="renew-days" aria-invalid={valid ? undefined : true} />
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' }}>
              {QUICK.map((n) => (
                <button key={n} type="button" className="btn ghost small" disabled={busy} data-testid={`renew-quick-${n}`} onClick={() => setDays(String(n))}>{n} días desde hoy</button>
              ))}
            </div>
            <div className="field">
              <label htmlFor="rv-fecha">O elige la fecha de vencimiento</label>
              <input id="rv-fecha" type="date" min={addDaysYmd(today, 1) || undefined} value={target} onChange={(e) => { const n = daysBetween(today, e.target.value); setDays(n === null ? '' : String(n)) }} disabled={busy} data-testid="renew-date" />
            </div>
            <div className="muted" data-testid="renew-summary" role="status" style={{ minHeight: 20 }}>
              {valid ? <>Nueva fecha de vencimiento: <strong>{formatYmdEs(target)}</strong> (hasta las 24:00, hora de Ciudad de México). Al confirmar se publicará una <strong>nueva revisión</strong> con esa fecha.</> : 'Escribe cuántos días (1 o más) para calcular la nueva fecha.'}
            </div>
          </>
        )}

        {message && <div role="alert" data-testid="renew-message" style={{ margin: '12px 0' }}>{message}</div>}

        {phase === 'done' && (
          <div role="status" data-testid="renew-done">
            <p>Listo: la cotización renovada quedó publicada con su PDF. Vigente hasta el <strong>{formatYmdEs(result && result.validUntil)}</strong>. El mismo enlace ya muestra esta versión. La descarga es opcional: la renovación ya está guardada y puedes bajar el PDF después desde «⋯».</p>
            {result && result.warnings && result.warnings.length > 0 && <p className="muted">{result.warnings.join(' ')}</p>}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
          {(phase === 'form' || phase === 'error') && <button className="btn small" disabled={!valid || busy} onClick={run} data-testid="renew-confirm">Renovar y publicar</button>}
          {phase === 'working' && <button className="btn small" disabled>Publicando…</button>}
          {phase === 'unknown' && <button className="btn small" onClick={verify} data-testid="renew-verify">Verificar resultado</button>}
          {phase === 'done' && result && result.blob && <button className="btn ghost small" onClick={() => triggerPdfDownload(result.blob, quotePdfFilename(result.row || rec))} data-testid="renew-download">Descargar PDF nuevo</button>}
          {phase === 'done' && <button className="btn small" onClick={finish}>Cerrar</button>}
        </div>
        <div className="muted" style={{ marginTop: 12, fontSize: 12 }}>No es posible invalidar archivos ya descargados ni PDF enviados como adjunto: el PDF anterior seguirá existiendo fuera de Donnie, pero ya no se ofrece como vigente.</div>
      </div>
    </div>
  )
}
