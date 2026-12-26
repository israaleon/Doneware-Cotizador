// app/historial/page.js
'use client'
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { isValidEmail, isValidPhone10 } from '@/lib/calc'
import { formatMoney, currencyOf } from '@/lib/currency'
import { fillTemplate, messageTemplates, sendBlock } from '@/lib/templates'
import { resolveQuoteLink } from '@/lib/quoteLinkClient'
import { createLinkCache, prefetchLink, linkForSend } from '@/lib/sendLink'
import { triggerPdfDownload, resolveQuoteDownload } from '@/lib/pdf'
import { isFrozenReceipt, receiptPdfState } from '@/lib/receiptPdf'
import { contractQuoteFlow } from '@/lib/quoteContracting'
import { requestCleanup, deletedNotice } from '@/lib/quoteDelete'
import DeleteQuoteModal from '@/components/DeleteQuoteModal'
import PendingCleanup from '@/components/PendingCleanup'
import { canDeleteQuote } from '@/lib/quoteLifecycle'
import { groupServicesByQuote, resolveQuoteServiceView, serviceActionHref } from '@/lib/quoteServiceView'
import { syncViewOf } from '@/lib/serviceSyncView'
import { loadViewerConnection, calendarViewerOf } from '@/lib/calendarConnection'
import {
  PAGE_SIZES, DEFAULT_PAGE_SIZE, STATE_FILTERS, TYPE_FILTERS, QUOTE_TYPE_FILTERS, quoteTypeOf, COMMERCIAL, stateOf, commercialStateOf,
  totalPages as pagesFor, clampPage, pageRange, pageWindow, pageWindow3, shortName, buildReceiptsByFolio, filterRecords, recordActions,
} from '@/lib/historialView'
import { QUOTE_TYPE_CARDS } from '@/lib/quoteTypes'
import ActionMenu from '@/components/ActionMenu'
import DonnieIcon from '@/components/DonnieIcon'
import LinkManager from '@/components/LinkManager'
import { defaultRpc, detectLinkCapability, canManageLink, guardedDownload } from '@/lib/linkManagement'
import { isExpiredOffer, todayMX, EXPIRED_PDF_BLOCK_MESSAGE, EXPIRED_LINK_SHARE_WARNING } from '@/lib/quoteValidity'
import RenewValidity from '@/components/RenewValidity'
import QuoteSummary from '@/components/QuoteSummary'
import { summaryKind } from '@/lib/quoteSummary'
import { fiscalCompact, clientSnapshotOf } from '@/lib/fiscalDisplay'
import {
  loadHistorialData, logHistorialFailures, createLoadTracker,
  HISTORIAL_LOAD_ERROR_MESSAGE, HISTORIAL_REFRESH_ERROR_MESSAGE,
} from '@/lib/historialLoad'
import { saveView, loadView, setOrigin, shouldRestore } from '@/lib/navReturn'

// Etiqueta del tipo de cotización (los valores EXISTENTES de quotes.quote_type); los registros antiguos sin tipo no muestran etiqueta.
const TYPE_LABEL = Object.fromEntries(QUOTE_TYPE_CARDS.map((t) => [t.value, t.label]))
const TYPE_ICON = Object.fromEntries(QUOTE_TYPE_CARDS.map((t) => [t.value, t.icon]))

// «Regresar al Cotizador»: solo cuando se llegó desde la tarjeta «Mis cotizaciones» del Cotizador (?desde=cotizador). El acceso normal (menú, Inicio) no lo muestra.
function BackToCotizador() {
  const sp = useSearchParams()
  if (sp.get('desde') !== 'cotizador') return null
  return <Link href="/cotizador" className="dn-h-btn dn-h-sm dn-h-backc" data-testid="h-back"><DonnieIcon name="left" />Regresar al Cotizador</Link>
}
// Estado del enlace del PDF (P-TOKEN): texto corto del chip por estado devuelto por lib/linkManagement.js.

