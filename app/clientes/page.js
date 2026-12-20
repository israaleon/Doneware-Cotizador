// app/clientes/page.js — lista de Clientes con el estilo Donnie (mismos patrones que «Mis cotizaciones»: buscador, chips con contador, tarjetas, paginación).
// Las reglas de siempre no cambian: búsqueda por nombre/teléfono/correo, filtro de estado, solo favoritos, «Ver cliente», «Nueva cotización» con el cliente
// elegido, y eliminar (sin cotizaciones) o desactivar / reactivar con sus avisos. «⋯» abre un diálogo centrado con las acciones secundarias.
// Las tarjetas aparecen de forma progresiva al entrar en pantalla (una sola vez por tarjeta; sin movimiento si la persona prefiere menos animación).
'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import {
  hasQuoteHistory, deactivateClient, reactivateClient, deleteClientPhysically,
  getFavoriteClientIds, setClientFavorite,
} from '@/lib/clientDetails'
import { STATUS_FILTERS, DEFAULT_STATUS, TYPE_FILTERS, DEFAULT_TYPE, filterClients, statusCounts, typeCounts, initials, orNull, personTypeOf, legalNameOf } from '@/lib/clientsView'
import { loadClientList, logClientsFailures, CLIENTS_LOAD_ERROR_MESSAGE } from '@/lib/clientsLoad'
import { PAGE_SIZES, DEFAULT_PAGE_SIZE, totalPages as pagesFor, clampPage, pageRange, pageWindow, pageWindow3, shortName } from '@/lib/historialView'
import DeletedQuoteHistory from '@/components/DeletedQuoteHistory'
import DonnieModal from '@/components/DonnieModal'
import DonnieIcon from '@/components/DonnieIcon'

