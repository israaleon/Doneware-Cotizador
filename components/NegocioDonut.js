// components/NegocioDonut.js — «Por tipo» de «Mi negocio»: una dona por métrica (importe con IVA), con leyenda de valor y porcentaje.
// El color es del tipo, no de su posición. La leyenda es el contenido accesible; el dibujo es solo apoyo (aria-hidden).
'use client'
import { useState } from 'react'
import { Grow, useProgress, Count } from '@/components/NegocioMotion'
import { shares, shareLabel } from '@/lib/negocioView'

const R = 48
const C = 2 * Math.PI * R
const MIN_ARC = 4 // una parte muy pequeña sigue viéndose; su porcentaje escrito es el real
const GAP = 2

// Largo y posición de cada parte con importe.
function arcs(rows, values) {
  const total = values.reduce((a, b) => a + b, 0)
  if (!total) return []
  const parts = rows.map((r, i) => ({ type: r.value, len: (values[i] / total) * C })).filter((p) => p.len > 0)
  if (parts.length === 1) return [{ ...parts[0], start: 0, draw: C }]
  let extra = 0
  for (const p of parts) if (p.len < MIN_ARC) { extra += MIN_ARC - p.len; p.len = MIN_ARC }
  parts.reduce((big, p) => (p.len > big.len ? p : big)).len -= extra
  return parts.map((p, i) => {
    const start = parts.slice(0, i).reduce((a, q) => a + q.len, 0)
    return { ...p, start, draw: Math.max(1, p.len - GAP) }
  })
}

// `grow` trae el reloj propio de esta dona: empieza cuando se ve el anillo, y mueve a la vez el anillo, el total y la leyenda.
export default function NegocioDonut({ grow, metric, ...props }) {
  return (
    <Grow {...grow} watch=".dn-n-ring" className="dn-card dn-n-card dn-n-donut" data-testid={`donut-${metric}`}>
      <Body metric={metric} {...props} />
    </Grow>
  )
}

function Body({ metric, title, caption, explain, emptyText, rows, format, onlyType }) {
  const p = useProgress()
  const [over, setOver] = useState(null)
  const values = rows.map((r) => r[metric].cents)
  const total = values.reduce((a, b) => a + b, 0)
  const pct = shares(values)
  const focus = rows.find((r) => r.value === over)
  const shown = focus ? focus[metric].cents : total
  return (
    <>
      <h3>{title}</h3>
      <p className="dn-n-explain">{explain}{onlyType ? ` Con el filtro de tipo solo ves «${onlyType}».` : ''}</p>
      <div className="dn-n-dbody" data-hl={focus ? '1' : undefined} onMouseLeave={() => setOver(null)}>
        <div className="dn-n-ring">
          <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
            <circle className="dn-n-ring-bg" cx="60" cy="60" r={R} />
            {arcs(rows, values).map((a) => (
              <circle
                key={a.type} className="dn-n-arc" data-type={a.type} data-on={over === a.type ? '1' : undefined}
                cx="60" cy="60" r={R} transform="rotate(-90 60 60)" strokeDasharray={`${a.draw * p} ${C}`} strokeDashoffset={-a.start * p}
                onMouseEnter={() => setOver(a.type)}
              />
            ))}
          </svg>
          <div className="dn-n-center" style={{ '--len': format(shown).length }}>
            {total ? (
              <>
                <b data-testid="donut-total">{focus ? format(shown) : <Count value={total} format={format} />}</b>
                <small>{focus ? focus.label : caption}</small>
              </>
            ) : <small>Sin datos</small>}
          </div>
        </div>
        {total ? (
          <ul className="dn-n-keys" aria-label={`${title}: importe y porcentaje de cada tipo`}>
            {rows.map((r, i) => (
              <li key={r.value} data-type={r.value} data-on={over === r.value ? '1' : undefined} data-testid={`type-${metric}-${r.value}`} onMouseEnter={() => setOver(r.value)}>
                <i aria-hidden="true" />
                <span className="dn-n-key-tx"><b>{r.label}</b><span><Count value={r[metric].cents} format={format} /> <small>({r[metric].n})</small></span></span>
                <span className="dn-n-pct"><Count value={pct[i]} format={(n) => (n === pct[i] ? shareLabel(n, r[metric].cents, total) : `${n} %`)} /></span>
              </li>
            ))}
          </ul>
        ) : <p className="dn-n-none" data-testid="donut-empty">{emptyText}</p>}
      </div>
    </>
  )
}
