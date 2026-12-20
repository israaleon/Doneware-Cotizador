// app/clientes/[id]/page.js — ficha de cliente con el estilo Donnie.
// Organización: encabezado (identidad, estado y acciones) · «Datos del cliente» (con edición) · pestañas Cotizaciones / Direcciones / Contactos / Eliminadas.
// Las funciones de siempre se conservan: editar datos y tags, favorito, desactivar/eliminar/reactivar, direcciones y contactos (todo por las RPC de lib/clientDetails.js),
// «Nueva cotización» con el cliente elegido, PDF de cada cotización con las mismas protecciones y el histórico informativo de eliminadas (sin acciones comerciales).
'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { formatMoney, currencyOf } from '@/lib/currency'
import { triggerPdfDownload, resolveQuoteDownload } from '@/lib/pdf'
import { defaultRpc, guardedDownload } from '@/lib/linkManagement'
import { isExpiredOffer, EXPIRED_PDF_BLOCK_MESSAGE } from '@/lib/quoteValidity'
import { SERVICE_STATUS_LABEL, SERVICE_STATUS_BADGE } from '@/lib/serviceStatus'
import { COMMERCIAL, commercialStateOf } from '@/lib/historialView'
import { QUOTE_TYPE_CARDS } from '@/lib/quoteTypes'
import {
  kindLabel, hasQuoteHistory, deactivateClient, reactivateClient, deleteClientPhysically,
  getFavoriteClientIds, setClientFavorite,
  createAddress, updateAddress, setPrimaryAddress, deleteAddress,
  createContact, updateContact, setPrimaryContact, deleteContact,
} from '@/lib/clientDetails'
import { initials, orNull } from '@/lib/clientsView'
import { loadClientDetail, logClientsFailures, CLIENT_LOAD_ERROR_MESSAGE, CLIENT_NOT_FOUND_MESSAGE, CLIENT_REFRESH_ERROR_MESSAGE } from '@/lib/clientsLoad'
import DeletedQuoteHistory from '@/components/DeletedQuoteHistory'
import ActionMenu from '@/components/ActionMenu'
import DonnieIcon from '@/components/DonnieIcon'
import FiscalFields from '@/components/FiscalFields'
import { effectiveKind, fiscalFormFrom, fiscalColumnsForSave, validateFiscal, parseRegimen, regimenLabel, regimenOptions } from '@/lib/fiscalData'

const BLANK_ADDRESS = { label: '', address: '', isPrimary: false }
const BLANK_CONTACT = { name: '', role: '', phone: '', email: '', isPrimary: false }
const TYPE_LABEL = Object.fromEntries(QUOTE_TYPE_CARDS.map((t) => [t.value, t.label]))
const TYPE_ICON = Object.fromEntries(QUOTE_TYPE_CARDS.map((t) => [t.value, t.icon]))
const fmtDate = (iso) => new Date(iso).toLocaleDateString('es-MX')
const formFrom = (c) => ({
  name: c.name || '', ...fiscalFormFrom(c),
  nombre_comercial: c.nombre_comercial || '',
  cp_fiscal: c.cp_fiscal || '',
  notes: c.notes || '',
})
// Régimen guardado → texto con su descripción oficial (clave reconocida) o el valor tal como está (histórico).
const regimenText = (stored) => {
  const p = parseRegimen(stored)
  if (!p.known) return p.text
  const o = ['persona', 'empresa'].flatMap((k) => regimenOptions(k)).find((r) => r.clave === p.clave)
  return o ? regimenLabel(o) : p.text
}

// Un componente por cliente (key = id): al pasar de una ficha a otra se vuelve a «Cargando…» en vez de mostrar un instante los datos del anterior.
export default function ClienteDetallePage() {
  const { id } = useParams()
  return <ClienteDetalle key={id} id={id} />
}

