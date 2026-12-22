// app/catalogo/page.js — Catálogo y precios con el estilo Donnie (N3-I): mismos patrones que Clientes y «Mis cotizaciones» (buscador, chips con título y contador,
// tarjetas, paginación, carga / error / vacío) y alta y edición en un diálogo con «Guardar» explícito.
// Las reglas de siempre no cambian: buscar por título, SKU, categoría, tags y ficha técnica (ahora también por descripción), filtros de tipo, estado y categoría (las etiquetas ya no filtran: se ven en cada tarjeta y se buscan),
// «Solo favoritos», «Más usados primero», activar / desactivar sin borrar (así no se pierden las cotizaciones que ya lo usaron). Orden por título ascendente.
// Defectos corregidos: la unidad ya guarda el valor nuevo, ningún guardado falla en silencio, el título no puede quedar vacío y un error de carga ya no se ve como lista vacía.
// La descripción es opcional (máx. 750) e INTERNA: se muestra aquí y en el Cotizador, y no sale en el PDF, la página pública, el resumen ni el recibo.
// Imagen opcional (JPG o PNG, máx. 2 MB): se elige en el formulario y se sube al pulsar «Guardar». Cada archivo es inmutable (lib/catalogImages.js).
'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { fmt } from '@/lib/calc'
import {
  loadCatalogList, getFavoriteIds, setFavorite, fetchUsageCounts, usageCountFor, saveCatalogItem, setCatalogActive, CATALOG_LOAD_ERROR_MESSAGE,
} from '@/lib/catalog'
import {
  STATUS_FILTERS, DEFAULT_STATUS, TYPE_FILTERS, DEFAULT_TYPE, TYPE_LABEL, TITLE_MAX, DESC_MAX, unitOptions, charCount,
  filterCatalog, statusCounts, typeCounts, favoriteCount, sortCatalog, distinctCategories, formFromItem, validateForm, buildRecord, isDirty,
} from '@/lib/catalogView'
import { PAGE_SIZES, DEFAULT_PAGE_SIZE, totalPages as pagesFor, clampPage, pageRange, pageWindow, pageWindow3 } from '@/lib/historialView'
import { prepareImage, uploadCatalogImage } from '@/lib/catalogImages'
import { IMAGE_ACCEPT, IMAGE_HINT } from '@/lib/imageRules'
import CardDescription from '@/components/CardDescription'
import CatalogThumb from '@/components/CatalogThumb'
import DonnieModal from '@/components/DonnieModal'
import DonnieIcon from '@/components/DonnieIcon'

