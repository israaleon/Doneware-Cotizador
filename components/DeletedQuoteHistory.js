// components/DeletedQuoteHistory.js — histórico INFORMATIVO de cotizaciones eliminadas. A propósito no ofrece ninguna acción sobre ellas.
// clientId = null → las eliminadas que no tenían cliente vinculado.
// variant 'panel' (por defecto): tarjeta propia que no aparece si no hay nada (lista de Clientes). variant 'embedded': contenido para una pestaña de la ficha
// (siempre dice qué pasa: cargando, error con «Reintentar», vacío o la lista); `onCount` avisa cuántas hay (null si no se pudieron cargar).
'use client'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { formatMoney, currencyOf } from '@/lib/currency'
import { QUOTE_TYPE_CARDS } from '@/lib/quoteTypes'

const TYPE_LABEL = Object.fromEntries(QUOTE_TYPE_CARDS.map((t) => [t.value, t.label]))
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City' }) : '')
// Estado que tenía al eliminarse (solo se eliminan las nunca aceptadas y las canceladas).
const previousLabel = (r) => {
  if (r.previous_state === 'cancelado') return 'Contratación cancelada'
  if (r.valid_until && r.valid_until < new Date(r.deleted_at).toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })) return 'Vencida sin aceptar'
  return 'Sin aceptar'
}

export default function DeletedQuoteHistory({ clientId = null, title = 'Cotizaciones eliminadas', showClient = false, variant = 'panel', onCount = null }) {
  const [state, setState] = useState({ status: 'loading', rows: [] })
  const [attempt, setAttempt] = useState(0)
  const countRef = useRef(onCount)
  useEffect(() => { countRef.current = onCount })

  useEffect(() => {
    let active = true
    ;(async () => {
      let next
      try {
        const { data, error } = await supabase.rpc('client_quote_history', { p_client_id: clientId })
        next = error || !Array.isArray(data) ? { status: 'error', rows: [] } : { status: 'ready', rows: data }
      } catch { next = { status: 'error', rows: [] } }
      if (!active) return
      setState(next)
      if (countRef.current) countRef.current(next.status === 'ready' ? next.rows.length : null)
    })()
    return () => { active = false }
  }, [clientId, attempt])

  const embedded = variant === 'embedded'
  // Función (no componente): así el contenido no se vuelve a montar en cada render.
  const wrap = (testid, children) => (embedded ? <div data-testid={testid}>{children}</div> : <div className="dn-card dn-c-deleted" data-testid={testid}>{children}</div>)

  if (state.status === 'loading') {
    return embedded ? <div className="dn-c-state" role="status" aria-busy="true" data-testid="deleted-loading">Cargando el histórico…</div> : null
  }
  if (state.status === 'error') {
    return wrap('deleted-error', (
      <>
        {!embedded && <h3>{title}</h3>}
        <div className="dn-c-state dn-c-state-err" role="alert">No se pudo cargar este histórico. <button type="button" className="dn-h-link" onClick={() => { setState({ status: 'loading', rows: [] }); setAttempt((n) => n + 1) }}>Reintentar</button></div>
      </>
    ))
  }
  if (!state.rows.length) {
    return embedded ? <div className="dn-c-state" data-testid="deleted-empty">Este cliente no tiene cotizaciones eliminadas.</div> : null
  }
  return wrap('deleted-history', (
    <>
      {!embedded && <h3>{title}</h3>}
      <p className="dn-c-note dn-deleted-note">Registro informativo: no se pueden abrir, enviar ni recuperar.</p>
      <ul className="dn-deleted-list">
        {state.rows.map((r) => (
          <li key={r.id} data-testid="deleted-row" data-folio={r.folio}>
            <div className="dn-deleted-head">
              <span className="dn-deleted-folio">{r.folio}</span>
              <span className="dn-deleted-total">{formatMoney(r.total, currencyOf(r))}</span>
              <span className="dn-h-chip dn-t-can">ELIMINADA</span>
            </div>
            <dl>
              {showClient && <><dt>Cliente</dt><dd>{r.client_name || 'Sin nombre'}</dd></>}
              <dt>Tipo</dt><dd>{TYPE_LABEL[r.quote_type] || 'Sin tipo'}</dd>
              <dt>Moneda</dt><dd>{currencyOf(r)}</dd>
              <dt>Importes</dt><dd>Subtotal {formatMoney(r.subtotal, currencyOf(r))} · Descuento {formatMoney(r.discount || 0, currencyOf(r))} · IVA {formatMoney(r.iva || 0, currencyOf(r))}</dd>
              <dt>Creada</dt><dd>{fmtDate(r.created_at)}</dd>
              <dt>Estado previo</dt><dd>{previousLabel(r)}{r.accepted_at ? ` (aceptada el ${fmtDate(r.accepted_at)})` : ''}</dd>
              {r.receipts?.length > 0 && <><dt>Recibo</dt><dd>{r.receipts.map((x) => `${x.folio} · ${formatMoney(x.total, currencyOf(x))}`).join(', ')}</dd></>}
              <dt>Eliminada</dt><dd>{fmtDate(r.deleted_at)} por {r.deleted_by || 'usuario no disponible'}</dd>
              {r.deleted_reason && <><dt>Motivo</dt><dd>{r.deleted_reason}</dd></>}
            </dl>
          </li>
        ))}
      </ul>
    </>
  ))
}
