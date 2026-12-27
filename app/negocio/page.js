// app/negocio/page.js — «Mi negocio» (N4, ronda Donnie). Solo lectura: cotizaciones, aceptaciones y servicios con los datos que Donnie ya registra.
// No muestra cobros, saldos ni ganancias (Donnie no registra pagos ni costos). Criterios de cada cifra: lib/negocioView.js.
// Filtros y detalle viven en la dirección (/negocio?periodo=…&detalle=…): al volver desde otra pantalla se conservan.
'use client'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { loadNegocioData, logNegocioFailures, NEGOCIO_LOAD_ERROR_MESSAGE } from '@/lib/negocioLoad'
import {
  filtersFrom, queryOf, buildRecords, modelFor, detailOf, sumCents, dayLabel, monthLabel,
  PERIOD_OPTIONS, CURRENCY_OPTIONS, TYPE_OPTIONS, TYPE_NAME,
} from '@/lib/negocioView'
import { formatMoney } from '@/lib/currency'
import { commercialStateOf, COMMERCIAL } from '@/lib/historialView'
import { SERVICE_STATUS_LABEL, SERVICE_STATUS_BADGE } from '@/lib/serviceStatus'
import { multiDayRange, scheduleLines } from '@/lib/agendaView'
import { saveView, loadView, setOrigin, shouldRestore } from '@/lib/navReturn'
import DonnieIcon from '@/components/DonnieIcon'
import InicioSummary from '@/components/InicioSummary'
import { Grow, Count, useProgress } from '@/components/NegocioMotion'
import NegocioDonut from '@/components/NegocioDonut'

const PAGE = 20
const money = (cents, currency) => formatMoney(cents / 100, currency)
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

export default function NegocioPage() {
  return <Suspense fallback={<div>Cargando…</div>}><Negocio /></Suspense>
}

function compare(now, before, label) {
  const diff = now - before
  const change = diff ? `${Math.abs(diff)} ${diff > 0 ? 'más' : 'menos'}` : 'Sin cambio'
  return `${change} · periodo anterior: ${before} (${label})`
}

// Cifra principal: toda la tarjeta abre su detalle; la nota de excluidos, si la hay, es un botón aparte.
// `value` null = no hay dato que contar («—»). Cada tarjeta lleva su propio reloj (`grow`), que se repite solo si cambian su cifra o su texto.
function Figure({ grow, id, icon, label, value, format = String, sub, note, tone, primary, lead, excluded, excludedText, onOpen, onExcluded }) {
  const final = value === null ? '—' : format(value)
  return (
    <Grow {...grow(id, [final, sub])} className={`dn-kpi dn-n-fig${primary ? ' dn-n-primary' : ''}${lead ? ' dn-n-lead' : ''}`} data-tone={tone} data-testid={`fig-${id}`} style={{ '--len': final.length }}>
      <button type="button" className="dn-n-main" onClick={onOpen} data-key={id}>
        <span className="dn-n-top"><span className="dn-n-ic" aria-hidden="true"><DonnieIcon name={icon} /></span><span className="dn-kpi-label">{label}</span></span>
        <span className="dn-n-num" data-testid="fig-value">{value === null ? final : <Count value={value} format={format} />}</span>
        <span className="dn-n-sub" data-testid="fig-sub">{sub}</span>
      </button>
      {note ? <p className="dn-n-note" data-testid="fig-note">{note}</p> : null}
      {excluded ? <button type="button" className="dn-n-excl" data-testid={`excl-${id}`} onClick={onExcluded}>{excludedText}</button> : null}
    </Grow>
  )
}

function Row({ id, label, count, extra, onOpen, warn }) {
  return (
    <li>
      <button type="button" className="dn-n-line" data-testid={`row-${id}`} onClick={onOpen}>
        <span className="dn-n-line-tx"><b>{label}</b>{extra ? <small>{extra}</small> : null}</span>
        <span className={`dn-n-count${warn && count ? ' dn-n-warn' : ''}`} data-testid="row-count"><Count value={count} /></span>
        <DonnieIcon name="right" />
      </button>
    </li>
  )
}