export default function CatalogoPage() {
  const [userId, setUserId] = useState(null)
  const [items, setItems] = useState([])
  const [total, setTotal] = useState(0) // total REAL en la base (PostgREST corta a 1000 filas)
  const [loadState, setLoadState] = useState('loading') // loading | ready | error
  const [busy, setBusy] = useState(false)
  const [favoriteIds, setFavoriteIds] = useState(new Set())
  const [usage, setUsage] = useState({ byId: new Map(), byName: new Map() })
  const [notice, setNotice] = useState(null) // { tone: 'ok' | 'warn', text }

  const [searchText, setSearchText] = useState('')
  const [filterStatus, setFilterStatus] = useState(DEFAULT_STATUS)
  const [filterType, setFilterType] = useState(DEFAULT_TYPE)
  const [filterCategory, setFilterCategory] = useState('')
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [sortMostUsed, setSortMostUsed] = useState(false)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [page, setPage] = useState(1)

  // Formulario de alta / edición
  const [editor, setEditor] = useState(null) // { item: producto | null (alta) }
  const [form, setForm] = useState(null)
  const [submitted, setSubmitted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState(null) // { field, message }
  const [askDiscard, setAskDiscard] = useState(false)
  const [menuFor, setMenuFor] = useState(null) // producto cuyo diálogo «⋯» está abierto
  // Imagen elegida y todavía no guardada: { blob, type, url (vista previa), path (si ya se subió) }
  const [picked, setPicked] = useState(null)
  const [imageError, setImageError] = useState(null)
  const [reading, setReading] = useState(false)
  const fileRef = useRef(null)
  const pickRef = useRef(0) // solo la última elección escribe el estado
  const openerRef = useRef(null)
  const seqRef = useRef(0)
  const listTopRef = useRef(null)

  // Todo-o-nada (lib/catalog.js): o llegan los productos completos o la pantalla pasa a «error» con «Reintentar»; nunca se pinta una lista vacía por un fallo.
  // Solo la solicitud más reciente escribe el estado.
  function applyResult(result) {
    if (!result.ok) { setLoadState('error'); return }
    setItems(result.items)
    setTotal(result.total)
    setLoadState('ready')
  }
  async function load() {
    const seq = ++seqRef.current
    setBusy(true)
    const result = await loadCatalogList(supabase)
    if (seq !== seqRef.current) return
    setBusy(false)
    applyResult(result)
  }
  useEffect(() => {
    const seq = ++seqRef.current
    loadCatalogList(supabase).then((result) => { if (seq === seqRef.current) applyResult(result) })
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user?.id || null
      setUserId(uid)
      if (uid) getFavoriteIds(uid).then(setFavoriteIds)
    })
    fetchUsageCounts().then(setUsage)
  }, [])

  const base = useMemo(() => ({ items, text: searchText, category: filterCategory, onlyFavorites, favoriteIds }), [items, searchText, filterCategory, onlyFavorites, favoriteIds])
  const filtered = useMemo(() => {
    const list = filterCatalog({ ...base, status: filterStatus, type: filterType })
    return sortCatalog(list, { mostUsed: sortMostUsed, usageOf: (it) => usageCountFor(it, usage) })
  }, [base, filterStatus, filterType, sortMostUsed, usage])
  const counts = useMemo(() => statusCounts({ ...base, type: filterType }), [base, filterType])
  const tCounts = useMemo(() => typeCounts({ ...base, status: filterStatus }), [base, filterStatus])
  const favCount = useMemo(() => favoriteCount({ ...base, status: filterStatus, type: filterType }), [base, filterStatus, filterType])
  const categories = useMemo(() => distinctCategories(items), [items])

  const totalPages = pagesFor(filtered.length, pageSize)
  const curPage = clampPage(page, totalPages)
  const pageItems = filtered.slice((curPage - 1) * pageSize, curPage * pageSize)
  const range = pageRange(curPage, pageSize, filtered.length)
  const filtersActive = !!(searchText.trim() || onlyFavorites || filterCategory || filterStatus !== DEFAULT_STATUS || filterType !== DEFAULT_TYPE)
  const truncated = total > items.length

  function goToPage(n) { setPage(clampPage(n, totalPages)); if (listTopRef.current) listTopRef.current.scrollIntoView({ block: 'start' }) }
  const onFilter = (setter) => (value) => { setter(value); setPage(1) }
  const changeSearch = onFilter(setSearchText), changeStatus = onFilter(setFilterStatus), changeType = onFilter(setFilterType), changeCategory = onFilter(setFilterCategory), changeFavs = onFilter(setOnlyFavorites), changeSort = onFilter(setSortMostUsed)
  function changePageSize(n) { setPageSize(PAGE_SIZES.includes(n) ? n : DEFAULT_PAGE_SIZE); setPage(1) }
  function clearFilters() { setSearchText(''); setFilterStatus(DEFAULT_STATUS); setFilterType(DEFAULT_TYPE); setFilterCategory(''); setOnlyFavorites(false); setPage(1) }
  function retry() { if (!busy) load() }

  async function toggleFavorite(item) {
    if (!userId) return
    const isFav = favoriteIds.has(item.id)
    const flip = (on) => setFavoriteIds((prev) => { const next = new Set(prev); if (on) next.add(item.id); else next.delete(item.id); return next })
    flip(!isFav)
    let res
    try { res = await setFavorite(userId, item.id, !isFav) } catch (error) { res = { error } }
    if (res && res.error) { flip(isFav); setNotice({ tone: 'warn', text: `No se pudo ${isFav ? 'quitar de' : 'marcar como'} favorito «${item.name}». No se hizo ningún cambio.` }) }
  }

  async function changeActive(item, active) {
    setNotice(null)
    const res = await setCatalogActive(item.id, active)
    if (!res.ok) { setNotice({ tone: 'warn', text: `No se pudo ${active ? 'reactivar' : 'desactivar'} «${item.name}». ${res.message}` }); return }
    setItems((prev) => prev.map((it) => (it.id === item.id ? res.item : it)))
    setNotice({ tone: 'ok', text: active ? `«${item.name}» volvió a estar activo: aparece de nuevo en Nueva cotización.` : `«${item.name}» quedó inactivo: ya no aparece en Nueva cotización, pero se conserva para las cotizaciones que ya lo usaron.` })
  }

  // ---------- Formulario ----------
  function openEditor(item, opener) {
    openerRef.current = opener || null
    setEditor({ item: item || null })
    setForm(formFromItem(item || null))
    setSubmitted(false); setSaving(false); setServerError(null); setAskDiscard(false)
    dropPicked(); setImageError(null)
  }
  useEffect(() => { if (askDiscard) { const b = document.querySelector('[data-action="keep-editing"]'); if (b) b.focus() } }, [askDiscard])
  function closeEditor() { setEditor(null); setForm(null); setAskDiscard(false); setServerError(null); dropPicked(); setImageError(null) }
  function requestClose() {
    if (saving) return
    if (editor && form && (picked || isDirty(form, editor.item))) { setAskDiscard(true); return }
    closeEditor()
  }
  // ---------- Imagen ----------
  function dropPicked() {
    pickRef.current += 1
    setReading(false)
    setPicked((p) => { if (p) URL.revokeObjectURL(p.url); return null })
  }
  async function chooseImage(event) {
    const input = event.target
    const file = input.files && input.files[0]
    input.value = '' // permite volver a elegir el mismo archivo
    if (!file) return
    const turn = ++pickRef.current
    setReading(true); setImageError(null)
    const res = await prepareImage(file)
    if (turn !== pickRef.current) return
    setReading(false)
    if (!res.ok) { setImageError(res.message); return } // se conserva la imagen que ya había
    setPicked((p) => { if (p) URL.revokeObjectURL(p.url); return { blob: res.blob, type: res.type, url: URL.createObjectURL(res.blob), path: null } })
  }
  function removeImage() {
    dropPicked(); setImageError(null)
    setForm((f) => ({ ...f, imagePath: '' }))
  }

  const original = editor ? editor.item : null
  const others = useMemo(() => (editor ? items.filter((it) => !original || it.id !== original.id) : []), [items, editor, original])
  const check = useMemo(() => (form ? validateForm(form, { original, others }) : { ok: true, errors: {} }), [form, original, others])
  const errors = { ...(check.errors || {}), ...(serverError && serverError.field && !(check.errors || {})[serverError.field] ? { [serverError.field]: serverError.message } : {}) }
  const shown = (field) => (submitted ? errors[field] : (serverError && serverError.field === field ? serverError.message : undefined))
  const set = (field) => (e) => { setForm((f) => ({ ...f, [field]: e.target.value })); if (serverError && serverError.field === field) setServerError(null) }
  const setSpec = (idx, col, value) => setForm((f) => ({ ...f, specs: f.specs.map((r, i) => (i === idx ? (col === 0 ? [value, r[1]] : [r[0], value]) : r)) }))
  const addSpec = () => setForm((f) => ({ ...f, specs: [...f.specs, ['', '']] }))
  const removeSpec = (idx) => setForm((f) => { const rows = f.specs.filter((_, i) => i !== idx); return { ...f, specs: rows.length ? rows : [['', '']] } })

  async function save() {
    if (saving || reading) return
    setSubmitted(true); setServerError(null)
    if (!check.ok) {
      setTimeout(() => { const el = document.querySelector('.dn-k-form [aria-invalid="true"]'); if (el && typeof el.focus === 'function') el.focus() }, 0)
      return
    }
    setSaving(true)
    let values = form
    if (picked) {
      // La imagen se sube primero; si falla, no se guarda nada. Si el guardado falla después, al reintentar se reutiliza el archivo ya subido.
      let path = picked.path
      if (!path) {
        const up = await uploadCatalogImage(userId, picked.blob, picked.type)
        if (!up.ok) { setSaving(false); setImageError(up.message); return }
        path = up.path
        setPicked((p) => (p ? { ...p, path } : p))
      }
      values = { ...form, imagePath: path }
    }
    const rec = buildRecord(values, original)
    const res = await saveCatalogItem(original ? original.id : null, rec)
    setSaving(false)
    if (!res.ok) { setServerError({ field: res.field || null, message: res.message }); return }
    setItems((prev) => (original ? prev.map((it) => (it.id === res.item.id ? res.item : it)) : [...prev, res.item]))
    if (!original) setTotal((t) => t + 1)
    setNotice({ tone: 'ok', text: original ? `Se guardaron los cambios de «${res.item.name}».` : `«${res.item.name}» se agregó al catálogo.` })
    closeEditor()
  }

  const head = (
    <div className="dn-h-head dn-k-head">
      <div>
        <h1 tabIndex={-1}>Catálogo y precios</h1>
        <p>Los cambios se reflejan de inmediato en las nuevas cotizaciones. Los productos inactivos dejan de aparecer ahí, pero se conservan para no romper cotizaciones ya generadas.</p>
      </div>
      {loadState === 'ready' && <button type="button" className="dn-h-btn dn-h-primary dn-k-new" data-testid="producto-nuevo" onClick={(e) => openEditor(null, e.currentTarget)}><DonnieIcon name="plus" />Nuevo producto</button>}
    </div>
  )

  if (loadState === 'loading') {
    return (
      <div className="dn-home dn-hist dn-cl dn-kt" aria-busy="true">
        {head}
        <div className="dn-c-skel" role="status" data-testid="catalogo-loading">
          <span className="dn-sr">Cargando el catálogo…</span>
          {[0, 1, 2, 3].map((i) => <div className="dn-c-skel-row" key={i} aria-hidden="true" />)}
        </div>
      </div>
    )
  }
  if (loadState === 'error') {
    return (
      <div className="dn-home dn-hist dn-cl dn-kt">
        {head}
        <div className="dn-h-empty" data-testid="catalogo-error">
          <b role="alert">{CATALOG_LOAD_ERROR_MESSAGE}</b>
          <button type="button" className="dn-h-btn dn-h-primary" disabled={busy} onClick={retry}>{busy ? 'Reintentando…' : 'Reintentar'}</button>
        </div>
      </div>
    )
  }

  function renderRow(it) {
    const isFav = favoriteIds.has(it.id)
    const used = usageCountFor(it, usage)
    const typeLabel = TYPE_LABEL[it.type] || 'Sin clasificar'
    return (
      <div className={`dn-k-row${it.active ? '' : ' dn-k-off'}`} key={it.id} data-testid="producto-row" data-name={it.name || ''} data-active={it.active ? 'true' : 'false'} data-type={it.type || ''}>
        <div className="dn-k-id">
          <button
            type="button" className={`dn-q-star${isFav ? ' is-fav' : ''}`} aria-pressed={isFav}
            aria-label={isFav ? `Quitar de favoritos: ${it.name}` : `Marcar como favorito: ${it.name}`}
            title={isFav ? 'Quitar de favoritos' : 'Marcar como favorito'} onClick={() => toggleFavorite(it)} disabled={!userId}
          ><DonnieIcon name="star" /></button>
          {it.image_path
            ? <CatalogThumb path={it.image_path} alt={`Imagen de ${it.name}`} size={56} />
            : <span className="dn-k-ico" aria-hidden="true" data-type={it.type || ''}><DonnieIcon name={it.type === 'servicio' ? 'wrench' : 'box'} /></span>}
          <div className="dn-k-who">
            <div className="dn-k-title" data-testid="producto-titulo" title={it.name}>{it.name}</div>
            {it.description && <CardDescription text={it.description} />}
          </div>
          {/* SKU en tablet y móvil: a la izquierda, justo encima de la línea que separa la identidad de los datos (en escritorio va entre los datos). */}
          {it.sku && <span className="dn-k-sku dn-k-sku-top" data-testid="producto-sku-franja">SKU {it.sku}</span>}
        </div>
        {/* Datos secundarios: en escritorio ancho quedan bajo la descripción; en tablet y móvil bajan a la franja inferior (app/donnie-catalogo.css). */}
        <div className="dn-k-data">
          <div className="dn-k-meta">
            <span className="dn-h-chip dn-t-neutral" data-testid="producto-tipo">{typeLabel}</span>
            {it.category && <span className="dn-h-chip dn-t-neutral" data-testid="producto-categoria">{it.category}</span>}
            {it.sku && <span className="dn-k-sku dn-k-sku-meta" data-testid="producto-sku">SKU {it.sku}</span>}
            {used > 0 && <span className="dn-h-chip dn-k-used" data-testid="producto-usos">Usado {used} {used === 1 ? 'vez' : 'veces'}</span>}
          </div>
          {(it.tags || []).length > 0 && (
            <div className="dn-k-tags" aria-label="Etiquetas">{it.tags.map((t) => <span key={t} className="dn-k-tag">{t}</span>)}</div>
          )}
        </div>
        <div className="dn-k-price" data-testid="producto-precio"><b>{fmt(it.price)}</b><span>por {it.unit || 'pieza'}</span></div>
        <div className="dn-k-st"><span className={`dn-h-chip dn-t-${it.active ? 'rec' : 'neutral'}`} data-state={it.active ? 'active' : 'inactive'}>{it.active ? 'Activo' : 'Inactivo'}</span></div>
        <div className="dn-k-acts">
          <button type="button" className="dn-h-btn" data-action="edit" onClick={(e) => openEditor(it, e.currentTarget)}>Editar</button>
          {it.active
            ? <button type="button" className="dn-btn-icon" data-action="more" aria-haspopup="dialog" aria-label={`Más acciones de ${it.name}`} title="Más acciones" onClick={(e) => { openerRef.current = e.currentTarget; setMenuFor(it) }}><DonnieIcon name="more" /></button>
            : <button type="button" className="dn-h-btn" data-action="reactivate" onClick={() => changeActive(it, true)}>Reactivar</button>}
        </div>
      </div>
    )
  }

  const pager = pageWindow(curPage, totalPages)
  const mobilePages = pageWindow3(curPage, totalPages)
  const titleLen = form ? charCount(form.name) : 0
  const descLen = form ? charCount(form.description) : 0
  const titleOver = form && titleLen > TITLE_MAX && (!original || form.name !== original.name)

  return (
    <div className="dn-home dn-hist dn-cl dn-kt">
      {head}

      {notice && (
        <div className={`dn-h-notice${notice.tone === 'ok' ? ' dn-h-notice-ok' : ''}`} role="status" data-testid="catalogo-notice">
          {notice.text} <button type="button" className="dn-h-link" onClick={() => setNotice(null)}>Entendido</button>
        </div>
      )}

      <section className="dn-h-filters" aria-label="Filtros">
        <div className="dn-h-frow">
          <label className="dn-h-search">
            <span className="dn-sr">Buscar por título, descripción, SKU, categoría, etiquetas o ficha técnica</span>
            <DonnieIcon name="search" />
            <input value={searchText} onChange={(e) => changeSearch(e.target.value)} placeholder="Buscar por título, descripción, SKU, categoría o etiqueta…" />
          </label>
          <button type="button" className="dn-h-fchip dn-c-favchip" aria-pressed={onlyFavorites} data-filter-fav="1" onClick={() => changeFavs(!onlyFavorites)}>
            <DonnieIcon name="star" />Solo favoritos <span className="dn-h-n">{favCount}</span>
          </button>
          <button type="button" className="dn-h-fchip" aria-pressed={sortMostUsed} data-filter-used="1" onClick={() => changeSort(!sortMostUsed)}>Más usados primero</button>
          {filtersActive && <button type="button" className="dn-h-link" onClick={clearFilters}>Limpiar filtros</button>}
        </div>
        <div className="dn-c-groups">
          <div className="dn-h-fgroup dn-c-fg" data-testid="grupo-estatus">
            <span className="dn-c-fl" id="dn-k-l-estado">Estatus del producto</span>
            <div className="dn-h-chips" role="group" aria-labelledby="dn-k-l-estado">
              {STATUS_FILTERS.map((f) => (
                <button key={f.value} type="button" className="dn-h-fchip" aria-pressed={filterStatus === f.value} data-filter-status={f.value} onClick={() => changeStatus(f.value)}>
                  {f.label} <span className="dn-h-n">{counts[f.value]}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="dn-h-fgroup dn-c-fg" data-testid="grupo-tipo">
            <span className="dn-c-fl" id="dn-k-l-tipo">Tipo</span>
            <div className="dn-h-chips" role="group" aria-labelledby="dn-k-l-tipo">
              {TYPE_FILTERS.map((f) => (
                <button key={f.value} type="button" className="dn-h-fchip" aria-pressed={filterType === f.value} data-filter-type={f.value} onClick={() => changeType(f.value)}>
                  {f.label} <span className="dn-h-n">{tCounts[f.value]}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="dn-h-fgroup dn-c-fg dn-k-catfilter" data-testid="grupo-categoria">
            <label className="dn-c-fl" htmlFor="dn-k-cat">Categoría</label>
            <select id="dn-k-cat" className="dn-k-select" value={filterCategory} onChange={(e) => changeCategory(e.target.value)}>
              <option value="">Todas</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>
      </section>

      {truncated && (
        <p className="dn-h-notice" role="status" data-testid="catalogo-truncated">
          Se cargaron los primeros {items.length} productos de {total}. La búsqueda, los filtros y los contadores consideran solo esos {items.length}.
        </p>
      )}

      <div ref={listTopRef} className="dn-h-top" />
      {!filtered.length ? (
        <div className="dn-h-empty" data-testid="catalogo-empty">
          <b>{items.length ? 'No hay productos o servicios con esos filtros.' : 'Todavía no tienes productos ni servicios en el catálogo.'}</b>
          {items.length ? (
            <button type="button" className="dn-h-btn" onClick={clearFilters}>Limpiar filtros</button>
          ) : (
            <>
              <span>Agrega el primero para poder elegirlo al cotizar.</span>
              <button type="button" className="dn-h-btn dn-h-primary" onClick={(e) => openEditor(null, e.currentTarget)}><DonnieIcon name="plus" />Nuevo producto</button>
            </>
          )}
        </div>
      ) : (
        <>
          <section className="dn-h-list" aria-label="Productos y servicios">
            {pageItems.map((it) => <div className="dn-h-group" key={it.id}>{renderRow(it)}</div>)}
          </section>

          <nav className="dn-h-pager" aria-label="Paginación">
            <div className="dn-h-info" aria-live="polite" data-testid="catalogo-info">
              Mostrando <b>{range.from}–{range.to}</b> de <b>{filtered.length}</b> producto{filtered.length === 1 ? '' : 's'}{filtersActive ? ' con los filtros actuales' : ''} · página {curPage} de {totalPages}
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

      {/* ⋯ (producto activo): desactivar */}
      <DonnieModal
        open={!!menuFor} id="dn-k-actions" role="dialog" className="dn-c-actmodal" icon="more" tone="info" closeLabel="Cerrar" dismissOnOverlay
        title={menuFor ? menuFor.name : ''} onCancel={() => { const o = openerRef.current; setMenuFor(null); setTimeout(() => { if (o && document.contains(o)) o.focus() }, 0) }}
        actions={null}
      >
        <p>Acciones de este producto</p>
        <div className="dn-c-actlist" data-testid="producto-acciones">
          <button type="button" data-autofocus className="dn-h-btn dn-c-actdanger" data-action="deactivate" onClick={() => { const it = menuFor; setMenuFor(null); changeActive(it, false) }}>Desactivar</button>
        </div>
        <p className="dn-k-hint">Un producto inactivo deja de aparecer en Nueva cotización, pero se conserva para las cotizaciones que ya lo usaron. Puedes reactivarlo cuando quieras.</p>
      </DonnieModal>

      {/* Alta y edición */}
      <DonnieModal
        open={!!editor} id="dn-k-form" role="dialog" className="dn-k-modal" icon={original ? 'draft' : 'plus'} tone="info" closeLabel="Cerrar" busy={saving}
        title={original ? 'Editar producto' : 'Nuevo producto'} onCancel={requestClose}
        actions={askDiscard ? (
          <div className="dn-k-discard" role="alertdialog" aria-label="Descartar cambios" data-testid="producto-descartar">
            <b>¿Descartar los cambios?</b>
            <span>Lo que escribiste en este formulario no se guardará.</span>
            <div className="dn-k-btns">
              <button type="button" data-autofocus className="dn-h-btn" data-action="keep-editing" onClick={() => setAskDiscard(false)}>Seguir editando</button>
              <button type="button" className="dn-h-btn dn-c-actdanger" data-action="discard" onClick={closeEditor}>Descartar</button>
            </div>
          </div>
        ) : (
          <div className="dn-k-btns">
            <button type="button" className="dn-h-btn" data-action="cancel" disabled={saving} onClick={requestClose}>Cancelar</button>
            <button type="button" className="dn-h-btn dn-h-primary" data-action="save" aria-busy={saving} disabled={saving || reading} onClick={save}>{saving ? 'Guardando…' : 'Guardar'}</button>
          </div>
        )}
      >
        {form && (
          <form className="dn-k-form" noValidate onSubmit={(e) => { e.preventDefault(); save() }} data-testid="producto-form">
            {serverError && !serverError.field && <div className="dn-modal-err" role="alert" data-testid="producto-error-guardado">{serverError.message}</div>}
            {submitted && !check.ok && <div className="dn-modal-err" role="alert" data-testid="producto-resumen-errores">Revisa los campos marcados antes de guardar.</div>}

            <div className="field">
              <label htmlFor="dn-k-name">Título *</label>
              <input id="dn-k-name" data-autofocus value={form.name} onChange={set('name')} aria-invalid={!!shown('name')} aria-describedby="dn-k-name-h" placeholder="Ej. Cámara IP 3 MP visión nocturna" data-testid="campo-titulo" />
              <div id="dn-k-name-h" className="dn-k-count" data-over={titleOver ? 'true' : 'false'}>{titleLen} / {TITLE_MAX}</div>
              {shown('name') && <div className="fielderr" role="alert" data-testid="error-titulo">{shown('name')}</div>}
              {!shown('name') && original && titleLen > TITLE_MAX && !titleOver && <div className="helptext" data-testid="aviso-titulo-largo">Este título ya era más largo que {TITLE_MAX} caracteres: se conserva tal cual. Si lo cambias, el nuevo título debe respetar el límite.</div>}
            </div>

            <div className="field">
              <label htmlFor="dn-k-desc">Descripción (opcional)</label>
              <textarea id="dn-k-desc" rows={3} value={form.description} onChange={set('description')} aria-invalid={!!shown('description')} aria-describedby="dn-k-desc-h" placeholder="Detalle breve que ayuda a elegirlo al cotizar" data-testid="campo-descripcion" />
              <div id="dn-k-desc-h" className="dn-k-count" data-over={descLen > DESC_MAX ? 'true' : 'false'}>{descLen} / {DESC_MAX}</div>
              {shown('description') && <div className="fielderr" role="alert" data-testid="error-descripcion">{shown('description')}</div>}
              <div className="helptext">Es interna: se ve aquí y al elegir el producto en el Cotizador, pero no sale en el PDF, la página pública ni el recibo.</div>
            </div>

            <div className="field" data-testid="campo-imagen">
              <span className="dn-k-flabel" id="dn-k-img-l">Imagen (opcional)</span>
              <div className="dn-k-imgrow" role="group" aria-labelledby="dn-k-img-l" aria-describedby="dn-k-img-h">
                <div className="dn-k-preview" data-testid="imagen-vista">
                  {picked
                    ? <span className="dn-thumb" style={{ width: 96, height: 96 }}><img src={picked.url} alt="Vista previa de la imagen elegida" /></span>
                    : form.imagePath
                      ? <CatalogThumb path={form.imagePath} alt="Imagen actual" size={96} />
                      : <span className="dn-k-noimg">Sin imagen</span>}
                </div>
                <div className="dn-k-imgbtns">
                  <input ref={fileRef} type="file" accept={IMAGE_ACCEPT} onChange={chooseImage} hidden data-testid="imagen-archivo" />
                  <button type="button" className="dn-h-btn dn-h-sm" data-action="pick-image" disabled={saving || reading} onClick={() => fileRef.current && fileRef.current.click()}>
                    {reading ? 'Leyendo…' : picked || form.imagePath ? 'Reemplazar' : 'Elegir imagen'}
                  </button>
                  {(picked || form.imagePath) && <button type="button" className="dn-h-btn dn-h-sm" data-action="remove-image" disabled={saving} onClick={removeImage}>Quitar imagen</button>}
                </div>
              </div>
              <div className="helptext" id="dn-k-img-h">{IMAGE_HINT} Aparece en el catálogo, en el buscador del Cotizador y en el PDF de la cotización.</div>
              {(imageError || (serverError && serverError.field === 'image')) && <div className="fielderr" role="alert" data-testid="error-imagen">{imageError || serverError.message}</div>}
            </div>

            <div className="dn-k-grid">
              <div className="field">
                <label htmlFor="dn-k-type">Tipo {original && !original.type ? '' : '*'}</label>
                <select id="dn-k-type" value={form.type} onChange={set('type')} aria-invalid={!!shown('type')} data-testid="campo-tipo">
                  {(!original || !original.type) && <option value="">{original ? 'Sin clasificar' : 'Elige…'}</option>}
                  <option value="producto">Producto</option>
                  <option value="servicio">Servicio</option>
                </select>
                {shown('type') && <div className="fielderr" role="alert" data-testid="error-tipo">{shown('type')}</div>}
              </div>
              <div className="field">
                <label htmlFor="dn-k-price">Precio (MXN) *</label>
                <input id="dn-k-price" type="number" inputMode="decimal" min="0" step="0.01" value={form.price} onChange={set('price')} aria-invalid={!!shown('price')} placeholder="0.00" data-testid="campo-precio" />
                {shown('price') && <div className="fielderr" role="alert" data-testid="error-precio">{shown('price')}</div>}
              </div>
              <div className="field">
                <label htmlFor="dn-k-unit">Unidad</label>
                <select id="dn-k-unit" value={form.unit} onChange={set('unit')} data-testid="campo-unidad">
                  {unitOptions(form.unit).map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="dn-k-sku">SKU (opcional)</label>
                <input id="dn-k-sku" value={form.sku} onChange={set('sku')} aria-invalid={!!shown('sku')} data-testid="campo-sku" />
                {shown('sku') && <div className="fielderr" role="alert" data-testid="error-sku">{shown('sku')}</div>}
              </div>
              <div className="field dn-k-wide">
                <label htmlFor="dn-k-cat-f">Categoría (opcional)</label>
                <input id="dn-k-cat-f" value={form.category} onChange={set('category')} list="dn-k-categories" aria-invalid={!!shown('category')} data-testid="campo-categoria" />
                {shown('category') && <div className="fielderr" role="alert">{shown('category')}</div>}
                <datalist id="dn-k-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
              </div>
            </div>

            <div className="field">
              <label htmlFor="dn-k-tags">Etiquetas (separadas por coma)</label>
              <input id="dn-k-tags" value={form.tagsText} onChange={set('tagsText')} placeholder="Ej. exterior, visión nocturna, 4mp" data-testid="campo-tags" />
            </div>

            <div className="field">
              <label>Ficha técnica (clave / valor libre)</label>
              {form.specs.map(([k, v], idx) => (
                <div className="dn-k-spec" key={idx}>
                  <input value={k} placeholder="Clave (ej. marca)" aria-label={`Clave del campo ${idx + 1}`} onChange={(e) => setSpec(idx, 0, e.target.value)} />
                  <input value={v} placeholder="Valor (ej. Dahua)" aria-label={`Valor del campo ${idx + 1}`} onChange={(e) => setSpec(idx, 1, e.target.value)} />
                  <button type="button" className="dn-btn-icon dn-k-specdel" aria-label={`Quitar el campo ${idx + 1}`} title="Quitar" onClick={() => removeSpec(idx)}><DonnieIcon name="close" /></button>
                </div>
              ))}
              {shown('specs') && <div className="fielderr" role="alert" data-testid="error-ficha">{shown('specs')}</div>}
              <button type="button" className="dn-h-btn dn-h-sm" onClick={addSpec}><DonnieIcon name="plus" />Agregar campo</button>
            </div>
          </form>
        )}
      </DonnieModal>

      <p className="dn-c-note" data-testid="catalogo-help">
        Los cambios se guardan al pulsar «Guardar». Desactivar un producto lo retira del selector de Nueva cotización sin borrarlo, así no se pierden las cotizaciones que ya lo usaron.
        Editar un producto no cambia las cotizaciones ya generadas: esas conservan su propia copia.
      </p>
    </div>
  )
}
