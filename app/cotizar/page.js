// app/cotizar/page.js
'use client'
import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { fmt } from '@/lib/calc'
import {
  USD_HINT, formatMoney, currencyOf, formatMxnCode, formatRate, parseRate, suggestUsd, calcDocumentTotals, toDocumentDraft,
  formStateFromRow, currencyColumns, countUsdEdits, hasUsdPrice, hasUsdDiscount, withoutUsdPrice, withoutUsdDiscount,
  switchDiscountType, pesoReferences, checkUsdPublishing, USD_DISABLED_MESSAGE, USD_CHECK_ERROR,
} from '@/lib/currency'
import { nextFolio } from '@/lib/folio'
import { triggerPdfDownload } from '@/lib/pdf'
import { findOrCreateClient, searchClients } from '@/lib/clients'
import { fetchAddresses, fetchContacts } from '@/lib/clientDetails'
import FiscalFields from '@/components/FiscalFields'
import { BLANK_FISCAL, fiscalFormFrom } from '@/lib/fiscalData'
import {
  fetchCatalogItems, searchInItems, distinctCategories, getFavoriteIds, setFavorite,
  fetchUsageCounts, usageCountFor, sortByUsage,
} from '@/lib/catalog'
import {
  computeRequiresServiceSuggestion, manualLine,
  withRecalculatedSubtotal, normalizeItem, buildClientSnapshot, buildCompanySnapshot,
} from '@/lib/quoteSnapshot'
import { catalogIdsOf, loadCatalogRows, refreshDraftItems, lineSyncNotes, draftSyncMessages, linePriceUpdated, updatedPriceIndexes } from '@/lib/draftRefresh'
import { publishQuoteRevision } from '@/lib/quotePublication'
import { DOC_COLUMNS, missingRequired, quoteGaps, sentenceList, companyBlockText } from '@/lib/settingsStatus'
import { initialServiceAddress, resolveServiceAddress as resolveServiceAddressFor, serviceAddressAfterClientChange } from '@/lib/serviceAddress'
import { canEditQuote } from '@/lib/quoteLifecycle'
import { computeValidUntilMX } from '@/lib/quoteRevision'
import { validateQuoteForm } from '@/lib/quoteFormValidation'
import { quotePdfFilename, renewalOf, extendsValidity } from '@/lib/quoteRenewalInfo'
import { isExpiredOffer, validDaysForNewValidity, formatYmdEs, addDaysYmd, fetchServerToday, instantOfDay, todayMX } from '@/lib/quoteValidity'
import { registerUnsavedGuard, registerLeaveInterceptor } from '@/lib/unsavedGuard'
import { createDraftApi, createDraftSaver, buildPayload, readPayload, byteSize, DRAFT_MAX_BYTES, forgetPublished, wasPublishedHere, finishDraftAfterPublish, decideResume, ensureDraftQuoteRow } from '@/lib/quoteDrafts'
import DonnieModal from '@/components/DonnieModal'
import { ivaTotalChange } from '@/lib/settingsImpact'
import Link from 'next/link'
import { parseQuoteTypeParam, QUOTE_TYPE_CARDS } from '@/lib/quoteTypes'
import { quoteTypeChangeEffects, quoteTypeLabel } from '@/lib/quoteTypeChange'
import { addCatalogProduct, duplicateCatalogProducts, summarizeText } from '@/lib/quoteLines'
import GuardedLink from '@/components/GuardedLink'
import CatalogResultText from '@/components/CatalogResultText'
import CatalogThumb from '@/components/CatalogThumb'
import DonnieIcon, { DonnieTrash } from '@/components/DonnieIcon'
import { languageColumns } from '@/lib/docTranslations'

// Campos opcionales que, si quedan vacíos, generan una advertencia (no un
// bloqueo) antes de guardar. Compartido por ambos formularios: solo lee
// draft.client/draft.notes, que existen en las dos formas de draft.
const FX_PROMPT = 'Define el tipo de cambio para convertir los precios a USD'

const OPTIONAL_FIELDS = [
  { get: (d) => d.client.phone, label: 'Teléfono del cliente' },
  { get: (d) => d.client.email, label: 'Correo del cliente' },
  { get: (d) => d.client.address, label: 'Dirección' },
  { get: (d) => d.notes, label: 'Notas para el cliente' },
]
function missingOptionalFields(draft) {
  return OPTIONAL_FIELDS.filter((f) => !String(f.get(draft) || '').trim()).map((f) => f.label)
}

// ============================================================================
// Fase 6.6B — LegacyContractedEditForm fue retirado por completo. Era el
// único camino que escribía directamente sobre una cotización ya contratada
// y sobre su recibo (UPDATE directo en ambos) — exactamente lo que Fase 6.6
// prohíbe: después de contratar, la cotización y su recibo quedan
// congelados; la única forma de "deshacer" es Cancelar Contratación
// (cancel_quote_contract, ver app/historial/page.js), nunca editar. Ver
// CotizarInner más abajo: una cotización que ya no está en
// lifecycle_status='cotizacion' ya no se enruta a ningún formulario de
// edición — solo se muestra un aviso.
// ============================================================================

// ============================================================================
// Formulario nuevo de Fase 5 — cotizaciones nuevas y ediciones de
// cotizaciones NO contratadas (legacy o ya creadas con este modelo).
// ============================================================================
function newDraft(config, initialType = '') {
  return {
    quoteType: initialType, // N3-A: la pantalla de selección abre el formulario con ?tipo=; sin él (o en ediciones) no cambia nada
    client: { name: '', phone: '', email: '', address: '', ...BLANK_FISCAL }, // Tipo de persona, razón social, RFC y régimen: captura fiscal compartida con Clientes
    items: [],
    currency: 'MXN', // N3-C.3
    fxRate: '', // «1 USD = X MXN»: vacío hasta que la persona lo capture
    discountType: 'percent',
    discountValue: 0,
    notes: '',
    validDays: config?.valid_days || 15,
    installTimeValue: '',
    installTimeUnit: 'horas',
    requiresServiceOverridden: false,
    requiresServiceManual: false, // solo tiene sentido cuando requiresServiceOverridden === true
  }
}

// ============================================================================
// Fase 6.7C-1 — la publicación de una cotización (campos + published_snapshot
// + content_revision + PDF inmutable por revisión) vive en
// lib/quotePublication.js. Se retiraron de aquí el flujo de logo en dos
// pasos (temporal + promoción a quotes/{id}/logo) y persistQuotePdfAndGetBlob
// (PDF en la ruta canónica quote.pdf con upsert): ambos reemplazaban archivos
// existentes, exactamente lo que una revisión inmutable no puede hacer.
// ============================================================================

// ¿Hay cambios pendientes? Se compara con la línea base que fijó la carga (setLoadedDraft): el tipo inicial elegido y los valores automáticos forman parte de esa base y NO cuentan.
// Sí cuentan: cualquier cambio posterior (incluido cambiar el tipo) y la dirección de servicio tocada.
function computeDirty(draft, baseline, touched) {
  if (!draft || baseline === null) return false
  return JSON.stringify(draft) !== baseline || !!touched
}

const ivaLabel = (apply, rate) => (apply ? `IVA del ${rate}%` : 'sin IVA')