function Trend({ months, currency, onOpen }) {
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState(null)
  const grown = useProgress()
  const max = Math.max(1, ...months.flatMap((m) => [m.cotizado.cents, m.aceptado.cents]))
  const shown = hover === null ? months[months.length - 1] : months[hover]
  const fm = (cents) => money(cents, currency)
  const line = (m) => <>{monthLabel(m.ym)}: cotizado <Count value={m.cotizado.cents} format={fm} /> ({m.cotizado.n}) · aceptado <Count value={m.aceptado.cents} format={fm} /> ({m.aceptado.n})</>
  return (
    <>
      <div className="dn-n-legend">
        <span><i data-tone="blue" />Cotizado</span><span><i data-tone="orange" />Aceptado</span>
        <button type="button" className="dn-h-link" aria-pressed={table} data-testid="trend-toggle" onClick={() => setTable((t) => !t)}>{table ? 'Ver gráfica' : 'Ver tabla'}</button>
      </div>
      <div className="dn-n-plot">
      {table ? (
        <table className="dn-n-table" data-testid="trend-table">
          <thead><tr><th scope="col">Mes</th><th scope="col">Cotizado</th><th scope="col">Aceptado</th></tr></thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.ym} data-ym={m.ym}>
                <th scope="row">{monthLabel(m.ym)}</th>
                <td><button type="button" onClick={() => onOpen('cotizado', m.ym)}>{money(m.cotizado.cents, currency)} <small>({m.cotizado.n})</small></button></td>
                <td><button type="button" onClick={() => onOpen('aceptado', m.ym)}>{money(m.aceptado.cents, currency)} <small>({m.aceptado.n})</small></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <p className="dn-n-readout" data-testid="trend-readout">{line(shown)}</p>
          <div className="dn-n-chart" data-testid="trend-chart" onMouseLeave={() => setHover(null)}>
            {months.map((m, i) => (
              <div key={m.ym} className="dn-n-month" data-ym={m.ym} onMouseEnter={() => setHover(i)}>
                <div className="dn-n-cols">
                  {[['cotizado', m.cotizado, 'blue', 'cotizado'], ['aceptado', m.aceptado, 'orange', 'aceptado']].map(([key, v, tone, name]) => (
                    <button
                      key={key} type="button" className="dn-n-col" data-tone={tone} style={{ '--v': (v.cents / max) * grown }} data-empty={v.cents ? undefined : '1'}
                      aria-label={`${monthLabel(m.ym)}, ${name}: ${money(v.cents, currency)}, ${plural(v.n, 'cotización', 'cotizaciones')}`}
                      title={`${monthLabel(m.ym)} · ${name} ${money(v.cents, currency)} (${v.n})`}
                      onFocus={() => setHover(i)} onClick={() => onOpen(key, m.ym)}
                    ><span /></button>
                  ))}
                </div>
                <span className="dn-n-mlabel">{m.label}</span>
              </div>
            ))}
          </div>
        </>
      )}
      </div>
    </>
  )
}

