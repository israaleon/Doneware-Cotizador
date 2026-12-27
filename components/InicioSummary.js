// components/InicioSummary.js — «Ver resumen» abierto desde las últimas cotizaciones de Inicio. Es el MISMO componente, datos y reglas de acción que en
// «Mis cotizaciones» (components/QuoteSummary.js, lib/quoteActions.js); aquí solo se conectan los manejadores sin salir de Inicio.
'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import QuoteSummary from './QuoteSummary'
import RenewValidity from './RenewValidity'
import { fetchQuoteRow, downloadQuoteDocument, registerAcceptance, summaryActionFor } from '@/lib/quoteActions'
import { resolveQuoteServiceView, serviceActionHref } from '@/lib/quoteServiceView'
import { setOrigin } from '@/lib/navReturn'

const CONFIG_ERROR = 'No se pudo leer la configuración de la empresa, así que no se hizo ningún cambio. Revisa tu conexión e inténtalo de nuevo.'

async function readConfig() {
  try {
    const { data, error } = await supabase.from('app_config').select('*').eq('id', 1).single()
    return !error && data && Number(data.id) === 1 ? data : null
  } catch { return null }
}

// También lo usa «Mi negocio» (returnTo = su dirección con filtros).
// quote = fila de la lista · opener = botón que abrió (recupera el foco al cerrar) · onChanged() vuelve a leer la pantalla.
export default function InicioSummary({ quote, opener, onClose, onChanged, returnTo = '/' }) {
  const router = useRouter()
  const [renewing, setRenewing] = useState(null) // { rec, config } mientras la ventana de renovación sustituye al resumen
  const [now, setNow] = useState(() => Date.now())
  const listedRef = useRef(quote)
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(id) }, [])

  async function onAction(action, row, services) {
    if (action.key === 'edit') { router.push(`/cotizar?edit=${row.id}`); return false }
    if (action.key === 'service') { setOrigin(returnTo); router.push(serviceActionHref(resolveQuoteServiceView(row, services).action)); return false }
    const config = await readConfig()
    if (!config) { alert(CONFIG_ERROR); return false }
    if (action.key === 'renew') { setRenewing({ rec: row, config }); return false }
    if (action.key === 'accept') {
      await registerAcceptance({
        quoteId: row.id,
        reload: onChanged,
        reloadAfterAction: onChanged,
        download: (rec, { afterContract } = {}) => downloadQuoteDocument({ listed: rec, config, afterContract, freshRow: (r) => fetchQuoteRow(r.id) }),
      })
      return true
    }
    return false
  }

  if (renewing) {
    return <RenewValidity rec={renewing.rec} config={renewing.config} onClose={() => setRenewing(null)} onDone={onChanged} />
  }
  return (
    <QuoteSummary
      quoteId={quote.id} folio={quote.folio} quoteType={quote.quote_type} clientName={quote.client_name} opener={opener} now={now}
      actionFor={(row, services) => summaryActionFor(row, services, now)}
      onAction={onAction}
      onData={(row) => { if (row.lifecycle_status !== listedRef.current.lifecycle_status || row.client_name !== listedRef.current.client_name) { listedRef.current = row; onChanged() } }}
      onMissing={onChanged}
      onClose={onClose}
      moreActions="en el menú «⋯» de esta cotización, en «Mis cotizaciones»"
    />
  )
}