export default function HistorialPage() {
  const [quotes, setQuotes] = useState([])
  const [quotesTotal, setQuotesTotal] = useState(0) // total REAL en la base (puede ser mayor que lo cargado: PostgREST corta a 1000 filas)
  const [restored] = useState(() => (shouldRestore() ? loadView('/historial') : null)) // «Regresar» desde un servicio: filtros y posición (lib/navReturn.js)
  const [stateFilter, setStateFilter] = useState(restored?.stateFilter ?? 'all') // all | cotizacion | contratado | cancelado (lifecycle_status)
  const [pageSize, setPageSize] = useState(restored?.pageSize ?? DEFAULT_PAGE_SIZE)
  const [services, setServices] = useState([]) // para saber qué cotizaciones ya tienen servicio
  const [config, setConfig] = useState(null)
  const [searchText, setSearchText] = useState(restored?.searchText ?? '')
  const [searchDate, setSearchDate] = useState(restored?.searchDate ?? '')
  const [typeFilter, setTypeFilter] = useState(restored?.typeFilter ?? 'all') // all | cotizacion | recibo
  const [quoteTypeFilter, setQuoteTypeFilter] = useState(restored?.quoteTypeFilter ?? 'all') // all | instalacion | servicio | venta | sin_tipo (tipo de COTIZACIÓN)
  const [page, setPage] = useState(restored?.page ?? 1)
  const [viewEpoch, setViewEpoch] = useState(0) // cambia con la página, los filtros, la búsqueda y el tamaño: cierra recibos desplegados y menús «⋯» (solo estado visual)
  const [expanded, setExpanded] = useState({}) // id de cotización -> true si su recibo está desplegado
  const [contractingId, setContractingId] = useState(null) // id de la quote que se está contratando (evita doble clic)
  const [cancellingId, setCancellingId] = useState(null) // id de la quote que se está cancelando
  const [loadState, setLoadState] = useState('loading') // loading | ready | error
  const [errorKind, setErrorKind] = useState('load') // load | refresh (la acción ya se completó)
  const [busy, setBusy] = useState(false) // hay una consulta en curso
  const trackerRef = useRef(createLoadTracker())
  // P-TOKEN — «Gestionar enlace»: la capacidad (¿están habilitadas las operaciones en la base?) se detecta en cada carga con una lectura de solo lectura;
  // si no están disponibles NO se ofrece nada. Los avisos por fila (enlace del PDF revocado / generación anterior / sin verificar) se leen solo para
  // las cotizaciones precontractuales publicadas más recientes.
  const [linkCap, setLinkCap] = useState({ state: 'unknown' })
  const [renewingId, setRenewingId] = useState(null)
  const [nowTick, setNowTick] = useState(() => Date.now()) // la vista «Vencida» se recalcula sola al pasar la medianoche (CDMX) sin recargar
  useEffect(() => { const id = setInterval(() => setNowTick((prev) => { const n = Date.now(); return todayMX(n) === todayMX(prev) ? prev : n }), 60000); return () => clearInterval(id) }, [])
  const [managingId, setManagingId] = useState(null)
  const [deleting, setDeleting] = useState(null) // cotización en el modal de eliminación
  const [deleteNotice, setDeleteNotice] = useState(null) // { tone, text }
  const [cleanupKey, setCleanupKey] = useState(0)
  // Resumen de solo lectura: { id, folio, quoteType, clientName, opener }. `resumeRef` lo conserva mientras otra ventana (renovar) lo sustituye.
  const [summary, setSummary] = useState(null)
  const resumeRef = useRef(null)
  const linkSeqRef = useRef(0)
  const linkCacheRef = useRef(createLinkCache()) // enlaces de {link} ya pedidos (ver lib/sendLink.js)
  const router = useRouter()

  // La carga es todo-o-nada (lib/historialLoad.js): o llegan quotes, app_config
  // y services completos, o la pantalla pasa a 'error' con «Reintentar» — nunca
  // se queda en «Cargando…» ni pinta una lista vacía por un fallo. Nunca lanza.
  // `afterAction`: la recarga viene de una acción de negocio YA completada; si
  // falla, el aviso lo dice y no sugiere repetir la acción. Solo la solicitud
  // más reciente escribe el estado (una respuesta antigua se descarta).
  async function load({ afterAction = false } = {}) {
    const id = trackerRef.current.begin()
    setBusy(true)
    const result = await loadHistorialData(supabase)
    trackerRef.current.finish(id)
    if (!trackerRef.current.isCurrent(id)) return { ok: result.ok, stale: true }
    setBusy(false)
    if (!result.ok) {
      logHistorialFailures(result.failures)
      setErrorKind(afterAction ? 'refresh' : 'load')
      setLoadState('error')
      return { ok: false }
    }
    setQuotes(result.quotes)
    setQuotesTotal(result.quotesTotal)
    setConfig(result.config)
    setServices(result.services)
    setLoadState('ready')
    return { ok: true }
  }
  function retry() {
    if (trackerRef.current.pending()) return // ya hay una consulta en curso: sin solicitudes superpuestas
    load({ afterAction: errorKind === 'refresh' })
  }
  useEffect(() => { const t = trackerRef.current; t.start(); return () => t.stop() }, [])
  useEffect(() => { load() }, [])
  // «Regresar»: se guarda la vista (filtros + posición) y se restaura una sola vez cuando la lista ya cargó.
  const viewStateRef = useRef({})
  useEffect(() => { viewStateRef.current = { stateFilter, pageSize, searchText, searchDate, typeFilter, quoteTypeFilter, page } })
  useEffect(() => { saveView('/historial', { ...viewStateRef.current, scrollY: window.scrollY }) }, [stateFilter, pageSize, searchText, searchDate, typeFilter, quoteTypeFilter, page])
  useEffect(() => {
    let t
    const onScroll = () => { clearTimeout(t); t = setTimeout(() => saveView('/historial', { ...viewStateRef.current, scrollY: window.scrollY }), 150) }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); clearTimeout(t) }
  }, [])
  const scrollRestored = useRef(false)
  useEffect(() => {
    if (!restored || scrollRestored.current || loadState !== 'ready') return
    scrollRestored.current = true
    requestAnimationFrame(() => window.scrollTo(0, restored.scrollY || 0))
  }, [restored, loadState])
  // La página se reinicia en los manejadores de filtros/tamaño y, además, la página mostrada siempre se acota al rango válido (ver `curPage`).
  useEffect(() => {
    if (loadState !== 'ready') return undefined
    let cancelled = false
    const seq = ++linkSeqRef.current
    ;(async () => {
      const probe = quotes.find(canManageLink)
      const cap = await detectLinkCapability(defaultRpc, probe ? probe.id : null)
      if (cancelled || seq !== linkSeqRef.current) return
      setLinkCap(cap)
    })()
    return () => { cancelled = true }
  }, [loadState, quotes])

  // Fase 6.7C-1.3 — todos los servicios de cada cotización (antes se guardaba
  // solo el último por quote_id). La decisión de etiquetas y acción vive en
  // lib/quoteServiceView.js.
  const servicesByQuoteId = useMemo(() => groupServicesByQuote(services), [services])
  // N3-K1: la conexión de Calendar solo hace falta si hay servicios sin evento (decide si cuentan como «por revisar»).
  const [calendarConn, setCalendarConn] = useState(null)
  const hasOfflineService = useMemo(() => services.some((s) => syncViewOf(s).key === 'no_event'), [services])
  useEffect(() => {
    if (!hasOfflineService) return undefined
    let cancelled = false
    loadViewerConnection(supabase).then((c) => { if (!cancelled) setCalendarConn(c) })
    return () => { cancelled = true }
  }, [hasOfflineService])
  const calendarViewer = useMemo(() => calendarViewerOf(calendarConn), [calendarConn])

  // Un recibo se relaciona con su cotización por `related_folio` (relación que
  // ya existía). Se muestra como hijo de su cotización; si por datos antiguos
  // no tiene cotización padre, se conserva como registro independiente para
  // no perderlo.
  const receiptsByFolio = useMemo(() => buildReceiptsByFolio(quotes), [quotes])

  // Paginación (lib/historialView.js): 1) se filtra TODO lo cargado, 2) se cuenta, 3) se acota la página al rango válido, 4) se rebana. El total que se
  // muestra es el de los resultados filtrados; si lo cargado es un subconjunto de la base (quotesTotal > quotes.length) la pantalla lo avisa.
  const filtered = useMemo(
    () => filterRecords({ quotes, receiptsByFolio, text: searchText, date: searchDate, type: typeFilter, state: stateFilter, quoteType: quoteTypeFilter, now: nowTick }),
    [quotes, receiptsByFolio, searchText, searchDate, typeFilter, stateFilter, quoteTypeFilter, nowTick]
  )
  // Contadores de los chips = resultados que mostraría cada chip con el resto de filtros activos (nunca un conteo distinto al de la lista).
  const typeCounts = useMemo(
    () => Object.fromEntries(TYPE_FILTERS.map((f) => [f.value, filterRecords({ quotes, receiptsByFolio, text: searchText, date: searchDate, type: f.value, state: stateFilter, quoteType: quoteTypeFilter, now: nowTick }).length])),
    [quotes, receiptsByFolio, searchText, searchDate, stateFilter, quoteTypeFilter, nowTick]
  )
  const stateCounts = useMemo(
    () => Object.fromEntries(STATE_FILTERS.map((f) => [f.value, filterRecords({ quotes, receiptsByFolio, text: searchText, date: searchDate, type: typeFilter, state: f.value, quoteType: quoteTypeFilter, now: nowTick }).length])),
    [quotes, receiptsByFolio, searchText, searchDate, typeFilter, quoteTypeFilter, nowTick]
  )
  const quoteTypeCounts = useMemo(
    () => Object.fromEntries(QUOTE_TYPE_FILTERS.map((f) => [f.value, filterRecords({ quotes, receiptsByFolio, text: searchText, date: searchDate, type: typeFilter, state: stateFilter, quoteType: f.value, now: nowTick }).length])),
    [quotes, receiptsByFolio, searchText, searchDate, typeFilter, stateFilter, nowTick]
  )
  const totalPages = pagesFor(filtered.length, pageSize)
  const curPage = clampPage(page, totalPages)
  const pageItems = filtered.slice((curPage - 1) * pageSize, curPage * pageSize)
  const range = pageRange(curPage, pageSize, filtered.length)
  const truncated = quotesTotal > quotes.length
  const filtersActive = !!(searchText.trim() || searchDate || typeFilter !== 'all' || stateFilter !== 'all' || quoteTypeFilter !== 'all')
  const listTopRef = useRef(null)
  function resetView() { setExpanded({}); setViewEpoch((e) => e + 1) }
  function goToPage(n) {
    resetView()
    setPage(clampPage(n, totalPages))
    if (listTopRef.current) listTopRef.current.scrollIntoView({ block: 'start' })
  }
  function onFilter(setter) { return (value) => { resetView(); setter(value); setPage(1) } }
  const changeQuoteType = onFilter(setQuoteTypeFilter)
  const changeSearch = onFilter(setSearchText), changeDate = onFilter(setSearchDate), changeType = onFilter(setTypeFilter), changeState = onFilter(setStateFilter)
  function changePageSize(n) { resetView(); setPageSize(PAGE_SIZES.includes(n) ? n : DEFAULT_PAGE_SIZE); setPage(1) }
  function clearFilters() { resetView(); setSearchText(''); setSearchDate(''); setTypeFilter('all'); setStateFilter('all'); setQuoteTypeFilter('all'); setPage(1) }
  if (loadState === 'loading') return <div>Cargando…</div>
  if (loadState === 'error') {
    return (
      <div>
        <h2 className="pagetitle">Mis cotizaciones</h2>
        <div className="pagesub">Todas tus cotizaciones y recibos.</div>
        <div className="panel">
          <div className="muted" style={{ padding: 30, textAlign: 'center' }}>
            <div role="alert" style={{ marginBottom: 12 }}>
              {errorKind === 'refresh' ? HISTORIAL_REFRESH_ERROR_MESSAGE : HISTORIAL_LOAD_ERROR_MESSAGE}
            </div>
            <button className="btn teal small" disabled={busy} onClick={retry}>{busy ? 'Reintentando…' : 'Reintentar'}</button>
          </div>
        </div>
      </div>
    )
  }

  // P-TOKEN: antes de descargar el PDF de una versión se consulta (solo lectura, AHORA) el vínculo de ESA versión; si su enlace está revocado, fue
  // reemplazado, es desconocido o no se pudo consultar, se explica y se pide confirmación explícita. Nunca crea, regenera ni registra nada.
  // Antes de descargar o de preparar un envío se lee la fila VIGENTE: la lista puede ser anterior a otra publicación (renovación, otra pestaña u otro equipo).
  async function freshRow(rec) {
    try {
      const { data, error } = await supabase.from('quotes').select('*').eq('id', rec.id).maybeSingle()
      if (error || !data) return null
      setQuotes((prev) => prev.map((q) => (q.id === data.id ? data : q)))
      return data
    } catch { return null }
  }

  async function downloadPdf(listed, { afterContract = false } = {}) {
    const rec = (await freshRow(listed)) || (afterContract ? listed : null)
    if (!rec) { alert(`No se pudo confirmar cuál es la versión vigente de ${listed.folio}; no se descargó nada. Intenta de nuevo.`); return }
    const gd = await guardedDownload({
      rec, rpc: defaultRpc, confirm: (m) => window.confirm(m),
      download: async (r) => {
        const result = await resolveQuoteDownload(r, config)
        if (!result.ok) {
          // Recibo con datos congelados: que quede claro que lo que falló es su PDF, no la contratación.
          // Fallo de logo sin recuperación: el aviso va solo, igual tras contratar que al descargar, y no invita a reintentar.
          if (result.review) alert(result.message)
          else if (afterContract) alert(`La aceptación quedó registrada y el recibo ${r.folio} ya existe. No la registres de nuevo.\n\nSu PDF todavía no está listo: ${result.message}\n\nReinténtalo con «Descargar PDF» en ese recibo.`)
          else alert(isFrozenReceipt(r) ? `${result.message}\n\nEl recibo ${r.folio} sigue registrado.` : result.message)
          return result
        }
        triggerPdfDownload(result.blob, result.filename)
        // PDF confirmado: se refleja en la lista sin recargarla.
        if (result.receiptPdfPath) setQuotes((prev) => prev.map((q) => (q.id === r.id ? { ...q, receipt_pdf_path: result.receiptPdfPath } : q)))
        return result
      },
    })
    if (gd && gd.status === 'blocked_expired') alert(EXPIRED_PDF_BLOCK_MESSAGE)
  }

  // ---------- Correo: manual (adjuntar tú mismo). Ya NO descarga el PDF de
  // nuevo — ese archivo ya se descargó cuando se creó el registro (o al
  // marcarlo como contratado); aquí solo se abre el correo con la plantilla
  // lista, para no acumular descargas repetidas. Si necesitas el PDF otra
  // vez, está el botón "PDF" a un lado. Abrimos el correo de inmediato, de
  // forma síncrona: los celulares solo permiten abrir apps externas
  // mientras dura el "gesto" del clic. ----------
  // Fase 6.7 / bloque 6 — {link}: enlace de aceptación en línea. Solo cotizaciones modernas, precontractuales y publicadas (en el resto
  // se omite la línea de {link}); se prepara al abrir «Enviar a» (ver lib/sendLink.js). No se envía nada automáticamente.
  function quoteTemplates(rec) {
    const m = messageTemplates(rec, config)
    return [m.subject, m.body, m.whatsapp]
  }
  function prefetchSendLink(rec) {
    prefetchLink({ cache: linkCacheRef.current, rec, templates: quoteTemplates(rec), resolver: resolveQuoteLink })
  }
  // Plantillas del IDIOMA GUARDADO del documento (cotización o recibo). Si faltan en inglés se avisa y se pregunta: nunca se usa el español en silencio.
  // → { subject, body, whatsapp, rec } con el registro que se usa para rellenar, o null si la persona canceló.
  function templatesFor(rec) {
    const m = messageTemplates(rec, config)
    if (!m.missing.length) return { ...m, rec }
    const ok = window.confirm('Este documento está en inglés, pero faltan sus plantillas en inglés (' + m.missing.join(', ') + '). Este documento se publicó sin ellas. ¿Preparar este mensaje en español de todos modos?')
    if (!ok) return null
    const es = { ...rec, doc_lang: 'es' }
    return { ...messageTemplates(es, config), rec: es }
  }
  // Devuelve el enlace ('' si no corresponde), false si el usuario canceló, o una Promesa si aún no está listo.
  function sendLinkFor(rec, templates) {
    return linkForSend({ cache: linkCacheRef.current, rec, templates, resolver: resolveQuoteLink, confirm: (m) => window.confirm(m) })
  }

  async function sendByEmail(rec) {
    if (!isValidEmail(rec.client_email)) {
      alert('Este cliente no cuenta con un correo capturado (o no tiene un formato válido). Edita el registro para agregarlo antes de enviarlo por correo.')
      return
    }
    // Cancelada: no se prepara nada. Vencida: se advierte y el mensaje informa que venció, sin invitar a aceptar (lib/templates.js).
    const blocked = sendBlock(rec)
    if (blocked) { alert(blocked); return }
    if (isExpiredOffer(rec) && !window.confirm(EXPIRED_LINK_SHARE_WARNING)) return
    const tpl = templatesFor(rec)
    if (!tpl) return
    let link = sendLinkFor(rec, [tpl.subject, tpl.body])
    if (link instanceof Promise) link = await link
    if (link === false) return
    const subject = fillTemplate(tpl.subject, tpl.rec, config, { link })
    const body = fillTemplate(tpl.body, tpl.rec, config, { link })
    if (!body.trim()) { alert('El cuerpo del correo quedó vacío: la plantilla solo contiene el enlace y este documento no tiene enlace disponible. Revisa la plantilla en Ajustes. No se preparó el correo.'); return }
    window.location.href = `mailto:${rec.client_email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  }

  // ---------- WhatsApp: mismo principio, ya sin descarga automática. ----------
  async function sendByWhatsapp(rec) {
    if (!isValidPhone10(rec.client_phone)) {
      alert('Este cliente no cuenta con un teléfono capturado a 10 dígitos. Edita el registro para agregarlo antes de enviarlo por WhatsApp.')
      return
    }
    const digits = rec.client_phone.replace(/\D/g, '')
    const blocked = sendBlock(rec)
    if (blocked) { alert(blocked); return }
    if (isExpiredOffer(rec) && !window.confirm(EXPIRED_LINK_SHARE_WARNING)) return
    const tpl = templatesFor(rec)
    if (!tpl) return
    let link = sendLinkFor(rec, [tpl.whatsapp])
    if (link instanceof Promise) link = await link
    if (link === false) return
    const text = fillTemplate(tpl.whatsapp, tpl.rec, config, { link })
    // Nunca se abre una conversación vacía: si el mensaje quedó sin texto se avisa y no se abre nada.
    if (!text.trim()) { alert('El mensaje de WhatsApp quedó vacío: la plantilla solo contiene el enlace y este documento no tiene enlace disponible. Revisa la plantilla en Ajustes. No se abrió WhatsApp.'); return }
    window.open(`https://wa.me/52${digits}?text=${encodeURIComponent(text)}`, '_blank')
  }

  // Fase 6.6B — contratar es ahora una única operación atómica en DB
  // (contract_quote, Fase 6.6A). El único trabajo que sigue haciendo el
  // cliente es lo que la RPC no puede hacer por sí misma: asegurar el PDF en
  // Storage ANTES de llamarla (Postgres no puede verificar bytes en
  // Storage). Nunca se reconstruye la transición escribiendo varias tablas
  // desde JS — eso quedaría fuera de la transacción y podría dejar estados
  // parciales, que es exactamente lo que la RPC existe para impedir.
  async function contractQuote(src) {
    // Fase 6.7C-1.1 — el camino (revisión 6.7 / legacy 6.6) se decide dentro de
    // contractQuoteFlow con la fila FRESCA de la DB, no con `src` (el listado
    // puede estar viejo): solo se le pasa el id. Ver lib/quoteContracting.js.
    setContractingId(src.id)
    const result = await contractQuoteFlow(src.id)
    setContractingId(null)
    if (!result.ok) {
      // Fallo/aborto: la contratación NO se confirmó — el estado anterior
      // permanece intacto en DB, nada que revertir. Si el estado real ya es
      // otro (contratada/cancelada/inexistente) se refresca el listado.
      alert(result.message)
      if (result.reload) await load()
      return
    }
    const data = result.data
    await load({ afterAction: true })
    // already_contracted=true (reintento/doble clic detectado por la propia
    // RPC) no trae receipt_folio — no es un error, es el resultado idempotente
    // esperado; no hay nada nuevo que descargar.
    if (!data.already_contracted && data.receipt_folio) {
      const { data: recRow } = await supabase.from('quotes').select('*').eq('folio', data.receipt_folio).single()
      if (recRow) await downloadPdf(recRow, { afterContract: true }) // primera vez que existe este recibo
      else alert(`La aceptación quedó registrada y se creó el recibo ${data.receipt_folio}, pero no se pudo abrir para preparar su PDF. No la registres de nuevo: descárgalo después desde ese recibo.`)
    }
  }

  // Fase 6.6B — cancelar una contratación. DB (cancel_quote_contract) es la
  // única autoridad transaccional: primero su commit, después — solo si tuvo
  // éxito — se intenta limpiar Calendar, de forma best-effort e
  // individual por servicio (nunca Promise.all: un evento que falle no debe
  // impedir intentar los demás).
  async function cancelContract(src) {
    const ok = window.confirm(
      `¿Cancelar la contratación de ${src.folio}?\n\n` +
      `Se cancelará su recibo asociado y los servicios pendientes, agendados o confirmados vinculados a esta cotización ` +
      `(los ya realizados no se modifican). El historial (cotización, recibo y servicios) se conserva — solo cambia su estado.\n\n` +
      `Esta acción no se puede deshacer.`
    )
    if (!ok) return
    const reasonInput = window.prompt('Motivo de la cancelación (opcional):', '')
    const reason = reasonInput && reasonInput.trim() ? reasonInput.trim() : null

    setCancellingId(src.id)
    const { data, error } = await supabase.rpc('cancel_quote_contract', { p_quote_id: src.id, p_reason: reason })
    setCancellingId(null)
    if (error) {
      // Fallo de RPC: cancelación NO confirmada — no se toca Calendar, el
      // estado contratado anterior permanece intacto.
      alert('No se pudo cancelar la contratación: ' + error.message)
      return
    }
    await load({ afterAction: true })
    if (data.already_cancelled) return

    const affected = (data.affected_services || []).filter((s) => s.google_event_id)
    if (affected.length) {
      const { data: { session } } = await supabase.auth.getSession()
      const failures = []
      for (const s of affected) {
        try {
          const res = await fetch('/api/services/cancel-calendar-event', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
            body: JSON.stringify({ serviceId: s.id }),
          })
          if (!res.ok) failures.push(s.id)
        } catch (e) {
          failures.push(s.id)
        }
      }
      if (failures.length) {
        alert('Contratación cancelada correctamente, pero uno o más eventos de Google Calendar no pudieron eliminarse. Puedes reintentar la limpieza desde el detalle del servicio («Reintentar limpieza de Calendar»).')
      }
    }
  }

  // Eliminación integral: la base decide y aplica (quote_delete); el navegador solo confirma, explica y pide la limpieza.
  function deleteRecord(rec) {
    if (!canDeleteQuote(rec)) {
      alert('Esta cotización no puede eliminarse: está aceptada o es un recibo. Para eliminar una aceptada, cancela primero la contratación.')
      return
    }
    setDeleteNotice(null)
    setDeleting(rec)
  }

  async function afterDelete(rec, result) {
    setDeleting(null)
    let cleanup = null
    if (result.pending !== 0) {
      setDeleteNotice({ tone: 'warn', text: `${rec.folio} se eliminó. Limpiando…` })
      await load({ afterAction: true })
      const { data } = await supabase.auth.getSession()
      cleanup = await requestCleanup({ fetchImpl: fetch, accessToken: data?.session?.access_token, quoteId: rec.id })
    } else {
      await load({ afterAction: true })
    }
    setDeleteNotice(deletedNotice(rec.folio, { pending: result.pending, cleanup }))
    setCleanupKey((n) => n + 1)
  }

  // Cada clave de acción que decide lib/historialView.js se conecta aquí con el manejador de SIEMPRE (arriba, sin cambios de reglas).
  function runAction(key, q, serviceView) {
    if (key === 'pdf') return downloadPdf(q)
    if (key === 'email') return sendByEmail(q)
    if (key === 'whatsapp') return sendByWhatsapp(q)
    if (key === 'link') return setManagingId(q.id)
    if (key === 'renew') return setRenewingId(q.id)
    if (key === 'edit') return router.push(`/cotizar?edit=${q.id}`)
    if (key === 'accept') return contractQuote(q)
    if (key === 'cancel') return cancelContract(q)
    if (key === 'delete') return deleteRecord(q)
    if (key === 'service' && serviceView) { setOrigin('/historial'); saveView('/historial', { ...viewStateRef.current, scrollY: window.scrollY }); return router.push(serviceActionHref(serviceView.action)) }
    return undefined
  }
  const ACTION_ICON = { accept: 'check', service: 'calendar' }

  // ---------- Resumen: misma acción principal que la fila (recordActions) y mismos manejadores (runAction) ----------
  function summaryAction(row, rowServices) {
    const serviceView = resolveQuoteServiceView(row, rowServices)
    const primary = recordActions({ q: row, serviceView, now: nowTick }).primary
    // Nunca publicada (vigente o vencida): en el resumen se ofrece editar para publicarla, no aceptar ni renovar una publicación que no existe.
    // Los registros antiguos (summaryKind 'legacy') y la fila conservan sus reglas.
    if ((primary?.key === 'accept' || primary?.key === 'renew') && summaryKind(row) === 'unpublished') return { key: 'edit', label: 'Editar cotización' }
    return primary
  }
  // → true si el resumen debe volver a leer el estado.
  async function runSummaryAction(action, row, rowServices) {
    // Renovar tiene su propia ventana: el resumen se cierra (sin modales superpuestos) y vuelve al cerrarla.
    if (action.key === 'renew') { resumeRef.current = summary; setSummary(null) }
    await runAction(action.key, row, resolveQuoteServiceView(row, rowServices))
    return action.key === 'accept'
  }
  // La lectura fresca del resumen actualiza la lista solo si algo cambió.
  function syncFromSummary(row, rowServices) {
    setQuotes((prev) => (prev.some((q) => q.id === row.id && JSON.stringify(q) !== JSON.stringify(row)) ? prev.map((q) => (q.id === row.id ? row : q)) : prev))
    const key = (list) => list.map((s) => `${s.id}:${s.status}`).sort().join()
    setServices((prev) => (key(prev.filter((s) => s.quote_id === row.id)) === key(rowServices) ? prev : [...prev.filter((s) => s.quote_id !== row.id), ...rowServices]))
  }
  function closeRenewal() {
    setRenewingId(null)
    if (resumeRef.current) { setSummary(resumeRef.current); resumeRef.current = null }
  }

  // Una fila del historial. Las cotizaciones son el registro principal; su recibo (si existe) se dibuja como fila hija (registro asociado, no
  // una cotización más). Tres estados SEPARADOS: comercial, del servicio y del enlace del PDF. Una acción principal + «⋯» con las demás.
  function renderRow(q, { children = [], isOpen = false, isChild = false } = {}) {
    const isReceipt = q.status === 'recibo'
    const services = isReceipt ? [] : (servicesByQuoteId.get(q.id) || [])
    const serviceView = isReceipt ? null : resolveQuoteServiceView(q, services, calendarViewer)
    const manageLink = canManageLink(q) && (linkCap.state === 'enabled' || linkCap.state === 'error')
    const { primary, secondary } = recordActions({ q, isChild, serviceView, caps: { manageLink, serviceDone: services.some((s) => s.status === 'realizado') }, now: nowTick })
    const contracting = contractingId === q.id
    const cancelling = cancellingId === q.id
    const working = contracting || cancelling
    const primaryLabel = primary && primary.key === 'accept' && contracting ? 'Registrando…' : primary && primary.label
    const isAccepted = !isReceipt && stateOf(q) === 'contratado'
    const items = secondary.map((a) => {
      if (a.children) {
        return { key: a.key, label: a.label, onEnter: () => { prefetchSendLink(q); freshRow(q).then((r) => { if (r) prefetchSendLink(r) }) }, children: a.children.map((c) => ({ key: c.key, label: c.label, onSelect: () => runAction(c.key, q, serviceView) })) }
      }
      return { key: a.key, label: a.key === 'cancel' && cancelling ? 'Cancelando…' : a.label, danger: a.danger, disabled: a.disabled || (a.key === 'cancel' && cancelling), title: a.hint, onSelect: () => runAction(a.key, q, serviceView) }
    })
    const clientShown = shortName(q.client_name)
    const clientCut = clientShown !== (q.client_name || '')
    // Tipo de persona · RFC · régimen GUARDADOS en esta cotización (revisión publicada o recibo), en una línea compacta; sin datos, no hay línea.
    const fiscal = fiscalCompact(clientSnapshotOf(q))
    const typeLabel = !isReceipt && TYPE_LABEL[q.quote_type] ? TYPE_LABEL[q.quote_type] : ''
    // Nivel intermedio de la tarjeta: tipo de cotización; un recibo se identifica como tal y nombra la cotización a la que pertenece (related_folio).
    const typeLine = isReceipt ? (q.related_folio ? `Recibo de ${q.related_folio}` : 'Recibo') : typeLabel
    const sub = [typeLine, q.client_phone].filter(Boolean).join(' · ')
    const stateKey = commercialStateOf(q, nowTick)
    const commercial = COMMERCIAL[stateKey]
    const serviceChips = []
    if (serviceView) {
      serviceView.badges.slice(1).forEach((b) => serviceChips.push({ text: `Servicio: ${b.text}`, tone: b.tone }))
      if (serviceView.action.kind === 'view_many') serviceChips.push({ text: `${services.length} servicios`, tone: 'neutral' })
      if (serviceView.calendar) serviceChips.push({ text: serviceView.calendar.text, tone: serviceView.calendar.tone, calendar: true })
    }
    return (
      <div className={`dn-h-row${isChild ? ' dn-h-child' : ''}`} key={q.id} data-testid="hist-row" data-folio={q.folio}>
        <div className="dn-h-f">
          {isChild ? (
            <span className="dn-h-toggle dn-h-ph" aria-hidden="true" />
          ) : children.length ? (
            <button
              type="button" className="dn-h-toggle" aria-expanded={isOpen}
              aria-label={`${isOpen ? 'Ocultar' : 'Ver'} recibo de ${q.folio}`} title={isOpen ? 'Ocultar recibo' : 'Ver recibo'}
              onClick={() => setExpanded((e) => ({ ...e, [q.id]: !e[q.id] }))}
            ><DonnieIcon name="down" /></button>
          ) : (
            <span className="dn-h-toggle dn-h-ph" aria-hidden="true" />
          )}
          {/* Icono de tipo al inicio del registro (colores aprobados). Un tipo histórico desconocido usa un icono neutral; un recibo nunca se tipifica: lleva su icono de recibo. */}
          <span className={`dn-h-tico${isReceipt ? ' dn-h-tico-rec' : ''}`} data-type={isReceipt ? undefined : (quoteTypeOf(q) === 'sin_tipo' ? undefined : q.quote_type)} data-testid="h-tico" data-kind={isReceipt ? 'recibo' : quoteTypeOf(q)} title={isReceipt ? 'Recibo' : (TYPE_LABEL[q.quote_type] || 'Tipo no identificado')} aria-hidden="true">
            <DonnieIcon name={isReceipt ? 'receipt' : (TYPE_ICON[q.quote_type] || 'quote')} />
          </span>
          <div className="dn-h-ell">
            <div className="dn-h-folio" title={q.folio}>{isChild && <DonnieIcon name="receipt" />}{q.folio}</div>
            <div className="dn-h-date">{new Date(q.created_at).toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City' })}</div>
            {!isReceipt && (
              <button
                type="button" className="dn-h-sum" data-action="summary" aria-haspopup="dialog" aria-label={`Ver resumen de ${q.folio}`}
                onClick={(e) => setSummary({ id: q.id, folio: q.folio, quoteType: q.quote_type, clientName: q.client_name, opener: e.currentTarget })}
              ><DonnieIcon name="eye" />Ver resumen</button>
            )}
          </div>
        </div>
        <div className="dn-h-c">
          <div className="dn-h-cwrap">
            {/* Máximo 25 caracteres en pantalla (con la elipsis); el nombre completo queda en el dato y en un aviso al pasar el mouse o enfocar. */}
            <div className="dn-h-client" data-full={q.client_name} {...(clientCut ? { tabIndex: 0, 'aria-describedby': `nm-${q.id}` } : {})}>{clientShown}</div>
            {clientCut && <span role="tooltip" id={`nm-${q.id}`} className="dn-h-ctip">{q.client_name}</span>}
          </div>
          <div className="dn-h-sub" title={sub}>{sub}</div>
          {!fiscal.empty && <div className="dn-h-fisc" data-testid="h-fiscal" title={fiscal.title}>{fiscal.text}</div>}
          {typeLine && <div className="dn-h-type">{typeLine}</div>}
        </div>
        <div className="dn-h-total">{formatMoney(q.total, currencyOf(q))}</div>
        <div className="dn-h-states">
          {isReceipt ? (
            <>
              <span className={`dn-h-chip dn-t-${q.receipt_status === 'cancelado' ? 'can' : 'rec'}`}>{q.receipt_status === 'cancelado' ? 'Recibo cancelado' : 'Recibo'}</span>
              {receiptPdfState(q) === 'pendiente' && <span className="dn-h-chip dn-t-neutral" data-testid="receipt-pdf" title="Sus datos quedaron fijados al aceptar. El archivo PDF se guarda con la primera descarga correcta.">PDF sin guardar</span>}
              {receiptPdfState(q) === 'sin_logo' && <span className="dn-h-chip dn-t-can" data-testid="receipt-pdf" title="Debe llevar logo y su archivo no estaba disponible al aceptar.">PDF no disponible</span>}
            </>
          ) : (
            <>
              <span className={`dn-h-chip dn-t-${commercial.tone}`} data-state={stateKey} title={commercial.hint ? `Estado comercial: ${commercial.hint}` : 'Estado comercial'}>{commercial.label}</span>
              {serviceChips.map((c) => <span key={c.text} className={`dn-h-chip dn-t-${c.tone}`} title={c.calendar ? 'Sincronización con Google Calendar' : 'Estado del servicio'} data-testid={c.calendar ? 'h-cal-chip' : undefined}>{c.text}</span>)}
            </>
          )}
        </div>
        <div className="dn-h-acts">
          {primary && (primary.key === 'accept' ? (
            // Aceptación manual: texto corto + aviso al pasar el mouse o enfocar (el motivo se explica en el tooltip; la función es la misma contractQuote)
            <span className="dn-h-tipwrap">
              <button
                type="button" className="dn-h-btn dn-h-primary" data-action="accept" aria-describedby={`tip-${q.id}`}
                disabled={working} onClick={() => runAction('accept', q, serviceView)}
              ><DonnieIcon name="check" />{primaryLabel}</button>
              <span role="tooltip" id={`tip-${q.id}`} className="dn-h-tip">El cliente aceptó esta cotización</span>
            </span>
          ) : (
            <button
              type="button" className={`dn-h-btn${primary.tone === 'primary' || primary.tone === 'accent' ? ' dn-h-primary' : ''}`}
              data-action={primary.key} disabled={working} onClick={() => runAction(primary.key, q, serviceView)}
            >{ACTION_ICON[primary.key] && <DonnieIcon name={ACTION_ICON[primary.key]} />}{primaryLabel}</button>
          ))}
          {isAccepted && <span className="dn-h-accepted" title={`Estado comercial: ${commercial.hint}`}>{commercial.label}</span>}
          {items.length > 0 && <ActionMenu label={`Más acciones de ${q.folio}`} title={q.folio} items={items} disabled={working} closeSignal={viewEpoch} />}
        </div>
      </div>
    )
  }

  const pager = pageWindow(curPage, totalPages)
  const mobilePages = pageWindow3(curPage, totalPages)

  return (
    <div className="dn-home dn-hist">
      <Suspense fallback={null}><BackToCotizador /></Suspense>
      <div className="dn-h-head">
        <div>
          <h1 tabIndex={-1} data-summary-fallback>Mis cotizaciones</h1>
          <p>Todas tus cotizaciones y recibos, en un solo lugar.</p>
        </div>
        <Link href="/cotizador/nueva" className="dn-h-btn dn-h-accent"><DonnieIcon name="plus" />Nueva cotización</Link>
      </div>

      {deleteNotice && (
        <div className={`dn-h-notice${deleteNotice.tone === 'ok' ? ' dn-h-notice-ok' : ''}`} role="status" data-testid="delete-notice">
          {deleteNotice.text} <button type="button" className="dn-h-link" onClick={() => setDeleteNotice(null)}>Entendido</button>
        </div>
      )}
      <PendingCleanup refreshKey={cleanupKey} onRetried={() => setDeleteNotice(null)} />

      <section className="dn-h-filters" aria-label="Filtros">
        <div className="dn-h-frow">
          <label className="dn-h-search">
            <span className="dn-sr">Buscar por nombre o folio</span>
            <DonnieIcon name="search" />
            <input value={searchText} onChange={(e) => changeSearch(e.target.value)} placeholder="Buscar por nombre o folio" />
          </label>
          <label className="dn-h-date-f">
            <span className="dn-sr">Filtrar por fecha</span>
            <input type="date" value={searchDate} onChange={(e) => changeDate(e.target.value)} />
          </label>
          {filtersActive && <button type="button" className="dn-h-link" onClick={clearFilters}>Limpiar filtros</button>}
        </div>
        {/* Tres grupos con nombre accesible (texto solo para lectores de pantalla, no visible), todos desde el mismo borde izquierdo del buscador y de la lista; mismo orden de siempre: Mostrar, Estatus, Tipo de cotización. Solo cambia la distribución: la lógica, los contadores y la combinación de filtros no se tocan. */}
        <div className="dn-h-fgroup">
          <span className="dn-sr" id="dn-h-l-mostrar">Mostrar</span>
          <div className="dn-h-chips" role="group" aria-labelledby="dn-h-l-mostrar">
            {TYPE_FILTERS.map((f) => (
              <button key={f.value} type="button" className="dn-h-fchip" aria-pressed={typeFilter === f.value} data-filter-type={f.value} onClick={() => changeType(f.value)}>
                {f.label} <span className="dn-h-n">{typeCounts[f.value]}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="dn-h-fgroup">
          <span className="dn-sr" id="dn-h-l-estatus">Estatus</span>
          <div className="dn-h-chips" role="group" aria-labelledby="dn-h-l-estatus">
            {STATE_FILTERS.map((f) => (
              <button key={f.value} type="button" className="dn-h-fchip" aria-pressed={stateFilter === f.value} data-filter-state={f.value} onClick={() => changeState(f.value)}>
                {f.label} <span className="dn-h-n">{stateCounts[f.value]}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="dn-h-fgroup">
          <span className="dn-sr" id="dn-h-l-tipo">Tipo de cotización</span>
          <div className="dn-h-chips dn-h-qtypes" role="group" aria-labelledby="dn-h-l-tipo" data-testid="h-qtypes">
            {QUOTE_TYPE_FILTERS.map((f) => (
              <button key={f.value} type="button" className="dn-h-fchip dn-h-qt" aria-pressed={quoteTypeFilter === f.value} data-filter-qtype={f.value} data-type={f.value === 'all' || f.value === 'sin_tipo' ? undefined : f.value} onClick={() => changeQuoteType(f.value)}>
                {f.value !== 'all' && <span className="dn-h-qdot" aria-hidden="true" />}{f.label} <span className="dn-h-n">{quoteTypeCounts[f.value]}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {truncated && (
        <p className="dn-h-notice" role="status" data-testid="hist-truncated">
          Se cargaron los {quotes.length} registros más recientes de {quotesTotal}. La búsqueda, los filtros y los contadores consideran solo esos {quotes.length}; los {quotesTotal - quotes.length} más antiguos no aparecen en esta lista.
        </p>
      )}

      <div ref={listTopRef} className="dn-h-top" />
      {!filtered.length ? (
        <div className="dn-h-empty" data-testid="hist-empty">
          <b>{quotes.length ? 'No hay resultados con esos filtros.' : 'Todavía no has generado ninguna cotización.'}</b>
          {quotes.length ? (
            <button type="button" className="dn-h-btn" onClick={clearFilters}>Limpiar filtros</button>
          ) : (
            <Link href="/cotizador/nueva" className="dn-h-btn dn-h-primary"><DonnieIcon name="plus" />Nueva cotización</Link>
          )}
        </div>
      ) : (
        <>
          <section className="dn-h-list" aria-label="Cotizaciones y recibos">
            {pageItems.map((q) => {
              const children = q.status === 'recibo' ? [] : (receiptsByFolio[q.folio] || [])
              const isOpen = !!expanded[q.id] || typeFilter === 'recibo'
              return (
                <div className="dn-h-group" key={q.id}>
                  {renderRow(q, { children, isOpen })}
                  {children.length > 0 && isOpen && children.map((r) => renderRow(r, { isChild: true }))}
                </div>
              )
            })}
          </section>

          <nav className="dn-h-pager" aria-label="Paginación">
            <div className="dn-h-info" aria-live="polite" data-testid="hist-info">
              Mostrando <b>{range.from}–{range.to}</b> de <b>{filtered.length}</b> resultado{filtered.length === 1 ? '' : 's'}{filtersActive ? ' con los filtros actuales' : ''} · página {curPage} de {totalPages}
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

      {(() => {
        const rq = renewingId ? quotes.find((x) => x.id === renewingId) : null
        return rq ? <RenewValidity key={rq.id} rec={rq} config={config} onClose={closeRenewal} onDone={() => load({ afterAction: true })} /> : null
      })()}

      {deleting && (
        <DeleteQuoteModal
          key={deleting.id} rec={deleting} receipts={receiptsByFolio[deleting.folio] || []}
          onClose={() => setDeleting(null)} onDeleted={(r) => afterDelete(deleting, r)} onStale={() => load({ afterAction: true })}
        />
      )}

      {summary && (
        <QuoteSummary
          key={summary.id} quoteId={summary.id} folio={summary.folio} quoteType={summary.quoteType} clientName={summary.clientName} opener={summary.opener}
          now={nowTick} actionFor={summaryAction} onAction={runSummaryAction} onData={syncFromSummary}
          onMissing={() => load()} onClose={() => setSummary(null)}
        />
      )}

      {(() => {
        const mq = managingId ? quotes.find((x) => x.id === managingId) : null
        return mq ? <LinkManager key={mq.id} rec={mq} onClose={() => setManagingId(null)} onChanged={() => load({ afterAction: true })} /> : null
      })()}
    </div>
  )
}