function Detail({ detail, currency, now, onBack, onSummary, onService }) {
  const [shown, setShown] = useState(PAGE)
  const backRef = useRef(null)
  useEffect(() => { backRef.current?.focus({ preventScroll: true }) }, [])
  const list = detail.records
  return (
    <section className="dn-n-detail" aria-labelledby="dn-n-dt" data-testid="detail" data-key={detail.key}>
      <button ref={backRef} type="button" className="dn-h-btn" data-testid="detail-back" onClick={onBack}><DonnieIcon name="left" />Regresar a Mi negocio</button>
      <div className="dn-n-dhead">
        <h2 id="dn-n-dt">{detail.title}</h2>
        {detail.scope === 'current' ? <span className="dn-n-tag">Hoy</span> : detail.scope === 'excluded' ? <span className="dn-n-tag">Fuera del cálculo</span> : <span className="dn-n-tag" data-testid="detail-range">{detail.rangeLabel}</span>}
      </div>
      <p className="dn-sub">{detail.explain}</p>
      <p className="dn-n-total" data-testid="detail-total" data-count={list.length}>
        {plural(list.length, 'registro', 'registros')}{detail.kind === 'quote' && list.length ? ` · ${money(detail.cents, currency)} con IVA` : ''}
      </p>
      {!list.length && <div className="dn-state dn-state-empty"><div><b>No hay registros</b><span>Con estos filtros no hay nada que mostrar.</span></div></div>}
      <ul className="dn-n-list">
        {list.slice(0, shown).map((r) => detail.kind === 'service' ? (
          <li key={r.id} className="dn-n-row" data-testid="detail-row" data-folio={r.folio}>
            <div className="dn-n-who"><b>{r.folio || 'Sin cotización'}</b><span>{r.client || 'Sin nombre de cliente'}</span><small>{r.serviceType}</small></div>
            <div className="dn-n-meta">
              <span className={`dn-h-chip dn-t-${SERVICE_STATUS_BADGE[r.status] || 'neutral'}`}>{SERVICE_STATUS_LABEL[r.status] || 'Estado no reconocido'}</span>
              <small>{r.startAt ? (multiDayRange(r.startAt, r.durationMinutes) ? scheduleLines(r.startAt, r.durationMinutes) : scheduleLines(r.startAt, r.durationMinutes).map((l) => `Programado: ${l}`)).join(' · ') : 'Sin fecha programada'}</small>
            </div>
            <Link href={`/servicios/${r.id}`} className="dn-h-btn" onClick={onService}>Abrir servicio</Link>
          </li>
        ) : (
          <li key={r.id} className="dn-n-row" data-testid="detail-row" data-folio={r.folio}>
            <div className="dn-n-who"><b>{r.folio}</b><span>{r.client || 'Sin nombre de cliente'}</span><small>{TYPE_NAME[r.type]}{r.receiptFolio && r.acceptedDay ? ` · recibo ${r.receiptFolio}` : ''}</small></div>
            <div className="dn-n-meta">
              <span className={`dn-h-chip dn-t-${COMMERCIAL[commercialStateOf(r.row, now)].tone}`}>{COMMERCIAL[commercialStateOf(r.row, now)].label}</span>
              <small>{r[detail.date] ? `${detail.dateLabel} el ${dayLabel(r[detail.date])}` : 'Sin fecha'}</small>
            </div>
            <span className="dn-n-amount">{money(r.cents, r.currency)}</span>
            <button type="button" className="dn-h-btn" aria-haspopup="dialog" onClick={(e) => onSummary(r.row, e.currentTarget)}>Ver resumen</button>
          </li>
        ))}
      </ul>
      {list.length > shown && <button type="button" className="dn-h-btn dn-n-more" data-testid="detail-more" onClick={() => setShown((n) => n + PAGE)}>Mostrar más ({list.length - shown})</button>}
    </section>
  )
}

