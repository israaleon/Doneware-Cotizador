// components/QuoteSummary.js — resumen de SOLO LECTURA de una cotización, abierto desde «Mis cotizaciones».
// Datos: lib/quoteSummary.js. La acción principal la decide quien lo usa con las reglas y manejadores de siempre (aquí no hay reglas de negocio).
// Cierre: botón, Escape o pulsación fuera (la capa de fondo recibe la pulsación completa: nada de lo que hay debajo la recibe). Mientras una
// acción está en curso no se cierra. El foco queda dentro del diálogo y al cerrar vuelve al acceso que lo abrió.
'use client'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { createDraftApi } from '@/lib/quoteDrafts'
import { buildQuoteSummary, loadQuoteSummary, findUnpublishedDraft, describeServices, serviceCountsText } from '@/lib/quoteSummary'
import { formatMoney, formatRate } from '@/lib/currency'
import { commercialStateOf, stateOf, COMMERCIAL } from '@/lib/historialView'
import { isPrecontractual } from '@/lib/quoteLifecycle'
import { formatYmdEs } from '@/lib/quoteValidity'
import { mexicoCityDate } from '@/lib/quoteRevision'
import { SERVICE_STATUS_LABEL, SERVICE_STATUS_BADGE } from '@/lib/serviceStatus'
import { multiDayRange, scheduleLines } from '@/lib/agendaView'
import { QUOTE_TYPE_CARDS } from '@/lib/quoteTypes'
import CatalogThumb from './CatalogThumb'
import DonnieIcon from './DonnieIcon'

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const NA = 'No disponible'
const TYPE = Object.fromEntries(QUOTE_TYPE_CARDS.map((t) => [t.value, t]))
const day = (instant) => (instant ? formatYmdEs(mexicoCityDate(instant)) : '')
// Horario de un servicio: inicio y fin en dos renglones si cambia de día; en el mismo día, uno compacto.
const scheduleText = (s) => {
  const lines = scheduleLines(s.startAt, s.durationMinutes)
  return multiDayRange(s.startAt, s.durationMinutes) ? lines : lines.map((l) => `Fecha programada: ${l}`)
}

function Field({ label, children, wide = false, testId }) {
  return (
    <div className={wide ? 'dn-s-wide' : undefined} data-testid={testId}>
      <dt>{label}</dt>
      <dd>{children || <span className="dn-s-na">{NA}</span>}</dd>
    </div>
  )
}

const NOTICES = {
  unpublished: 'Esta cotización está guardada pero nunca se ha publicado: no es una oferta vigente. Se muestra lo guardado en el registro.',
  legacy: 'Registro anterior a las versiones publicadas: se muestra solo lo que conserva el propio registro. Lo que no esté guardado aparece como «No disponible».',
  unreadable: 'Existe una versión publicada, pero su copia no está disponible aquí. Se muestra lo guardado en el registro; confirma contra el PDF o el enlace.',
}

function revisionTitle(row, kind, now) {
  if (kind === 'unpublished') return 'Sin publicar'
  if (kind === 'legacy') return 'Registro guardado'
  const state = commercialStateOf(row, now)
  if (state === 'contratado') return 'Revisión aceptada'
  if (state === 'cancelado') return 'Última revisión publicada'
  return state === 'vencida' ? 'Última revisión publicada (vencida)' : 'Revisión vigente'
}

function renewalText(r) {
  if (!r) return ''
  const before = r.previous_valid_until ? ` Antes vencía el ${formatYmdEs(r.previous_valid_until)}.` : ''
  if (r.kind === 'update') return `Cotización actualizada el ${formatYmdEs(r.updated_on)} (renovada el ${formatYmdEs(r.renewed_on)}).${before}`
  return `Cotización renovada el ${formatYmdEs(r.updated_on)}${r.kind === 'content' ? ', con cambios de contenido' : ''}.${before}`
}

