// app/servicios/page.js
// N3-J — Agenda de servicios con el estilo Donnie: lista agrupada por día con accesos «Hoy» y «Próximos».
// Mismas consultas, filtros y reglas que antes (lib/serviceListFilter.js, lib/serviceGuard.js); solo cambia la presentación y se añade la información de
// sincronización con Calendar (lib/serviceSyncView.js) y el estado de conexión (solo lectura).
'use client'
import { useEffect, useMemo, useRef, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { SERVICE_STATUS_LABEL as STATUS_LABEL, SERVICE_STATUS_BADGE as STATUS_BADGE } from '@/lib/serviceStatus'
import { parseQuoteIdParam, filterKeyOf, loadServicesForList, resolveServicesListState, filterServicesForList } from '@/lib/serviceListFilter'
import { isQuoteCancelled } from '@/lib/serviceGuard'
import { fiscalCompact, clientSnapshotOf } from '@/lib/fiscalDisplay'
import { syncViewOf } from '@/lib/serviceSyncView'
import { TABS, countsOf, filterByTab, groupByDay, timeLabel, endLabel, multiDayRange, dayKey } from '@/lib/agendaView'
import { fetchCalendarConnection } from '@/lib/calendarConnection'
import { saveView, loadView, setOrigin, shouldRestore } from '@/lib/navReturn'
import DonnieIcon from '@/components/DonnieIcon'
import ServiceCalendar from '@/components/ServiceCalendar'

const NO_SERVICES = [] // referencia estable para memoizar cuando no hay servicios

// Elementos de la tarjeta que conservan su acción habitual: pulsarlos NO resalta la tarjeta.
const INTERACTIVE = 'a, button, select, input, textarea, label, summary, [role="menu"], [role="menuitem"], [data-no-select]'

function Card({ s, selected, onToggle, onOpen }) {
  const cancelledContract = isQuoteCancelled(s.quotes)
  const sync = syncViewOf(s)
  const fiscal = fiscalCompact(clientSnapshotOf(s.quotes))
  const end = endLabel(s)
  const range = multiDayRange(s.start_at, s.duration_minutes)
  const attn = sync.attention && !cancelledContract
  return (
    <div className="dn-a-card" data-testid="svc-card" data-id={s.id} data-status={s.status} data-sync={sync.key} data-attn={attn ? '1' : undefined} data-ro={cancelledContract ? '1' : undefined} data-selected={selected ? '1' : undefined}
      role="group" tabIndex={0} aria-label={`Servicio de ${s.quotes?.client_name || 'cliente'}${selected ? ' (resaltado)' : ''}. Enter o Espacio para resaltar.`}
      onClick={(e) => {
        if (e.target.closest(INTERACTIVE)) return                                     // botón, enlace o menú: su acción de siempre
        const sel = typeof window !== 'undefined' && window.getSelection ? String(window.getSelection()) : ''
        if (sel) return                                                              // se está seleccionando texto: no se toca el resaltado
        onToggle(s.id)
      }}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onToggle(s.id) } }}>
      <div className="dn-a-time" data-none={s.start_at ? undefined : '1'} data-multi={range ? '1' : undefined}>
        {range ? [['Inicia', range.start, 'svc-start'], ['Termina', range.end, 'svc-end']].map(([label, side, testid]) => (
          <p key={label} data-testid={testid}><small>{label}</small><b>{side.time}</b><span>{side.date}</span></p>
        )) : (
          <>
            <b>{s.start_at ? timeLabel(s.start_at) : 'Sin fecha'}</b>
            {s.start_at && end ? <span>a las {end}</span> : null}
          </>
        )}
      </div>
      <div className="dn-a-main">
        <div className="dn-a-client" title={s.quotes?.client_name}>{s.quotes?.client_name || 'Cliente'}</div>
        <div className="dn-a-meta" title={s.service_type}><b>{s.service_type || 'Servicio'}</b> · Cotización {s.quotes?.folio}</div>
        {s.quotes?.client_phone ? <div className="dn-a-meta">{s.quotes.client_phone}</div> : null}
        {s.address ? <div className="dn-a-meta" title={s.address}>{s.address}</div> : null}
        {fiscal.empty ? null : <div className="dn-a-meta dn-a-fiscal" data-testid="svc-fiscal" title={fiscal.title}>{fiscal.text}</div>}
      </div>
      <div className="dn-a-st">
        <span className={`dn-h-chip dn-t-${STATUS_BADGE[s.status] || 'neutral'}`} data-testid="svc-status" title="Estado del servicio">{STATUS_LABEL[s.status] || 'Estado no reconocido'}</span>
        {sync.label && <span className={`dn-h-chip dn-t-${sync.tone}`} data-testid="svc-sync" title={sync.title}>Calendar: {sync.label}</span>}
        {cancelledContract && <span className="dn-h-chip dn-t-neutral">Contratación cancelada</span>}
      </div>
      <div className="dn-a-acts">
        {s.google_event_link && <a className="dn-h-btn" href={s.google_event_link} target="_blank" rel="noopener" data-action="calendar">Ver en Calendar</a>}
        <button type="button" className={`dn-h-btn${attn ? ' dn-h-primary' : ''}`} data-action="open" onClick={() => onOpen(`/servicios/${s.id}`)}>
          {cancelledContract ? 'Ver' : attn ? 'Revisar' : 'Editar'}
        </button>
      </div>
    </div>
  )
}

