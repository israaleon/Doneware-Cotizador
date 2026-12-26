// app/servicios/nuevo/page.js
// N3-J — Agendar servicio con el estilo Donnie. Misma lógica de seguridad que antes (cotización validada ANTES de mostrar el formulario, plazos, resultado
// desconocido, nunca se repite el INSERT ni la sincronización). Cambios: franja de conexión de Google Calendar ANTES de guardar, aviso en la propia pantalla
// (DonnieModal) en vez de alert() nativo y mensajes de fallo por causa.
'use client'
import { useEffect, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { durationToMinutes } from '@/lib/serviceStatus'
import { loadNewServiceTarget, validateQuoteForNewService, verifyQuoteForNewService } from '@/lib/serviceGuard'
import { newServiceSyncAlertText, describeServiceWriteError, describeUnconfirmedOperation, isInfrastructureFailure } from '@/lib/serviceApiMessages'
import { withDeadline, fetchServiceApi } from '@/lib/serviceRequest'
import { instantFromInput } from '@/lib/businessTime'
import { fiscalCompact, clientSnapshotOf } from '@/lib/fiscalDisplay'
import { fetchCalendarConnection, describeConnection, syncContextOf, isNotConnected } from '@/lib/calendarConnection'
import FiscalLines from '@/components/FiscalLines'
import DonnieIcon from '@/components/DonnieIcon'
import DonnieModal from '@/components/DonnieModal'
import DonnieDateTime from '@/components/DonnieDateTime'
import { useServiceLeave } from '@/components/useServiceLeave'

// Clave de la carga actual: distingue "selector" de cada ?quoteId= para no mostrar nunca un resultado de otra URL.
const keyOf = (quoteIdParam) => (quoteIdParam === null ? '__pick__' : quoteIdParam)

function ConnectionBand({ conn }) {
  const d = describeConnection(conn, { hasEvent: false })
  return (
    <div className="dn-a-band" data-tone={d.tone} role="status" data-testid="conn-band">
      <DonnieIcon name={d.tone === 'ok' ? 'check' : 'alert'} />
      <div className="dn-a-band-main"><b>Google Calendar</b>{d.text}<small>{d.note}</small></div>
      {d.action && <div className="dn-a-band-acts"><a className="dn-h-btn" href={d.action.href} target="_blank" rel="noopener">{d.action.label}</a></div>}
    </div>
  )
}

function NuevoServicioInner() {
  const router = useRouter()
  const params = useSearchParams()
  const quoteIdParam = params.get('quoteId')

  // Fase 6.7C-1.3c / Etapa 1 — la cotización se valida (UUID, existencia, status='cotizacion' y lifecycle_status='contratado') ANTES de mostrar el formulario.
  const [target, setTarget] = useState(null)   // { key, kind: 'picklist'|'form'|'blocked'|'error', ... } de la última respuesta
  const [picked, setPicked] = useState(null)   // { key, quote } elegida en el selector
  const [form, setForm] = useState({ serviceType: '', startAt: '', durationValue: 1, durationUnit: 'horas', address: '', notes: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [conn, setConn] = useState(null)
  const [after, setAfter] = useState(null)     // { serviceId, text } — el servicio YA se guardó pero hay algo que avisar antes de abrirlo

  useEffect(() => {
    let cancelled = false
    const key = keyOf(quoteIdParam)
    loadNewServiceTarget(supabase, quoteIdParam).then((r) => {
      if (cancelled) return                       // respuesta rezagada de otra URL: se descarta
      setTarget({ key, ...r })
      if (r.kind === 'form') setForm((f) => ({ ...f, address: r.quote.client_address || '' }))
    })
    return () => { cancelled = true }
  }, [quoteIdParam])

  // Conexión de Calendar (solo lectura). Si falla, la franja lo dice sin bloquear nada. Se relee al volver a la ventana (la conexión se hace en otra pestaña).
  useEffect(() => {
    let cancelled = false
    const read = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        const c = session?.access_token ? await fetchCalendarConnection(session.access_token) : { ok: false }
        if (!cancelled) setConn(c)
      } catch { if (!cancelled) setConn({ ok: false }) }
    }
    read()
    window.addEventListener('focus', read)
    return () => { cancelled = true; window.removeEventListener('focus', read) }
  }, [])

  const ready = target && target.key === keyOf(quoteIdParam) ? target : null
  const pickedHere = picked && picked.key === keyOf(quoteIdParam) ? picked.quote : null
  const quote = pickedHere || (ready && ready.kind === 'form' ? ready.quote : null)

  // «Regresar» + aviso de cambios sin guardar (ajuste 1). Sin cotización elegida todavía no hay nada que perder.
  const dirty = !!quote && (form.serviceType.trim() !== '' || form.startAt !== '' || form.notes.trim() !== '' || form.durationValue !== 1 || form.durationUnit !== 'horas' || form.address !== (quote.client_address || ''))
  const { goBack, leaveModal } = useServiceLeave(dirty, '/servicios')
  const backButton = <div className="dn-a-backrow"><button type="button" className="dn-h-btn dn-h-sm dn-a-back" data-testid="back" onClick={goBack}><DonnieIcon name="left" />Regresar</button></div>

  function pickQuote(q) {
    const v = validateQuoteForNewService(q)
    if (!v.ok) { setError(v.message); return }
    setError('')
    setPicked({ key: keyOf(quoteIdParam), quote: q })
    setForm((f) => ({ ...f, address: q.client_address || '' }))
  }

  async function handleSave() {
    if (!quote) return
    const local = validateQuoteForNewService(quote)
    if (!local.ok) { setError(local.message); return }
    setError('')
    setSaving(true)

    // Etapa 2.2a — qué se puede afirmar si algo lanza una excepción: 'not_started' (aún no se insertó nada) o 'write_unknown' (el INSERT pudo aplicarse sin
    // que llegara la respuesta). Nunca se repite el INSERT ni la sincronización. `finally` garantiza que Guardar no quede en "Guardando…".
    // Etapa 2.2b — cada espera de red tiene plazo (lib/serviceRequest.js): al vencer se trata como una excepción más (resultado desconocido).
    let stage = 'not_started'
    try {
      // Re-valida el estado contractual justo antes de insertar (puede haberse cancelado con la pantalla abierta). Mejor esfuerzo desde el navegador.
      const check = await withDeadline(() => verifyQuoteForNewService(supabase, quote.id))
      if (!check.ok) { setError(check.message); return }

      const startAtIso = instantFromInput(form.startAt) // hora de Ciudad de México
      const payload = {
        quote_id: quote.id,
        client_id: quote.client_id,
        service_type: form.serviceType,
        address: form.address,
        notes: form.notes,
        duration_value: form.durationValue === '' ? null : form.durationValue,
        duration_unit: form.durationUnit,
        duration_minutes: durationToMinutes(form.durationValue, form.durationUnit) || 60,
        start_at: startAtIso,
        status: startAtIso ? 'agendado' : 'pendiente_agendar',
      }

      const { data: { session } } = await withDeadline(() => supabase.auth.getSession())
      // N3-K1: sin Google conectado (comprobado ahora) no se intenta sincronizar y no se asigna calendario: el servicio queda solo en Donnie.
      let offline = false
      if (startAtIso) {
        const now = session?.access_token ? await fetchCalendarConnection(session.access_token) : { ok: false }
        setConn(now)
        offline = isNotConnected(now)
        if (!offline) payload.calendar_owner = session?.user?.id
      }

      stage = 'write_unknown'
      const { data: created, error: insertError, status: insertStatus } = await withDeadline((signal) => supabase.from('services').insert(payload).select().single().abortSignal(signal))

      if (insertError) {
        if (insertError.code === '23505') {
          setError('Esta cotización ya tiene un servicio agendado.')
          // Solo para llevar a la persona al servicio existente: si esta consulta falla o vence el plazo, el aviso de arriba basta.
          let existing = null
          try { ({ data: existing } = await withDeadline((signal) => supabase.from('services').select('id').eq('quote_id', quote.id).single().abortSignal(signal))) } catch { existing = null }
          if (existing) router.replace(`/servicios/${existing.id}`)
          return
        }
        // Mensaje seguro, nunca el texto crudo de PostgreSQL. Sin respuesta HTTP el INSERT pudo aplicarse.
        setError(describeServiceWriteError(insertError, insertStatus).message)
        return
      }
      stage = 'saved'

      if (offline) {
        setAfter({ serviceId: created.id, text: 'Se guardó solo en Donnie, sin sincronizar: tu Google Calendar no está conectado, así que no se creó ningún evento.\n\nPara crearlo, conecta tu cuenta en Ajustes → Conexiones, abre este servicio y pulsa «Reintentar sincronización».' })
        return
      }

      if (startAtIso) {
        let res = null
        let notice = null
        try {
          res = await fetchServiceApi('/api/services/sync-calendar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
            body: JSON.stringify({ serviceId: created.id }),
          })
        } catch {
          // El servicio YA se guardó pero no hay respuesta de la sincronización (red caída o plazo vencido; el plazo no cancela el trabajo del servidor): se
          // avisa sin afirmar éxito ni fracaso y se navega al servicio creado para que NO se vuelva a crear. No se reintenta.
          notice = describeUnconfirmedOperation('calendar_after_save').message
        }
        if (res && !res.ok) {
          // El servicio YA se guardó. El mensaje (causa, discrepancia, compensación) se ve en esta pantalla antes de abrir el servicio.
          notice = isInfrastructureFailure(res) ? describeUnconfirmedOperation('calendar_after_save').message : newServiceSyncAlertText(res.body, syncContextOf(conn))
        }
        if (notice) { setAfter({ serviceId: created.id, text: notice }); return }
      }

      router.replace(`/servicios/${created.id}`)
    } catch {
      setError(describeUnconfirmedOperation(stage === 'saved' ? 'calendar_after_save' : stage).message)
    } finally {
      setSaving(false)
    }
  }

  const modal = (
    <DonnieModal
      open={!!after} title="El servicio se guardó" icon="alert" tone="warn" id="dn-a-after" onCancel={() => after && router.replace(`/servicios/${after.serviceId}`)}
      actions={<button type="button" className="dn-h-btn dn-h-primary" data-autofocus data-testid="after-go" onClick={() => after && router.replace(`/servicios/${after.serviceId}`)}>Abrir el servicio</button>}
    >
      {after ? <p data-testid="after-text" style={{ whiteSpace: 'pre-line' }}>{after.text}</p> : null}
    </DonnieModal>
  )

  if (!ready) return <div className="dn-home dn-hist dn-a"><div className="dn-c-skel"><div className="dn-c-skel-row" /></div></div>

  if (ready.kind === 'blocked' || ready.kind === 'error') {
    return (
      <div className="dn-home dn-hist dn-a">
        {backButton}
        <div className="dn-h-head"><div><h1 tabIndex={-1}>Agendar servicio</h1><p>No se puede agendar un servicio para este registro.</p></div></div>
        <div className="dn-h-empty">
          <b>{ready.message}</b>
          <button type="button" className="dn-h-btn" onClick={() => router.push('/historial')}>Volver a Mis cotizaciones</button>
        </div>
      </div>
    )
  }

  if (ready.kind === 'picklist' && !quote) {
    return (
      <div className="dn-home dn-hist dn-a">
        {backButton}
        <div className="dn-h-head"><div><h1 tabIndex={-1}>Agendar servicio</h1><p>Elige la cotización contratada para la que quieres agendar el servicio.</p></div></div>
        {error && <p className="dn-h-notice" role="alert">{error}</p>}
        {!ready.quotes.length ? (
          <div className="dn-h-empty"><b>No hay cotizaciones contratadas pendientes de agendar.</b><span>Marca una como «Contratada» desde Mis cotizaciones primero.</span></div>
        ) : (
          <div className="dn-a-picklist">
            {ready.quotes.map((q) => {
              const f = fiscalCompact(clientSnapshotOf(q))
              return (
                <button key={q.id} type="button" className="dn-a-pick" data-testid="pick-row" onClick={() => pickQuote(q)}>
                  <span className="dn-a-folio">{q.folio}</span>
                  <span style={{ minWidth: 0 }}>
                    <span className="dn-a-client" style={{ display: 'block' }}>{q.client_name}</span>
                    {f.empty ? null : <span className="dn-a-meta" style={{ display: 'block' }} data-testid="pick-fiscal" title={f.title}>{f.text}</span>}
                  </span>
                  <span className="dn-h-btn">Elegir</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  if (!quote) return <div className="dn-home dn-hist dn-a"><div className="dn-c-skel"><div className="dn-c-skel-row" /></div></div>

  return (
    <div className="dn-home dn-hist dn-a dn-qpage">
      {backButton}
      <div className="dn-h-head"><div><h1 tabIndex={-1}>Agendar servicio</h1><p>Cotización {quote.folio} — puedes guardar sin fecha y agendarla después.</p></div></div>

      <div className="dn-a-form">
        <div className="dn-card">
          <h3><span className="dn-a-ico"><DonnieIcon name="user" /></span>Cliente</h3>
          <div style={{ fontSize: 15, fontWeight: 700 }}>{quote.client_name}</div>
          <div className="dn-a-meta">{quote.client_phone} {quote.client_phone && quote.client_email ? '·' : ''} {quote.client_email}</div>
          <FiscalLines snapshot={clientSnapshotOf(quote)} />
          <div className="dn-a-hint">Datos guardados en la cotización {quote.folio}, no la ficha actual del cliente.</div>
        </div>

        <div className="dn-card">
          <h3><span className="dn-a-ico"><DonnieIcon name="calendar" /></span>Datos del servicio</h3>
          <div className="field">
            <label htmlFor="sv-tipo">Tipo de servicio</label>
            <input id="sv-tipo" value={form.serviceType} onChange={(e) => setForm((f) => ({ ...f, serviceType: e.target.value }))} placeholder="Ej. Instalación de cámaras" />
          </div>
          <div className="fieldrow">
            <div className="field">
              <label htmlFor="sv-fecha">Fecha y hora (opcional)</label>
              <DonnieDateTime id="sv-fecha" value={form.startAt} describedBy="sv-fecha-h" onChange={(v) => setForm((f) => ({ ...f, startAt: v }))} />
              <div className="dn-a-hint" id="sv-fecha-h">Hora de Ciudad de México. Sin fecha, el servicio queda «Pendiente de agendar» y no se crea evento.</div>
            </div>
            <div className="field">
              <label htmlFor="sv-dur">Duración estimada</label>
              <div className="dn-a-dur">
                <input id="sv-dur" type="number" min="0" step="0.5" value={form.durationValue} onChange={(e) => setForm((f) => ({ ...f, durationValue: e.target.value === '' ? '' : parseFloat(e.target.value) }))} />
                <select aria-label="Unidad de la duración" value={form.durationUnit} onChange={(e) => setForm((f) => ({ ...f, durationUnit: e.target.value }))}>
                  <option value="horas">Horas</option>
                  <option value="dias">Días</option>
                </select>
              </div>
            </div>
          </div>
          <div className="field">
            <label htmlFor="sv-dir">Dirección del servicio</label>
            <input id="sv-dir" value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
            <div className="dn-a-hint">Puede ser distinta a la del cliente si el servicio es en otro lugar.</div>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="sv-notas">Notas</label>
            <textarea id="sv-notas" rows={3} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          </div>
        </div>

        {(form.startAt || isNotConnected(conn)) && <ConnectionBand conn={conn} />}

        {error && <p className="dn-h-notice" role="alert" data-testid="form-error">{error}</p>}
        <div className="dn-a-actions">
          <button type="button" className="dn-h-btn dn-h-primary" disabled={saving} onClick={handleSave} data-testid="save">
            {saving ? 'Guardando…' : !form.startAt ? 'Guardar (pendiente de agendar)' : isNotConnected(conn) ? 'Agendar solo en Donnie' : 'Agendar servicio'}
          </button>
          <button type="button" className="dn-h-btn" data-testid="cancel" onClick={goBack}>Cancelar</button>
        </div>
      </div>
      {modal}
      {leaveModal}
    </div>
  )
}

export default function NuevoServicioPage() {
  return <Suspense fallback={<div className="dn-home dn-hist dn-a"><div className="dn-c-skel"><div className="dn-c-skel-row" /></div></div>}><NuevoServicioInner /></Suspense>
}