function ServiceState({ row, services }) {
  if (!services.length) {
    return <p className="dn-s-muted">{stateOf(row) === 'cotizacion' ? 'Todavía no hay servicio registrado.' : 'Sin servicio registrado.'}</p>
  }
  const chip = (status) => <span className={`dn-h-chip dn-t-${SERVICE_STATUS_BADGE[status] || 'neutral'}`}>{SERVICE_STATUS_LABEL[status] || 'Estado no reconocido'}</span>
  const cal = (sync) => (sync && sync.label ? <span className={`dn-h-chip dn-t-${sync.tone}`} data-testid="s-cal-chip" title={sync.title}>Calendar: {sync.label}</span> : null)
  if (services.length === 1) {
    const one = describeServices(services)[0]
    return (
      <>
        <div className="dn-s-chips">{chip(services[0].status)}{cal(one.sync)}</div>
        {scheduleText(one).map((text) => <p key={text} className="dn-s-muted" data-testid="s-range">{text}</p>)}
      </>
    )
  }
  // Varios servicios: cada estado va junto al servicio al que pertenece; sueltos parecerían contradecirse.
  return (
    <>
      <p className="dn-s-muted" data-testid="s-service-summary">{serviceCountsText(services)}.</p>
      <ul className="dn-s-srvs">
        {describeServices(services).map((s) => {
          const times = scheduleText(s)
          const line = [s.origin, times.length > 1 ? '' : times[0] || 'Sin fecha programada'].filter(Boolean).join(' · ')
          return (
            <li key={s.id} data-testid="s-service-item" data-status={s.status}>
              <div>
                <b>Servicio {s.number}: {s.type}</b>
                {line ? <span>{line}</span> : null}
                {times.length > 1 ? times.map((text) => <span key={text} data-testid="s-range">{text}</span>) : null}
              </div>
              <span className="dn-s-chips">{chip(s.status)}{cal(s.sync)}</span>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function Body({ data, draft, now }) {
  const { row, services, receipts } = data
  const s = buildQuoteSummary(row)
  const stateKey = commercialStateOf(row, now)
  const commercial = COMMERCIAL[stateKey]
  // La explicación general de «Vencida» habla de una oferta que se puede renovar: no aplica a lo que nunca se publicó.
  const hint = s.kind === 'unpublished' && stateKey === 'vencida' ? 'La fecha de vencimiento ya pasó. Edítala y publícala con una nueva vigencia' : commercial.hint
  const money = (n) => (n === null ? NA : formatMoney(n, s.currency))
  const t = s.totals
  const discountLabel = t.discountType === 'percent' && t.discountValue !== null ? `Descuento (${t.discountValue} %)` : 'Descuento'
  return (
    <>
      <div className={`dn-s-states${services.length > 1 ? ' dn-s-stacked' : ''}`}>
        <section className="dn-s-sec" data-testid="s-commercial" aria-label="Estado comercial">
          <h3>Estado comercial</h3>
          <div className="dn-s-chips"><span className={`dn-h-chip dn-t-${commercial.tone}`} data-state={stateKey}>{commercial.label}</span></div>
          {hint && <p className="dn-s-muted">{hint}.</p>}
        </section>
        <section className="dn-s-sec" data-testid="s-service" aria-label={services.length > 1 ? 'Estado de los servicios' : 'Estado del servicio'}>
          <h3>{services.length > 1 ? 'Estado de los servicios' : 'Estado del servicio'}</h3>
          <ServiceState row={row} services={services} />
        </section>
      </div>

      {draft.state === 'found' && (
        <p className="dn-s-notice" role="status" data-testid="s-draft">
          <b>Tienes cambios guardados sin publicar{draft.updatedAt ? ` (borrador del ${day(draft.updatedAt)})` : ''}.</b> Lo que ves aquí es la versión publicada; el borrador no forma parte de la oferta. Lo encuentras en Cotizador → Borradores.
        </p>
      )}
      {draft.state === 'loading' && <p className="dn-s-muted" role="status" data-testid="s-draft-loading">Comprobando cambios sin publicar…</p>}
      {draft.state === 'unknown' && <p className="dn-s-notice" role="status" data-testid="s-draft-unknown">No se pudo comprobar si tienes cambios guardados sin publicar.</p>}
      {NOTICES[s.kind] && <p className="dn-s-notice" role="status" data-testid="s-limits">{NOTICES[s.kind]}</p>}

      <section className={`dn-s-sec${s.kind === 'published' ? ' dn-s-rev' : ''}`} data-testid="s-revision">
        <h3>{revisionTitle(row, s.kind, now)}</h3>
        <dl>
          <Field label="Folio">{s.folio}</Field>
          {s.revisionCode && <Field label="Código de revisión">{s.revisionCode}</Field>}
          <Field label="Fecha de emisión">{day(s.createdAt)}</Field>
          <Field label={stateKey === 'vencida' ? 'Venció' : 'Vencimiento'}>
            {s.validUntil ? `${formatYmdEs(s.validUntil)}${s.validDays ? ` (${s.validDays} días desde la emisión)` : ''}` : ''}
          </Field>
          <Field label="Moneda">{s.currency === 'USD' ? `USD${s.fxRate ? ` · 1 USD = ${formatRate(s.fxRate)} MXN` : ''}` : 'MXN'}</Field>
          {s.renewal && <Field label="Renovación o actualización" wide>{renewalText(s.renewal)}</Field>}
        </dl>
      </section>

      <section className="dn-s-sec" data-testid="s-client">
        <h3>Cliente</h3>
        <dl>
          <Field label="Nombre" wide>{s.client.name}</Field>
          {s.client.fiscal.map((l) => <Field key={l.key} label={l.label} wide={l.key === 'regimen'} testId={`s-fiscal-${l.key}`}>{l.value}</Field>)}
          <Field label="Teléfono">{s.client.phone}</Field>
          <Field label="Correo">{s.client.email}</Field>
          {s.client.address && <Field label="Dirección" wide>{s.client.address}</Field>}
          {s.serviceAddress && <Field label="Dirección del servicio" wide>{s.serviceAddress}</Field>}
          {s.installTime && <Field label="Tiempo estimado">{s.installTime}</Field>}
        </dl>
      </section>

      <section className="dn-s-sec" data-testid="s-items">
        <h3>Conceptos y totales</h3>
        {s.items.length ? (
          <table className="dn-s-table">
            <thead><tr><th scope="col">Concepto</th><th scope="col">Cantidad</th><th scope="col">Precio</th><th scope="col">Importe</th></tr></thead>
            <tbody>
              {s.items.map((it, i) => (
                <tr key={i}>
                  <td className="dn-s-name">
                    {it.image_path ? (
                      <span className="dn-s-named"><CatalogThumb path={it.image_path} size={44} alt={`Imagen del concepto ${i + 1}`} /><span>{it.name || NA}</span></span>
                    ) : (it.name || NA)}
                  </td>
                  <td data-label="Cantidad">{it.qty === null ? NA : `${it.qty}${it.unit ? ` ${it.unit}` : ''}`}</td>
                  <td data-label="Precio">{money(it.price)}</td>
                  <td data-label="Importe">{money(it.subtotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="dn-s-muted" data-testid="s-noitems">Este registro no conserva los conceptos.</p>}
        <dl className="dn-s-totals">
          <div><dt>Subtotal</dt><dd>{money(t.subtotal)}</dd></div>
          {!!t.discount && <div><dt>{discountLabel}</dt><dd>−{money(t.discount)}</dd></div>}
          {t.applyIva
            ? <div><dt>IVA{t.ivaRate === null ? '' : ` (${t.ivaRate} %)`}</dt><dd>{money(t.iva)}</dd></div>
            : <div><dt>IVA</dt><dd>{s.kind === 'legacy' && t.iva === null ? NA : 'No aplica'}</dd></div>}
          <div className="dn-s-total"><dt>Total</dt><dd>{money(t.total)}</dd></div>
        </dl>
      </section>

      {s.notes && <section className="dn-s-sec" data-testid="s-notes"><h3>Notas</h3><p className="dn-s-text">{s.notes}</p></section>}

      {stateOf(row) !== 'cotizacion' && (
        <section className="dn-s-sec" data-testid="s-receipt">
          <h3>Recibo</h3>
          {receipts === null ? <p className="dn-s-muted">No se pudo consultar el recibo.</p>
            : !receipts.length ? <p className="dn-s-muted">No hay un recibo asociado.</p>
              : <div className="dn-s-chips">{receipts.map((r) => <span key={r.id} className={`dn-h-chip dn-t-${r.receipt_status === 'cancelado' ? 'can' : 'rec'}`}>{r.folio}{r.receipt_status === 'cancelado' ? ' · cancelado' : ''}</span>)}</div>}
        </section>
      )}
    </>
  )
}

// quoteId/folio/type: lo que ya sabe la lista (para el encabezado mientras carga).
// actionFor(row, services) → acción principal { key, label, tone } o null · onAction(action, row, services) → Promise|void (manejadores de siempre).
// onData(row, services): la lectura fresca, para que la lista no quede atrasada · opener: elemento que abrió el resumen.
// moreActions: dónde están las demás acciones, vistas desde la pantalla que abre el resumen (por omisión, el «⋯» de la fila de «Mis cotizaciones»).
export default function QuoteSummary({ quoteId, folio, quoteType, clientName, now, actionFor, onAction, onData, onMissing, onClose, opener, moreActions = 'en «⋯»' }) {
  const [data, setData] = useState({ state: 'loading' })
  const [draft, setDraft] = useState({ state: 'loading' })
  const [tick, setTick] = useState(0)
  const [acting, setActing] = useState(false)
  const [draftApi] = useState(() => createDraftApi())
  const actingRef = useRef(false)
  const nodeRef = useRef(null)
  const downOutsideRef = useRef(false)
  const openerRef = useRef(opener)
  const cbRef = useRef({})
  useEffect(() => { cbRef.current = { onData, onMissing, onClose } })

  useEffect(() => {
    let alive = true
    loadQuoteSummary(supabase, quoteId).then((res) => {
      if (!alive) return
      setData(res)
      if (res.state === 'ready') {
        if (cbRef.current.onData) cbRef.current.onData(res.row, res.services)
        // Solo una oferta todavía editable puede tener cambios pendientes de publicar.
        if (res.row.content_revision && isPrecontractual(res.row)) findUnpublishedDraft(draftApi, quoteId).then((d) => { if (alive) setDraft(d) })
        else setDraft({ state: 'none' })
      }
      if (res.state === 'missing' && cbRef.current.onMissing) cbRef.current.onMissing()
    })
    return () => { alive = false }
  }, [quoteId, tick, draftApi])

  useEffect(() => {
    const node = nodeRef.current
    const from = openerRef.current
    node?.querySelector('[data-autofocus]')?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!actingRef.current) cbRef.current.onClose(); return }
      if (e.key !== 'Tab' || !node) return
      const items = [...node.querySelectorAll(FOCUSABLE)].filter((x) => x.getClientRects().length)
      if (!items.length) { e.preventDefault(); node.focus(); return }
      const first = items[0], last = items[items.length - 1]
      const inside = node.contains(document.activeElement)
      if (e.shiftKey && (!inside || document.activeElement === first || document.activeElement === node)) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && (!inside || document.activeElement === last)) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.body.style.overflow = overflow
      const back = from && from.isConnected ? from : document.querySelector('[data-summary-fallback]')
      back?.focus()
    }
  }, [])

  function reload() { setData({ state: 'loading' }); setDraft({ state: 'loading' }); setTick((n) => n + 1) }

  const action = data.state === 'ready' ? actionFor(data.row, data.services) : null
  async function run() {
    if (actingRef.current || !action) return // una sola llamada aunque se pulse dos veces
    actingRef.current = true
    setActing(true)
    nodeRef.current?.focus()
    let reloadAfter = false
    try {
      reloadAfter = await onAction(action, data.row, data.services)
    } finally {
      actingRef.current = false
      setActing(false)
    }
    // Se conserva el resumen abierto (también ante un error) y se vuelve a leer el estado real.
    if (reloadAfter) { reload(); nodeRef.current?.querySelector('[data-autofocus]')?.focus() }
  }

  const type = TYPE[(data.row && data.row.quote_type) || quoteType]
  const name = data.state === 'ready' ? buildQuoteSummary(data.row).client.name : clientName
  const primaryTone = action && (action.key === 'renew' || action.key === 'accept' || action.key === 'edit' || action.tone === 'accent')

  return (
    <div
      className="dn-s-ov" data-testid="summary-overlay"
      onPointerDown={(e) => { downOutsideRef.current = e.target === e.currentTarget }}
      onClick={(e) => {
        const outside = e.target === e.currentTarget && downOutsideRef.current
        downOutsideRef.current = false
        e.stopPropagation()
        if (outside) { e.preventDefault(); if (!actingRef.current) onClose() }
      }}
    >
      <div ref={nodeRef} className="dn-s" role="dialog" aria-modal="true" aria-labelledby="dn-s-title" tabIndex={-1} aria-busy={data.state === 'loading' || acting}>
        <header className="dn-s-head">
          <span className="dn-h-tico" data-type={type ? type.value : undefined} aria-hidden="true"><DonnieIcon name={type ? type.icon : 'quote'} /></span>
          <div className="dn-s-title">
            <h2 id="dn-s-title">Resumen de {folio}</h2>
            <p>{[type ? type.label : 'Tipo no identificado', name].filter(Boolean).join(' · ')}</p>
          </div>
          <button type="button" className="dn-btn-icon" aria-label="Cerrar resumen" title="Cerrar" data-autofocus disabled={acting} onClick={onClose}><DonnieIcon name="close" /></button>
        </header>

        <div className="dn-s-body" role="region" aria-label="Contenido del resumen" tabIndex={0}>
          {data.state === 'loading' && <p className="dn-s-state" role="status" data-testid="s-loading">Cargando resumen…</p>}
          {data.state === 'error' && (
            <div className="dn-s-state" data-testid="s-error">
              <p role="alert">No se pudo cargar el resumen. Revisa tu conexión e inténtalo de nuevo.</p>
              <button type="button" className="dn-h-btn" onClick={reload}>Reintentar</button>
            </div>
          )}
          {data.state === 'missing' && <p className="dn-s-state" role="alert" data-testid="s-missing">Esta cotización ya no existe. Se actualizó la lista.</p>}
          {data.state === 'ready' && <Body data={data} draft={draft} now={now} />}
        </div>

        <footer className="dn-s-foot">
          {data.state === 'ready' && !action && <p className="dn-s-muted" data-testid="s-noaction">No hay una acción principal para este estado. Las demás acciones están {moreActions}.</p>}
          {data.state === 'ready' && action && action.key === 'edit' && <p className="dn-s-muted" data-testid="s-unpublished-action">Sin publicar: debe publicarse antes de registrar su aceptación.</p>}
          <div className="dn-s-actions">
            <button type="button" className="dn-h-btn" disabled={acting} onClick={onClose}>Cerrar</button>
            {action && (
              <button type="button" className={`dn-h-btn${primaryTone ? ' dn-h-primary' : ''}`} data-testid="s-primary" data-action={action.key} disabled={acting} onClick={run}>
                {action.key === 'accept' && <DonnieIcon name="check" />}{action.key === 'service' && <DonnieIcon name="calendar" />}
                {acting ? (action.key === 'accept' ? 'Registrando…' : 'Abriendo…') : action.label}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  )
}