function ClienteDetalle({ id }) {
  const router = useRouter()
  const [userId, setUserId] = useState(null)
  const [isFavorite, setIsFavorite] = useState(false)
  const [loadState, setLoadState] = useState('loading') // loading | ready | notfound | error
  const [refreshFailed, setRefreshFailed] = useState(false) // se pudo mostrar la ficha pero no actualizarla
  const [busy, setBusy] = useState(false)
  const [client, setClient] = useState(null)
  const [config, setConfig] = useState(null)
  const [quotes, setQuotes] = useState([]) // solo las de tipo 'cotizacion' de este cliente
  const [receiptsByFolio, setReceiptsByFolio] = useState({})
  const [servicesByQuote, setServicesByQuote] = useState({})
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(null)
  const [submitted, setSubmitted] = useState(false) // se intentó guardar: los errores del RFC se muestran aunque no se haya salido del campo
  const [tagsDraft, setTagsDraft] = useState('')
  const [tab, setTab] = useState('cotizaciones')
  const [showMore, setShowMore] = useState(false) // en pantallas angostas, el resto de los datos (fiscales, notas, tags) se muestra bajo demanda
  const [deletedCount, setDeletedCount] = useState(null) // null = aún no se sabe (cargando o con error)
  const [addresses, setAddresses] = useState([])
  const [contacts, setContacts] = useState([])
  const [newAddress, setNewAddress] = useState(BLANK_ADDRESS)
  const [newContact, setNewContact] = useState(BLANK_CONTACT)
  const [notice, setNotice] = useState(null)
  const seqRef = useRef(0)
  const editingRef = useRef(false)
  const shownRef = useRef(false)

  // Todo-o-nada (lib/clientsLoad.js). `silent`: recarga tras una acción; si falla se conserva lo que ya se muestra y se avisa. Solo la solicitud más reciente escribe el estado.
  function applyResult(r, silent) {
    if (!r.ok) {
      logClientsFailures(r.failures)
      if (silent && shownRef.current) { setRefreshFailed(true); return }
      setLoadState(r.notFound ? 'notfound' : 'error')
      return
    }
    setRefreshFailed(false)
    setClient(r.client)
    setConfig(r.config)
    if (!editingRef.current) setForm(formFrom(r.client))
    setTagsDraft((r.client.tags || []).join(', '))
    setAddresses(r.addresses)
    setContacts(r.contacts)
    setQuotes(r.quotes)
    setReceiptsByFolio(r.receiptsByFolio)
    setServicesByQuote(r.servicesByQuote)
    shownRef.current = true
    setLoadState('ready')
  }
  async function load({ silent = false } = {}) {
    const seq = ++seqRef.current
    setBusy(true)
    if (!silent) setLoadState('loading')
    const r = await loadClientDetail(supabase, id)
    if (seq !== seqRef.current) return
    setBusy(false)
    applyResult(r, silent)
  }
  useEffect(() => {
    const seq = ++seqRef.current
    loadClientDetail(supabase, id).then((r) => { if (seq === seqRef.current) applyResult(r, false) })
  }, [id])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user?.id || null
      setUserId(uid)
      if (uid) getFavoriteClientIds(uid).then((ids) => setIsFavorite(ids.has(id)))
    })
  }, [id])

  if (loadState === 'loading') {
    return (
      <div className="dn-home dn-hist dn-cd" aria-busy="true">
        <Link href="/clientes" className="dn-h-btn dn-h-sm dn-h-backc"><DonnieIcon name="left" />Clientes</Link>
        <div className="dn-c-skel" role="status" data-testid="cliente-loading">
          <span className="dn-sr">Cargando la ficha del cliente…</span>
          <div className="dn-c-skel-row dn-c-skel-tall" aria-hidden="true" />
          <div className="dn-c-skel-row" aria-hidden="true" />
          <div className="dn-c-skel-row" aria-hidden="true" />
        </div>
      </div>
    )
  }
  if (loadState === 'notfound' || loadState === 'error') {
    return (
      <div className="dn-home dn-hist dn-cd">
        <Link href="/clientes" className="dn-h-btn dn-h-sm dn-h-backc"><DonnieIcon name="left" />Clientes</Link>
        <div className="dn-h-empty" data-testid={loadState === 'notfound' ? 'cliente-notfound' : 'cliente-error'}>
          <b role="alert">{loadState === 'notfound' ? CLIENT_NOT_FOUND_MESSAGE : CLIENT_LOAD_ERROR_MESSAGE}</b>
          {loadState === 'error'
            ? <button type="button" className="dn-h-btn dn-h-primary" disabled={busy} onClick={() => load()}>{busy ? 'Reintentando…' : 'Reintentar'}</button>
            : <Link href="/clientes" className="dn-h-btn dn-h-primary">Ir a Clientes</Link>}
        </div>
      </div>
    )
  }

  function startEditing() { editingRef.current = true; setForm(formFrom(client)); setSubmitted(false); setEditing(true) }
  function stopEditing() { editingRef.current = false; setEditing(false); setSubmitted(false) }

  async function toggleFavorite() {
    if (!userId) return
    const next = !isFavorite
    setIsFavorite(next)
    await setClientFavorite(userId, id, next)
  }

  async function saveClient() {
    setSubmitted(true)
    // Se valida con los mismos criterios que ve la persona junto a cada campo; un dato histórico sin tocar no bloquea el guardado.
    if (Object.keys(validateFiscal(form, fiscalFormFrom(client))).length) { setNotice({ tone: 'warn', text: 'Revisa los datos fiscales marcados antes de guardar. No se hizo ningún cambio.' }); return }
    const { error } = await supabase.from('clients').update({
      name: form.name,
      ...fiscalColumnsForSave(form, client),
      nombre_comercial: form.nombre_comercial || null,
      cp_fiscal: form.cp_fiscal || null,
      notes: form.notes || null,
      updated_at: new Date().toISOString(),
    }).eq('id', id)
    if (error) { setNotice({ tone: 'warn', text: 'No se pudieron guardar los datos del cliente. No se hizo ningún cambio; tus datos siguen en el formulario.' }); return }
    setNotice(null)
    stopEditing()
    load({ silent: true })
  }

  async function saveTags() {
    const tags = tagsDraft.split(',').map((t) => t.trim()).filter(Boolean)
    const { error } = await supabase.from('clients').update({ tags, updated_at: new Date().toISOString() }).eq('id', id)
    if (error) setNotice({ tone: 'warn', text: 'No se pudieron guardar las etiquetas. No se hizo ningún cambio.' })
    load({ silent: true })
  }

  async function handleRemove() {
    setNotice(null)
    const withHistory = await hasQuoteHistory(id)
    if (withHistory) {
      const ok = window.confirm(
        `${client.name || 'Este cliente'} tiene cotizaciones registradas, así que no se puede eliminar.\n\n¿Deseas desactivarlo en su lugar? Podrás reactivarlo cuando quieras y su historial no se ve afectado.`
      )
      if (!ok) return
      const { error } = await deactivateClient(id)
      if (error) setNotice({ tone: 'warn', text: 'No se pudo desactivar al cliente. No se hizo ningún cambio.' })
      load({ silent: true })
    } else {
      const ok = window.confirm(`¿Seguro que deseas eliminar a ${client.name || 'este cliente'}?\n\nNo tiene cotizaciones registradas, así que se borrará permanentemente y no podrás recuperarlo.`)
      if (!ok) return
      const { error } = await deleteClientPhysically(id)
      if (error) { setNotice({ tone: 'warn', text: 'No se pudo eliminar al cliente. No se hizo ningún cambio.' }); return }
      router.push('/clientes')
    }
  }
  async function handleReactivate() {
    setNotice(null)
    const { error } = await reactivateClient(id)
    if (error) setNotice({ tone: 'warn', text: 'No se pudo reactivar al cliente. No se hizo ningún cambio.' })
    load({ silent: true })
  }

  // ---------- Direcciones ----------
  function updateAddressField(addrId, field, value) {
    setAddresses((prev) => prev.map((a) => (a.id === addrId ? { ...a, [field]: value } : a)))
  }
  async function saveAddressRow(a) {
    const { error } = await updateAddress(a.id, { address: a.address, label: a.label })
    if (error) { alert('No se pudo guardar la dirección: ' + error.message); load({ silent: true }); return }
    if (a.is_primary) load({ silent: true })
  }
  async function makePrimaryAddress(a) {
    const { error } = await setPrimaryAddress(id, a.id)
    if (error) { alert('No se pudo marcar como principal: ' + error.message); return }
    await load({ silent: true })
  }
  async function removeAddress(a) {
    const ok = window.confirm('¿Eliminar esta dirección?' + (a.is_primary ? '\n\nEs la dirección principal: al eliminarla, el cliente se queda sin dirección principal hasta que elijas otra.' : ''))
    if (!ok) return
    const { error } = await deleteAddress(a.id)
    if (error) { alert('No se pudo eliminar: ' + error.message); return }
    await load({ silent: true })
  }
  async function addAddress() {
    if (!newAddress.address.trim()) { alert('Escribe la dirección.'); return }
    const { error } = await createAddress(id, newAddress)
    if (error) { alert('No se pudo agregar: ' + error.message); return }
    setNewAddress(BLANK_ADDRESS)
    await load({ silent: true })
  }

  // ---------- Contactos ----------
  function updateContactField(contactId, field, value) {
    setContacts((prev) => prev.map((c) => (c.id === contactId ? { ...c, [field]: value } : c)))
  }
  async function saveContactRow(c) {
    const { error } = await updateContact(c.id, { name: c.name, role: c.role, phone: c.phone, email: c.email })
    if (error) { alert('No se pudo guardar el contacto: ' + error.message); load({ silent: true }); return }
    if (c.is_primary) load({ silent: true })
  }
  async function makePrimaryContact(c) {
    const { error } = await setPrimaryContact(id, c.id)
    if (error) { alert('No se pudo marcar como principal: ' + error.message); return }
    await load({ silent: true })
  }
  async function removeContact(c) {
    const ok = window.confirm('¿Eliminar este contacto?' + (c.is_primary ? '\n\nEs el contacto principal: al eliminarlo, el cliente se queda sin contacto principal (teléfono/correo) hasta que elijas otro.' : ''))
    if (!ok) return
    const { error } = await deleteContact(c.id)
    if (error) { alert('No se pudo eliminar: ' + error.message); return }
    await load({ silent: true })
  }
  async function addContact() {
    if (!newContact.name.trim()) { alert('Escribe el nombre del contacto.'); return }
    const { error } = await createContact(id, newContact)
    if (error) { alert('No se pudo agregar: ' + error.message); return }
    setNewContact(BLANK_CONTACT)
    await load({ silent: true })
  }

  // Fase 6.5 — mismas reglas de descarga que Historial (lib/pdf.js centraliza la decisión persistido-vs-regenerado para que un mismo PDF
  // nunca se comporte distinto según desde qué pantalla se descargue).
  // P-TOKEN: igual que en Historial, antes de descargar se consulta (solo lectura, AHORA) el vínculo de la versión exacta y, si su enlace está
  // revocado, reemplazado, desconocido o no se pudo consultar, se explica y se pide confirmación (reglas y textos en lib/linkManagement.js).
  async function downloadPdf(listed) {
    if (!config) { alert('No se pudo cargar la configuración de la empresa, así que no se descargó nada. Actualiza la ficha e inténtalo de nuevo.'); return }
    // Se lee la fila vigente antes de descargar: la lista puede ser anterior a una renovación u otra publicación.
    const { data: rec, error } = await supabase.from('quotes').select('*').eq('id', listed.id).maybeSingle()
    if (error || !rec) { alert(`No se pudo confirmar cuál es la versión vigente de ${listed.folio}; no se descargó nada. Intenta de nuevo.`); return }
    const gd = await guardedDownload({
      rec, rpc: defaultRpc, confirm: (m) => window.confirm(m),
      download: async (r) => {
        const result = await resolveQuoteDownload(r, config)
        if (!result.ok) { alert(result.message); return result }
        triggerPdfDownload(result.blob, result.filename)
        return result
      },
    })
    if (gd && gd.status === 'blocked_expired') alert(EXPIRED_PDF_BLOCK_MESSAGE)
  }

  const phone = orNull(client.phone), email = orNull(client.email), address = orNull(client.address)
  const hasFiscal = !!(client.razon_social || client.nombre_comercial || client.rfc || client.regimen_fiscal)
  const tags = client.tags || []
  const TABS = [
    { key: 'cotizaciones', label: 'Cotizaciones', count: quotes.length },
    { key: 'direcciones', label: 'Direcciones', count: addresses.length },
    { key: 'contactos', label: 'Contactos', count: contacts.length },
    { key: 'eliminadas', label: 'Eliminadas', count: deletedCount },
  ]
  function onTabKey(e) {
    const i = TABS.findIndex((t) => t.key === tab)
    let n = -1
    if (e.key === 'ArrowRight') n = (i + 1) % TABS.length
    else if (e.key === 'ArrowLeft') n = (i - 1 + TABS.length) % TABS.length
    else if (e.key === 'Home') n = 0
    else if (e.key === 'End') n = TABS.length - 1
    if (n < 0) return
    e.preventDefault()
    setTab(TABS[n].key)
    const el = document.getElementById(`cd-tab-${TABS[n].key}`)
    if (el) el.focus()
  }
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }))
  const menuItems = client.active ? [{ key: 'remove', label: 'Eliminar o desactivar', danger: true, onSelect: handleRemove }] : []

  return (
    <div className="dn-home dn-hist dn-cd">
      <Link href="/clientes" className="dn-h-btn dn-h-sm dn-h-backc" data-testid="cliente-back"><DonnieIcon name="left" />Clientes</Link>

      <header className={`dn-card dn-cd-head${client.active ? '' : ' dn-c-off'}`} data-testid="cliente-head">
        <div className="dn-cd-id">
          <span className="dn-c-av dn-c-av-lg" aria-hidden="true">{initials(client.name)}</span>
          <div className="dn-cd-title">
            <div className="dn-cd-line">
              <h1 tabIndex={-1} className="dn-cd-name" data-testid="cliente-name">{client.name || 'Sin nombre'}</h1>
              <button
                type="button" className={`dn-q-star${isFavorite ? ' is-fav' : ''}`} aria-pressed={isFavorite}
                aria-label={isFavorite ? 'Quitar de favoritos' : 'Marcar como favorito'}
                title={isFavorite ? 'Quitar de favoritos' : 'Marcar como favorito'} onClick={toggleFavorite} disabled={!userId}
              ><DonnieIcon name="star" /></button>
            </div>
            <div className="dn-cd-chips">
              <span className="dn-h-chip dn-t-neutral">{kindLabel(effectiveKind(client))}</span>
              <span className={`dn-h-chip dn-t-${client.active ? 'rec' : 'neutral'}`} data-state={client.active ? 'active' : 'inactive'}>{client.active ? 'Activo' : 'Inactivo'}</span>
              <span className="dn-cd-since">Cliente desde {fmtDate(client.created_at)}</span>
            </div>
          </div>
        </div>
        <div className="dn-cd-acts">
          <button type="button" className="dn-h-btn dn-h-accent" data-action="quote" onClick={() => router.push(`/cotizar?client=${id}`)}><DonnieIcon name="plus" />Nueva cotización</button>
          {client.active
            ? <ActionMenu label="Más acciones del cliente" title={client.name ? client.name.slice(0, 28) : 'Cliente'} items={menuItems} />
            : <button type="button" className="dn-h-btn" data-action="reactivate" onClick={handleReactivate}>Reactivar</button>}
        </div>
      </header>

      {refreshFailed && (
        <div className="dn-h-notice" role="status" data-testid="cliente-refresh-error">
          {CLIENT_REFRESH_ERROR_MESSAGE} <button type="button" className="dn-h-link" disabled={busy} onClick={() => load({ silent: true })}>Reintentar</button>
        </div>
      )}
      {notice && (
        <div className="dn-h-notice" role="status" data-testid="cliente-notice">
          {notice.text} <button type="button" className="dn-h-link" onClick={() => setNotice(null)}>Entendido</button>
        </div>
      )}

      <div className="dn-cd-grid">
        <section className="dn-card dn-cd-data" aria-labelledby="cd-h-datos" data-testid="cliente-datos">
          <div className="dn-cd-secthead">
            <h2 id="cd-h-datos">Datos del cliente</h2>
            {!editing && <button type="button" className="dn-h-btn dn-h-sm" data-action="edit" onClick={startEditing}>Editar cliente</button>}
          </div>
          {editing ? (
            <>
              <div className="dn-cd-form">
                <div className="field"><label htmlFor="cd-f-name">Nombre</label><input id="cd-f-name" value={form.name} onChange={set('name')} /></div>
                <div className="field"><label htmlFor="cd-f-nc">Nombre comercial</label><input id="cd-f-nc" value={form.nombre_comercial} onChange={set('nombre_comercial')} /></div>
                <FiscalFields idPrefix="cd-f" value={form} original={fiscalFormFrom(client)} submitted={submitted} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} />
                <div className="field"><label htmlFor="cd-f-cp">CP fiscal</label><input id="cd-f-cp" value={form.cp_fiscal} onChange={set('cp_fiscal')} /></div>
                <div className="field dn-cd-wide">
                  <label htmlFor="cd-f-notes">Notas internas</label>
                  <textarea id="cd-f-notes" rows={3} value={form.notes} onChange={set('notes')} />
                </div>
              </div>
              <div className="dn-cd-formacts">
                <button type="button" className="dn-h-btn dn-h-primary" data-action="save" onClick={saveClient}>Guardar</button>
                <button type="button" className="dn-h-btn" data-action="cancel" onClick={stopEditing}>Cancelar</button>
              </div>
              <p className="dn-c-note">Los datos fiscales no se borran al cambiar el tipo: puedes ir y venir entre Persona y Empresa sin perder lo que ya capturaste.</p>
            </>
          ) : (
            <>
              <dl className="dn-cd-dl">
                <dt>Teléfono</dt><dd className={phone ? '' : 'dn-c-none'}>{phone || 'Sin teléfono'}</dd>
                <dt>Correo</dt><dd className={email ? '' : 'dn-c-none'}>{email || 'Sin correo'}</dd>
                <dt>Dirección</dt><dd className={address ? '' : 'dn-c-none'}>{address || 'Sin dirección'}</dd>
              </dl>
            </>
          )}
          {/* El resto de los datos: siempre visible en escritorio; en pantallas angostas se abre con «Ver todos los datos» (y siempre al editar). */}
          <div className={`dn-cd-more${showMore || editing ? ' is-open' : ''}`} id="cd-more" data-testid="cliente-mas">
            {!editing && (hasFiscal || client.notes) && (
              <dl className="dn-cd-dl">
                {hasFiscal && (
                  <>
                    {effectiveKind(client) && <><dt>Tipo de persona</dt><dd data-testid="cliente-tipo">{kindLabel(effectiveKind(client))}</dd></>}
                    <dt>Razón social</dt><dd>{client.razon_social || '—'}</dd>
                    <dt>Nombre comercial</dt><dd>{client.nombre_comercial || '—'}</dd>
                    <dt>RFC</dt><dd>{client.rfc || '—'}</dd>
                    {client.regimen_fiscal && <><dt>Régimen fiscal</dt><dd data-testid="cliente-regimen">{regimenText(client.regimen_fiscal)}</dd></>}
                    {client.cp_fiscal && <><dt>CP fiscal</dt><dd>{client.cp_fiscal}</dd></>}
                  </>
                )}
                {client.notes && <><dt>Notas</dt><dd>{client.notes}</dd></>}
              </dl>
            )}
            {!editing && (
              <p className="dn-c-note">
                Editar aquí no cambia las cotizaciones ya generadas: cada una conserva su propia copia de estos datos tal como estaban en ese momento.
                Teléfono, correo y dirección se editan desde Direcciones y Contactos, no aquí.
              </p>
            )}
            <div className="field dn-cd-tags">
              <label htmlFor="cd-f-tags">Etiquetas (separadas por coma)</label>
              <input id="cd-f-tags" value={tagsDraft} onChange={(e) => setTagsDraft(e.target.value)} onBlur={saveTags} placeholder="Ej. VIP, cobranza lenta, referido" />
              {tags.length > 0 && <div className="dn-cd-taglist">{tags.map((t) => <span className="dn-h-chip dn-t-neutral" key={t}>{t}</span>)}</div>}
            </div>
          </div>
          {!editing && (
            <button type="button" className="dn-h-link dn-cd-moretoggle" aria-expanded={showMore} aria-controls="cd-more" onClick={() => setShowMore((v) => !v)}>
              {showMore ? 'Ver menos datos' : 'Ver todos los datos'}
            </button>
          )}
        </section>

        <section className="dn-card dn-cd-tabs" aria-label="Información del cliente">
          <div className="dn-cd-tablist" role="tablist" aria-label="Secciones de la ficha" onKeyDown={onTabKey}>
            {TABS.map((t) => (
              <button
                key={t.key} type="button" role="tab" id={`cd-tab-${t.key}`} aria-selected={tab === t.key} aria-controls={`cd-panel-${t.key}`}
                tabIndex={tab === t.key ? 0 : -1} className="dn-cd-tab" data-tab={t.key} onClick={() => setTab(t.key)}
              >{t.label}{t.count !== null && <span className="dn-h-n" data-testid={`count-${t.key}`}>{t.count}</span>}</button>
            ))}
          </div>

          {/* ---- Cotizaciones ---- */}
          <div role="tabpanel" id="cd-panel-cotizaciones" aria-labelledby="cd-tab-cotizaciones" hidden={tab !== 'cotizaciones'} className="dn-cd-panel">
            {!quotes.length ? (
              <div className="dn-c-state" data-testid="quotes-empty">Todavía no tiene cotizaciones.</div>
            ) : (
              <ul className="dn-cd-list" aria-label="Cotizaciones de este cliente">
                {quotes.map((q) => {
                  const receipt = receiptsByFolio[q.folio]
                  const service = servicesByQuote[q.id]
                  const expired = isExpiredOffer(q)
                  const stateKey = commercialStateOf(q)
                  const commercial = COMMERCIAL[stateKey]
                  return (
                    <li className="dn-cd-q" key={q.id} data-testid="client-quote" data-folio={q.folio}>
                      <span className="dn-c-tico" data-type={q.quote_type || undefined} title={TYPE_LABEL[q.quote_type] || 'Tipo no identificado'} aria-hidden="true"><DonnieIcon name={TYPE_ICON[q.quote_type] || 'quote'} /></span>
                      <div className="dn-cd-q-id">
                        <div className="dn-cd-folio">{q.folio}</div>
                        <div className="dn-cd-date">{fmtDate(q.created_at)}{TYPE_LABEL[q.quote_type] ? ` · ${TYPE_LABEL[q.quote_type]}` : ''}</div>
                      </div>
                      <div className="dn-cd-q-total">{formatMoney(q.total, currencyOf(q))}<span className="dn-cd-cur">{currencyOf(q)}</span></div>
                      <div className="dn-cd-q-states">
                        <span className={`dn-h-chip dn-t-${commercial.tone}`} data-state={stateKey} title={commercial.hint || undefined} {...(expired ? { 'data-testid': 'client-quote-expired' } : {})}>{commercial.label}</span>
                        {receipt && <span className="dn-h-chip dn-t-rec">Recibo</span>}
                        {service && <span className={`dn-h-chip dn-t-${SERVICE_STATUS_BADGE[service.status] || 'neutral'}`}>Servicio: {SERVICE_STATUS_LABEL[service.status]}</span>}
                      </div>
                      <div className="dn-cd-q-acts">
                        <button
                          type="button" className="dn-h-btn dn-h-sm" data-action="pdf" disabled={expired}
                          title={expired ? 'Cotización vencida: el PDF no está disponible. Renueva su vigencia en Mis cotizaciones.' : undefined}
                          aria-label={`Descargar PDF de ${q.folio}`} onClick={() => downloadPdf(q)}
                        ><DonnieIcon name="download" />PDF</button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          {/* ---- Direcciones ---- */}
          <div role="tabpanel" id="cd-panel-direcciones" aria-labelledby="cd-tab-direcciones" hidden={tab !== 'direcciones'} className="dn-cd-panel">
            {!addresses.length ? (
              <div className="dn-c-state" data-testid="addresses-empty">Sin direcciones registradas. Agrega la primera aquí abajo.</div>
            ) : (
              <ul className="dn-cd-list" aria-label="Direcciones">
                {addresses.map((a) => (
                  <li className="dn-cd-item" key={a.id} data-testid="address-row">
                    <div className="dn-cd-fields dn-cd-f-addr">
                      <input aria-label="Etiqueta de la dirección" value={a.label || ''} placeholder="Etiqueta (ej. Oficina)" onChange={(e) => updateAddressField(a.id, 'label', e.target.value)} onBlur={() => saveAddressRow(a)} />
                      <input aria-label="Dirección" value={a.address || ''} placeholder="Dirección" onChange={(e) => updateAddressField(a.id, 'address', e.target.value)} onBlur={() => saveAddressRow(a)} />
                    </div>
                    <div className="dn-cd-itemacts">
                      {a.is_primary ? <span className="dn-h-chip dn-t-rec">Principal</span> : <button type="button" className="dn-h-btn dn-h-sm" onClick={() => makePrimaryAddress(a)}>Hacer principal</button>}
                      <button type="button" className="dn-btn-icon dn-cd-del" title="Eliminar dirección" aria-label="Eliminar dirección" onClick={() => removeAddress(a)}><DonnieIcon name="close" /></button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="dn-cd-add" data-testid="address-add">
              <h3>Agregar dirección</h3>
              <div className="dn-cd-fields dn-cd-f-addr">
                <input aria-label="Etiqueta de la nueva dirección" value={newAddress.label} placeholder="Etiqueta" onChange={(e) => setNewAddress((f) => ({ ...f, label: e.target.value }))} />
                <input aria-label="Nueva dirección" value={newAddress.address} placeholder="Nueva dirección" onChange={(e) => setNewAddress((f) => ({ ...f, address: e.target.value }))} />
              </div>
              <div className="dn-cd-addacts">
                <label className="dn-cd-check"><input type="checkbox" checked={newAddress.isPrimary} onChange={(e) => setNewAddress((f) => ({ ...f, isPrimary: e.target.checked }))} /> Principal</label>
                <button type="button" className="dn-h-btn dn-h-sm" data-action="add-address" onClick={addAddress}><DonnieIcon name="plus" />Agregar</button>
              </div>
            </div>
          </div>

          {/* ---- Contactos ---- */}
          <div role="tabpanel" id="cd-panel-contactos" aria-labelledby="cd-tab-contactos" hidden={tab !== 'contactos'} className="dn-cd-panel">
            {!contacts.length ? (
              <div className="dn-c-state" data-testid="contacts-empty">Sin contactos registrados. Agrega el primero aquí abajo.</div>
            ) : (
              <ul className="dn-cd-list" aria-label="Contactos">
                {contacts.map((c) => (
                  <li className="dn-cd-item" key={c.id} data-testid="contact-row">
                    <div className="dn-cd-fields dn-cd-f-contact">
                      <input aria-label="Nombre del contacto" value={c.name || ''} placeholder="Nombre" onChange={(e) => updateContactField(c.id, 'name', e.target.value)} onBlur={() => saveContactRow(c)} />
                      <input aria-label="Puesto del contacto" value={c.role || ''} placeholder="Puesto (opcional)" onChange={(e) => updateContactField(c.id, 'role', e.target.value)} onBlur={() => saveContactRow(c)} />
                      <input aria-label="Teléfono del contacto" value={c.phone || ''} placeholder="Teléfono" onChange={(e) => updateContactField(c.id, 'phone', e.target.value)} onBlur={() => saveContactRow(c)} />
                      <input aria-label="Correo del contacto" value={c.email || ''} placeholder="Correo" onChange={(e) => updateContactField(c.id, 'email', e.target.value)} onBlur={() => saveContactRow(c)} />
                    </div>
                    <div className="dn-cd-itemacts">
                      {c.is_primary ? <span className="dn-h-chip dn-t-rec">Principal</span> : <button type="button" className="dn-h-btn dn-h-sm" onClick={() => makePrimaryContact(c)}>Hacer principal</button>}
                      <button type="button" className="dn-btn-icon dn-cd-del" title="Eliminar contacto" aria-label="Eliminar contacto" onClick={() => removeContact(c)}><DonnieIcon name="close" /></button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="dn-cd-add" data-testid="contact-add">
              <h3>Agregar contacto</h3>
              <div className="dn-cd-fields dn-cd-f-contact">
                <input aria-label="Nombre del nuevo contacto" value={newContact.name} placeholder="Nombre del nuevo contacto" onChange={(e) => setNewContact((f) => ({ ...f, name: e.target.value }))} />
                <input aria-label="Puesto del nuevo contacto" value={newContact.role} placeholder="Puesto (opcional)" onChange={(e) => setNewContact((f) => ({ ...f, role: e.target.value }))} />
                <input aria-label="Teléfono del nuevo contacto" value={newContact.phone} placeholder="Teléfono" onChange={(e) => setNewContact((f) => ({ ...f, phone: e.target.value }))} />
                <input aria-label="Correo del nuevo contacto" value={newContact.email} placeholder="Correo" onChange={(e) => setNewContact((f) => ({ ...f, email: e.target.value }))} />
              </div>
              <div className="dn-cd-addacts">
                <label className="dn-cd-check"><input type="checkbox" checked={newContact.isPrimary} onChange={(e) => setNewContact((f) => ({ ...f, isPrimary: e.target.checked }))} /> Principal</label>
                <button type="button" className="dn-h-btn dn-h-sm" data-action="add-contact" onClick={addContact}><DonnieIcon name="plus" />Agregar</button>
              </div>
            </div>
          </div>

          {/* ---- Eliminadas (informativo, sin acciones comerciales) ---- */}
          <div role="tabpanel" id="cd-panel-eliminadas" aria-labelledby="cd-tab-eliminadas" hidden={tab !== 'eliminadas'} className="dn-cd-panel">
            <DeletedQuoteHistory clientId={id} variant="embedded" onCount={setDeletedCount} />
          </div>
        </section>
      </div>
    </div>
  )
}
