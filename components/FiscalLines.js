// components/FiscalLines.js — detalle de los datos fiscales GUARDADOS con una cotización (Tipo de persona · Régimen fiscal · RFC).
// Solo lectura. Un dato ausente no deja renglón; sin ningún dato, no dibuja nada.
import { fiscalLines } from '@/lib/fiscalDisplay'

export default function FiscalLines({ snapshot, testId = 'fiscal-lines' }) {
  const lines = fiscalLines(snapshot)
  if (!lines.length) return null
  return (
    <div className="dn-fl" data-testid={testId}>
      {lines.map((l) => <div key={l.key} data-fiscal={l.key}><span>{l.label}:</span> {l.value}</div>)}
    </div>
  )
}