function Negocio() {
  const searchParams = useSearchParams()
  const search = searchParams.toString()
  const filters = useMemo(() => filtersFrom(new URLSearchParams(search)), [search])
  const [state, setState] = useState({ status: 'loading' }) // loading | ready | error
  const [attempt, setAttempt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [summary, setSummary] = useState(null) // { quote, opener }
  const busy = useRef(false)
  const pushed = useRef(false) // el detalle abierto aquí creó una entrada de historial: «Regresar» puede volver a ella
  const dashboardScroll = useRef(0)

  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(id) }, [])

  useEffect(() => {
    let active = true
    busy.current = true
    loadNegocioData(supabase).then((result) => {
      busy.current = false
      if (!active) return
      if (!result.ok) { logNegocioFailures(result.failures); setState({ status: 'error' }); return }
      setState({ status: 'ready', data: result.data })
    })
    return () => { active = false }
  }, [attempt])

  const retry = () => {
    if (busy.current) return
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }
  const refresh = useCallback(async () => {
    const result = await loadNegocioData(supabase)
    if (result.ok) { setState({ status: 'ready', data: result.data }); setNow(Date.now()) }
    else logNegocioFailures(result.failures)
  }, [])

  const records = useMemo(() => (state.status === 'ready' ? buildRecords(state.data, now) : null), [state, now])
  const model = useMemo(() => (records ? modelFor(records, filters, now) : null), [records, filters, now])
  const detail = model ? detailOf(model, filters) : null

  // «Atrás» desde un servicio o desde el Cotizador: se recupera la posición (los filtros ya vienen en la dirección).
  const [restored] = useState(() => {
    if (!shouldRestore()) return null
    const view = loadView('/negocio')
    return view && view.search === search ? view : null
  })
  const scrollDone = useRef(false)
  useEffect(() => {
    if (!restored || scrollDone.current || state.status !== 'ready') return
    scrollDone.current = true
    requestAnimationFrame(() => window.scrollTo(0, restored.scrollY || 0))
  }, [restored, state])
  useEffect(() => {
    let t
    const save = () => saveView('/negocio', { search: window.location.search.slice(1), scrollY: window.scrollY })
    const onScroll = () => { clearTimeout(t); t = setTimeout(() => { if (window.location.pathname === '/negocio') save() }, 150) }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); clearTimeout(t) }
  }, [])

  // Al cerrar el detalle (con su botón o con «Atrás») se vuelve al mismo punto del tablero y con los filtros que se estaban viendo:
  // si se cambiaron dentro del detalle, la entrada anterior del historial todavía tiene los viejos y se corrige.
  const open = !!filters.detalle
  const wasOpen = useRef(open)
  const seenInDetail = useRef(null)
  useEffect(() => {
    if (open) seenInDetail.current = queryOf({ ...filters, detalle: '', mes: '' })
    else if (wasOpen.current) {
      pushed.current = false
      const kept = seenInDetail.current
      if (kept !== null && kept !== queryOf(filters)) window.history.replaceState(null, '', `/negocio${kept}`)
      const y = dashboardScroll.current
      requestAnimationFrame(() => window.scrollTo(0, y))
    }
    wasOpen.current = open
  }, [open, filters])

  const setFilters = (patch) => window.history.replaceState(null, '', `/negocio${queryOf({ ...filters, ...patch })}`)
  const openDetail = (detalle, mes = '') => {
    dashboardScroll.current = window.scrollY
    pushed.current = true
    window.history.pushState(null, '', `/negocio${queryOf({ ...filters, detalle, mes })}`)
    window.scrollTo(0, 0)
  }
  const closeDetail = () => {
    if (pushed.current) window.history.back()
    else setFilters({ detalle: '', mes: '' })
  }
  const here = () => `/negocio${window.location.search}`
  const leaveForService = () => {
    saveView('/negocio', { search: window.location.search.slice(1), scrollY: window.scrollY })
    setOrigin(here())
  }

  const cur = filters.moneda
  const period = model && model.period
  const excl = model && model.excluded
  const format = (cents) => money(cents, cur)
  // Último recorrido terminado de cada bloque animado; cada uno se repite solo cuando cambian los filtros que mueven sus cifras.
  const [played, setPlayed] = useState({})
  const onPlayed = useCallback((id, clock) => setPlayed((p) => (p[id] === clock ? p : { ...p, [id]: clock })), [])
  // Reloj de un elemento = los datos que pinta: si un filtro no los cambia, no se vuelve a animar.
  const grow = (id, data) => ({ id, clock: JSON.stringify(data), played: played[id], onPlayed })
  // Reciben los datos como argumento: estas funciones se crean también mientras todavía no hay cifras.
  const typeData = (byType, metric) => [cur, byType.map((r) => [r.value, r[metric].cents, r[metric].n])]
  const count = (list) => [list.length, cur, sumCents(list)]
  const onlyType = filters.tipo === 'todos' ? '' : TYPE_NAME[filters.tipo]

  return (
    <div className="dn-neg" data-rv-replay="">
      <header className="dn-n-head">
        <h1>Mi negocio</h1>
        <p>Cotizaciones, aceptaciones y servicios. Donnie todavía no registra cobros: ninguna cifra es dinero recibido.</p>
      </header>

      <div className="dn-n-filters" role="group" aria-label="Filtros">
        <label className="dn-n-filter"><span>Periodo</span>
          <select value={filters.periodo} data-testid="f-periodo" onChange={(e) => setFilters({ periodo: e.target.value, desde: '', hasta: '', mes: '' })}>
            {PERIOD_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        {filters.periodo === 'personalizado' && (
          <>
            <label className="dn-n-filter"><span>Desde</span><input type="date" value={filters.desde} max={filters.hasta || undefined} data-testid="f-desde" onChange={(e) => setFilters({ desde: e.target.value })} /></label>
            <label className="dn-n-filter"><span>Hasta</span><input type="date" value={filters.hasta} min={filters.desde || undefined} data-testid="f-hasta" onChange={(e) => setFilters({ hasta: e.target.value })} /></label>
          </>
        )}
        {model && (model.hasUsd || cur === 'USD') && (
          <label className="dn-n-filter"><span>Moneda</span>
            <select value={cur} data-testid="f-moneda" onChange={(e) => setFilters({ moneda: e.target.value })}>
              {CURRENCY_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        )}
        <label className="dn-n-filter"><span>Tipo</span>
          <select value={filters.tipo} data-testid="f-tipo" onChange={(e) => setFilters({ tipo: e.target.value })}>
            {TYPE_OPTIONS.filter(([v]) => v !== 'sin_tipo' || filters.tipo === 'sin_tipo' || (model && model.hasUntyped)).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </div>

      {state.status === 'loading' && (
        <div className="dn-n-grid" aria-busy="true" aria-label="Cargando cifras">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="dn-kpi dn-kpi-skel" aria-hidden="true" />)}</div>
      )}
      {state.status === 'error' && (
        <div className="dn-state dn-state-error" role="alert">
          <div><b>No se pudieron cargar tus cifras</b><span>{NEGOCIO_LOAD_ERROR_MESSAGE}</span></div>
          <button type="button" className="dn-ghost-btn" onClick={retry}>Reintentar</button>
        </div>
      )}

      {model && detail && (
        <Detail key={`${detail.key}-${filters.mes}`} detail={detail} currency={cur} now={now} onBack={closeDetail} onService={leaveForService} onSummary={(row, opener) => setSummary({ quote: row, opener })} />
      )}

      {model && !detail && (
        <>
          <section className="dn-n-band" aria-labelledby="dn-n-p">
            <div className="dn-n-band-head">
              <h2 id="dn-n-p" tabIndex={-1} data-summary-fallback>En el periodo</h2>
              <span data-testid="range-label">{model.range.ok ? model.range.label : ''} · Importes en {cur}, con IVA</span>
            </div>
            {!model.range.ok && <div className="dn-state dn-state-empty" data-testid="range-invalid"><div><b>Periodo incompleto</b><span>{model.range.message}</span></div></div>}
            {period && (
              <>
                {model.isEmpty
                  ? <div className="dn-state dn-state-empty" data-testid="empty-all"><div><b>Aún no hay cotizaciones ni servicios</b><span>Cuando registres la primera cotización verás aquí tus cifras.</span></div></div>
                  : model.periodIsEmpty && <div className="dn-state dn-state-empty" data-testid="empty-period"><div><b>Sin movimientos en este periodo</b><span>Los pendientes actuales se muestran más abajo.</span></div></div>}
                <div className="dn-n-grid">
                  <Figure grow={grow} id="cotizado" primary icon="quote" label="Cotizado" tone="blue" value={sumCents(period.cotizado)} format={format}
                    sub={`${plural(period.cotizado.length, 'cotización creada', 'cotizaciones creadas')}${period.otherCurrency ? ` · además ${period.otherCurrency} en ${cur === 'MXN' ? 'USD' : 'MXN'}` : ''}`}
                    note={compare(period.cotizado.length, model.previous.cotizado, model.range.prev.label)} onOpen={() => openDetail('cotizado')} />
                  <Figure grow={grow} id="aceptado" primary lead icon="check" label="Aceptado en el periodo" tone="orange" value={sumCents(period.aceptado)} format={format}
                    sub={`${plural(period.aceptado.length, 'aceptada', 'aceptadas')} según la fecha del recibo`}
                    note={compare(period.aceptado.length, model.previous.aceptado, model.range.prev.label)} onOpen={() => openDetail('aceptado')}
                    excluded={excl.sin_recibo.length} excludedText={`${plural(excl.sin_recibo.length, 'aceptada sin recibo queda', 'aceptadas sin recibo quedan')} fuera`} onExcluded={() => openDetail('sin_recibo')} />
                  <Figure grow={grow} id="tasa" icon="target" label="Tasa de aceptación" tone="blue" value={period.rate} format={(n) => `${n} %`}
                    sub={period.rate === null ? 'Sin cotizaciones creadas en el periodo' : `${period.tasa.length} de ${period.cotizado.length} creadas en el periodo`}
                    note={period.rate === null ? '' : `Compara las creadas en el periodo con las de ese mismo grupo que fueron aceptadas${period.cancelledAfter ? ` (incluye ${plural(period.cancelledAfter, 'cancelada después', 'canceladas después')})` : ''}. Puede subir mientras sigan abiertas.`}
                    onOpen={() => openDetail('tasa')} />
                  <Figure grow={grow} id="dias" icon="calendar" label="Días hasta aceptar" tone="gray" value={period.medianDays} format={(n) => String(n).replace('.', ',')}
                    sub={period.medianDays === null ? 'Ninguna del grupo se ha aceptado' : `Mediana de ${plural(period.dias.length, 'cotización', 'cotizaciones')} del mismo grupo`}
                    note={period.daysWithoutDate ? `${plural(period.daysWithoutDate, 'aceptada queda', 'aceptadas quedan')} fuera por no tener recibo` : ''} onOpen={() => openDetail('dias')} />
                  <Figure grow={grow} id="canceladas" icon="alert" label="Canceladas" tone="gray" value={sumCents(period.canceladas)} format={format}
                    sub={`${plural(period.canceladas.length, 'contratación cancelada', 'contrataciones canceladas')} en el periodo`} onOpen={() => openDetail('canceladas')}
                    excluded={excl.sin_fecha_cancelacion.length} excludedText={`${excl.sin_fecha_cancelacion.length} sin fecha de cancelación fuera`} onExcluded={() => openDetail('sin_fecha_cancelacion')} />
                  <Figure grow={grow} id="realizados" icon="wrench" label="Servicios realizados" tone="blue" value={period.realizados.length}
                    sub="Por fecha programada del servicio" onOpen={() => openDetail('realizados')}
                    excluded={excl.sin_fecha_programada.length} excludedText={`${excl.sin_fecha_programada.length} sin fecha programada fuera`} onExcluded={() => openDetail('sin_fecha_programada')} />
                </div>
                <h3 className="dn-n-subhead">Por tipo</h3>
                <div className="dn-n-two">
                  <NegocioDonut grow={grow('donut-cotizado', typeData(period.byType, 'cotizado'))} metric="cotizado" title="Cotizado por tipo" caption="Cotizado" rows={period.byType} format={format} onlyType={onlyType}
                    explain="Importe con IVA de las cotizaciones creadas en el periodo." emptyText="No hay importes cotizados en este periodo." />
                  <NegocioDonut grow={grow('donut-aceptado', typeData(period.byType, 'aceptado'))} metric="aceptado" title="Aceptado por tipo" caption="Aceptado" rows={period.byType} format={format} onlyType={onlyType}
                    explain="Importe con IVA de las aceptadas cuyo recibo tiene fecha en el periodo." emptyText="No hay importes aceptados en este periodo." />
                </div>
              </>
            )}
          </section>

          <section className="dn-n-band" aria-labelledby="dn-n-h">
            <div className="dn-n-band-head"><h2 id="dn-n-h">Pendientes actuales</h2><span>Hoy, {dayLabel(model.today)} · no cambian con el periodo</span></div>
            <div className="dn-n-two">
              <Grow {...grow('seguimiento', [model.current.por_cerrar, model.current.vencen, model.current.vencidas].map(count))} className="dn-card dn-n-card">
                <h3>Seguimiento</h3>
                <ul className="dn-n-lines">
                  <Row id="por_cerrar" label="Por cerrar" count={model.current.por_cerrar.length} extra={<><Count value={sumCents(model.current.por_cerrar)} format={format} /> en cotizaciones vigentes</>} onOpen={() => openDetail('por_cerrar')} />
                  <Row id="vencen" label="Vencen en 7 días" count={model.current.vencen.length} extra={<Count value={sumCents(model.current.vencen)} format={format} />} warn onOpen={() => openDetail('vencen')} />
                  <Row id="vencidas" label="Vencidas" count={model.current.vencidas.length} extra={<Count value={sumCents(model.current.vencidas)} format={format} />} onOpen={() => openDetail('vencidas')} />
                </ul>
                {model.current.sin_vigencia.length > 0 && <button type="button" className="dn-n-excl" data-testid="excl-vigencia" onClick={() => openDetail('sin_vigencia')}>{plural(model.current.sin_vigencia.length, 'abierta sin fecha de vigencia queda', 'abiertas sin fecha de vigencia quedan')} fuera de los vencimientos</button>}
              </Grow>
              <Grow {...grow('servicios', [model.current.por_agendar, model.current.agendados, model.current.confirmados, model.current.sin_cerrar].map((list) => list.length))} className="dn-card dn-n-card">
                <h3>Servicios</h3>
                <ul className="dn-n-lines">
                  <Row id="por_agendar" label="Por agendar" count={model.current.por_agendar.length} onOpen={() => openDetail('por_agendar')} />
                  <Row id="agendados" label="Agendados" count={model.current.agendados.length} onOpen={() => openDetail('agendados')} />
                  <Row id="confirmados" label="Confirmados" count={model.current.confirmados.length} onOpen={() => openDetail('confirmados')} />
                  <Row id="sin_cerrar" label="Fecha pasada sin cerrar" count={model.current.sin_cerrar.length} warn onOpen={() => openDetail('sin_cerrar')} />
                </ul>
                <p className="dn-n-note">La moneda no afecta a los servicios; el tipo sí.</p>
              </Grow>
            </div>
          </section>

          <section className="dn-n-band" aria-labelledby="dn-n-t">
            <div className="dn-n-band-head"><h2 id="dn-n-t">Últimos 6 meses</h2><span>En {cur}, con IVA · no cambia con el periodo</span></div>
            <Grow {...grow('tendencia', [cur, model.trend.map((m) => [m.ym, m.cotizado.cents, m.cotizado.n, m.aceptado.cents, m.aceptado.n])])} watch=".dn-n-plot" className="dn-card dn-n-card"><Trend months={model.trend} currency={cur} onOpen={openDetail} /></Grow>
          </section>

          <details className="dn-n-help">
            <summary>Cómo se calculan estas cifras</summary>
            <ul>
              <li><b>Cotizado:</b> cotizaciones por su fecha de creación. Renovar o editar no las cuenta dos veces.</li>
              <li><b>Aceptado:</b> por la fecha del recibo. El recibo no cuenta como otra cotización ni significa que se haya cobrado.</li>
              <li><b>Tasa:</b> de las creadas en el periodo, cuántas fueron aceptadas, aunque después se cancelaran.</li>
              <li><b>Servicios realizados:</b> por fecha programada.</li>
              <li><b>Importes:</b> total con IVA, sin sumar pesos y dólares.</li>
              <li><b>Eliminadas:</b> no se cuentan, tampoco en meses anteriores. Los borradores no cuentan.</li>
              <li><b>Días y meses:</b> hora de Ciudad de México.</li>
            </ul>
            {model.orphanReceipts > 0 && <p data-testid="orphans">{plural(model.orphanReceipts, 'recibo antiguo sin cotización asociada no se cuenta', 'recibos antiguos sin cotización asociada no se cuentan')}.</p>}
          </details>
        </>
      )}

      {summary && (
        <InicioSummary key={summary.quote.id} quote={summary.quote} opener={summary.opener} returnTo={`/negocio${search ? `?${search}` : ''}`} onClose={() => setSummary(null)} onChanged={refresh} />
      )}
    </div>
  )
}
