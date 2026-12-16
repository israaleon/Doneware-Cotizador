// components/PendingCleanup.js — gestión de la limpieza pendiente de cotizaciones eliminadas (separada del histórico de Clientes).
// Solo aparece cuando hay algo pendiente o cuando no se pudo comprobar.
'use client'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { cleanupSummary, requestCleanup } from '@/lib/quoteDelete'

// refreshKey: cambia tras una eliminación para volver a leer el estado.
export default function PendingCleanup({ refreshKey = 0, onRetried }) {
  const [state, setState] = useState({ status: 'loading', items: [] })
  const [working, setWorking] = useState(null)
  const [message, setMessage] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const { data, error } = await supabase.rpc('quote_cleanup_status')
        if (active) setState(error || !Array.isArray(data) ? { status: 'error', items: [] } : { status: 'ready', items: data })
      } catch { if (active) setState({ status: 'error', items: [] }) }
    })()
    return () => { active = false }
  }, [refreshKey, attempt])

  async function retry(item) {
    if (working) return
    setWorking(item.quote_id); setMessage('')
    onRetried?.() // el aviso de la eliminación deja de valer: desde aquí manda este panel
    const { data } = await supabase.auth.getSession()
    const r = await requestCleanup({ fetchImpl: fetch, accessToken: data?.session?.access_token, quoteId: item.quote_id })
    setMessage(!r.ok ? `${item.folio}: no se pudo procesar. Lo pendiente se conserva.` : r.remaining ? `${item.folio}: la limpieza sigue pendiente.` : `${item.folio}: limpieza completa.`)
    setWorking(null)
    setAttempt((n) => n + 1)
  }

  if (state.status === 'loading') return null
  if (state.status === 'error') {
    return (
      <div className="dn-h-notice" role="status" data-testid="cleanup-error">
        No se pudo comprobar si hay limpiezas pendientes. <button type="button" className="dn-h-link" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button>
      </div>
    )
  }
  if (!state.items.length && !message) return null
  return (
    <section className={state.items.length ? 'dn-clean' : 'dn-clean dn-clean-done'} aria-label={state.items.length ? 'Limpieza pendiente' : 'Resultado de la limpieza'} data-testid="cleanup-panel">
      {state.items.length > 0 && (
        <>
          <h2>Limpieza pendiente</h2>
          <p>Estas cotizaciones ya se eliminaron, pero falta borrar algo. No está completa.</p>
          <ul>
            {state.items.map((item) => {
              const s = cleanupSummary(item)
              return (
                <li key={item.quote_id} data-testid="cleanup-row" data-folio={item.folio}>
                  <div>
                    <b>{item.folio}</b> · {item.client_name || 'Sin cliente'}
                    <span>Falta: {s.what}{s.why ? ` — ${s.why}` : ''}{item.attempts ? ` · intentos: ${item.attempts}` : ''}</span>
                  </div>
                  <button type="button" className="dn-h-btn dn-h-sm" onClick={() => retry(item)} disabled={!!working}>{working === item.quote_id ? 'Reintentando…' : 'Reintentar'}</button>
                </li>
              )
            })}
          </ul>
        </>
      )}
      <div role="status" aria-live="polite" className="dn-clean-msg">{message}</div>
    </section>
  )
}