export default function ClientesPage() {
  const [userId, setUserId] = useState(null)
  const [clients, setClients] = useState([])
  const [total, setTotal] = useState(0) // total REAL en la base (PostgREST corta a 1000 filas)
  const [favoriteIds, setFavoriteIds] = useState(new Set())
  const [searchText, setSearchText] = useState('')
  const [filterStatus, setFilterStatus] = useState(DEFAULT_STATUS) // 'all' (inicial) | 'active' | 'inactive'
  const [filterType, setFilterType] = useState(DEFAULT_TYPE) // 'all' (inicial) | 'persona' | 'empresa'
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [page, setPage] = useState(1)
  const [loadState, setLoadState] = useState('loading') // loading | ready | error
  const [errorKind, setErrorKind] = useState('load') // load | refresh (la acción ya se completó)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null) // { tone, text }
  const [menuFor, setMenuFor] = useState(null) // cliente cuyo diálogo de acciones «⋯» está abierto
  const openerRef = useRef(null) // botón «⋯» que lo abrió: el foco vuelve ahí al cerrar
  const revealOn = typeof IntersectionObserver !== 'undefined' // con IntersectionObserver, las tarjetas aún no vistas empiezan ocultas (solo con movimiento permitido, ver CSS); las filas solo se pintan ya en el navegador
  const [revealed, setRevealed] = useState(() => new Set()) // tarjetas que ya aparecieron: no vuelven a animarse al filtrar, pasar el cursor ni volver a verlas
  const ioRef = useRef(null)
  const seqRef = useRef(0)
  const listTopRef = useRef(null)
  const router = useRouter()

  // Todo-o-nada (lib/clientsLoad.js): o llegan los clientes completos o la pantalla pasa a «error» con «Reintentar»; nunca se pinta una lista vacía por un fallo.
  // Solo la solicitud más reciente escribe el estado.
  function applyResult(result, afterAction) {
    if (!result.ok) {
      logClientsFailures(result.failures)
      setErrorKind(afterAction ? 'refresh' : 'load')
      setLoadState('error')
      return
    }
    setClients(result.clients)
    setTotal(result.total)
    setLoadState('ready')
  }
  async function load({ afterAction = false } = {}) {
    const seq = ++seqRef.current
    setBusy(true)
    const result = await loadClientList(supabase)
    if (seq !== seqRef.current) return
    setBusy(false)
    applyResult(result, afterAction)
  }
  useEffect(() => {
    const seq = ++seqRef.current
    loadClientList(supabase).then((result) => { if (seq === seqRef.current) applyResult(result, false) })
  }, [])

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined
    const io = new IntersectionObserver((entries) => {
      const seen = entries.filter((e) => e.isIntersecting)
      if (!seen.length) return
      seen.forEach((e) => io.unobserve(e.target))
      setRevealed((prev) => { const next = new Set(prev); seen.forEach((e) => next.add(e.target.dataset.rid)); return next })
    }, { threshold: 0.12 })
    ioRef.current = io
    return () => { io.disconnect(); ioRef.current = null }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user?.id || null
      setUserId(uid)
      if (uid) getFavoriteClientIds(uid).then(setFavoriteIds)
    })
  }, [])

  const filtered = useMemo(
    () => filterClients({ clients, text: searchText, status: filterStatus, type: filterType, onlyFavorites, favoriteIds }),
    [clients, searchText, filterStatus, filterType, onlyFavorites, favoriteIds]
  )
  const counts = useMemo(() => statusCounts({ clients, text: searchText, type: filterType, onlyFavorites, favoriteIds }), [clients, searchText, filterType, onlyFavorites, favoriteIds])
  const tCounts = useMemo(() => typeCounts({ clients, text: searchText, status: filterStatus, onlyFavorites, favoriteIds }), [clients, searchText, filterStatus, onlyFavorites, favoriteIds])
  const favCount = useMemo(() => filterClients({ clients, text: searchText, status: filterStatus, type: filterType, onlyFavorites: true, favoriteIds }).length, [clients, searchText, filterStatus, filterType, favoriteIds])

  const totalPages = pagesFor(filtered.length, pageSize)
  const curPage = clampPage(page, totalPages)
  const pageItems = filtered.slice((curPage - 1) * pageSize, curPage * pageSize)
  const range = pageRange(curPage, pageSize, filtered.length)
  const filtersActive = !!(searchText.trim() || onlyFavorites || filterStatus !== DEFAULT_STATUS || filterType !== DEFAULT_TYPE)
  const truncated = total > clients.length

  function goToPage(n) { setPage(clampPage(n, totalPages)); if (listTopRef.current) listTopRef.current.scrollIntoView({ block: 'start' }) }
  function onFilter(setter) { return (value) => { setter(value); setPage(1) } }
  const changeSearch = onFilter(setSearchText), changeStatus = onFilter(setFilterStatus), changeType = onFilter(setFilterType), changeFavs = onFilter(setOnlyFavorites)
  function changePageSize(n) { setPageSize(PAGE_SIZES.includes(n) ? n : DEFAULT_PAGE_SIZE); setPage(1) }
  function clearFilters() { setSearchText(''); setFilterStatus(DEFAULT_STATUS); setFilterType(DEFAULT_TYPE); setOnlyFavorites(false); setPage(1) }
  function closeMenu() {
    const opener = openerRef.current
    setMenuFor(null)
    setTimeout(() => { if (opener && document.contains(opener)) opener.focus() }, 0) // el foco vuelve al botón «⋯» aunque el navegador no se lo haya dado al pulsarlo
  }
  function retry() { if (!busy) load({ afterAction: errorKind === 'refresh' }) }

  async function toggleFavorite(c) {
    if (!userId) return
    const isFav = favoriteIds.has(c.id)
    setFavoriteIds((prev) => {
      const next = new Set(prev)
      if (isFav) next.delete(c.id)
      else next.add(c.id)
      return next
    })
    await setClientFavorite(userId, c.id, !isFav)
  }

  async function handleRemove(c) {
    setNotice(null)
    const withHistory = await hasQuoteHistory(c.id)
    let res
    if (withHistory) {
      const ok = window.confirm(
        `${c.name || 'Este cliente'} tiene cotizaciones registradas, así que no se puede eliminar.\n\n¿Deseas desactivarlo en su lugar? Podrás reactivarlo cuando quieras y su historial no se ve afectado.`
      )
      if (!ok) return
      res = await deactivateClient(c.id)
    } else {
      const ok = window.confirm(
        `¿Seguro que deseas eliminar a ${c.name || 'este cliente'}?\n\nNo tiene cotizaciones registradas, así que se borrará permanentemente y no podrás recuperarlo.`
      )
      if (!ok) return
      res = await deleteClientPhysically(c.id)
    }
    if (res && res.error) setNotice({ tone: 'warn', text: `No se pudo completar la acción sobre ${c.name || 'el cliente'}. No se hizo ningún cambio.` })
    load({ afterAction: true })
  }

  async function handleReactivate(c) {
    setNotice(null)
    const res = await reactivateClient(c.id)
    if (res && res.error) setNotice({ tone: 'warn', text: `No se pudo reactivar a ${c.name || 'el cliente'}. No se hizo ningún cambio.` })
    load({ afterAction: true })
  }

  const head = (
    <div className="dn-h-head">
      <div>
        <h1 tabIndex={-1}>Clientes</h1>
        <p>Tu registro de clientes. Se llena solo a partir de tus cotizaciones.</p>
      </div>
    </div>
  )

  if (loadState === 'loading') {
    return (
      <div className="dn-home dn-hist dn-cl" aria-busy="true">
        {head}
        <div className="dn-c-skel" role="status" data-testid="clientes-loading">
          <span className="dn-sr">Cargando clientes…</span>
          {[0, 1, 2, 3].map((i) => <div className="dn-c-skel-row" key={i} aria-hidden="true" />)}
        </div>
      </div>
    )
  }
  if (loadState === 'error') {
    return (
      <div className="dn-home dn-hist dn-cl">
        {head}
        <div className="dn-h-empty" data-testid="clientes-error">
          <b role="alert">{errorKind === 'refresh' ? 'La acción se completó, pero no se pudo actualizar la lista. No la repitas: pulsa «Reintentar».' : CLIENTS_LOAD_ERROR_MESSAGE}</b>
          <button type="button" className="dn-h-btn dn-h-primary" disabled={busy} onClick={retry}>{busy ? 'Reintentando…' : 'Reintentar'}</button>
        </div>
      </div>
    )
  }

  function renderRow(c) {
    const nameShown = shortName(c.name)
    const cut = nameShown !== (c.name || '')
    const phone = orNull(c.phone), email = orNull(c.email), address = orNull(c.address)
    const ptype = personTypeOf(c), legal = legalNameOf(c)
    const isFav = favoriteIds.has(c.id)
    return (
      <div
        className={`dn-c-row${c.active ? '' : ' dn-c-off'}${revealOn && !revealed.has(c.id) ? ' dn-c-pre' : ''}`} key={c.id} data-testid="cliente-row" data-name={c.name || ''} data-active={c.active ? 'true' : 'false'}
        data-selected={menuFor && menuFor.id === c.id ? 'true' : undefined}
        ref={(node) => { if (!node || !ioRef.current || revealed.has(c.id)) return undefined; node.dataset.rid = c.id; const io = ioRef.current; io.observe(node); return () => io.unobserve(node) }}
      >
        <div className="dn-c-id">
          <button
            type="button" className={`dn-q-star${isFav ? ' is-fav' : ''}`} aria-pressed={isFav}
            aria-label={isFav ? `Quitar a ${c.name || 'este cliente'} de favoritos` : `Marcar a ${c.name || 'este cliente'} como favorito`}
            title={isFav ? 'Quitar de favoritos' : 'Marcar como favorito'} onClick={() => toggleFavorite(c)} disabled={!userId}
          ><DonnieIcon name="star" /></button>
          <span className="dn-c-av" aria-hidden="true">{initials(c.name)}</span>
          <div className="dn-c-who">
            <div className="dn-h-cwrap">
              <div className="dn-c-name" data-full={c.name} {...(cut ? { tabIndex: 0, 'aria-describedby': `cn-${c.id}` } : {})}>{c.name ? nameShown : 'Sin nombre'}</div>
              {cut && <span role="tooltip" id={`cn-${c.id}`} className="dn-h-ctip">{c.name}</span>}
            </div>
            <div className="dn-c-kind" {...(ptype ? { 'data-testid': 'cliente-ptype', 'data-kind': ptype.kind, 'data-code': ptype.code, title: `Tipo de persona: ${ptype.detail || ptype.label}` } : {})}>{ptype ? ptype.label : 'Sin clasificar'}</div>
            {legal && (
              <div className="dn-c-legal" data-testid="cliente-legal">
                {legal && <span className="dn-c-rs" data-testid="cliente-rs" title={`Razón social: ${legal}`}><span className="dn-c-rs-l">Razón social</span> {legal}</span>}
              </div>
            )}
          </div>
        </div>
        <div className="dn-c-contact">
          <div className={phone ? '' : 'dn-c-none'} title={phone || undefined}>{phone || 'Sin teléfono'}</div>
          <div className={email ? '' : 'dn-c-none'} title={email || undefined}>{email || 'Sin correo'}</div>
        </div>
        <div className={`dn-c-addr${address ? '' : ' dn-c-none'}`} title={address || undefined}>{address || 'Sin dirección'}</div>
        <div className="dn-c-st"><span className={`dn-h-chip dn-t-${c.active ? 'rec' : 'neutral'}`} data-state={c.active ? 'active' : 'inactive'}>{c.active ? 'Activo' : 'Inactivo'}</span></div>
        <div className="dn-c-acts">
          <button type="button" className="dn-h-btn" data-action="view" onClick={() => router.push(`/clientes/${c.id}`)}>Ver cliente</button>
          <button type="button" className="dn-h-btn dn-h-primary" data-action="quote" onClick={() => router.push(`/cotizar?client=${c.id}`)}><DonnieIcon name="plus" />Nueva cotización</button>
          {c.active
            ? <button type="button" className="dn-btn-icon" data-action="more" aria-haspopup="dialog" aria-label={`Más acciones de ${c.name || 'este cliente'}`} title="Más acciones" onClick={(e) => { openerRef.current = e.currentTarget; setMenuFor(c) }}><DonnieIcon name="more" /></button>
            : <button type="button" className="dn-h-btn" data-action="reactivate" onClick={() => handleReactivate(c)}>Reactivar</button>}
        </div>
      </div>
    )
  }

  const pager = pageWindow(curPage, totalPages)
  const mobilePages = pageWindow3(curPage, totalPages)

  return (
    <div className="dn-home dn-hist dn-cl">
      {head}

      {notice && (
        <div className="dn-h-notice" role="status" data-testid="clientes-notice">
          {notice.text} <button type="button" className="dn-h-link" onClick={() => setNotice(null)}>Entendido</button>
        </div>
      )}

      <section className="dn-h-filters" aria-label="Filtros">
        <div className="dn-h-frow">
          <label className="dn-h-search">
            <span className="dn-sr">Buscar por nombre, teléfono o correo</span>
            <DonnieIcon name="search" />
            <input value={searchText} onChange={(e) => changeSearch(e.target.value)} placeholder="Buscar por nombre, teléfono o correo" />
          </label>
          <button type="button" className="dn-h-fchip dn-c-favchip" aria-pressed={onlyFavorites} data-filter-fav="1" onClick={() => changeFavs(!onlyFavorites)}>
            <DonnieIcon name="star" />Solo favoritos <span className="dn-h-n">{favCount}</span>
          </button>
          {filtersActive && <button type="button" className="dn-h-link" onClick={clearFilters}>Limpiar filtros</button>}
        </div>
        <div className="dn-c-groups">
          <div className="dn-h-fgroup dn-c-fg" data-testid="grupo-estatus">
            <span className="dn-c-fl" id="dn-c-l-estado">Estatus del cliente</span>
            <div className="dn-h-chips" role="group" aria-labelledby="dn-c-l-estado">
              {STATUS_FILTERS.map((f) => (
                <button key={f.value} type="button" className="dn-h-fchip" aria-pressed={filterStatus === f.value} data-filter-status={f.value} onClick={() => changeStatus(f.value)}>
                  {f.label} <span className="dn-h-n">{counts[f.value]}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="dn-h-fgroup dn-c-fg" data-testid="grupo-tipo">
            <span className="dn-c-fl" id="dn-c-l-tipo">Tipo de persona</span>
            <div className="dn-h-chips" role="group" aria-labelledby="dn-c-l-tipo">
              {TYPE_FILTERS.map((f) => (
                <button key={f.value} type="button" className="dn-h-fchip" aria-pressed={filterType === f.value} data-filter-type={f.value} onClick={() => changeType(f.value)}>
                  {f.label} <span className="dn-h-n">{tCounts[f.value]}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {truncated && (
        <p className="dn-h-notice" role="status" data-testid="clientes-truncated">
          Se cargaron los primeros {clients.length} clientes de {total}. La búsqueda, los filtros y los contadores consideran solo esos {clients.length}.
        </p>
      )}

      <div ref={listTopRef} className="dn-h-top" />
      {!filtered.length ? (
        <div className="dn-h-empty" data-testid="clientes-empty">
          <b>{clients.length ? 'No hay clientes con esos filtros.' : 'Todavía no tienes clientes.'}</b>
          {clients.length ? (
            <button type="button" className="dn-h-btn" onClick={clearFilters}>Limpiar filtros</button>
          ) : (
            <>
              <span>Se crean solos cuando guardas una cotización.</span>
              <Link href="/cotizador/nueva" className="dn-h-btn dn-h-primary"><DonnieIcon name="plus" />Nueva cotización</Link>
            </>
          )}
        </div>
      ) : (
        <>
          <section className="dn-h-list" aria-label="Clientes">
            {pageItems.map((c) => <div className="dn-h-group" key={c.id}>{renderRow(c)}</div>)}
          </section>

          <nav className="dn-h-pager" aria-label="Paginación">
            <div className="dn-h-info" aria-live="polite" data-testid="clientes-info">
              Mostrando <b>{range.from}–{range.to}</b> de <b>{filtered.length}</b> cliente{filtered.length === 1 ? '' : 's'}{filtersActive ? ' con los filtros actuales' : ''} · página {curPage} de {totalPages}
            </div>
            <div className="dn-h-ctrl">
              <label className="dn-h-size">
                Por página
                <select value={pageSize} onChange={(e) => changePageSize(Number(e.target.value))}>
                  {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <button type="button" className="dn-h-pg dn-h-edge" disabled={curPage <= 1} aria-label="Primera página" title="Primera página" onClick={() => goToPage(1)}><DonnieIcon name="first" /></button>
              <button type="button" className="dn-h-pg" disabled={curPage <= 1} onClick={() => goToPage(curPage - 1)}><DonnieIcon name="left" /><span className="dn-h-pgtxt">Anterior</span></button>
              {pager.map((n, i) => (n === '…'
                ? <span key={`gap${i}`} className="dn-h-gap" aria-hidden="true">…</span>
                : <button key={n} type="button" className={`dn-h-pg dn-h-num${mobilePages.includes(n) ? ' dn-h-m' : ''}`} aria-current={n === curPage ? 'page' : undefined} aria-label={`Página ${n}`} onClick={() => goToPage(n)}>{n}</button>
              ))}
              <button type="button" className="dn-h-pg" disabled={curPage >= totalPages} onClick={() => goToPage(curPage + 1)}><span className="dn-h-pgtxt">Siguiente</span><DonnieIcon name="right" /></button>
              <button type="button" className="dn-h-pg dn-h-edge" disabled={curPage >= totalPages} aria-label="Última página" title="Última página" onClick={() => goToPage(totalPages)}><DonnieIcon name="last" /></button>
            </div>
          </nav>
        </>
      )}

      <DonnieModal
        open={!!menuFor} id="dn-c-actions" role="dialog" className="dn-c-actmodal" icon="more" tone="info" closeLabel="Cerrar"
        title={menuFor ? (menuFor.name ? shortName(menuFor.name) : 'Cliente sin nombre') : ''} dismissOnOverlay
        onCancel={closeMenu}
        actions={null}
      >
        <p>Acciones de este cliente</p>
        <div className="dn-c-actlist" data-testid="cliente-acciones">
          <button type="button" data-autofocus className="dn-h-btn dn-c-actdanger" data-action="remove" onClick={() => { const c = menuFor; closeMenu(); handleRemove(c) }}>Eliminar o desactivar</button>
        </div>
      </DonnieModal>

      <DeletedQuoteHistory clientId={null} title="Eliminadas sin cliente vinculado" showClient />
      <p className="dn-c-note" data-testid="clientes-help">
        Editar los datos de un cliente (desde «Ver cliente») no cambia las cotizaciones ya generadas: esas conservan una copia propia de los datos
        tal como estaban en ese momento; sí se usa para prellenar cotizaciones y servicios nuevos. Un cliente inactivo conserva intacto todo su historial y puede reactivarse en cualquier momento.
      </p>
    </div>
  )
}