function ServiciosInner() {
  const [loaded, setLoaded] = useState(null) // { key, services, error } de la última carga terminada
  const router = useRouter()
  const params = useSearchParams()
  // Fase 6.7C-1.3b — filtro OPCIONAL /servicios?quoteId=<quotes.id>. El filtro de la URL es de navegación, no de autorización: RLS decide qué filas se ven.
  const rawQuoteId = params.get('quoteId')
  // «Regresar»: filtros y posición se recuperan solo si se llegó por un «volver» (lib/navReturn.js); entrar por el menú empieza limpio.
  const viewKey = `/servicios${rawQuoteId ? `?quoteId=${rawQuoteId}` : ''}`
  const [restored] = useState(() => (shouldRestore() ? loadView(viewKey) : null))
  const [searchText, setSearchText] = useState(restored?.searchText ?? '')
  const [statusFilter, setStatusFilter] = useState(restored?.statusFilter ?? 'all')
  const [tab, setTab] = useState(restored?.tab ?? 'todos')
  const [onlyAttention, setOnlyAttention] = useState(restored?.onlyAttention ?? false)
  const [selectedId, setSelectedId] = useState(null)
  const [mode, setMode] = useState(restored?.mode ?? 'lista') // 'lista' | 'calendario'
  const [monthPick, setMonthPick] = useState(restored?.month ?? null) // 'AAAA-MM'; sin elegir = el mes actual
  const [now, setNow] = useState(() => Date.now())
  const [conn, setConn] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const scrollDone = useRef(false)
  const filter = useMemo(() => parseQuoteIdParam(rawQuoteId), [rawQuoteId])
  const filterKey = filterKeyOf(filter) // 'all' | uuid | null (uuid inválido: no se consulta)
  const isFiltered = filter.state !== 'none'

  useEffect(() => {
    if (filterKey === null) return
    let cancelled = false
    loadServicesForList(supabase, filterKey).then(({ services, error }) => {
      if (!cancelled) setLoaded({ key: filterKey, services, error })
    })
    return () => { cancelled = true } // una respuesta tardía de otra URL no se pinta
  }, [filterKey, attempt])

  // «Hoy» cambia a medianoche: se refresca el reloj cada minuto.
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(t) }, [])

  // Conexión de Calendar de quien mira la Agenda (solo lectura; si falla, simplemente no se muestra la franja).
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session?.access_token) return
        const c = await fetchCalendarConnection(session.access_token)
        if (!cancelled) setConn(c)
      } catch { /* sin franja */ }
    })()
    return () => { cancelled = true }
  }, [])

  const view = useMemo(() => resolveServicesListState(filter, loaded), [filter, loaded])
  const services = view.services || NO_SERVICES
  const quoteFolio = isFiltered && view.kind === 'ready' ? services[0]?.quotes?.folio : null
  const loadFailed = !!(loaded && loaded.key === filterKey && loaded.error)

  // Búsqueda + estado + «Calendar por revisar» definen el conjunto; los accesos (Hoy, Próximos…) lo reparten y cuentan.
  const base = useMemo(() => {
    const f = filterServicesForList(services, { searchText, statusFilter })
    return onlyAttention ? f.filter((s) => syncViewOf(s).attention && !isQuoteCancelled(s.quotes)) : f
  }, [services, searchText, statusFilter, onlyAttention])
  const counts = useMemo(() => countsOf(base, now), [base, now])
  const shown = useMemo(() => filterByTab(base, tab, now), [base, tab, now])
  const groups = useMemo(() => groupByDay(shown, now), [shown, now])
  const attentionTotal = useMemo(() => services.filter((s) => syncViewOf(s).attention && !isQuoteCancelled(s.quotes)).length, [services])
  const today = dayKey(now)
  const month = monthPick || today.slice(0, 7)
  const undated = useMemo(() => base.filter((s) => !s.start_at), [base]) // con búsqueda, estado y «por revisar»; siempre alcanzables desde el calendario

  // Resaltado de tarjeta: una sola a la vez; si el filtro la oculta, deja de estar resaltada. Con una resaltada, cualquier clic o toque fuera de ella lo quita
  // (también el espacio libre de otra tarjeta, que no pasa a resaltarse con ese mismo clic); los botones y enlaces de fuera además hacen lo suyo.
  const selId = mode === 'lista' && shown.some((s) => s.id === selectedId) ? selectedId : null
  const toggleSel = (id) => setSelectedId(selId ? null : id)
  const selectedClient = selId ? shown.find((s) => s.id === selId)?.quotes?.client_name : null
  useEffect(() => {
    if (!selId) return undefined
    // El espacio libre de OTRA tarjeta lo resuelve su propio clic (toggleSel); aquí se atiende todo lo demás.
    const outside = (target) => {
      const card = target.closest('.dn-a-card')
      if (!card) return true
      return card.getAttribute('data-id') !== String(selId) && !!target.closest(INTERACTIVE)
    }
    let down = null
    const onDown = (e) => { down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null }
    const onUp = (e) => {
      const d = down; down = null
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 10 && outside(e.target)) setSelectedId(null) // desplazar la página no cuenta
    }
    const onClick = (e) => { if (e.detail === 0 && outside(e.target)) setSelectedId(null) } // activación con teclado
    const onKey = (e) => { if (e.key === 'Escape') setSelectedId(null) }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [selId])

  // «Regresar» (ajuste 1): se guarda la vista (filtros + posición) y, al volver, se restaura una sola vez cuando la lista ya cargó.
  const stateRef = useRef({})
  useEffect(() => { stateRef.current = { searchText, statusFilter, tab, onlyAttention, mode, month: monthPick } })
  useEffect(() => { saveView(viewKey, { ...stateRef.current, scrollY: window.scrollY }) }, [viewKey, searchText, statusFilter, tab, onlyAttention, mode, monthPick])
  useEffect(() => {
    let t
    const onScroll = () => { clearTimeout(t); t = setTimeout(() => saveView(viewKey, { ...stateRef.current, scrollY: window.scrollY }), 150) }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); clearTimeout(t) }
  }, [viewKey])
  const ready = view.kind === 'ready'
  useEffect(() => {
    if (!restored || scrollDone.current || !ready) return
    scrollDone.current = true
    requestAnimationFrame(() => window.scrollTo(0, restored.scrollY || 0))
  }, [restored, ready])
  const openService = (path) => { setOrigin(viewKey); saveView(viewKey, { ...stateRef.current, scrollY: window.scrollY }); router.push(path) }

  const backToAll = <button type="button" className="dn-h-btn" onClick={() => router.push('/servicios')}>Ver todos los servicios</button>
  const head = (
    <div className="dn-h-head">
      <div>
        <h1 tabIndex={-1}>Agenda de servicios</h1>
        <p>{isFiltered ? `Servicios de la cotización seleccionada${quoteFolio ? ` (${quoteFolio})` : ''}.` : 'Servicios de tus cotizaciones contratadas, por día.'}</p>
      </div>
      {isFiltered
        ? backToAll
        : <button type="button" className="dn-h-btn dn-h-primary" onClick={() => openService('/servicios/nuevo')}><DonnieIcon name="plus" />Agendar servicio</button>}
    </div>
  )

  if (view.kind === 'invalid' || view.kind === 'error') {
    return (
      <div className="dn-home dn-hist dn-a">
        {head}
        <div className="dn-h-empty">
          <b>{view.kind === 'invalid' ? 'El identificador de cotización no es válido' : 'No se pudieron cargar los servicios de esta cotización.'}</b>
          {backToAll}
        </div>
      </div>
    )
  }

  const filtersActive = !!searchText || statusFilter !== 'all' || onlyAttention || tab !== 'todos'
  const clear = () => { setSearchText(''); setStatusFilter('all'); setOnlyAttention(false); setTab('todos') }
  const loading = view.kind === 'loading'

  let body
  if (loading) {
    body = <div className="dn-c-skel" aria-busy="true" aria-label="Cargando servicios"><div className="dn-c-skel-row" /><div className="dn-c-skel-row" /><div className="dn-c-skel-row" /></div>
  } else if (loadFailed && !isFiltered) {
    body = (
      <div className="dn-h-empty" data-testid="svc-error">
        <b>No se pudieron cargar los servicios.</b>
        <button type="button" className="dn-h-btn" onClick={() => { setLoaded(null); setAttempt((n) => n + 1) }}>Reintentar</button>
      </div>
    )
  } else if (!services.length) {
    body = (
      <div className="dn-h-empty" data-testid="svc-empty">
        <b>{isFiltered ? 'No se encontraron servicios para esta cotización.' : 'Todavía no has agendado ningún servicio.'}</b>
        {isFiltered ? backToAll : <span>Cuando contrates una cotización con servicio, aparecerá aquí como «Pendiente de agendar».</span>}
      </div>
    )
  } else if (mode === 'calendario') {
    body = <ServiceCalendar services={shown} undated={undated} now={now} month={month} onMonth={setMonthPick} onOpen={openService} />
  } else if (!shown.length && tab === 'hoy' && counts.en_curso) {
    body = (
      <div className="dn-h-empty" data-testid="svc-empty-filter">
        <b>No hay otros servicios hoy. En curso: {counts.en_curso}.</b>
        <button type="button" className="dn-h-btn" onClick={() => setTab('en_curso')}>Ver en curso</button>
      </div>
    )
  } else if (!shown.length) {
    body = (
      <div className="dn-h-empty" data-testid="svc-empty-filter">
        <b>{tab === 'hoy' && !filtersActive ? 'No hay servicios hoy.' : 'No hay servicios con esos filtros.'}</b>
        {filtersActive && <button type="button" className="dn-h-btn" onClick={clear}>Limpiar filtros</button>}
      </div>
    )
  } else {
    body = (
      <div className="dn-a-days" data-testid="svc-days" data-sel={selId ? '1' : undefined}>
        {groups.map((g) => (
          <section key={g.key} aria-labelledby={`dn-a-d-${g.key}`} data-day={g.key}>
            <h2 className="dn-a-day" id={`dn-a-d-${g.key}`} data-today={g.key === today || g.kind === 'running' ? '1' : undefined} data-past={g.kind === 'day' && g.key < today ? '1' : undefined}>
              {g.title}{g.sub ? <small>{g.sub}</small> : null}<span className="dn-h-n">{g.items.length}</span>
            </h2>
            <div className="dn-a-cards">{g.items.map((s) => <Card key={s.id} s={s} selected={selId === s.id} onToggle={toggleSel} onOpen={openService} />)}</div>
          </section>
        ))}
      </div>
    )
  }

  return (
    <div className="dn-home dn-hist dn-a">
      {head}

      {conn && conn.ok && !conn.me.connected && (
        <div className="dn-a-band" data-tone="warn" role="status" data-testid="svc-conn-warn">
          <DonnieIcon name="alert" />
          <div className="dn-a-band-main"><b>Tu Google Calendar no está conectado</b><small>Puedes agendar servicios; sus eventos se crearán cuando conectes tu cuenta y reintentes la sincronización.</small></div>
          <div className="dn-a-band-acts"><a className="dn-h-btn" href="/configuracion">Conectar mi Google Calendar</a></div>
        </div>
      )}
      {attentionTotal > 0 && !loading && (
        <div className="dn-a-band" data-tone="error" role="status" data-testid="svc-attn-band">
          <DonnieIcon name="alert" />
          <div className="dn-a-band-main"><b>{attentionTotal === 1 ? '1 servicio con Calendar por revisar' : `${attentionTotal} servicios con Calendar por revisar`}</b><small>El servicio está guardado en Donnie, pero su evento no está al día en Google Calendar.</small></div>
          <div className="dn-a-band-acts"><button type="button" className="dn-h-btn" aria-pressed={onlyAttention} onClick={() => setOnlyAttention((v) => !v)}>{onlyAttention ? 'Ver todos' : 'Ver solo esos'}</button></div>
        </div>
      )}

      <section className="dn-h-filters" aria-label="Filtros">
        <div className="dn-h-frow">
          <label className="dn-h-search">
            <span className="dn-sr">Buscar por cliente, servicio o folio</span>
            <DonnieIcon name="search" />
            <input value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Buscar por cliente, servicio o folio" />
          </label>
          <div className="dn-a-sel">
            <label className="dn-a-fl" htmlFor="dn-a-estado">Estado del servicio</label>
            <select id="dn-a-estado" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">Todos</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          {filtersActive && <button type="button" className="dn-h-link" onClick={clear}>Limpiar filtros</button>}
        </div>
        <div className="dn-a-verrow">
          <div className="dn-h-fgroup">
            <span className="dn-a-fl" id="dn-a-l-ver">Ver</span>
            <div className="dn-h-chips" role="group" aria-labelledby="dn-a-l-ver">
              {TABS.map((t) => (
                <button key={t.value} type="button" className="dn-h-fchip" aria-pressed={tab === t.value} data-tab={t.value} onClick={() => setTab(t.value)}>
                  {t.label} <span className="dn-h-n">{counts[t.value]}</span>
                </button>
              ))}
            </div>
          </div>
          {mode === 'calendario'
            ? <button type="button" className="dn-h-btn dn-h-primary dn-a-view" data-testid="view-toggle" data-mode="calendario" onClick={() => setMode('lista')}><DonnieIcon name="list" />Volver a vista de lista</button>
            : <button type="button" className="dn-h-btn dn-a-view" data-testid="view-toggle" data-mode="lista" onClick={() => { setSelectedId(null); setMode('calendario') }}><DonnieIcon name="calendar" />Vista calendario</button>}
        </div>
      </section>

      <p className="dn-sr" role="status" aria-live="polite" data-testid="svc-sel-live">{selId ? `Tarjeta resaltada: ${selectedClient || 'servicio'}. Pulsa Escape para quitar el resaltado.` : ''}</p>
      {body}
    </div>
  )
}

export default function ServiciosPage() {
  // useSearchParams requiere Suspense para poder prerenderizar la ruta (igual que /servicios/nuevo).
  return <Suspense fallback={<div className="dn-home dn-hist dn-a"><div className="dn-c-skel"><div className="dn-c-skel-row" /></div></div>}><ServiciosInner /></Suspense>
}