function NewQuoteForm({ editingRec, config: loadedConfig, clientIdParam, initialType, router, draftRec = null, linkedRow = null, reservedQuoteId = null }) {
  const [draft, setDraft] = useState(null)
  // Validación: tras el primer intento de guardar los errores se recalculan en cada render (se actualizan al corregir, sin tocar lo capturado).
  const [attempted, setAttempted] = useState(false)
  const [focusReq, setFocusReq] = useState(null) // { key, n }: campo al que hay que desplazarse y enfocar
  const rootRef = useRef(null)
  const saveFailRef = useRef(null)
  const [saveFailure, setSaveFailure] = useState('') // fallo al guardar/publicar (no es un error de los campos)
  const [saving, setSaving] = useState(false)
  const [serverToday, setServerToday] = useState(() => todayMX()) // «hoy» de la base (Ciudad de México); base de toda vigencia nueva
  const [summaryTick, setSummaryTick] = useState(0) // cada intento de guardar con errores lleva la pantalla y el foco al resumen
  const summaryRef = useRef(null)
  useEffect(() => {
    if (!editingRec) return undefined
    let alive = true
    fetchServerToday((name) => supabase.rpc(name)).then((r) => { if (alive) setServerToday(r.today) })
    return () => { alive = false }
  }, [editingRec])
  // N3-C.3 — USD: interruptor de contingencia ('unknown' | 'enabled' | 'disabled') y revisión de textos antes de publicar ({ config }).
  const [usdGate, setUsdGate] = useState('unknown')
  const [freshConfig, setFreshConfig] = useState(null) // Ajustes releídos al guardar una edición (N3-K1)
  const config = freshConfig || loadedConfig
  // N3-K1: lo que falta en Ajustes para ESTA cotización. Obligatorio (Empresa) = no se publica; recomendado = se avisa y se puede publicar.
  const companyMissing = missingRequired(config)
  const gaps = quoteGaps(config, draft?.quoteType || null)
  // Los textos del documento se releen; el IVA, la vigencia y el logo siguen como los cargó la pantalla (cada uno tiene su propio aviso o comprobación).
  const readDocFields = useCallback(async () => {
    const { data, error } = await supabase.from('app_config').select(DOC_COLUMNS.join(', ')).eq('id', 1).single()
    return error ? null : data
  }, [])
  const incomplete = companyMissing.length > 0 || gaps.length > 0
  // Al volver a esta ventana (por ejemplo, tras completar Ajustes en otra pestaña) el aviso se actualiza.
  useEffect(() => {
    if (!incomplete || !loadedConfig) return undefined
    const again = () => { readDocFields().then((fields) => { if (fields) setFreshConfig((f) => ({ ...(f || loadedConfig), ...fields })) }) }
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [incomplete, loadedConfig, readDocFields])
  const [ivaWarning, setIvaWarning] = useState(null) // { config, change, currency }
  const [textReview, setTextReview] = useState(null)
  // Al elegir USD con conceptos y sin tasa válida: cada cambio de este contador lleva la vista al campo «1 USD = X MXN» y lo enfoca.
  const [fxFocusTick, setFxFocusTick] = useState(0)
  const fxInputRef = useRef(null)
  const [reviewing, setReviewing] = useState(false)
  // Fase 6.7C-1 — fila real sobre la que se publica: la que se abrió a editar,
  // o la recién creada (para reintentar la publicación sin duplicar). Su
  // content_revision es la revisión BASE del CAS.
  const [baseRow, setBaseRow] = useState(editingRec || linkedRow || null)
  const reservedIdRef = useRef(reservedQuoteId || (linkedRow ? linkedRow.id : null)) // N3-C.2: id de cotización YA reservado en el servidor para este borrador (ver ensureDraftQuoteRow)
  const [previewFolio, setPreviewFolio] = useState('')
  const [justAddedIdx, setJustAddedIdx] = useState(null)
  const [catalogSync, setCatalogSync] = useState(null) // N3-I: resultado de poner al día un borrador reabierto con el Catálogo (lib/draftRefresh.js)
  // N3-C — «Tipo de cotización: [tipo] · Cambiar»: el panel de opciones abre solo si la cotización nueva aún no tiene tipo; el cambio que descartaría información
  // espera confirmación en typePending (nada se aplica hasta confirmar; Cancelar deja el formulario como estaba).
  const [typePanelOpen, setTypePanelOpen] = useState(!editingRec && !initialType)
  const [typePending, setTypePending] = useState(null) // { to, losses, notes }
  const [typeNotice, setTypeNotice] = useState('')
  const confirmRef = useRef(null)
  // N3-C.2 — borradores (guardado explícito desde el modal de salida)
  const [draftApi] = useState(() => createDraftApi())
  const [saver] = useState(() => createDraftSaver(draftApi, { id: draftRec ? draftRec.id : null, version: draftRec ? draftRec.version : 0 }))
  const [leave, setLeave] = useState(null) // modal de salida: { phase: ask | saving | error | conflict | gone | published | exists, … }
  const leaveResolveRef = useRef(null)
  const leaveTargetRef = useRef(null)
  const leavingRef = useRef(false)
  const sentinelRef = useRef(false)
  const requestLeaveRef = useRef(null)

  // ---------- Cliente ----------
  const [clientMode, setClientMode] = useState(clientIdParam ? 'existente' : 'nuevo')
  const [selectedClientId, setSelectedClientId] = useState(null)
  const [selectedClientRow, setSelectedClientRow] = useState(null) // fila completa de `clients`, para el snapshot
  const [clientSuggestions, setClientSuggestions] = useState([])
  const [clientAddresses, setClientAddresses] = useState([])
  const [clientContacts, setClientContacts] = useState([])
  const [selectedAddressId, setSelectedAddressId] = useState(null)
  const [selectedContactId, setSelectedContactId] = useState(null)

  // ---------- Dirección de servicio ----------
  // Al EDITAR, se inicializa desde la dirección ya guardada (lib/serviceAddress.js): sin eso, un guardado sin tocarla la sustituía por la del cliente.
  // Si la persona ya eligió algo, la carga asíncrona de las direcciones del cliente no lo pisa (serviceAddressTouchedRef).
  const serviceAddressTouchedRef = useRef(false)
  // Vigencia de las cargas de cliente: cada selección, limpieza o cambio de modo de cliente invalida las respuestas (direcciones y contactos) que aún no llegaron.
  const clientRequestRef = useRef(0)
  // N2 — aviso de cambios sin guardar (lib/unsavedGuard.js): borrador con el que quedó listo el formulario (lo fija la carga, no la persona) y el último estado visto.
  const baselineRef = useRef(null)
  const latestRef = useRef({ draft: null, staged: {} })
  const setLoadedDraft = (d) => { baselineRef.current = JSON.stringify(d); setDraft(d) }
  const [serviceAddressOrigin, setServiceAddressOriginRaw] = useState('selected_client_address')
  const [serviceOtherAddressId, setServiceOtherAddressIdRaw] = useState(null)
  const [serviceManualAddress, setServiceManualAddressRaw] = useState('')
  // Dirección pendiente de confirmación tras cambiar de cliente al editar: { kind: 'previous_client_address' | 'unknown_origin', text } (ver serviceAddressAfterClientChange).
  const [serviceAddressPending, setServiceAddressPending] = useState(null)
  // Hay una carga de cliente en curso: no se permite guardar hasta que termine, para que el resultado no dependa del momento en que llegan las direcciones.
  const [clientLoading, setClientLoading] = useState(false)
  const setServiceAddressOrigin = (v) => { serviceAddressTouchedRef.current = true; setServiceAddressPending(null); setServiceAddressOriginRaw(v) }
  const setServiceOtherAddressId = (v) => { serviceAddressTouchedRef.current = true; setServiceAddressPending(null); setServiceOtherAddressIdRaw(v) }
  const setServiceManualAddress = (v) => { serviceAddressTouchedRef.current = true; setServiceAddressPending(null); setServiceManualAddressRaw(v) }
  function applyInitialServiceAddress(init) {
    setServiceAddressOriginRaw(init.origin)
    setServiceOtherAddressIdRaw(init.otherAddressId)
    setServiceManualAddressRaw(init.manualAddress)
    setServiceAddressPending(init.pending || null)
  }
  // Al CAMBIAR de cliente al editar (elegir otro, limpiar la selección o cambiar el modo), la dirección de servicio sigue el origen persistido de la cotización;
  // no depende de lo que haya cargado. Si la persona ya eligió la dirección de servicio a mano, no se toca.
  function serviceClientChanged(newClientId) {
    if (!editingRec || serviceAddressTouchedRef.current) return null
    const next = serviceAddressAfterClientChange({ rec: editingRec, newClientId, clientAddressText: editingRec.client_address || '' })
    if (next) applyInitialServiceAddress(next)
    return next
  }

  // ---------- Catálogo (reutiliza lib/catalog.js de Fase 3) ----------
  const [userId, setUserId] = useState(null)
  const [catalogItems, setCatalogItems] = useState([])
  const [favoriteIds, setFavoriteIds] = useState(new Set())
  const [usage, setUsage] = useState({ byId: new Map(), byName: new Map() })
  // N3-C v2 — Atajos (Favoritos / + usados, máx. 5, con sus propios filtros de tipo y categoría) y Buscador (texto + tipo + categoría) son controles independientes.
  const [scMode, setScMode] = useState('favoritos') // 'favoritos' | 'usados'
  const [scType, setScType] = useState('')
  const [scCategory, setScCategory] = useState('')
  const [searchText, setSearchText] = useState('')
  const [debouncedText, setDebouncedText] = useState('')
  const [filterType, setFilterType] = useState('')
  const [filterCategory, setFilterCategory] = useState('')
  const [expanded, setExpanded] = useState({}) // conceptos con el nombre completo desplegado { [índice]: true }
  const [flash, setFlash] = useState({}) // confirmación breve de «+» { [itemId]: contador } (el contador reinicia la animación en clics seguidos)
  const [announce, setAnnounce] = useState('') // aviso para lectores de pantalla (agregado / eliminado)
  const linesRef = useRef(null)
  const flashRef = useRef({ row: null, timer: 0 }) // resaltado breve del concepto al que se llegó desde el aviso de precios
  const ghostsRef = useRef(null)
  const flashCounter = useRef(0)
  const [dupNotice, setDupNotice] = useState('') // aviso al añadir un producto que una cotización histórica ya trae en varias filas
  const itemsRef = useRef([]) // conceptos vigentes, actualizados al instante en «+ Añadir» para que los clics seguidos vean el resultado del anterior

  // ---------- Carga inicial ----------
  useEffect(() => {
    let active = true
    async function selectExistingClient(client, preferredAddressId, preferredContactId) {
      const token = ++clientRequestRef.current
      setSelectedClientId(client.id)
      setSelectedClientRow(client)
      let addrs = [], contacts = []
      try { [addrs, contacts] = await Promise.all([fetchAddresses(client.id), fetchContacts(client.id)]) } catch { /* fallo de red: se sigue sin direcciones ni contactos */ }
      if (!active || clientRequestRef.current !== token) return { addr: null, contact: null, addrs: null, token }
      setClientAddresses(addrs)
      setClientContacts(contacts)
      const addr = (preferredAddressId && addrs.find((a) => a.id === preferredAddressId)) || addrs.find((a) => a.is_primary) || addrs[0] || null
      const contact = (preferredContactId && contacts.find((c) => c.id === preferredContactId)) || contacts.find((c) => c.is_primary) || contacts[0] || null
      setSelectedAddressId(addr ? addr.id : null)
      setSelectedContactId(contact ? contact.id : null)
      return { addr, contact, addrs, token }
    }

    async function load() {
      // N3-C.2 — reanudar un borrador: el formulario vuelve EXACTAMENTE como se guardó (cliente, conceptos, precios, cantidades, tipo, condiciones y origen
      // de la dirección de servicio). Es la línea base: abrirlo no cuenta como cambio. No crea cotización, cliente, folio ni PDF.
      if (draftRec) {
        const f = draftRec.form
        // Un borrador guardado antes de la captura fiscal no trae esos campos: se toman de la ficha del cliente vinculado (si hay); en cualquier otro caso quedan vacíos.
        let legacyRow = null
        if (f.selectedClientId && f.draft.client && f.draft.client.kind === undefined) {
          try { legacyRow = (await supabase.from('clients').select('*').eq('id', f.selectedClientId).single()).data || null } catch { legacyRow = null }
        }
        // N3-I: lo que viene del Catálogo (precio, título, descripción, unidad, imagen…) se pone al día por identificador; cantidad y lo capturado se conservan.
        // Si la consulta falla o un producto ya no está disponible, su línea queda como se guardó y se dice por qué.
        let items = (f.draft.items || []).map(normalizeItem)
        const catalogIds = catalogIdsOf(items)
        if (catalogIds.length) {
          const synced = refreshDraftItems(items, await loadCatalogRows(supabase, catalogIds), f.draft.currency)
          if (!active) return
          items = synced.items
          setCatalogSync(synced.sync)
        }
        setClientMode(f.clientMode)
        applyInitialServiceAddress({ origin: f.serviceAddress.origin, otherAddressId: f.serviceAddress.otherAddressId, manualAddress: f.serviceAddress.manualAddress, pending: f.serviceAddress.pending })
        setLoadedDraft({ ...newDraft(config, f.draft.quoteType || ''), ...f.draft, client: { ...newDraft(config).client, ...(legacyRow ? fiscalFormFrom(legacyRow) : {}), ...f.draft.client }, items })
        if (f.selectedClientId) {
          const loadToken = clientRequestRef.current
          let ownedToken = loadToken
          setClientLoading(true)
          try {
            const { data: c } = await supabase.from('clients').select('*').eq('id', f.selectedClientId).single()
            if (active && c && clientRequestRef.current === loadToken) {
              const { token } = await selectExistingClient(c, f.selectedAddressId, f.selectedContactId) // no pisa draft.client: es lo que se guardó
              ownedToken = token
            }
          } finally {
            if (active && clientRequestRef.current === ownedToken) setClientLoading(false)
          }
        }
        if (!editingRec && !linkedRow) setPreviewFolio(await previewNextFolio())
        return
      }

      if (editingRec) {
        const saved = formStateFromRow(editingRec) // N3-C.3: en USD separa el precio MXN del precio en dólares publicado
        const normalizedItems = saved.items // el formulario es solo en español; el inglés publicado queda en la revisión y se reutiliza al guardar si el original no cambió
        setLoadedDraft({
          quoteType: editingRec.quote_type || '',
          client: { name: editingRec.client_name || '', phone: editingRec.client_phone || '', email: editingRec.client_email || '', address: editingRec.client_address || '', ...fiscalFormFrom(editingRec.client_snapshot) }, // los datos fiscales son los de la cotización (su propia copia), no los actuales del cliente
          items: normalizedItems,
          currency: saved.currency,
          fxRate: saved.fxRate,
          discountType: editingRec.discount_type,
          discountValue: saved.discountValue,
          ...(saved.discountValueUsd !== undefined ? { discountValueUsd: saved.discountValueUsd } : {}),
          notes: editingRec.notes || '',
          validDays: editingRec.valid_days,
          installTimeValue: editingRec.install_time_value ?? '',
          installTimeUnit: editingRec.install_time_unit || 'horas',
          requiresServiceOverridden: true, // respeta el valor guardado; no se recalcula solo por abrir a editar
          requiresServiceManual: editingRec.requires_service ?? computeRequiresServiceSuggestion(editingRec.quote_type, normalizedItems),
        })
        // Dirección de servicio guardada: se conserva desde el primer instante (como manual si aún no se pueden comparar las direcciones del cliente)...
        const clientAddressText = editingRec.client_address || ''
        applyInitialServiceAddress(initialServiceAddress({ rec: editingRec, addresses: [], selectedAddressId: null, clientAddressText }))
        if (editingRec.client_id) {
          const loadToken = clientRequestRef.current
          let ownedToken = loadToken // solicitud vigente de esta carga: al terminar (bien o mal) se libera «Cargando cliente…» solo si sigue siendo la vigente
          setClientLoading(true)
          try {
            const { data: c } = await supabase.from('clients').select('*').eq('id', editingRec.client_id).single()
            if (active && c && clientRequestRef.current === loadToken) {
              setClientMode('existente')
              const { addr, addrs, token } = await selectExistingClient(
                c,
                editingRec.client_snapshot?.selected_address?.id ?? null,
                editingRec.client_snapshot?.selected_contact?.id ?? null,
              )
              ownedToken = token
              // ...y se afina cuando ya se conocen las direcciones del cliente, solo si la persona todavía no tocó la dirección de servicio.
              if (active && clientRequestRef.current === token && !serviceAddressTouchedRef.current && addrs) {
                applyInitialServiceAddress(initialServiceAddress({ rec: editingRec, addresses: addrs, selectedAddressId: addr ? addr.id : null, clientAddressText }))
              }
              // OJO: draft.client.* ya viene de las columnas planas del registro
              // (arriba) y NO se sobreescribe aquí — es lo que realmente se
              // guardó; los selects de dirección/contacto solo sirven para que,
              // si el usuario los cambia, el nuevo snapshot lo refleje.
            }
          } finally {
            if (active && clientRequestRef.current === ownedToken) setClientLoading(false)
          }
        }
        return
      }

      if (clientIdParam) {
        const { data: client } = await supabase.from('clients').select('*').eq('id', clientIdParam).single()
        if (client && active) {
          const { addr, contact } = await selectExistingClient(client, null, null)
          setLoadedDraft({
            ...newDraft(config, initialType),
            client: {
              name: client.name || '',
              phone: contact?.phone || client.phone || '',
              email: contact?.email || client.email || '',
              address: addr?.address || client.address || '',
              ...fiscalFormFrom(client),
            },
          })
          setPreviewFolio(await previewNextFolio())
          return
        }
      }

      setLoadedDraft(newDraft(config, initialType))
      setPreviewFolio(await previewNextFolio())
    }
    load()
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { if (typePending && confirmRef.current) confirmRef.current.focus() }, [typePending])

  useEffect(() => {
    if (justAddedIdx === null) return
    const t = setTimeout(() => setJustAddedIdx(null), 1200)
    return () => clearTimeout(t)
  }, [justAddedIdx])

  // ---------- Catálogo: una sola carga de conceptos activos; los filtros de tipo/categoría se aplican aquí, por control (atajos y buscador por separado) ----------
  useEffect(() => {
    fetchCatalogItems({ status: 'active' }).then(({ data }) => setCatalogItems(data))
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user?.id || null
      setUserId(uid)
      if (uid) getFavoriteIds(uid).then(setFavoriteIds)
    })
    fetchUsageCounts().then(setUsage)
  }, [])

  useEffect(() => {
    const t = setTimeout(() => setDebouncedText(searchText), 300)
    return () => clearTimeout(t)
  }, [searchText])

  const byFilters = (list, type, category) => list.filter((it) => (!type || it.type === type) && (!category || it.category === category))

  // Atajos: máximo 5. Favoritos = los marcados por la persona; + usados = los que ya figuran en cotizaciones, ordenados con el cálculo existente (lib/catalog.js: unidades acumuladas
  // por catalog_item_id o, en datos antiguos, por nombre). Sin uso registrado no se inventa un orden: ese concepto no aparece en «+ usados».
  const SHORTCUT_LIMIT = 5
  const shortcutAll = useMemo(() => {
    const list = byFilters(catalogItems, scType, scCategory)
    return scMode === 'favoritos'
      ? list.filter((it) => favoriteIds.has(it.id))
      : sortByUsage(list.filter((it) => usageCountFor(it, usage) > 0), usage)
  }, [catalogItems, scType, scCategory, scMode, favoriteIds, usage])
  const shortcuts = shortcutAll.slice(0, SHORTCUT_LIMIT)

  const searchResults = useMemo(() => byFilters(searchInItems(catalogItems, debouncedText), filterType, filterCategory), [catalogItems, debouncedText, filterType, filterCategory])

  const categories = useMemo(() => distinctCategories(catalogItems), [catalogItems])

  // N2 — cambios sin guardar: se compara el borrador con el que fijó la carga (setLoadedDraft) y se cuentan la dirección de servicio tocada
  // a mano y el catálogo con cantidades puestas pero sin agregar. El marco (menú, barras, cerrar sesión) pregunta antes de descartarlos
  // (lib/unsavedGuard.js). No guarda nada: sin borradores entre pantallas.
  useEffect(() => { latestRef.current = { draft, staged: {}, clientMode, selectedClientId, selectedAddressId, selectedContactId, serviceAddress: { origin: serviceAddressOrigin, otherAddressId: serviceOtherAddressId, manualAddress: serviceManualAddress, pending: serviceAddressPending } }; itemsRef.current = draft ? draft.items : [] })
  // ---------- N3-C.2: salida con modal, borradores y «Atrás» ----------
  // Guardado EXPLÍCITO (nunca autoguardado). El modal conserva el destino elegido y solo se sale tras confirmar el guardado (o descartar); si el guardado falla,
  // el formulario se conserva y se puede reintentar o seguir editando. «Atrás» del navegador: estado de historial centinela que se coloca UNA sola vez cuando hay
  // cambios pendientes y se retira al salir (sin bucles). Recargar o cerrar la pestaña: solo el aviso genérico del navegador (no admite modal propio).
  function requestLeave(target) {
    return new Promise((resolve) => {
      if (leaveResolveRef.current) { resolve(false); return }
      leaveTargetRef.current = target
      leaveResolveRef.current = resolve
      setLeave({ phase: 'ask' })
    })
  }
  function settleLeave(ok) {
    const r = leaveResolveRef.current
    leaveResolveRef.current = null
    setLeave(null)
    if (r) r(ok)
  }
  function ensureSentinel() {
    // ÚNICO lugar donde se coloca el centinela: idempotente (si ya está puesto no hace nada), de modo que ni un nuevo renderizado ni «Continuar editando» pueden acumular entradas.
    if (sentinelRef.current || leavingRef.current) return
    window.history.pushState({ dnGuard: true }, '', window.location.href)
    sentinelRef.current = true
  }
  function popSentinel() {
    // Retira la entrada centinela del historial antes de navegar para no dejar una entrada «fantasma» del formulario detrás del destino.
    sentinelRef.current = false
    return new Promise((resolve) => {
      const t = setTimeout(resolve, 700)
      window.addEventListener('popstate', () => { clearTimeout(t); resolve() }, { once: true })
      window.history.back()
    })
  }
  async function leaveNow() {
    leavingRef.current = true
    if (sentinelRef.current && leaveTargetRef.current !== 'back') await popSentinel()
    settleLeave(true)
  }
  function stayEditing() { leavingRef.current = false; settleLeave(false) }
  async function persistDraft() {
    const L = latestRef.current
    const payload = buildPayload({ draft: L.draft, clientMode: L.clientMode, selectedClientId: L.selectedClientId, selectedAddressId: L.selectedAddressId, selectedContactId: L.selectedContactId, serviceAddress: L.serviceAddress })
    if (byteSize(payload) > DRAFT_MAX_BYTES) return { ok: false, code: 'too_large', message: 'El borrador es demasiado grande para guardarse (límite 256 KiB).', retryable: false }
    return saver.save({
      payload, quoteType: L.draft.quoteType || null, clientName: L.draft.client.name || null,
      sourceQuoteId: editingRec ? editingRec.id : null,
      baseContentRevision: draftRec ? draftRec.base_content_revision : (editingRec ? editingRec.content_revision || null : null),
    })
  }
  function failurePhase(r) {
    if (r.code === 'version_conflict') return { phase: 'conflict', current: r.current_version }
    if (r.code === 'not_found') return { phase: 'gone' }
    if (r.code === 'already_published') return { phase: 'published' }
    if (r.code === 'source_draft_exists') return { phase: 'exists', existingId: r.existing_id }
    return { phase: 'error', message: r.message || 'No se pudo guardar el borrador.', retryable: r.retryable !== false }
  }
  async function saveDraftAndLeave() {
    setLeave({ phase: 'saving' })
    const r = await persistDraft()
    if (r.ok) { await leaveNow(); return }
    setLeave(failurePhase(r))
  }


  useEffect(() => {
    const dirty = () => computeDirty(latestRef.current.draft, baselineRef.current, serviceAddressTouchedRef.current)
    registerUnsavedGuard(dirty)
    registerLeaveInterceptor((target) => (requestLeaveRef.current ? requestLeaveRef.current(target) : Promise.resolve(true)))
    // Recargar / cerrar la pestaña / escribir otra dirección: el navegador solo muestra SU aviso genérico (no se puede personalizar ni mostrar el modal propio);
    // se activa únicamente mientras hay cambios sin guardar. No se promete más de lo que el navegador permite.
    const onBeforeUnload = (e) => { if (leavingRef.current || !dirty()) return; e.preventDefault(); e.returnValue = '' }
    // «Atrás»: al haber cambios se coloca UN estado centinela; al retroceder (popstate) se pregunta con el mismo modal. Limpio = se salta el centinela sin preguntar.
    const onPop = () => {
      if (leavingRef.current || !sentinelRef.current) return
      sentinelRef.current = false
      if (!dirty()) { leavingRef.current = true; window.history.back(); return }
      const ask = requestLeaveRef.current ? requestLeaveRef.current('back') : Promise.resolve(true)
      ask.then((ok) => {
        if (ok) { leavingRef.current = true; window.history.back() }
        else ensureSentinel()
      })
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('popstate', onPop)
    return () => {
      registerUnsavedGuard(null)
      registerLeaveInterceptor(null)
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('popstate', onPop)
    }
  }, [])
  useEffect(() => { requestLeaveRef.current = requestLeave })
  // Centinela de historial: se coloca una sola vez, la primera vez que hay cambios pendientes.
  useEffect(() => {
    if (leaveResolveRef.current) return // modal de salida abierto: el centinela se repone al resolverlo
    if (computeDirty(latestRef.current.draft, baselineRef.current, serviceAddressTouchedRef.current)) ensureSentinel()
  })

  // N3-C.3: solo una cotización en USD consulta el interruptor de contingencia (en MXN no hay ninguna llamada nueva).
  const draftIsUsd = draft?.currency === 'USD'
  // Solo toca el DOM (desplazar y enfocar), sin cambiar estado. Con «reducir movimiento» el desplazamiento es inmediato. Centrar deja el campo
  // libre de la barra superior fija (móvil) y de la barra inferior.
  useEffect(() => {
    const el = fxInputRef.current
    if (!fxFocusTick || !el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    el.focus({ preventScroll: true })
  }, [fxFocusTick])
  // Desplaza y enfoca un campo inválido. Si está deshabilitado (precio en USD sin tasa) se va al campo que lo desbloquea.
  useEffect(() => {
    const root = rootRef.current
    if (!focusReq || !root) return
    const find = (key) => {
      const el = root.querySelector('[data-vf="' + key + '"]')
      if (!el) return null
      if (el.matches('input,select,textarea,button')) return el
      return el.querySelector('input:not([type="radio"]),select') || el.querySelector('input:checked') || el.querySelector('input,button')
    }
    let target = find(focusReq.key)
    if (!target || target.disabled) target = find('fx') || target
    if (!target) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    target.focus({ preventScroll: true })
  }, [focusReq])
  useEffect(() => {
    const el = summaryRef.current
    if (!summaryTick || !el) return
    el.scrollIntoView({ block: 'start' })
    el.focus({ preventScroll: true })
  }, [summaryTick])
  useEffect(() => { if (saveFailure && saveFailRef.current) saveFailRef.current.scrollIntoView({ block: 'nearest' }) }, [saveFailure])
  useEffect(() => {
    if (!draftIsUsd) return undefined
    let active = true
    checkUsdPublishing((name) => supabase.rpc(name)).then((gate) => { if (active) setUsdGate(gate) })
    return () => { active = false }
  }, [draftIsUsd])

  if (!draft || !config) return <div>Cargando…</div>

  // requires_service se deriva en cada render — nunca se sincroniza vía
  // efecto: mientras no haya override, siempre refleja la sugerencia actual;
  // en cuanto el usuario lo toca a mano, queda congelado en requiresServiceManual.
  const requiresService = draft.requiresServiceOverridden
    ? draft.requiresServiceManual
    : computeRequiresServiceSuggestion(draft.quoteType, draft.items)

  // N3-C.3: lo que se muestra y se guarda está en la moneda del documento (doc); el formulario conserva sus dos casillas.
  const doc = toDocumentDraft(draft)
  const usd = doc.currency === 'USD'
  const rate = parseRate(draft.fxRate)
  const noRate = usd && !rate.ok // sin tasa válida no se muestra ningún importe en dólares
  const needsRate = noRate && draft.items.length > 0 // hay conceptos que convertir y falta la tasa
  const totals = calcDocumentTotals(doc.items, draft.discountType, doc.discountValue, config.apply_iva, config.iva_rate, doc.currency)
  const money = (v) => (noRate ? '—' : formatMoney(v, doc.currency))
  const usdEdits = countUsdEdits(draft)
  const usdDiscount = usd && draft.discountType === 'amount'
  const displayFolio = editingRec ? editingRec.folio : (baseRow ? baseRow.folio : (previewFolio || '…'))
  // Idioma del documento: ya no se elige ni se traduce (la traducción automática quedó diferida). Toda versión nueva sale en español, en MXN o en USD;
  // una cotización histórica publicada en inglés se conserva tal cual y su nueva versión sale en español.
  const prevInEnglish = baseRow?.doc_lang === 'en'
  const syncMessages = draftSyncMessages(draft.items, catalogSync, draft.currency)
  const updatedLines = updatedPriceIndexes(draft.items, catalogSync, draft.currency) // posiciones de los conceptos con precio actualizado (aviso y «Siguiente cambio»)
  // Lleva al concepto número `n` de los actualizados (da la vuelta al final), lo resalta un momento y deja el foco en «Siguiente cambio» (o en el aviso, si es el único),
  // para recorrerlos solo con el teclado. Con «reducir movimiento» el desplazamiento es inmediato.
  function goToPriceChange(n) {
    if (!updatedLines.length || !linesRef.current) return
    const row = linesRef.current.children[updatedLines[n % updatedLines.length]]
    const note = row && row.querySelector('[data-price-note]')
    if (!note) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    note.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    ;(note.querySelector('button') || note).focus({ preventScroll: true })
    clearTimeout(flashRef.current.timer)
    if (flashRef.current.row) flashRef.current.row.classList.remove('dn-q-flash')
    row.classList.add('dn-q-flash')
    flashRef.current = { row, timer: setTimeout(() => row.classList.remove('dn-q-flash'), 2200) }
  }

  // ---------- Cliente ----------
  function updateClient(field, value) {
    if (field === 'name') {
      // Editar el nombre desvincula al cliente: se invalidan las cargas en curso y se quitan las opciones del cliente anterior (la dirección manual y los avisos se conservan).
      clientRequestRef.current++; setClientLoading(false); setSelectedClientId(null)
      setSelectedClientRow(null) // la fila del cliente anterior alimenta el snapshot: no debe quedar asociada a un cliente desvinculado
      setClientAddresses([]); setClientContacts([]); setSelectedAddressId(null); setSelectedContactId(null)
      serviceClientChanged(null)
    }
    setDraft((d) => ({ ...d, client: { ...d.client, [field]: value } }))
  }
  async function searchClientSuggestions(text) {
    if (clientMode === 'nuevo') { setClientSuggestions([]); return }
    setClientSuggestions(await searchClients(text))
  }
  async function applyClientSuggestion(c) {
    setClientSuggestions([])
    const token = ++clientRequestRef.current
    setClientLoading(true)
    setSelectedClientId(c.id)
    setSelectedClientRow(c)
    const changed = serviceClientChanged(c.id) // al instante: no depende de cuándo lleguen las direcciones
    try {
      let addrs = [], contacts = []
      try { [addrs, contacts] = await Promise.all([fetchAddresses(c.id), fetchContacts(c.id)]) } catch { /* fallo de red: se aplica el cliente sin direcciones ni contactos */ }
      if (clientRequestRef.current !== token) return // otra selección, limpieza o cambio de modo ocurrió mientras tanto
      setClientAddresses(addrs)
      setClientContacts(contacts)
      const addr = addrs.find((a) => a.is_primary) || addrs[0] || null
      const contact = contacts.find((x) => x.is_primary) || contacts[0] || null
      setSelectedAddressId(addr ? addr.id : null)
      setSelectedContactId(contact ? contact.id : null)
      // Si se volvió al cliente con el que se abrió la edición, se recupera el estado de apertura ya con sus direcciones.
      if (changed && changed.restored && !serviceAddressTouchedRef.current) {
        applyInitialServiceAddress(initialServiceAddress({ rec: editingRec, addresses: addrs, selectedAddressId: addr ? addr.id : null, clientAddressText: editingRec.client_address || '' }))
      }
      setDraft((d) => ({
        ...d,
        client: {
          name: c.name || '',
          phone: contact?.phone || c.phone || '',
          email: contact?.email || c.email || '',
          address: addr?.address || c.address || '',
          ...fiscalFormFrom(c),
        },
      }))
    } finally {
      if (clientRequestRef.current === token) setClientLoading(false) // éxito o error de la solicitud vigente; una obsoleta no toca este estado
    }
  }
  function switchClientMode(mode) {
    clientRequestRef.current++
    setClientLoading(false)
    serviceClientChanged(null)
    setClientMode(mode)
    setSelectedClientId(null)
    setSelectedClientRow(null)
    setClientAddresses([])
    setClientContacts([])
    setSelectedAddressId(null)
    setSelectedContactId(null)
    setClientSuggestions([])
    if (mode === 'nuevo') setDraft((d) => ({ ...d, client: { name: '', phone: '', email: '', address: '', ...BLANK_FISCAL } }))
  }
  function handleAddressChange(addressId) {
    setSelectedAddressId(addressId)
    const addr = clientAddresses.find((a) => a.id === addressId)
    if (addr) setDraft((d) => ({ ...d, client: { ...d.client, address: addr.address } }))
  }
  function handleContactChange(contactId) {
    setSelectedContactId(contactId)
    const c = clientContacts.find((x) => x.id === contactId)
    if (c) setDraft((d) => ({ ...d, client: { ...d.client, phone: c.phone || '', email: c.email || '' } }))
  }

  // ---------- Catálogo / items ----------
  async function toggleCatalogFavorite(item) {
    if (!userId) return
    const isFav = favoriteIds.has(item.id)
    setFavoriteIds((prev) => {
      const next = new Set(prev)
      if (isFav) next.delete(item.id); else next.add(item.id)
      return next
    })
    await setFavorite(userId, item.id, !isFav)
  }
  // «+ Añadir» de atajos y buscador (lib/quoteLines.js): producto nuevo = fila nueva; producto ya presente = su cantidad sube 1 y se recalcula el importe (precio y textos ya editados
  // no se tocan); el producto se identifica por catalog_item_id. Si una cotización histórica ya lo trae en VARIAS filas no se modifica nada y se avisa (el criterio de fusión se decide aparte).
  function markFlash(id) {
    const n = (flashCounter.current += 1)
    setFlash((f) => ({ ...f, [id]: n }))
    setTimeout(() => setFlash((f) => { if (f[id] !== n) return f; const g = { ...f }; delete g[id]; return g }), 900)
  }
  function addFromCatalog(item) {
    const r = addCatalogProduct(itemsRef.current, item)
    const o = r.outcome
    if (o.kind === 'ambiguous') {
      setDupNotice(`«${item.name}» ya está en ${o.count} filas de esta cotización. No se agregó ni se fusionó nada: ajusta la cantidad en la fila que corresponda.`)
      setAnnounce(`${item.name} ya está en ${o.count} filas; no se agregó nada`)
      return
    }
    itemsRef.current = r.items // los clics seguidos parten de este resultado aunque React aún no haya vuelto a pintar
    setDraft((d) => ({ ...d, items: r.items }))
    setDupNotice('')
    setJustAddedIdx(o.index)
    setAnnounce(o.kind === 'added' ? `Agregado: ${item.name}` : `Cantidad actualizada: ${item.name} ×${o.qty}`)
    markFlash(item.id)
  }
  function addBlankItem() {
    setDraft((d) => {
      const items = [...d.items, manualLine()]
      setJustAddedIdx(items.length - 1)
      return { ...d, items }
    })
  }
  function updateItem(idx, field, value) {
    setDraft((d) => {
      const items = d.items.slice()
      items[idx] = withRecalculatedSubtotal({ ...items[idx], [field]: value })
      return { ...d, items }
    })
  }
  // ---------- N3-C.3: moneda ----------
  // Cambiar de moneda o de tasa no modifica ningún precio guardado en el formulario: solo cambia lo que se calcula y se muestra.
  function setCurrency(currency) {
    setDraft((d) => ({ ...d, currency }))
    // Con conceptos capturados y sin tasa válida no se convierte nada ni se completa la tasa: se pide y se lleva a la persona al campo.
    const needsRate = currency === 'USD' && draft.items.length > 0 && !parseRate(draft.fxRate).ok
    setAnnounce(`Moneda de la cotización: ${currency}${needsRate ? `. ${FX_PROMPT}` : ''}`)
    if (needsRate) setFxFocusTick((n) => n + 1)
  }
  function applySuggestedPrice(idx) {
    setDraft((d) => {
      const items = d.items.slice()
      items[idx] = withoutUsdPrice(items[idx])
      return { ...d, items }
    })
  }
  function changeDiscountType(discountType) {
    // Cada tipo conserva su valor (porcentaje, monto MXN y monto USD): cambiar de tipo no borra ni reinterpreta ninguno.
    setDraft((d) => switchDiscountType(d, discountType))
  }
  function changeDiscountValue(value) {
    setDraft((d) => (d.currency === 'USD' && d.discountType === 'amount' ? { ...d, discountValueUsd: value } : { ...d, discountValue: value }))
  }
  function applySuggestedDiscount() {
    setDraft(withoutUsdDiscount)
  }
  function removeItem(idx) {
    setDraft((d) => ({ ...d, items: d.items.filter((_, i) => i !== idx) }))
    setDupNotice('')
    // los desplegados «Ver completo» siguen a su concepto cuando cambian las posiciones
    setExpanded((ex) => { const g = {}; Object.keys(ex).forEach((k) => { const i = Number(k); if (i < idx) g[i] = true; else if (i > idx) g[i - 1] = true }); return g })
  }
  // Eliminar: el concepto sale del borrador y los totales se recalculan al instante; el desvanecimiento es solo una copia visual (sin eventos) que se apaga sobre su posición anterior,
  // así no retrasa cálculos, no mueve otras filas ni intercepta clics rápidos. Con «reducir movimiento» no se crea la copia.
  function removeWithFade(idx, event) {
    const row = event.currentTarget.closest('.dn-q-line')
    const host = ghostsRef.current
    const name = (draft.items[idx] && draft.items[idx].name) || `concepto ${idx + 1}`
    if (row && host && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const hostRect = host.getBoundingClientRect(), rowRect = row.getBoundingClientRect()
      const ghost = row.cloneNode(true)
      ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'))
      const from = row.querySelectorAll('input,textarea'), to = ghost.querySelectorAll('input,textarea')
      from.forEach((el, i) => { if (to[i]) to[i].value = el.value })
      ghost.querySelectorAll('button,input,textarea,select,a').forEach((n) => { n.tabIndex = -1 })
      ghost.setAttribute('aria-hidden', 'true')
      ghost.classList.remove('dn-q-line', 'just-added') // la copia no es una fila real: no debe contarse como concepto
      ghost.classList.add('dn-q-ghost')
      ghost.style.top = `${rowRect.top - hostRect.top}px`
      ghost.style.left = `${rowRect.left - hostRect.left}px`
      ghost.style.width = `${rowRect.width}px`
      ghost.style.height = `${rowRect.height}px`
      host.appendChild(ghost)
      setTimeout(() => ghost.remove(), 300)
    }
    removeItem(idx)
    setAnnounce(`Eliminado: ${name}`)
  }

  // ---------- requires_service ----------
  function toggleRequiresService(checked) {
    setDraft((d) => ({ ...d, requiresServiceOverridden: true, requiresServiceManual: checked }))
  }
  function useAutomaticSuggestion() {
    setDraft((d) => ({ ...d, requiresServiceOverridden: false }))
  }

  // ---------- N3-C: cambio de tipo ----------
  // No borra nada: todo el borrador (cliente, conceptos, descuento, vigencia, notas, tiempo de instalación y dirección de servicio capturada) se conserva.
  // Solo cambia lo que se deriva del tipo al guardar. Si eso dejaría sin guardar o sin imprimir algo ya capturado, se explica y se pide confirmación.
  function requestTypeChange(to) {
    if (!to || to === draft.quoteType) { setTypePanelOpen(false); return }
    const resolved = resolveServiceAddress()
    const { losses, notes } = quoteTypeChangeEffects({
      from: draft.quoteType, to, items: draft.items,
      requiresServiceOverridden: draft.requiresServiceOverridden, requiresServiceManual: draft.requiresServiceManual,
      installTimeValue: draft.installTimeValue, installTimeUnit: draft.installTimeUnit,
      serviceAddress: { origin: serviceAddressOrigin, address: resolved.address || '' },
    })
    if (losses.length) { setTypePending({ to, losses, notes }); return }
    applyTypeChange(to, notes)
  }
  function applyTypeChange(to, notes) {
    setDraft((d) => ({ ...d, quoteType: to }))
    setTypePending(null)
    setTypePanelOpen(false)
    setTypeNotice(`Tipo de cotización: ${quoteTypeLabel(to)}. Se conservaron el cliente, los conceptos, las condiciones y las notas.` + (notes && notes.length ? ' ' + notes.map((n) => n.text).join(' ') : ''))
  }

  // ---------- Dirección de servicio ----------
  function resolveServiceAddress() {
    return resolveServiceAddressFor({
      origin: serviceAddressOrigin, otherAddressId: serviceOtherAddressId, manualAddress: serviceManualAddress,
      addresses: clientAddresses, selectedAddressId, draftClientAddress: draft.client.address,
    })
  }

  // Datos fiscales con los que se abrió el cliente: un valor histórico sin tocar no bloquea guardar (ver validateFiscal).
  const fiscalOriginal = editingRec?.client_snapshot ? fiscalFormFrom(editingRec.client_snapshot) : (selectedClientRow ? fiscalFormFrom(selectedClientRow) : null)

  // Todas las reglas aplicables, juntas (lib/quoteFormValidation.js).
  function runValidation() {
    const resolved = requiresService ? resolveServiceAddress() : null
    return validateQuoteForm({
      draft, isNew: !editingRec, requiresService, serviceAddress: resolved ? resolved.address : '', servicePending: !!serviceAddressPending,
      validityRow: editingRec || baseRow, fiscalOriginal,
      editing: !!editingRec, renewing, renewDays, today: serverToday, now: instantOfDay(serverToday),
    })
  }
  function focusField(key) { setFocusReq((f) => ({ key, n: (f ? f.n : 0) + 1 })) }
  // Fallo al guardar/publicar: se conserva el aviso de siempre y además queda visible en la página, aparte de los errores de los campos.
  function failSave(message) { setSaveFailure(message); alert(message) }

  async function handleSubmit() {
    const check = runValidation()
    setAttempted(true)
    setSaveFailure('')
    if (check.list.length) {
      setAnnounce(check.list.length === 1 ? 'Hay 1 dato por corregir antes de guardar.' : `Hay ${check.list.length} datos por corregir antes de guardar.`)
      if (check.errors.quoteType) setTypePanelOpen(true) // el dato está dentro de un panel cerrado: se abre
      setSummaryTick((n) => n + 1)
      return
    }

    // N3-K1: se comprueba con lo guardado AHORA y antes de reservar folio o crear nada.
    setSaving(true)
    const docFields = await readDocFields()
    setSaving(false)
    if (!docFields) { failSave('No se pudieron leer los Ajustes vigentes. No se publicó nada; intenta de nuevo.'); return }
    const freshDoc = { ...config, ...docFields }
    setFreshConfig(freshDoc) // lo que se ve es lo que se va a publicar
    const stillMissing = missingRequired(freshDoc)
    if (stillMissing.length) { failSave(companyBlockText(stillMissing) + ' No se publicó nada.'); return }
    if (quoteGaps(freshDoc, draft.quoteType || null).some((g) => !gaps.includes(g))) {
      failSave('Los Ajustes cambiaron mientras tenías la cotización abierta. Revisa el aviso y guarda otra vez; no se publicó nada.')
      return
    }

    const missing = missingOptionalFields(draft)
    if (missing.length) {
      const ok = window.confirm(
        `Los siguientes campos no fueron llenados:\n\n• ${missing.join('\n• ')}\n\n` +
        `¿Deseas continuar de todas formas, o prefieres Cancelar para completarlos?`
      )
      if (!ok) return
    }
    // Una versión vigente en USD nunca pasa a pesos sin que la persona lo confirme.
    const leavesUsd = draft.currency !== 'USD' && !!baseRow?.content_revision && baseRow.currency === 'USD'
    if (draft.currency !== 'USD' && (leavesUsd || countUsdEdits(draft) > 0)) {
      const ok = window.confirm(
        (leavesUsd ? 'La versión vigente de esta cotización está en dólares (USD). La nueva versión se publicará en pesos (MXN) con los precios en MXN del formulario' : 'La cotización se publicará en pesos (MXN)') +
        (countUsdEdits(draft) > 0 ? '. Los valores en dólares que escribiste a mano no forman parte de este documento' : '') +
        (hasUsdDiscount(draft) && !Number(draft.discountValue) ? ' y el descuento en MXN queda en cero' : '') + '.\n\n¿Deseas continuar?'
      )
      if (!ok) return
    }
    if (renewing) {
      const ok = window.confirm(
        `Se publicará una nueva revisión de ${editingRec.folio} con vencimiento el ${formatYmdEs(renewTarget)} (${Number(renewDays)} días desde hoy).` +
        (expiredEdit ? ` La vigencia anterior venció el ${formatYmdEs(editingRec.valid_until)}.` : ` Reemplaza la vigencia actual (${formatYmdEs(editingRec.valid_until)}).`) +
        '\n\n¿Publicar?'
      )
      if (!ok) return
    }
    // N3-K1: editar una cotización pendiente aplica los Ajustes ACTUALES (se leen otra vez, pudieron cambiar con esta pantalla abierta) y, si por el IVA el total
    // sale distinto, se avisa antes de publicar.
    let publishConfig = freshDoc
    if (editingRec) {
      setSaving(true)
      const { data: current, error } = await supabase.from('app_config').select('*').eq('id', 1).single()
      setSaving(false)
      if (error || !current) { failSave('No se pudieron leer los Ajustes vigentes. No se publicó nada; intenta de nuevo.'); return }
      publishConfig = current
      setFreshConfig(current) // lo que se ve en los totales es lo que se va a publicar
      const docDraft = toDocumentDraft(draft)
      const change = ivaTotalChange({
        items: docDraft.currency === 'USD' ? docDraft.items : docDraft.items.map(withRecalculatedSubtotal),
        discountType: draft.discountType,
        discountValue: docDraft.currency === 'USD' && docDraft.discountValue === '' ? 0 : docDraft.discountValue,
        currency: docDraft.currency, row: editingRec, config: current,
      })
      if (change) { setIvaWarning({ config: current, change, currency: docDraft.currency }); return }
    }
    await publishWith(publishConfig)
  }
  async function publishWith(publishConfig) {
    if (draft.currency === 'USD') { await openTextReview(publishConfig); return }
    await saveQuote(publishConfig)
  }
  async function confirmIvaChange() {
    const pending = ivaWarning
    if (!pending) return
    setIvaWarning(null)
    await publishWith(pending.config)
  }

  // ---------- N3-C.3: antes de publicar en USD ----------
  async function checkUsdGate() {
    const gate = await checkUsdPublishing((name) => supabase.rpc(name))
    setUsdGate(gate)
    if (gate !== 'enabled') failSave(gate === 'disabled' ? USD_DISABLED_MESSAGE + ' No se publicó nada y tus datos siguen en el formulario.' : USD_CHECK_ERROR)
    return gate === 'enabled'
  }
  // Se leen los textos VIGENTES de Ajustes (pudieron corregirse en otra pestaña) y se publica con exactamente los que se muestran.
  async function openTextReview(baseConfig) {
    setReviewing(true)
    try {
      if (!(await checkUsdGate())) return
      const { data, error } = await supabase.from('app_config').select('terms, terms_by_type, bank_info, bank_info_by_type').eq('id', 1).single()
      if (error || !data) { failSave('No se pudieron leer los términos y datos de pago vigentes. No se publicó nada; intenta de nuevo.'); return }
      setTextReview({ config: { ...baseConfig, ...data } })
    } finally {
      setReviewing(false)
    }
  }
  async function confirmTextReview() {
    const reviewed = textReview
    if (!reviewed) return
    setTextReview(null)
    setSaving(true)
    if (!(await checkUsdGate())) { setSaving(false); return } // pudo deshabilitarse mientras se revisaban los textos
    await saveQuote(reviewed.config)
  }

  async function saveQuote(publishConfig) {
    setSaving(true)
    let validDays = editingRec ? draft.validDays : Number(draft.validDays)
    if (renewing) {
      // La fecha nueva se calcula con el «hoy» del servidor en el momento de guardar.
      const server = await fetchServerToday((name) => supabase.rpc(name))
      if (server.today !== serverToday) {
        setServerToday(server.today); setSaving(false)
        failSave('La fecha de hoy cambió. Revisa la nueva fecha de vencimiento y guarda otra vez; no se publicó nada.')
        return
      }
      validDays = validDaysForNewValidity(editingRec.created_at, renewTarget, instantOfDay(server.today))
    }
    const docDraft = toDocumentDraft(draft)
    const items = docDraft.currency === 'USD' ? docDraft.items : docDraft.items.map(withRecalculatedSubtotal)
    const discountValue = docDraft.currency === 'USD' && docDraft.discountValue === '' ? 0 : docDraft.discountValue
    const t = calcDocumentTotals(items, draft.discountType, discountValue, publishConfig.apply_iva, publishConfig.iva_rate, docDraft.currency)
    const serviceAddress = requiresService ? resolveServiceAddress() : null
    // Única fuente para el quote_type que se guarda y el que resuelve el
    // snapshot de empresa — nunca deben poder divergir.
    const effectiveQuoteType = draft.quoteType || null

    const clientSnapshot = buildClientSnapshot({
      client: selectedClientRow,
      draftClient: draft.client,
      selectedAddress: clientAddresses.find((a) => a.id === selectedAddressId) || null,
      selectedContact: clientContacts.find((c) => c.id === selectedContactId) || null,
      serviceAddress,
    })
    const companySnapshot = buildCompanySnapshot(publishConfig, effectiveQuoteType)

    const clientId = selectedClientId || await findOrCreateClient(draft.client, draft.client)

    const payload = {
      client_id: clientId,
      client_name: draft.client.name,
      client_phone: draft.client.phone,
      client_email: draft.client.email,
      client_address: draft.client.address,
      items,
      discount_type: draft.discountType,
      discount_value: discountValue,
      notes: draft.notes,
      valid_days: validDays,
      install_time_value: draft.installTimeValue === '' ? null : draft.installTimeValue,
      install_time_unit: draft.installTimeValue === '' ? null : draft.installTimeUnit,
      subtotal: t.subtotal,
      discount: t.discount,
      iva: t.iva,
      iva_rate: publishConfig.iva_rate,
      apply_iva: publishConfig.apply_iva,
      total: t.total,
      quote_type: effectiveQuoteType,
      requires_service: requiresService,
      service_address: serviceAddress ? serviceAddress.address : null,
      client_snapshot: clientSnapshot,
      company_snapshot: companySnapshot,
    }

    // Fase 6.7C-1 — creación y publicación son operaciones SEPARADAS.
    // 1) Creación: el INSERT precontractual sigue obteniendo id, created_at,
    //    folio y valid_until reales de PostgreSQL. Si la publicación de abajo
    //    falla, esta fila permanece NO publicada (content_revision,
    //    published_snapshot y pdf_storage_path en NULL) y NO se borra; baseRow
    //    la recuerda para que el siguiente intento publique SIN crear otra.
    // 2) Publicación: lib/quotePublication.js sube una revisión inmutable y
    //    publica campos + snapshot + revision + path con un único CAS. En una
    //    EDICIÓN no se escribe nada en la DB antes de que Storage confirme.
    let row = baseRow
    if (!row) {
      // N3-C.2: reservar → localizar → crear. Con borrador, el id de la cotización se RESERVA en el servidor antes de insertar la fila; si ya existe una fila con ese id (respuesta perdida,
      // recarga, otra sesión/navegador) se REUTILIZA en lugar de crear otra. El folio solo se consume si hay que crear la fila. Sin borrador el flujo es el de siempre.
      const ens = await ensureDraftQuoteRow({
        api: draftApi, draftId: editingRec ? null : saver.id, reservedId: reservedIdRef.current,
        fetchRow: async (qid) => { const { data, error } = await supabase.from('quotes').select('*').eq('id', qid).maybeSingle(); return { row: data || null, error } },
        createRow: async (qid) => {
          let folio
          try { folio = await nextFolio('cotizacion') } catch (e) { return { row: null, message: e.message } }
          // lifecycle_status es obligatorio para status='cotizacion' desde el CHECK
          // constraint de Fase 2 (quotes_status_lifecycle_check) — el INSERT falla
          // sin él.
          const { data, error } = await supabase.from('quotes').insert({ ...(qid ? { id: qid } : {}), ...payload, ...currencyColumns(docDraft, null), ...languageColumns(null), folio, status: 'cotizacion', lifecycle_status: 'cotizacion' }).select().single()
          return { row: data || null, message: error ? error.message : '', duplicate: !!error && error.code === '23505' }
        },
      })
      if (ens.quoteId) reservedIdRef.current = ens.quoteId
      if (!ens.ok) {
        const texto = {
          reserve_failed: ens.code === 'already_published' ? 'Este borrador ya se publicó como cotización; no se creó otra.' : 'No se pudo reservar la cotización de este borrador, así que NO se creó ni se publicó nada. Intenta de nuevo; tus cambios siguen en el formulario.',
          read_failed: 'No se pudo verificar si esta cotización ya se había iniciado, así que NO se creó ni se publicó nada (para no duplicarla). Intenta de nuevo; tus cambios siguen en el formulario.',
          already_published: 'La cotización ' + ((ens.row && ens.row.folio) || '') + ' ya se había publicado (desde otro intento o sesión); no se creó otra. Revísala en Mis cotizaciones.',
          create_failed: 'No se pudo guardar: ' + ens.message,
        }[ens.kind]
        failSave(texto)
        setSaving(false)
        return
      }
      row = ens.row
      setBaseRow(row)
    }

    let result
    try {
      result = await publishQuoteRevision({ row, payload: { ...payload, ...currencyColumns(docDraft, row), ...languageColumns(row) }, config: publishConfig, renew: renewing })
    } catch (e) {
      result = { ok: false, message: 'Error inesperado al publicar: ' + (e && e.message ? e.message : e) + '. Tus cambios siguen en el formulario.' }
    }

    if (!result.ok) {
      // Si la DB llegó a avanzar (verificación fallida) la base del siguiente
      // intento es la fila devuelta, no la que se cargó al abrir el formulario.
      if (result.row) setBaseRow(result.row)
      setSaving(false)
      failSave(result.message + (!editingRec && row ? `\n\nLa cotización ${row.folio} ya fue creada pero NO está publicada; al guardar de nuevo se reintentará la publicación sin crear otra.` : ''))
      return
    }

    triggerPdfDownload(result.blob, quotePdfFilename(result.row)) // la publicación ya está guardada: cancelar esta descarga no la revierte
    // N3-C.2 — si venía de un borrador: lápida local de inmediato, luego se marca como publicado en el servidor y por último se elimina. Si algo falla, el borrador queda
    // como «ya publicado» (no se puede reanudar para publicar otra cotización) y se avisa; la publicación ya está hecha y no se revierte.
    let draftWarning = ''
    if (saver.id) {
      const fin = await finishDraftAfterPublish(draftApi, saver.id, result.row)
      if (!fin.ok) draftWarning = fin.warning
    }
    setSaving(false)
    if (result.warnings.length) alert(result.warnings.join('\n'))
    if (draftWarning) alert(draftWarning)
    leavingRef.current = true
    if (sentinelRef.current) await popSentinel()
    router.push('/historial')
  }

  // Vigencia al editar: la fecha publicada se conserva salvo que esté vencida o la persona elija renovar desde hoy.
  const expiredEdit = !!editingRec && isExpiredOffer(editingRec, instantOfDay(serverToday))
  const renewing = !!editingRec && (expiredEdit || draft.renewFromToday === true)
  const renewDays = draft.renewDays ?? String(Number(config?.valid_days) > 0 ? config.valid_days : 15)
  const renewTarget = renewing ? addDaysYmd(serverToday, renewDays) : null
  const validityRow = editingRec || baseRow
  const effectiveValidDays = renewing ? (renewTarget ? validDaysForNewValidity(editingRec.created_at, renewTarget, instantOfDay(serverToday)) : null) : draft.validDays

  const check = attempted ? runValidation() : null
  const errors = check ? check.errors : {}
  const errorList = check ? check.list : []
  const invalid = new Set(errorList.map((e) => e.key))
  // Marca un control: ancla para el foco y, si está mal, relación accesible con su mensaje.
  const vf = (key) => ({ 'data-vf': key, ...(invalid.has(key) ? { 'aria-invalid': true, 'aria-describedby': `dn-q-err-${key}` } : {}) })
  const fieldError = (key, message, extra = {}) => (message ? <div className="fielderr" id={`dn-q-err-${key}`} {...extra}>{message}</div> : null)
  const itemErr = (idx, field) => errors.itemErrors?.[idx]?.[field]
  const usdOff = usd && usdGate === 'disabled'
  // Los mismos textos resueltos que irán al documento (buildCompanySnapshot es la única fuente).
  const reviewTexts = textReview ? buildCompanySnapshot(textReview.config, draft.quoteType || null) : null
  const pesoMentions = reviewTexts ? pesoReferences(reviewTexts.bank_info, reviewTexts.terms) : []
  const typeLabel = quoteTypeLabel(draft.quoteType)
  const typeCard = QUOTE_TYPE_CARDS.find((c) => c.value === draft.quoteType)
  const lineAmount = (it) => it.subtotal ?? ((it.price || 0) * (it.qty || 0))
  // N3-C v2 — servicio según tipo: Instalación y Servicios ya lo requieren (no se pregunta); Venta de productos (y una cotización sin tipo) ofrece «solo la venta» o «agregar servicio posterior».
  // Si una cotización antigua de Instalación/Servicios quedó guardada SIN servicio requerido, se sigue mostrando la opción para no cambiar ese dato en silencio.
  const isServiceType = draft.quoteType === 'instalacion' || draft.quoteType === 'servicio'
  const serviceIsFixed = isServiceType && requiresService
  const showInstallTime = draft.quoteType !== 'venta' // el valor se conserva en memoria al ocultarse
  const hasQuery = searchText.trim() !== '' && debouncedText.trim() !== '' // sin consulta no se lista nada (los filtros solos no muestran resultados)
  const dupProducts = duplicateCatalogProducts(draft.items)
  const addButton = (item) => (
    <button type="button" className={`dn-h-btn dn-h-primary dn-h-sm dn-q-add ${flash[item.id] ? 'is-added' : ''}`} onClick={() => addFromCatalog(item)} aria-label={`Añadir ${item.name}`}>
      <span key={flash[item.id] || 0} className="dn-q-pop"><DonnieIcon name={flash[item.id] ? 'tick' : 'plus'} /></span>
      <span className="dn-q-addtx">{flash[item.id] ? 'Añadido' : 'Añadir'}</span>
    </button>
  )

  const addrAria = errors.serviceAddress ? { 'aria-describedby': 'dn-q-err-serviceAddress' } : {}
  const addrInvalid = errors.serviceAddress ? { 'aria-invalid': true, ...addrAria } : {}
  const addressBlock = (
    <div className={errors.serviceAddress ? 'dn-q-addr is-invalid' : 'dn-q-addr'} data-vf="serviceAddress" role="group" aria-label="Dirección de servicio" {...addrAria}>
      <div className="dn-q-sublabel">Dirección de servicio</div>
      <div className="dn-q-radiolist">
        <label>
          <input type="radio" {...addrAria} checked={serviceAddressOrigin === 'selected_client_address'} onChange={() => setServiceAddressOrigin('selected_client_address')} />
          Usar la dirección del cliente seleccionada arriba
        </label>
        {clientAddresses.length > 0 && (
          <label>
            <input type="radio" {...addrAria} checked={serviceAddressOrigin === 'other_client_address'} onChange={() => setServiceAddressOrigin('other_client_address')} />
            Elegir otra dirección registrada del cliente
          </label>
        )}
        <label>
          <input type="radio" {...addrAria} checked={serviceAddressOrigin === 'manual'} onChange={() => setServiceAddressOrigin('manual')} />
          Dirección manual distinta
        </label>
      </div>
      {serviceAddressOrigin === 'other_client_address' && (
        <select {...addrInvalid} value={serviceOtherAddressId || ''} onChange={(e) => setServiceOtherAddressId(e.target.value)} aria-label="Otra dirección registrada del cliente">
          <option value="">— elegir dirección —</option>
          {clientAddresses.map((a) => (
            <option key={a.id} value={a.id}>{a.label ? `${a.label} — ` : ''}{a.address}</option>
          ))}
        </select>
      )}
      {serviceAddressOrigin === 'manual' && (
        <input {...addrInvalid} value={serviceManualAddress} onChange={(e) => setServiceManualAddress(e.target.value)} placeholder="Dirección donde se realizará el servicio" aria-label="Dirección manual de servicio" />
      )}
      {serviceAddressPending && (
        <div className="dn-q-warnbox">
          {serviceAddressPending.kind === 'previous_client_address' ? (
            <>La dirección «{serviceAddressPending.text}» era una dirección registrada del cliente anterior y no se conserva como confirmada. Elige una dirección válida del cliente nuevo, usa la del cliente o escribe una manual.</>
          ) : (
            <>
              Esta cotización guardó «{serviceAddressPending.text}» sin registrar si era la dirección del cliente, otra registrada o una manual. Al cambiar de cliente no se puede asumir de quién es: confírmala como dirección manual o elige otra opción.{' '}
              <button type="button" className="dn-h-btn dn-h-sm" onClick={() => { const t = serviceAddressPending.text; setServiceAddressOrigin('manual'); setServiceManualAddress(t) }}>
                Conservar como dirección manual
              </button>
            </>
          )}
        </div>
      )}
      {fieldError('serviceAddress', errors.serviceAddress)}
    </div>
  )

  return (
    <div className="dn-qpage" data-type={draft.quoteType || undefined} ref={rootRef}>
      <div className="dn-q-top">
        {/* Un borrador reanudado vuelve a la lista de Borradores; crear o editar normal conserva Cotizador. Ambos pasan por el modal de cambios pendientes (GuardedLink). */}
        <GuardedLink href={draftRec ? '/cotizador/borradores' : '/cotizador'} className="dn-h-btn dn-h-sm dn-q-back"><DonnieIcon name="left" />{draftRec ? 'Volver a Borradores' : 'Volver a Cotizador'}</GuardedLink>
      </div>
      <h2 className="pagetitle">{editingRec ? 'Editar cotización' : 'Nueva cotización'}</h2>
      <div className="pagesub">{editingRec ? 'Edita la cotización de manera fácil y rápida. Al guardar se publica una nueva versión y se genera su PDF para que la envíes a tus clientes' : 'Crea una nueva cotización de manera fácil y rápida. Al guardar se publica la versión y se genera su PDF para que la envíes a tus clientes'}</div>
      <div className="dn-sr" role="status" aria-live="polite">{announce}</div>

      {!editingRec && baseRow && !baseRow.content_revision && (
        <div className="editbanner">
          <span>La cotización <strong>{baseRow.folio}</strong> ya fue creada pero <strong>aún no está publicada</strong> (sin PDF vigente). Al guardar se reintenta la publicación sin crear otra.</span>
        </div>
      )}

      {draftRec && (
        <div className="editbanner dn-q-draftbanner" data-testid="draft-banner">
          <span>
            Continúas un <strong>borrador</strong> guardado el {new Date(draftRec.updated_at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}.{' '}
            {editingRec ? <>Es un borrador de la edición de <strong>{editingRec.folio}</strong>: la cotización publicada no cambia hasta que la publiques.</> : 'Todavía no se ha publicado ninguna cotización.'}
            {draftRec.baseChanged ? ' Atención: la cotización publicada cambió después de guardar este borrador; al publicar se usará la versión vigente como base.' : ''}
          </span>
        </div>
      )}

      {syncMessages.length > 0 && (
        <div className="editbanner dn-q-syncbanner" role="status" data-testid="draft-sync">
          {syncMessages.map((m, i) => (i === 0 && updatedLines.length ? (
            <button key={m} type="button" className="dn-q-syncgo" data-testid="sync-go" onClick={() => goToPriceChange(0)}>
              <span>{m}</span> <b>{updatedLines.length > 1 ? 'Ver el primer cambio' : 'Ver el cambio'}</b>
            </button>
          ) : <span key={m}>{m}</span>))}
        </div>
      )}

      {editingRec && (
        <div className="editbanner">
          <span>Estás editando <strong>{editingRec.folio}</strong>. Al guardar se actualiza ese mismo registro.</span>
          <GuardedLink href="/cotizador" className="dn-h-btn dn-h-sm">Cancelar edición</GuardedLink>
        </div>
      )}

      {errorList.length > 0 && (
        <div className="dn-q-errsum" data-testid="form-errors" role="group" aria-labelledby="dn-q-errsum-t" tabIndex={-1} ref={summaryRef}>
          <b id="dn-q-errsum-t">{errorList.length === 1 ? 'Falta corregir 1 dato para guardar' : `Faltan corregir ${errorList.length} datos para guardar`}</b>
          <ul>
            {errorList.map((e) => (
              <li key={e.key}><button type="button" data-key={e.key} onClick={() => focusField(e.key)}><strong>{e.label}:</strong> {e.message}</button></li>
            ))}
          </ul>
        </div>
      )}

      <div className="dn-q">
        {/* ---------- Tipo de cotización: icono + tipo actual protagonista + «Cambiar» como botón secundario ---------- */}
        <section className="dn-card dn-q-type" aria-label="Tipo de cotización" onKeyDown={(e) => { if (e.key === 'Escape' && (typePending || typePanelOpen)) { e.stopPropagation(); if (typePending) setTypePending(null); else setTypePanelOpen(false) } }}>
          <div className="dn-q-typebar">
            <span key={draft.quoteType || 'none'} className="dn-entry-ico dn-q-typeico"><DonnieIcon name={typeCard ? typeCard.icon : 'quote'} /></span>
            <div className="dn-q-typetx">
              <span className="dn-q-typelbl">Tipo de cotización</span>
              <strong className="dn-q-typeval" data-type={draft.quoteType || ''}>{typeLabel || 'Sin elegir'}</strong>
            </div>
            <button type="button" className="dn-h-btn dn-q-change" {...vf('quoteType')} aria-expanded={typePanelOpen} aria-controls="dn-q-typepanel"
              onClick={() => { setTypePending(null); setTypePanelOpen((o) => !o) }}>
              {draft.quoteType ? 'Cambiar' : 'Elegir'}<DonnieIcon name="down" className="dn-q-chev" />
            </button>
          </div>
          {fieldError('quoteType', errors.quoteType)}
          {!draft.quoteType && editingRec && (
            <div className="helptext" style={{ marginTop: 8, marginBottom: 0 }}>Esta cotización es anterior a esta clasificación — puedes dejarla sin tipo o elegir uno ahora.</div>
          )}
          {typePanelOpen && (
            <div id="dn-q-typepanel" className="dn-q-typepanel">
              <div className="dn-q-typeopts" role="group" aria-label="Tipo de cotización">
                {QUOTE_TYPE_CARDS.map((t) => (
                  <button key={t.value} type="button" className="dn-q-typeopt" data-type={t.value}
                    aria-pressed={draft.quoteType === t.value} onClick={() => requestTypeChange(t.value)}>
                    <span className="dn-entry-ico"><DonnieIcon name={t.icon} /></span>
                    <span className="dn-q-typeopt-tx">
                      <b>{t.label}{draft.quoteType === t.value ? <em> · actual</em> : null}</b>
                      <small>{t.desc}</small>
                      <small className="dn-q-typeopt-note">{t.note}</small>
                    </span>
                  </button>
                ))}
              </div>
              <p className="dn-q-typehelp">Cambiar el tipo conserva lo que ya capturaste. Las condiciones y los datos de pago del PDF se toman del tipo que quede al guardar.</p>
              {typePending && (
                <div className="dn-q-confirm" role="alertdialog" aria-labelledby="dn-q-confirm-t" aria-describedby="dn-q-confirm-d" tabIndex={-1} ref={confirmRef}>
                  <b id="dn-q-confirm-t">¿Cambiar a «{quoteTypeLabel(typePending.to)}»?</b>
                  <p id="dn-q-confirm-d">Se conserva todo lo que capturaste, salvo lo siguiente, que con este tipo no se guardaría o no se imprimiría:</p>
                  <ul>{typePending.losses.map((l) => <li key={l.id}>{l.text}</li>)}</ul>
                  <p>Si vuelves a elegir un tipo que lo use antes de guardar, se recupera tal como está.</p>
                  <div className="dn-q-confirm-btns">
                    <button type="button" className="dn-h-btn dn-h-primary" onClick={() => applyTypeChange(typePending.to, typePending.notes)}>Cambiar a {quoteTypeLabel(typePending.to)}</button>
                    <button type="button" className="dn-h-btn" onClick={() => setTypePending(null)}>Cancelar</button>
                  </div>
                </div>
              )}
              {!typePending && draft.quoteType && (
                <button type="button" className="dn-h-btn dn-h-sm dn-q-typeclose" onClick={() => setTypePanelOpen(false)}>Cerrar</button>
              )}
            </div>
          )}
          {typeNotice && (
            <div className="dn-q-notice" role="status">
              <span>{typeNotice}</span>
              <button type="button" className="dn-h-btn dn-h-sm" onClick={() => setTypeNotice('')} aria-label="Cerrar aviso">Entendido</button>
            </div>
          )}
        </section>

        {/* ---------- Cliente ---------- */}
        <section className="dn-card dn-q-sec" aria-labelledby="dn-q-h-cliente">
          <h3 id="dn-q-h-cliente"><span className="dn-q-ico"><DonnieIcon name="users" /></span>Cliente</h3>
          <p className="dn-q-sdesc">Elige o captura el cliente, agrega los conceptos y las condiciones</p>
          {!editingRec && !clientIdParam && (
            <div className="dn-q-modes" role="radiogroup" aria-label="Tipo de cliente">
              <label className="dn-q-mode">
                <input type="radio" checked={clientMode === 'nuevo'} onChange={() => switchClientMode('nuevo')} /><span>Nuevo cliente</span>
              </label>
              <label className="dn-q-mode">
                <input type="radio" checked={clientMode === 'existente'} onChange={() => switchClientMode('existente')} /><span>Cliente existente</span>
              </label>
            </div>
          )}
          {clientIdParam && (
            <div className="helptext" style={{ marginBottom: 12 }}>
              Cliente existente — los datos se precargaron; puedes ajustarlos solo para esta cotización, sin afectar el registro maestro.
            </div>
          )}
          {clientMode === 'existente' && !selectedClientId && !clientIdParam && (
            <div className="helptext" style={{ marginBottom: 4 }}>Escribe el nombre para buscar entre tus clientes ya registrados.</div>
          )}
          <div className="fieldrow">
            <div className="field" style={{ position: 'relative' }}>
              <label>Nombre / empresa</label>
              <input
                className={errors.name ? 'input-error' : ''} {...vf('name')}
                value={draft.client.name}
                onChange={(e) => { updateClient('name', e.target.value); searchClientSuggestions(e.target.value) }}
                onBlur={() => setTimeout(() => setClientSuggestions([]), 150)}
                autoComplete="off"
              />
              {fieldError('name', errors.name)}
              {clientSuggestions.length > 0 && (
                <div className="send-menu-popover" style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4 }}>
                  {clientSuggestions.map((c) => (
                    <button key={c.id} type="button" onClick={() => applyClientSuggestion(c)}>
                      {c.name} {c.phone ? `· ${c.phone}` : ''}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="field">
              <label>Teléfono (10 dígitos)</label>
              <input className={errors.phone ? 'input-error' : ''} {...vf('phone')} maxLength={10} value={draft.client.phone}
                onChange={(e) => updateClient('phone', e.target.value.replace(/\D/g, '').slice(0, 10))} />
              {fieldError('phone', errors.phone)}
            </div>
          </div>
          <div className="fieldrow">
            <div className="field">
              <label>Correo</label>
              <input className={errors.email ? 'input-error' : ''} {...vf('email')} value={draft.client.email} onChange={(e) => updateClient('email', e.target.value)} placeholder="nombre@dominio.com" />
              {fieldError('email', errors.email)}
            </div>
            <div className="field">
              <label>Dirección</label>
              <input value={draft.client.address} onChange={(e) => updateClient('address', e.target.value)} />
            </div>
          </div>
          <FiscalFields
            rows idPrefix="dn-q-fx" value={draft.client} original={fiscalOriginal} submitted={attempted}
            onChange={(patch) => setDraft((d) => ({ ...d, client: { ...d.client, ...patch } }))}
          />
          {selectedClientId && (
            <div className="helptext" style={{ marginBottom: 8 }}>Los datos fiscales se guardan en esta cotización. Para cambiarlos en el registro del cliente, edítalo en Clientes.</div>
          )}
          {selectedClientId && (clientAddresses.length > 0 || clientContacts.length > 0) && (
            <div className="fieldrow" style={{ marginTop: 0 }}>
              {clientAddresses.length > 0 && (
                <div className="field">
                  <label>Dirección del cliente</label>
                  <select value={selectedAddressId || ''} onChange={(e) => handleAddressChange(e.target.value)}>
                    {clientAddresses.map((a) => (
                      <option key={a.id} value={a.id}>{a.label ? `${a.label} — ` : ''}{a.address}{a.is_primary ? ' (principal)' : ''}</option>
                    ))}
                  </select>
                </div>
              )}
              {clientContacts.length > 0 && (
                <div className="field">
                  <label>Contacto del cliente</label>
                  <select value={selectedContactId || ''} onChange={(e) => handleContactChange(e.target.value)}>
                    {clientContacts.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}{c.role ? ` (${c.role})` : ''}{c.is_primary ? ' — principal' : ''}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </section>

        {/* ---------- Conceptos ---------- */}
        <section className="dn-card dn-q-sec" aria-labelledby="dn-q-h-conceptos">
          <h3 id="dn-q-h-conceptos"><span className="dn-q-ico"><DonnieIcon name="list" /></span>Conceptos</h3>

          {/* N3-C.3: moneda de la cotización y tipo de cambio de captura manual */}
          <div className="dn-q-block dn-q-currency" aria-labelledby="dn-q-h-moneda">
            <div className="dn-q-block-head">
              <h4 id="dn-q-h-moneda">Moneda</h4>
              <div className="dn-q-modes" role="radiogroup" aria-label="Moneda de la cotización">
                {['MXN', 'USD'].map((c) => (
                  <label key={c} className="dn-q-mode"><input type="radio" name="dn-q-currency" value={c} checked={doc.currency === c} onChange={() => setCurrency(c)} /><span>{c}</span></label>
                ))}
              </div>
            </div>
            {usdOff && (
              <div className="dn-q-usdoff" role="alert" data-testid="usd-off">
                <b>{USD_DISABLED_MESSAGE}</b> Puedes revisar y editar este formulario, pero no publicarlo en dólares; nada se convierte a pesos. Para conservar tus cambios, sal con «Cancelar» y elige «Guardar borrador y salir».
                <button type="button" className="dn-q-more" onClick={() => checkUsdPublishing((name) => supabase.rpc(name)).then(setUsdGate)}>Volver a comprobar</button>
              </div>
            )}
            {usd && (
              <div className="dn-q-fxbox">
                <div className="dn-q-fxrow">
                  <label htmlFor="dn-q-fx">1 USD =</label>
                  <input id="dn-q-fx" ref={fxInputRef} type="text" inputMode="decimal" autoComplete="off" maxLength={13} value={draft.fxRate}
                    className={errors.fx || (draft.fxRate && !rate.ok) ? 'input-error' : ''} aria-invalid={!rate.ok} data-vf="fx"
                    onChange={(e) => { const v = e.target.value; setDraft((d) => ({ ...d, fxRate: v })) }} />
                  <span>MXN</span>
                </div>
                {!rate.ok && (
                  <div id="dn-q-err-fx" className={errors.fx || draft.fxRate ? 'fielderr' : needsRate ? 'dn-q-fxneed' : 'dn-q-fxnote'} role="status" data-testid="fx-need">
                    {draft.fxRate ? `${needsRate ? `${FX_PROMPT}. ` : ''}Escribe un número mayor que 0, con punto decimal (hasta 6 decimales).` : (errors.fx || (needsRate ? FX_PROMPT : 'Captura el tipo de cambio para ver los precios en dólares.'))}
                  </div>
                )}
                {rate.ok && <p className="dn-q-fxnote">Captura manual. Los precios en dólares se calculan desde los precios en MXN y puedes editarlos.</p>}
                {usdEdits > 0 && <p className="dn-q-fxnote" role="status" data-testid="fx-edits">{usdEdits === 1 ? '1 valor en dólares escrito a mano se conserva' : `${usdEdits} valores en dólares escritos a mano se conservan`} aunque cambies la tasa. «Usar sugerido» lo vuelve a calcular.</p>}
              </div>
            )}
          </div>

          {/* El idioma NO se elige ni se traduce: el documento y los mensajes salen en español, en MXN o en USD (la moneda se indica expresamente). */}
          <p className="dn-q-langnote" data-testid="lang-note" role="note">
            {prevInEnglish
              ? 'Esta cotización está publicada en inglés (versión histórica). La nueva versión se publicará en español; la anterior no se modifica.'
              : draft?.currency === 'USD'
                ? 'El documento y los mensajes al cliente salen en español. La moneda se identifica expresamente como USD.'
                : 'En MXN el documento y los mensajes al cliente salen en español.'}
          </p>

          {/* Atajos: Favoritos / + usados (máx. 5, solo título y «+ Añadir») */}
          <div className="dn-q-block dn-q-shortcuts" aria-labelledby="dn-q-h-atajos">
            <div className="dn-q-bh">
              <span className="dn-q-ico dn-q-ico-sm"><DonnieIcon name="trend" /></span>
              <div>
                <h4 id="dn-q-h-atajos">Atajos</h4>
                <p className="dn-q-bdesc">Añade los productos más populares de tu catálogo rápidamente</p>
              </div>
            </div>
            <div className="dn-q-modes dn-q-scmodes" role="radiogroup" aria-label="Tipo de atajo">
              <label className="dn-q-mode"><input type="radio" name="dn-q-sc" checked={scMode === 'favoritos'} onChange={() => setScMode('favoritos')} /><span><DonnieIcon name="star" className="dn-q-orange dn-q-orange-fill" />Favoritos</span></label>
              <label className="dn-q-mode"><input type="radio" name="dn-q-sc" checked={scMode === 'usados'} onChange={() => setScMode('usados')} /><span><b className="dn-q-orange dn-q-plus" aria-hidden="true">+</b> usados</span></label>
            </div>
            <div className="dn-q-filterrow">
              <label className="dn-q-fsel"><span>Tipo</span>
                <select value={scType} onChange={(e) => setScType(e.target.value)} aria-label="Tipo de los atajos">
                  <option value="">Todos</option><option value="producto">Producto</option><option value="servicio">Servicio</option>
                </select>
              </label>
              <label className="dn-q-fsel"><span>Categoría</span>
                <select value={scCategory} onChange={(e) => setScCategory(e.target.value)} aria-label="Categoría de los atajos">
                  <option value="">Todas</option>
                  {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            </div>
            {shortcuts.length === 0 ? (
              <div className="dn-q-empty">{scMode === 'favoritos' ? 'Aún no tienes favoritos con estos filtros. Márcalos con la estrella en los resultados del buscador.' : 'Aún no hay conceptos usados en cotizaciones con estos filtros.'}</div>
            ) : (
              <ul className="dn-q-sclist">
                {shortcuts.map((item) => (
                  <li key={item.id}>
                    <span className="dn-q-sctitle" title={item.name}>{item.name}</span>
                    {addButton(item)}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Buscador de productos (independiente de los atajos): sin consulta no muestra resultados */}
          <div className="dn-q-block dn-q-search" aria-labelledby="dn-q-h-buscar">
            <div className="dn-q-bh">
              <span className="dn-q-ico dn-q-ico-sm dn-q-ico-solid"><DonnieIcon name="search" /></span>
              <div>
                <h4 id="dn-q-h-buscar">Buscar en el catálogo</h4>
                <p className="dn-q-bdesc">Busca por nombre, SKU, categoría, etiquetas o ficha técnica</p>
              </div>
            </div>
            <label className="dn-h-search dn-q-bigsearch">
              <DonnieIcon name="search" />
              <input value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Escribe el producto o servicio que buscas" aria-label="Buscar en el catálogo (nombre, SKU, categoría, tags, ficha técnica)" />
            </label>
            <div className="dn-q-filterrow">
              <label className="dn-q-fsel"><span>Tipo</span>
                <select value={filterType} onChange={(e) => setFilterType(e.target.value)} aria-label="Tipo del buscador">
                  <option value="">Todos</option><option value="producto">Producto</option><option value="servicio">Servicio</option>
                </select>
              </label>
              <label className="dn-q-fsel"><span>Categoría</span>
                <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} aria-label="Categoría del buscador">
                  <option value="">Todas</option>
                  {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            </div>
            {!hasQuery ? (
              <div className="dn-q-prompt">Escribe en el buscador para ver resultados. Los filtros se aplican a lo que busques.</div>
            ) : (
              <div className="dn-q-cat" role="list" aria-label="Resultados del catálogo">
                {!searchResults.length ? (
                  <div className="dn-q-empty">No hay productos o servicios que coincidan.</div>
                ) : searchResults.map((item) => (
                  <div key={item.id} className="dn-q-crow" role="listitem">
                    <CatalogResultText name={item.name} description={item.description} imagePath={item.image_path} />
                    {usd ? (
                      <span className="dn-q-cprice"><span className="dn-nb">{noRate ? 'USD —' : formatMoney(suggestUsd(item.price, rate.text), 'USD')}</span><small className="dn-nb">{formatMxnCode(item.price)}</small></span>
                    ) : <span className="dn-q-cprice">{fmt(item.price)}</span>}
                    <span className="dn-q-cacts">
                      <button type="button" className={`dn-q-star ${favoriteIds.has(item.id) ? 'is-fav' : ''}`}
                        title={favoriteIds.has(item.id) ? 'Quitar de favoritos' : 'Marcar como favorito'}
                        aria-label={favoriteIds.has(item.id) ? `Quitar de favoritos: ${item.name}` : `Marcar como favorito: ${item.name}`}
                        aria-pressed={favoriteIds.has(item.id)} onClick={() => toggleCatalogFavorite(item)} disabled={!userId}
                      ><DonnieIcon name="star" /></button>
                      {addButton(item)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Conceptos agregados */}
          <div className="dn-q-block dn-q-added" aria-labelledby="dn-q-h-agregados">
            <div className="dn-q-block-head">
              <h4 id="dn-q-h-agregados">Conceptos de la cotización</h4>
              <span className="dn-q-count">{draft.items.length}</span>
            </div>
            {fieldError('items', errors.items)}
            {dupProducts.length > 0 && (
              <div className="dn-q-dupinfo" role="note">
                Esta cotización ya tenía el mismo producto en varias filas ({dupProducts.map((p) => `«${p.name}» ×${p.count}`).join(', ')}). No se fusionaron; para no cambiarla sin avisar, «Añadir» no modifica esas filas: ajusta la cantidad directamente.
              </div>
            )}
            {dupNotice && <div className="dn-q-dupnotice" role="status">{dupNotice}</div>}
            {!draft.items.length && <div className="dn-q-empty">Aún no hay conceptos. Agrégalos con los atajos o el buscador, o escribe uno manual.</div>}
            <div className="dn-q-lines" ref={linesRef}>
              {draft.items.map((it, idx) => (
                <div key={idx} className={`dn-q-line ${idx === justAddedIdx ? 'just-added' : ''}`} data-source={it.source || 'manual'}>
                  <div className="dn-q-lname">
                    <span className="dn-q-lbl">{it.source === 'catalog' ? 'Concepto del catálogo' : 'Concepto manual'}</span>
                    {it.image_path && <div className="dn-q-limg" data-testid="line-image"><CatalogThumb path={it.image_path} alt={`Imagen del concepto ${idx + 1}`} size={64} /></div>}
                    {(() => {
                      // Presentación de título y descripción (N3-C; el catálogo guarda la descripción por separado desde N3-I, y se copia al concepto como texto de SOLO LECTURA):
                      //  - con descripción separada (it.description, copiada del catálogo): título editable y resumen de la descripción (≤68 caracteres) con «Ver completo»; es interna: no sale en el PDF ni en los envíos;
                      //  - con un solo texto combinado (todos los conceptos actuales): ese texto se muestra resumido y se despliega para consultarlo y editarlo.
                      // El texto guardado no se recorta nunca; solo cambia lo que se muestra.
                      const hasDesc = typeof it.description === 'string' && it.description.trim() !== ''
                      const open = !!expanded[idx]
                      const toggle = (label) => (
                        <button type="button" className="dn-q-more" aria-expanded={open} onClick={() => setExpanded((ex) => ({ ...ex, [idx]: !ex[idx] }))}>{label}</button>
                      )
                      const nameField = (rows) => (
                        <textarea className={itemErr(idx, 'name') ? 'input-error' : ''} {...vf(`items.${idx}.name`)} rows={rows} value={it.name} placeholder="Descripción del concepto" aria-label={`Descripción del concepto ${idx + 1}`}
                          onChange={(e) => updateItem(idx, 'name', e.target.value.replace(/[\r\n]+/g, ' '))} />
                      )
                      if (hasDesc) {
                        const sd = summarizeText(it.description)
                        return (
                          <>
                            {nameField(2)}
                            <div className="dn-q-ldesc">{open || !sd.truncated ? it.description : sd.text}</div>
                            {sd.truncated && toggle(open ? 'Ver menos' : 'Ver completo')}
                          </>
                        )
                      }
                      const sn = summarizeText(it.name)
                      if (sn.truncated && !open) {
                        return (
                          <>
                            <div className="dn-q-lsummary" title={it.name} data-testid="line-summary">{sn.text}</div>
                            {toggle('Ver completo')}
                          </>
                        )
                      }
                      return (
                        <>
                          {nameField(sn.truncated ? Math.min(10, Math.max(2, Math.ceil(String(it.name || '').length / 46))) : 2)}
                          {sn.truncated && toggle('Ver menos')}
                        </>
                      )
                    })()}
                    {fieldError(`items.${idx}.name`, itemErr(idx, 'name'))}
                    {linePriceUpdated(it, catalogSync, draft.currency) && (
                      <div className="dn-q-linenote dn-q-updated" data-price-note data-testid="line-price-updated" tabIndex={-1}>
                        <span>Estás viendo el precio actualizado</span>
                        {updatedLines.length > 1 && (
                          <span className="dn-q-nextwrap">
                            <span data-testid="change-pos">{updatedLines.indexOf(idx) + 1} de {updatedLines.length}</span>
                            <button type="button" className="dn-q-next" data-testid="next-change" onClick={() => goToPriceChange(updatedLines.indexOf(idx) + 1)}>Siguiente cambio</button>
                          </span>
                        )}
                      </div>
                    )}
                    {lineSyncNotes(it, catalogSync, draft.currency).map((n) => <div key={n} className="dn-q-linenote" data-testid="line-sync">{n}</div>)}
                  </div>
                  <div className="dn-q-lprice">
                    <span className="dn-q-lbl">{usd ? 'Precio unitario (USD)' : 'Precio unitario'}</span>
                    <input className={itemErr(idx, 'price') ? 'input-error' : ''} {...vf(`items.${idx}.price`)} type="number" min="0" step="0.01" value={usd ? (noRate ? '' : doc.items[idx].price) : it.price} disabled={noRate} placeholder={noRate ? '—' : undefined}
                      aria-label={`Precio unitario${usd ? ' en USD' : ''} del concepto ${idx + 1}`}
                      onChange={(e) => updateItem(idx, usd ? 'price_usd' : 'price', e.target.value === '' ? '' : parseFloat(e.target.value))} />
                    {fieldError(`items.${idx}.price`, itemErr(idx, 'price'))}
                    {usd && !noRate && (hasUsdPrice(it) ? (
                      <div className="dn-q-fxline" data-testid="price-edited">
                        <span>Editado a mano</span>
                        {suggestUsd(it.price, rate.text) !== null && (
                          <button type="button" className="dn-q-more" onClick={() => applySuggestedPrice(idx)} aria-label={`Usar el precio sugerido en el concepto ${idx + 1}`}>Usar sugerido (<span className="dn-nb">{formatMoney(suggestUsd(it.price, rate.text), 'USD')}</span>)</button>
                        )}
                      </div>
                    ) : doc.items[idx].price !== '' ? (
                      <div className="dn-q-fxline" data-testid="price-suggested">
                        <span className="dn-q-hint">
                          <button type="button" className="dn-q-hintbtn" aria-describedby={`dn-q-hint-${idx}`}>Sugerido ⓘ</button>
                          <span role="tooltip" id={`dn-q-hint-${idx}`} className="dn-q-hinttext">{USD_HINT}</span>
                        </span>
                        <span className="dn-nb">{formatMxnCode(it.price)}</span>
                      </div>
                    ) : <div className="dn-q-fxline"><span>Sin precio en MXN: escribe el precio en dólares.</span></div>)}
                    {!usd && hasUsdPrice(it) && (it.price === '' || it.price === null) && (
                      <div className="dn-q-fxline" data-testid="price-usd-only"><span>Capturado solo en dólares (<span className="dn-nb">{formatMoney(it.price_usd, 'USD')}</span>). Escribe el precio en MXN.</span></div>
                    )}
                  </div>
                  <div className="dn-q-lqty">
                    <span className="dn-q-lbl">Cantidad</span>
                    <input className={itemErr(idx, 'qty') ? 'input-error' : ''} {...vf(`items.${idx}.qty`)} type="number" min="1" step="1" value={it.qty} aria-label={`Cantidad del concepto ${idx + 1}`}
                      onChange={(e) => updateItem(idx, 'qty', e.target.value === '' ? '' : parseInt(e.target.value))} />
                    {fieldError(`items.${idx}.qty`, itemErr(idx, 'qty'))}
                  </div>
                  <div className="dn-q-lamt"><span className="dn-q-lbl">Importe</span><span className="dn-q-amt">{usd ? (doc.items[idx].price === '' ? '—' : money(doc.items[idx].subtotal)) : fmt(lineAmount(it))}</span></div>
                  <button type="button" className="dn-q-del" onClick={(e) => removeWithFade(idx, e)} aria-label={`Eliminar el concepto ${idx + 1}`} title="Eliminar concepto"><DonnieTrash /></button>
                </div>
              ))}
              <div className="dn-q-ghosts" ref={ghostsRef} aria-hidden="true" />
            </div>
            <button type="button" className="dn-h-btn dn-h-sm dn-q-addmanual" {...vf('items')} onClick={addBlankItem}><DonnieIcon name="plus" />Agregar concepto manual</button>
          </div>
        </section>

        {/* ---------- Servicio (Instalación/Servicios: ubicación; Venta: solo venta o servicio posterior) ---------- */}
        <section className="dn-card dn-q-sec" aria-labelledby="dn-q-h-servicio">
          <h3 id="dn-q-h-servicio"><span className="dn-q-ico"><DonnieIcon name={serviceIsFixed ? 'building' : 'truck'} /></span>{serviceIsFixed ? 'Ubicación del servicio' : 'Servicio posterior'}</h3>
          {serviceIsFixed ? (
            <p className="dn-q-svcnote">{typeLabel} incluye servicio en el sitio del cliente; indica dónde se realizará.</p>
          ) : (
            <>
              <div className="dn-q-modes dn-q-svcopts" role="radiogroup" aria-label="¿Requiere servicio o instalación posterior?">
                <label className="dn-q-mode"><input type="radio" name="dn-q-svc" checked={!requiresService} onChange={() => toggleRequiresService(false)} /><span>Solo la venta</span></label>
                <label className="dn-q-mode"><input type="radio" name="dn-q-svc" checked={requiresService} onChange={() => toggleRequiresService(true)} /><span>Agregar servicio posterior</span></label>
              </div>
              <p className="dn-q-svcnote">{draft.requiresServiceOverridden ? 'Elegiste esta opción a mano.' : 'La opción se sugiere según los conceptos agregados (por ejemplo, si incluyes conceptos de servicio).'}</p>
              {draft.requiresServiceOverridden && (
                <button type="button" className="dn-h-btn dn-h-sm" onClick={useAutomaticSuggestion}>Usar recomendación automática</button>
              )}
            </>
          )}
          {requiresService && addressBlock}
        </section>

        {/* ---------- Condiciones ---------- */}
        <section className="dn-card dn-q-sec" aria-labelledby="dn-q-h-condiciones">
          <h3 id="dn-q-h-condiciones"><span className="dn-q-ico"><DonnieIcon name="receipt" /></span>Condiciones</h3>
          <div className="fieldrow">
            <div className="field">
              <label>Descuento</label>
              <select aria-label="Tipo de descuento" value={draft.discountType} onChange={(e) => changeDiscountType(e.target.value)}>
                <option value="percent">Porcentaje (%)</option>
                <option value="amount">{usd ? 'Monto fijo (USD)' : 'Monto fijo ($)'}</option>
              </select>
            </div>
            <div className="field">
              <label>Valor</label>
              <input className={errors.discount ? 'input-error' : ''} {...vf('discount')} type="number" min="0" step="0.01" aria-label="Valor del descuento"
                value={usdDiscount ? (noRate ? '' : doc.discountValue) : draft.discountValue} disabled={usdDiscount && noRate}
                onChange={(e) => changeDiscountValue(e.target.value === '' ? '' : parseFloat(e.target.value))} />
              {fieldError('discount', errors.discount)}
              {usdDiscount && !noRate && (hasUsdDiscount(draft) ? (
                <div className="dn-q-fxline">
                  <span>Editado a mano</span>
                  {Number(draft.discountValue) > 0 && <button type="button" className="dn-q-more" onClick={applySuggestedDiscount}>Usar sugerido (<span className="dn-nb">{formatMoney(suggestUsd(draft.discountValue, rate.text), 'USD')}</span>)</button>}
                </div>
              ) : Number(draft.discountValue) > 0 && <div className="dn-q-fxline"><span>Calculado desde <span className="dn-nb">{formatMxnCode(draft.discountValue)}</span></span></div>)}
            </div>
          </div>
          <div className="fieldrow">
            <div className="field">
              {!editingRec ? (
                <>
                  <label htmlFor="dn-q-validdays">Vigencia (días)</label>
                  <input id="dn-q-validdays" type="number" min="1" inputMode="numeric" value={draft.validDays} data-testid="valid-days" {...vf('validity')} className={errors.validity ? 'input-error' : ''}
                    onChange={(e) => { const v = e.target.value; setDraft((d) => ({ ...d, validDays: v === '' ? '' : Math.trunc(Number(v)) })) }} />
                  {validityRow && computeValidUntilMX(validityRow.created_at, draft.validDays) && (
                    <div className="muted" data-testid="validity-until">Vence el <strong>{formatYmdEs(computeValidUntilMX(validityRow.created_at, draft.validDays))}</strong> (hasta las 24:00, hora de Ciudad de México)</div>
                  )}
                </>
              ) : (
                <>
                  <label htmlFor={renewing ? 'dn-q-validdays' : undefined}>{renewing ? 'Nueva vigencia: días desde hoy' : 'Vigencia'}</label>
                  <div className="muted" data-testid="validity-previous" style={{ marginBottom: 6 }}>
                    {expiredEdit
                      ? <>Vigencia anterior: <strong>venció el {formatYmdEs(editingRec.valid_until)}</strong></>
                      : <>Vigencia actual: hasta el <strong>{formatYmdEs(computeValidUntilMX(editingRec.created_at, draft.validDays))}</strong>{renewing ? '' : ' (se conserva al guardar)'}</>}
                  </div>
                  {!renewing && renewalOf(editingRec) && (
                    <div className="muted" data-testid="validity-renewed" style={{ marginBottom: 6 }}>Ya se renovó antes. Si cambias el contenido sin renovar, la versión se identificará como «Cotización actualizada» y conservará esta fecha.</div>
                  )}
                  {!expiredEdit && (
                    <label className="dn-q-renewopt" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                      <input type="checkbox" data-testid="renew-from-today" checked={draft.renewFromToday === true} onChange={(e) => { const on = e.target.checked; setDraft((d) => ({ ...d, renewFromToday: on })) }} />
                      <span>Renovar la vigencia desde hoy</span>
                    </label>
                  )}
                  {renewing && (
                    <>
                      <input id="dn-q-validdays" type="number" min="1" inputMode="numeric" value={renewDays} data-testid="valid-days" {...vf('validity')} className={errors.validity ? 'input-error' : ''}
                        onChange={(e) => { const v = e.target.value; setDraft((d) => ({ ...d, renewDays: v })) }} />
                      <div className="dn-q-more-row" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '6px 0' }}>
                        {[15, 30, 60].map((n) => (
                          <button key={n} type="button" className="dn-q-more" data-testid={`validity-quick-${n}`} onClick={() => setDraft((d) => ({ ...d, renewDays: String(n) }))}>{n} días desde hoy</button>
                        ))}
                      </div>
                      <div className="muted" data-testid="validity-until" role="status">
                        {renewTarget
                          ? <>Nueva fecha de vencimiento: <strong>{formatYmdEs(renewTarget)}</strong> (hasta las 24:00, hora de Ciudad de México). Al guardar se publicará una <strong>nueva revisión</strong> con esa fecha.{extendsValidity(editingRec.valid_until, renewTarget) ? '' : ' No amplía la vigencia actual, así que no se anunciará como renovada.'}</>
                          : 'Escribe cuántos días (1 o más) para calcular la nueva fecha.'}
                      </div>
                    </>
                  )}
                </>
              )}
              {fieldError('validity', errors.validity, { role: 'alert', 'data-testid': 'validity-error' })}
            </div>
            {showInstallTime && (
              <div className="field">
                <label>Tiempo de instalación estimado (opcional)</label>
                <div className="dn-q-install">
                  <input
                    type="number" min="0" step="0.5" aria-label="Tiempo de instalación estimado"
                    value={draft.installTimeValue}
                    onChange={(e) => setDraft((d) => ({ ...d, installTimeValue: e.target.value === '' ? '' : parseFloat(e.target.value) }))}
                  />
                  <select
                    aria-label="Unidad del tiempo de instalación"
                    value={draft.installTimeUnit}
                    onChange={(e) => setDraft((d) => ({ ...d, installTimeUnit: e.target.value }))}
                  >
                    <option value="horas">Horas</option>
                    <option value="dias">Días</option>
                  </select>
                </div>
              </div>
            )}
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Notas para el cliente (opcional)</label>
            <textarea value={draft.notes} onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))} />
          </div>
        </section>

        {/* ---------- Totales ---------- */}
        <section className="dn-q-totals" aria-labelledby="dn-q-h-totales">
          <h3 id="dn-q-h-totales" className="dn-q-h-totales"><span className="dn-q-ico"><DonnieIcon name="cash" /></span>Totales</h3>
          <div className="ticket">
            <div className="ticket-head">
              {config.logo_url && <img src={config.logo_url} alt="" style={{ width: 30, height: 30, objectFit: 'contain', background: '#fff', borderRadius: 3, padding: 2 }} />}
              <div style={{ minWidth: 0 }}>
                <div className="co">{config.company_name}</div>
                <div className="meta">
                  FOLIO {displayFolio} · {renewing ? (renewTarget ? `VENCE ${formatYmdEs(renewTarget)}` : 'VIGENCIA —') : renewalOf(editingRec) ? `VENCE ${formatYmdEs(editingRec.valid_until)}` : `VIGENCIA ${effectiveValidDays === '' ? '—' : effectiveValidDays} DÍAS`}
                  {usd && <> · USD{rate.ok ? ` · 1 USD = ${formatRate(rate.value)} MXN` : ''}</>}
                  {showInstallTime && draft.installTimeValue !== '' && draft.installTimeValue != null && (
                    <> · INSTALACIÓN EST. {draft.installTimeValue} {draft.installTimeUnit === 'dias' ? 'DÍAS' : 'HORAS'}</>
                  )}
                </div>
              </div>
            </div>
            <div className="ticket-body">
              {draft.items.length ? draft.items.map((it, idx) => (
                <div className="ticket-line" key={idx}>
                  <span>{it.name || '—'} <span className="muted">×{it.qty || 0}</span></span>
                  <span>{usd ? (doc.items[idx].price === '' ? '—' : money(doc.items[idx].subtotal)) : fmt(lineAmount(it))}</span>
                </div>
              )) : <div className="ticket-line"><span className="muted">Sin productos aún</span><span></span></div>}
            </div>
            <div className="ticket-totals">
              <div className="trow"><span>Subtotal</span><span>{money(totals.subtotal)}</span></div>
              {totals.discount > 0 && !noRate && <div className="trow trow-discount"><span>Descuento</span><span>-{money(totals.discount)}</span></div>}
              {config.apply_iva && <div className="trow trow-iva"><span>IVA ({config.iva_rate}%)</span><span>{money(totals.iva)}</span></div>}
              <div className="trow total"><span>{usd ? 'Total (USD)' : 'Total'}</span><span className={money(totals.total).length > 12 ? 'is-long' : undefined}>{money(totals.total)}</span></div>
            </div>
          </div>
        </section>

        {/* ---------- Acción final (después de las condiciones y los totales) ---------- */}
        <section className="dn-card dn-q-final" aria-label="Guardar cotización">
          <p className="dn-q-final-note">
            <DonnieIcon name="receipt" />
            <span><b>Guardar cotización</b> {editingRec ? 'publica una nueva versión de esta cotización' : 'publica esta versión'} y genera su PDF, que se descarga al terminar. No es un borrador.</span>
          </p>
          {errorList.length > 0 && (
            <div className="fielderr dn-q-errfoot" data-testid="form-errors-final">
              {errorList.length === 1 ? 'Hay 1 dato por corregir, marcado en rojo.' : `Hay ${errorList.length} datos por corregir, marcados en rojo.`}{' '}
              <button type="button" className="dn-q-more" onClick={() => focusField(errorList[0].key)}>Ir al primero</button>
            </div>
          )}
          {saveFailure && (
            <div className="dn-q-savefail" role="alert" data-testid="save-failure" ref={saveFailRef}>
              <b>No se pudo guardar o publicar</b>
              <p>{saveFailure}</p>
              <small>No es un error de los campos: lo que capturaste sigue en el formulario.</small>
            </div>
          )}
          {companyMissing.length > 0 && (
            <div className="dn-q-gap is-block" role="alert" data-testid="company-block">
              <p><b>Todavía no puedes publicar.</b> En Ajustes → Empresa falta {sentenceList(companyMissing)}.</p>
              <a className="dn-h-btn" href="/configuracion?seccion=empresa" target="_blank" rel="noopener">Completar Empresa (otra pestaña)</a>
            </div>
          )}
          {gaps.length > 0 && (
            <div className="dn-q-gap" role="status" data-testid="quote-gaps">
              <p><b>Falta información recomendada: {sentenceList(gaps)}.</b> Puedes publicar, pero el PDF y el enlace de la cotización se generarán sin esa información.</p>
              <a className="dn-h-btn" href="/configuracion?seccion=cotizaciones" target="_blank" rel="noopener">Agregar en Ajustes (otra pestaña)</a>
            </div>
          )}
          {usdOff && <div className="fielderr" data-testid="usd-off-save">{USD_DISABLED_MESSAGE} No se puede guardar esta cotización en USD.</div>}
          <div className="actionsbar">
            <button type="button" className="dn-h-btn dn-h-primary dn-q-save" disabled={saving || clientLoading || reviewing || usdOff} onClick={handleSubmit}>
              {saving ? 'Guardando…' : clientLoading ? 'Cargando cliente…' : reviewing ? 'Preparando revisión…' : 'Guardar cotización'}
            </button>
            <GuardedLink href="/cotizador" className="dn-h-btn">Cancelar</GuardedLink>
          </div>
        </section>
      </div>

      {/* ---------- N3-K1: el IVA de Ajustes cambia el total de la cotización que se edita ---------- */}
      <DonnieModal
        open={!!ivaWarning} id="dn-iva-change" icon="alert" tone="warn" onCancel={() => setIvaWarning(null)}
        title="El total cambia por el IVA de Ajustes"
        actions={<>
          <button type="button" className="dn-h-btn dn-h-primary" data-testid="iva-confirm" onClick={confirmIvaChange}>Publicar con el IVA actual</button>
          <button type="button" className="dn-h-btn" data-testid="iva-back" data-autofocus onClick={() => setIvaWarning(null)}>Volver al formulario</button>
        </>}
      >
        {ivaWarning && (
          <div data-testid="iva-change">
            <p>Esta cotización se publicó con {ivaLabel(ivaWarning.change.prevApply, ivaWarning.change.prevRate)} y Ajustes tiene ahora {ivaLabel(ivaWarning.change.nextApply, ivaWarning.change.nextRate)}. Al guardar se aplica el de ahora.</p>
            <p>Con los conceptos de este formulario, el total sería <strong data-testid="iva-prev-total">{formatMoney(ivaWarning.change.totalWithPrev, ivaWarning.currency)}</strong> con el IVA anterior y se publicará por <strong data-testid="iva-next-total">{formatMoney(ivaWarning.change.totalWithNext, ivaWarning.currency)}</strong>.</p>
            <p>El total publicado hoy es {formatMoney(editingRec.total, currencyOf(editingRec))}. Para cambiar el IVA, ve a Ajustes; no se ha publicado nada.</p>
          </div>
        )}
      </DonnieModal>

      {/* ---------- N3-C.3: revisión de textos antes de publicar en USD ---------- */}
      <DonnieModal
        open={!!textReview} id="dn-usd-texts" icon="receipt" tone="warn" onCancel={() => setTextReview(null)}
        title="Revisa los textos antes de publicar en USD"
        actions={<>
          <button type="button" className="dn-h-btn dn-h-primary" data-testid="usd-confirm" onClick={confirmTextReview}>Sí, publicar con estos textos</button>
          <button type="button" className="dn-h-btn" data-testid="usd-back" data-autofocus onClick={() => setTextReview(null)}>Volver al formulario</button>
        </>}
      >
        {reviewTexts && (
          <>
            <p>El documento llevará exactamente estos textos. Se toman de Ajustes según el tipo de cotización, no según la moneda.</p>
            {pesoMentions.length > 0 && (
              <p className="dn-modal-err" role="alert" data-testid="usd-peso-warning">Posible contradicción: la cotización está en dólares y estos textos mencionan pesos o usan «$» sin moneda ({pesoMentions.map((m) => `«${m}»`).join(', ')}). No se cambian ni se convierten solos.</p>
            )}
            <h4 className="dn-usd-h">Datos de pago <small>(en el PDF)</small></h4>
            <div className="dn-usd-text" data-testid="usd-bank" tabIndex={0}>{reviewTexts.bank_info || <i>Sin texto: este apartado saldrá vacío.</i>}</div>
            <h4 className="dn-usd-h">Términos y condiciones <small>(en el PDF y en la página pública)</small></h4>
            <div className="dn-usd-text" data-testid="usd-terms" tabIndex={0}>{reviewTexts.terms || <i>Sin texto: este apartado saldrá vacío.</i>}</div>
            <p>Para corregirlos, <Link href="/configuracion" target="_blank" rel="noopener" data-testid="usd-ajustes">abre Ajustes en otra pestaña</Link>, guarda, regresa aquí y pulsa otra vez «Guardar cotización»: tu formulario no se pierde. Lo que cambies en Ajustes vale para todas las cotizaciones nuevas, también las de pesos.</p>
          </>
        )}
      </DonnieModal>

      {/* ---------- Modal de salida (N3-C.2) ---------- */}
      <DonnieModal
        open={!!leave} id="dn-leave" icon="alert" tone="warn" busy={leave?.phase === 'saving'} onCancel={stayEditing}
        title="Tienes una cotización en proceso"
        actions={leave && (
          <>
            {leave.phase === 'ask' && <button type="button" className="dn-h-btn dn-h-primary" data-autofocus data-testid="leave-save" onClick={saveDraftAndLeave}>Guardar borrador y salir</button>}
            {leave.phase === 'saving' && <button type="button" className="dn-h-btn dn-h-primary" disabled data-testid="leave-saving">Guardando borrador…</button>}
            {leave.phase === 'error' && leave.retryable && <button type="button" className="dn-h-btn dn-h-primary" data-autofocus data-testid="leave-retry" onClick={saveDraftAndLeave}>Reintentar</button>}
            {leave.phase === 'conflict' && <button type="button" className="dn-h-btn dn-h-primary" data-autofocus data-testid="leave-replace" onClick={() => { saver.adoptVersion(leave.current); saveDraftAndLeave() }}>Reemplazar con esta versión</button>}
            {leave.phase === 'gone' && <button type="button" className="dn-h-btn dn-h-primary" data-autofocus data-testid="leave-recreate" onClick={() => { saver.recreate(); saveDraftAndLeave() }}>Guardar como nuevo borrador</button>}
            <button type="button" className="dn-h-btn" data-testid="leave-stay" data-autofocus={leave.phase === 'published' || leave.phase === 'exists' || (leave.phase === 'error' && !leave.retryable) ? true : undefined} disabled={leave.phase === 'saving'} onClick={stayEditing}>Continuar editando</button>
            <button type="button" className="dn-h-btn dn-h-plain" data-testid="leave-discard" disabled={leave.phase === 'saving'} onClick={leaveNow}>Descartar y salir</button>
          </>
        )}
      >
        {leave && (leave.phase === 'ask' || leave.phase === 'saving' || leave.phase === 'error') && <p>¿Deseas guardar un borrador antes de salir? Podrás retomar esta cotización más tarde desde tu lista de borradores</p>}
        {leave && leave.phase === 'error' && <p className="dn-modal-err" role="alert" data-testid="leave-error">{leave.message} Tus cambios siguen en el formulario.</p>}
        {leave && leave.phase === 'conflict' && <p role="alert" data-testid="leave-conflict">Este borrador se modificó en otra pestaña o dispositivo después de que lo abriste. Si lo reemplazas con esta versión, se perderán esos cambios.</p>}
        {leave && leave.phase === 'gone' && <p role="alert">Este borrador ya no existe (se eliminó desde otra pestaña). Puedes guardarlo de nuevo como un borrador nuevo.</p>}
        {leave && leave.phase === 'published' && <p role="alert">Este borrador ya se publicó como cotización y no se puede guardar de nuevo.</p>}
        {leave && leave.phase === 'exists' && <p role="alert">Ya tienes un borrador abierto de esta cotización. Ábrelo desde Borradores para continuar con él.</p>}
      </DonnieModal>
    </div>
  )
}

// ============================================================================
// Punto de entrada: decide, una sola vez por carga, cuál de los dos
// formularios de arriba renderizar.
// ============================================================================
// N3-C.2 — reanudación de un borrador (?borrador=<id>). Antes de abrir el formulario se decide si ese borrador se puede continuar:
//  - ya publicado (estado del servidor, lápida de este navegador, o su cotización vinculada ya tiene revisión publicada) → NO se abre el formulario: reanudarlo podría crear otra cotización;
//  - inexistente / formato desconocido / cotización de origen ausente o ya no editable → aviso con opciones, sin formulario;
//  - cotización vinculada SIN publicar (se creó pero no se publicó) → el formulario reutiliza esa fila: publicar de nuevo no crea otra.
async function resolveResume(id) {
  const api = createDraftApi()
  const g = await api.getDraft(id)
  if (!g.ok) return g.code === 'not_found' ? { kind: 'notfound' } : { kind: 'error', message: g.message || 'No se pudo cargar el borrador.' }
  const d = g.draft
  // Su cotización (de origen o reservada) fue eliminada: no se abre el formulario, así no se intenta publicar sobre ella.
  const { data: blocked } = await supabase.rpc('quote_draft_blocked', { p_ids: [d.id] })
  if (Array.isArray(blocked) && blocked.length) return { kind: 'source_deleted', draft: d, folio: blocked[0].folio }
  const form = readPayload(d.payload)
  const folioOf = async (quoteId) => { if (!quoteId) return null; const { data } = await supabase.from('quotes').select('folio').eq('id', quoteId).single(); return data ? data.folio : null }
  const localTomb = wasPublishedHere(d.id)
  let readError = null
  const quoteRow = async (qid) => { if (!qid) return undefined; const { data, error } = await supabase.from('quotes').select('*').eq('id', qid).maybeSingle(); if (error) readError = error; return data || null }
  let sourceRow, linkedRow
  if (form && d.status !== 'published' && !localTomb) {
    if (d.source_quote_id) sourceRow = await quoteRow(d.source_quote_id)
    else if (d.linked_quote_id) linkedRow = await quoteRow(d.linked_quote_id)
  }
  // Si no se pudo LEER la cotización reservada/vinculada no se decide a ciegas (podría ya existir publicada): se pide reintentar.
  if (readError) return { kind: 'error', message: 'No se pudo comprobar la cotización de este borrador. Intenta de nuevo.' }
  const dec = decideResume({ draft: d, localTomb, form, sourceRow, sourceEditable: sourceRow ? canEditQuote(sourceRow) : true, linkedRow })
  if (dec.kind === 'published') return { kind: 'published', draft: d, folio: await folioOf(dec.quoteId), orphan: !!dec.orphan }
  if (dec.kind === 'invalid') return { kind: 'invalid', draft: d }
  if (dec.kind === 'source_missing') return { kind: 'source_missing', draft: d }
  if (dec.kind === 'source_locked') return { kind: 'source_locked', draft: d, rec: sourceRow }
  return { kind: 'ok', draft: d, form, source: sourceRow || null, linked: dec.linked, baseChanged: dec.baseChanged, reservedId: (!d.source_quote_id && d.linked_quote_id) || null }
}

// Folio de la vista previa: si no se puede calcular, se muestra «…» (el definitivo se pide al guardar).
const previewNextFolio = () => nextFolio('cotizacion').catch(() => '')

const RESUME_TEXT = {
  notfound: ['Este borrador ya no existe', 'Se eliminó o nunca fue tuyo. Revisa tu lista de borradores.'],
  invalid: ['Este borrador no se puede abrir', 'Se guardó con un formato que esta versión no reconoce. Puedes eliminarlo.'],
  source_missing: ['La cotización original ya no existe', 'Este borrador era una edición de una cotización que se eliminó. Puedes eliminar el borrador.'],
  source_locked: ['La cotización original ya no se puede editar', 'Fue contratada o cancelada después de guardar este borrador. Puedes eliminar el borrador.'],
}

function ResumeNotice({ resume, onRetry }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // El id se calcula aquí, de forma segura: sin borrador (p. ej. «no existe») resume.draft es undefined, y el compilador de React lee las rutas de propiedades de un cierre al renderizar.
  const draftId = resume.draft ? resume.draft.id : null
  async function remove() {
    if (!draftId) return
    setBusy(true); setErr('')
    const r = await createDraftApi().deleteDraft(draftId)
    if (r.ok) { forgetPublished(draftId); router.push('/cotizador/borradores'); return }
    setBusy(false); setErr(r.message || 'No se pudo eliminar.')
  }
  if (resume.kind === 'error') {
    return (
      <div className="dn-qpage" data-testid="resume-error">
        <h2 className="pagetitle">No se pudo abrir el borrador</h2>
        <div className="pagesub">{resume.message}</div>
        <button type="button" className="dn-h-btn dn-h-primary" onClick={onRetry}>Reintentar</button>{' '}
        <Link href="/cotizador/borradores" className="dn-h-btn">Volver a Borradores</Link>
      </div>
    )
  }
  const published = resume.kind === 'published'
  const [title, text] = published
    ? ['Este borrador ya se publicó', `${resume.folio ? `Se publicó como ${resume.folio}. ` : ''}Para no crear otra cotización por accidente, ya no se puede reanudar. Puedes eliminar el borrador.`]
    : resume.kind === 'source_deleted'
      ? ['La cotización de este borrador se eliminó', `${resume.folio} fue eliminada, así que el borrador ya no puede publicarse. Se conserva hasta que tú lo elimines.`]
      : RESUME_TEXT[resume.kind]
  return (
    <div className="dn-qpage" data-testid={`resume-${resume.kind}`}>
      <h2 className="pagetitle">{title}</h2>
      <div className="pagesub">{text}</div>
      {err && <div className="fielderr" role="alert">{err}</div>}
      <div className="dn-q-resume-actions">
        {resume.kind !== 'notfound' && <button type="button" className="dn-h-btn dn-h-danger" disabled={busy} onClick={remove}>{busy ? 'Eliminando…' : 'Eliminar borrador'}</button>}
        <Link href="/cotizador/borradores" className="dn-h-btn">Volver a Borradores</Link>
        {published && <Link href="/historial" className="dn-h-btn">Ver Mis cotizaciones</Link>}
      </div>
    </div>
  )
}

function CotizarInner() {
  const router = useRouter()
  const params = useSearchParams()
  const editId = params.get('edit')
  const borradorId = params.get('borrador')
  const clientIdParam = params.get('client')
  const tipoParam = parseQuoteTypeParam(params.get('tipo')) // N3-A: solo valores existentes; se ignora en ediciones

  const [config, setConfig] = useState(null)
  const [editingRec, setEditingRec] = useState(null)
  const [resume, setResume] = useState(null)
  const [deletedFolio, setDeletedFolio] = useState(null)
  const [ready, setReady] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      const { data: cfg } = await supabase.from('app_config').select('*').eq('id', 1).single()
      if (!active) return
      setConfig(cfg)
      if (borradorId) {
        const r = await resolveResume(borradorId)
        if (active) setResume(r)
      } else if (editId) {
        const { data: rec } = await supabase.from('quotes').select('*').eq('id', editId).single()
        // Sin fila: puede que se haya eliminado. Se explica en lugar de abrir un formulario en blanco.
        const { data: gone } = rec ? { data: null } : await supabase.rpc('quote_deleted_info', { p_ids: [editId] })
        if (active) { setEditingRec(rec || null); setDeletedFolio(Array.isArray(gone) && gone.length ? gone[0].folio : null) }
      }
      if (active) setReady(true)
    }
    load()
    return () => { active = false }
  }, [editId, borradorId, attempt])

  if (!ready || !config) return <div>Cargando…</div>

  if (borradorId) {
    if (!resume) return <div>Cargando…</div>
    if (resume.kind !== 'ok') return <ResumeNotice resume={resume} onRetry={() => { setReady(false); setResume(null); setAttempt((n) => n + 1) }} />
    const d = resume.draft
    return (
      <NewQuoteForm
        key={'borrador-' + d.id} editingRec={resume.source} linkedRow={resume.linked} reservedQuoteId={resume.reservedId} config={config} clientIdParam={null} router={router}
        initialType={resume.form.draft.quoteType || ''}
        draftRec={{ id: d.id, version: d.version, base_content_revision: d.base_content_revision, baseChanged: resume.baseChanged, updated_at: d.updated_at, form: resume.form }}
      />
    )
  }

  // N2 (menú Donnie): «Cotizador» / «Nueva cotización» desde una edición cambia la URL a /cotizar sin desmontar esta pantalla; sin esto el estado `editingRec`
  // quedaba pegado y el formulario seguía mostrando (y guardando sobre) la cotización editada. Sin ?edit= no hay cotización en edición, y el formulario
  // se monta de nuevo (key) para empezar limpio.
  const rec = editId ? editingRec : null

  if (editId && deletedFolio && !rec) {
    return (
      <div data-testid="edit-deleted">
        <h2 className="pagetitle">Cotización eliminada</h2>
        <div className="pagesub"><strong>{deletedFolio}</strong> fue eliminada y ya no puede abrirse ni editarse.</div>
        <Link href="/historial" className="dn-h-btn">Ver Mis cotizaciones</Link>
      </div>
    )
  }

  // Fase 6.6B — después de contratar, la cotización (y su recibo) quedan
  // congelados; cancelar una contratación tampoco la vuelve editable. La
  // única cotización editable es la que sigue en lifecycle_status='cotizacion'.
  // Si editId apunta a una que ya no lo está, no se renderiza ningún
  // formulario — antes esto se resolvía con LegacyContractedEditForm
  // (retirado, ver arriba), que sí permitía escribir directamente sobre una
  // contratada y su recibo.
  if (rec && !canEditQuote(rec)) {
    return (
      <div>
        <h2 className="pagetitle">Cotización no editable</h2>
        <div className="pagesub">
          <strong>{rec.folio}</strong> ya no se puede editar: está {rec.lifecycle_status === 'cancelado' ? 'cancelada' : 'contratada'}.
          {rec.lifecycle_status === 'contratado' && ' Para revertir la contratación, usa "Cancelar contratación" desde Historial.'}
        </div>
        <button className="btn ghost" onClick={() => router.push('/historial')}>Volver a Historial</button>
      </div>
    )
  }
  return <NewQuoteForm key={editId || 'nueva'} editingRec={rec} config={config} clientIdParam={clientIdParam} initialType={rec ? '' : tipoParam} router={router} />
}

export default function CotizarPage() {
  return (
    <Suspense fallback={<div>Cargando…</div>}>
      <CotizarInner />
    </Suspense>
  )
}
