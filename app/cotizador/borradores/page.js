// app/cotizador/borradores/page.js — N3-C.2: lista de borradores de cotización (privados por usuario).
// 10 por página; «Seguir editando» reanuda en /cotizar?borrador=<id>; papelera por borrador y «Vaciar todo», cada uno con su confirmación.
// Solo lee y elimina borradores (funciones quote_draft_*): no toca cotizaciones, clientes, folios, PDF ni tokens.
'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import DonnieIcon, { DonnieTrash } from '@/components/DonnieIcon'
import DonnieModal from '@/components/DonnieModal'
import { createDraftApi, DRAFT_PAGE_SIZE } from '@/lib/quoteDrafts'
import { supabase } from '@/lib/supabaseClient'
import { QUOTE_TYPE_CARDS } from '@/lib/quoteTypes'
import { quoteTypeLabel } from '@/lib/quoteTypeChange'
import { totalPages, pageRange, shortName } from '@/lib/historialView'

const fmtDate = (iso) => { try { return new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) } catch { return '' } }
const iconOf = (type) => (QUOTE_TYPE_CARDS.find((c) => c.value === type) || {}).icon || 'draft'

export default function BorradoresPage() {
  const api = useMemo(() => createDraftApi(), [])
  const alive = useRef(false)
  const [state, setState] = useState({ status: 'loading', page: 1, total: 0, items: [], error: null })
  const [modal, setModal] = useState(null) // { kind: 'one', item } | { kind: 'all' }
  const [busy, setBusy] = useState(false)
  const [modalError, setModalError] = useState(null)
  const [notice, setNotice] = useState('')
  const [blocked, setBlocked] = useState({}) // id de borrador -> folio de su cotización eliminada

  async function load(page) {
    const res = await api.listDrafts({ page, pageSize: DRAFT_PAGE_SIZE })
    if (!alive.current) return
    if (!res.ok) { setState((s) => ({ ...s, status: 'error', error: res.message || 'No se pudieron cargar los borradores.' })); return }
    const pages = totalPages(res.total, DRAFT_PAGE_SIZE)
    if (page > pages) { load(pages); return } // la página quedó fuera de rango (p. ej. al eliminar el último de la última página)
    setState({ status: 'ready', page, total: res.total, items: res.items, error: null })
    // Cotización eliminada: el borrador se conserva pero ya no puede publicarse. Si no se puede comprobar, la base lo impide igual.
    if (res.items.length) {
      const { data } = await supabase.rpc('quote_draft_blocked', { p_ids: res.items.map((d) => d.id) })
      if (alive.current && Array.isArray(data)) setBlocked(Object.fromEntries(data.map((x) => [x.draft_id, x.folio])))
    }
  }
  useEffect(() => { alive.current = true; load(1); return () => { alive.current = false } }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function goTo(page) { setState((s) => ({ ...s, status: 'loading' })); load(page) }
  function openModal(m) { setModalError(null); setModal(m) }
  function closeModal() { if (!busy) { setModal(null); setModalError(null) } }

  async function confirmOne() {
    if (!modal || modal.kind !== 'one' || busy) return
    setBusy(true); setModalError(null)
    const it = modal.item
    const r = await api.deleteDraft(it.id, it.status === 'open' ? it.version : null)
    setBusy(false)
    if (r.ok) { setModal(null); setNotice('Borrador eliminado.'); goTo(state.page); return }
    if (r.code === 'version_conflict') setModalError({ message: 'Este borrador se modificó en otra pestaña mientras tenías abierta la lista. Actualiza la lista y revísalo antes de eliminarlo.', refresh: true })
    else setModalError({ message: r.message || 'No se pudo eliminar. Inténtalo de nuevo.' })
  }
  async function confirmAll() {
    if (!modal || modal.kind !== 'all' || busy) return
    setBusy(true); setModalError(null)
    const r = await api.deleteAllDrafts()
    setBusy(false)
    if (r.ok) { setModal(null); setNotice(r.deleted === 1 ? 'Se eliminó 1 borrador.' : `Se eliminaron ${r.deleted} borradores.`); goTo(1); return }
    setModalError({ message: r.message || 'No se pudo vaciar la lista. Inténtalo de nuevo.' })
  }

  const pages = totalPages(state.total, DRAFT_PAGE_SIZE)
  const range = pageRange(state.page, DRAFT_PAGE_SIZE, state.total)

  return (
    <div className="dn-home dn-entry dn-drafts">
      <div className="dn-entry-head">
        <Link href="/cotizador" className="dn-h-btn dn-h-sm dn-d-back" data-testid="d-back"><DonnieIcon name="left" />Volver a Cotizador</Link>
        <h1>Borradores</h1>
        <p>Cotizaciones sin terminar, pendientes por completar</p>
      </div>

      <div className="dn-card dn-d-card">
        <div className="dn-d-head">
          <h2>Tus borradores</h2>
          <button type="button" className="dn-h-btn dn-d-clear" data-testid="vaciar-todo" disabled={state.status !== 'ready' || state.total === 0} onClick={() => openModal({ kind: 'all' })}><DonnieTrash />Vaciar todo</button>
        </div>
        <div className="dn-sr" role="status" aria-live="polite">{notice}</div>
        {notice && <div className="dn-d-notice" data-testid="d-notice">{notice}<button type="button" className="dn-h-btn dn-h-sm" onClick={() => setNotice('')}>Entendido</button></div>}

        {state.status === 'loading' && <div className="dn-d-skel" aria-busy="true" aria-label="Cargando borradores">{[0, 1, 2].map((i) => <div key={i} className="dn-skel-row" aria-hidden="true" />)}</div>}
        {state.status === 'error' && (
          <div className="dn-state dn-state-error" role="alert" data-testid="d-error">
            <div><b>No se pudieron cargar los borradores</b><span>{state.error}</span></div>
            <button type="button" className="dn-ghost-btn" onClick={() => goTo(state.page)}>Reintentar</button>
          </div>
        )}
        {state.status === 'ready' && state.total === 0 && (
          <div className="dn-d-empty" data-testid="d-empty">
            <span className="dn-entry-ico"><DonnieIcon name="draft" /></span>
            <b>No tienes cotizaciones pendientes aún</b>
          </div>
        )}
        {state.status === 'ready' && state.total > 0 && (
          <>
            <ul className="dn-d-list">
              {state.items.map((d) => (
                <li key={d.id} className="dn-d-row" data-testid="draft-row" data-id={d.id} data-status={d.status}>
                  <span className="dn-entry-ico dn-d-ico" data-type={d.quote_type || undefined}><DonnieIcon name={iconOf(d.quote_type)} /></span>
                  <div className="dn-d-main">
                    <div className="dn-d-title">{quoteTypeLabel(d.quote_type) || 'Sin tipo'}{d.source_quote_id ? <small>Edición de una cotización</small> : null}</div>
                    <div className="dn-d-meta">
                      <span data-testid="d-fecha">{fmtDate(d.updated_at)}</span>
                      <span aria-hidden="true">·</span>
                      <span title={d.client_name || ''} data-testid="d-cliente">{d.client_name ? shortName(d.client_name) : 'Sin cliente todavía'}</span>
                    </div>
                    {blocked[d.id] && <div className="dn-d-blocked" data-testid="d-blocked">{blocked[d.id]} fue eliminada: este borrador ya no puede publicarse. Puedes eliminarlo.</div>}
                  </div>
                  {blocked[d.id]
                    ? <span className="dn-d-chip" title="Su cotización fue eliminada; este borrador solo se puede eliminar">Cotización eliminada</span>
                    : d.status === 'published'
                    ? <span className="dn-d-chip" title="La cotización ya se publicó; este borrador solo se puede eliminar">Ya publicado</span>
                    : <Link href={`/cotizar?borrador=${d.id}`} className="dn-h-btn dn-h-primary dn-d-go">Seguir editando</Link>}
                  <button type="button" className="dn-q-del dn-d-del" aria-label={`Eliminar borrador${d.client_name ? ' de ' + d.client_name : ''}`} title="Eliminar borrador" onClick={() => openModal({ kind: 'one', item: d })}><DonnieTrash /></button>
                </li>
              ))}
            </ul>
            <div className="dn-d-pager" data-testid="d-pager">
              <span data-testid="d-rango">Mostrando {range.from}–{range.to} de {state.total} · página {state.page} de {pages}</span>
              <span className="dn-d-pgbtns">
                <button type="button" className="dn-h-btn dn-h-sm" disabled={state.page <= 1} onClick={() => goTo(state.page - 1)}>Anterior</button>
                <button type="button" className="dn-h-btn dn-h-sm" disabled={state.page >= pages} onClick={() => goTo(state.page + 1)}>Siguiente</button>
              </span>
            </div>
          </>
        )}
      </div>

      <DonnieModal
        open={!!modal && modal.kind === 'one'} id="dn-del-one" tone="danger" icon="alert" busy={busy} onCancel={closeModal}
        title="¿Deseas eliminar borrador?"
        actions={<>
          <button type="button" className="dn-h-btn" data-autofocus onClick={closeModal} disabled={busy}>Cancelar</button>
          {modalError && modalError.refresh
            ? <button type="button" className="dn-h-btn dn-h-primary" onClick={() => { setModal(null); setModalError(null); goTo(state.page) }}>Actualizar lista</button>
            : <button type="button" className="dn-h-btn dn-h-danger" onClick={confirmOne} disabled={busy}>{busy ? 'Eliminando…' : 'Sí, deseo eliminar'}</button>}
        </>}
      >
        <p>No podrás recuperarlo si confirmas</p>
        {modalError && <p className="dn-modal-err" role="alert">{modalError.message}</p>}
      </DonnieModal>

      <DonnieModal
        open={!!modal && modal.kind === 'all'} id="dn-del-all" tone="danger" icon="alert" busy={busy} onCancel={closeModal}
        title="¿Estás seguro de que deseas eliminar todo?"
        actions={<>
          <button type="button" className="dn-h-btn" data-autofocus onClick={closeModal} disabled={busy}>Cancelar</button>
          <button type="button" className="dn-h-btn dn-h-danger" onClick={confirmAll} disabled={busy}>{busy ? 'Eliminando…' : 'Sí, borrar todo'}</button>
        </>}
      >
        <p>No podrás revertir la operación</p>
        {modalError && <p className="dn-modal-err" role="alert">{modalError.message}</p>}
      </DonnieModal>
    </div>
  )
}
