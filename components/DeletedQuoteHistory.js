// components/DeletedQuoteHistory.js — histórico INFORMATIVO de cotizaciones eliminadas. A propósito no ofrece ninguna acción sobre ellas.
// clientId = null → las eliminadas que no tenían cliente vinculado.
'use client'
import { useEffect, useState } from 'react'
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

export default function DeletedQuoteHistory({ clientId = null, title = 'Cotizaciones eliminadas', showClient = false }) {
  const [state, setState] = useState({ status: 'loading', rows: [] })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const { data, error } = await supabase.rpc('client_quote_history', { p_client_id: clientId })
        if (active) setState(error || !Array.isArray(data) ? { status: 'error', rows: [] } : { status: 'ready', rows: data })
      } catch { if (active) setState({ status: 'error', rows: [] }) }
    })()
    return () => { active = false }
  }, [clientId, attempt])

  if (state.status === 'loading') return null
  if (state.status === 'error') {
    return (
      <div className="panel" data-testid="deleted-error">
        <h3>{title}</h3>
        <div className="muted" role="alert">No se pudo cargar este histórico. <button type="button" className="btn ghost small" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button></div>
      </div>
    )
  }
  if (!state.rows.length) return null
  return (
    <div className="panel dn-deleted" data-testid="deleted-history">
      <h3>{title}</h3>
      <div className="muted dn-deleted-note">Registro informativo: no se pueden abrir, enviar ni recuperar.</div>
      <ul>
        {state.rows.map((r) => (
          <li key={r.id} data-testid="deleted-row" data-folio={r.folio}>
            <div className="dn-deleted-head">
              <span className="dn-deleted-folio">{r.folio}</span>
              <span className="dn-deleted-total">{formatMoney(r.total, currencyOf(r))}</span>
              <span className="badge">ELIMINADA</span>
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
    </div>
  )
}
