// components/InicioKpi.js — tarjeta del resumen de Inicio: abre «Mis cotizaciones» con su filtro y cuenta desde cero hasta el conteo real, con la barra
// creciendo al mismo tiempo (escala solo visual, lib/kpiScale.js). Los lectores de pantalla reciben el conteo final una sola vez, sin los pasos intermedios.
// Con «reducir movimiento» (o sin las API del navegador) se muestran directamente los valores finales.
'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { barWidth, countAt, formatCount, COUNT_MS } from '@/lib/kpiScale'

function useCountUp(total, ref) {
  const [shown, setShown] = useState(0)
  const fromRef = useRef(true) // la primera vez arranca en cero; si el dato cambia después (se aceptó algo desde el resumen) se muestra el nuevo valor
  useEffect(() => {
    let raf = 0, timer = 0, io = null
    const done = () => { cancelAnimationFrame(raf); clearTimeout(timer); setShown(total) }
    const still = !fromRef.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof IntersectionObserver === 'undefined'
    if (still) { raf = requestAnimationFrame(done); return () => cancelAnimationFrame(raf) }
    // Se cuenta cuando la tarjeta está a la vista (en móvil queda por debajo del banner): así la animación no ocurre sin que nadie la vea.
    io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      io.disconnect()
      let start = 0
      const frame = (now) => {
        if (!start) start = now
        setShown(countAt(total, now - start))
        if (now - start < COUNT_MS) raf = requestAnimationFrame(frame)
        else fromRef.current = false
      }
      raf = requestAnimationFrame(frame)
      timer = setTimeout(() => { fromRef.current = false; done() }, COUNT_MS + 600) // si el navegador deja de pintar, el valor final llega igual
    }, { threshold: 0.5 })
    if (ref.current) io.observe(ref.current)
    return () => { if (io) io.disconnect(); cancelAnimationFrame(raf); clearTimeout(timer) }
  }, [total, ref])
  return shown
}

export default function InicioKpi({ label, value, hint, tone, href }) {
  const ref = useRef(null)
  const shown = useCountUp(value, ref)
  return (
    <Link ref={ref} href={href} className="dn-kpi" data-tone={tone} data-testid="kpi" data-value={value} aria-label={`${label}: ${formatCount(value)}, ${hint}. Ver en Mis cotizaciones`}>
      <span className="dn-kpi-label">{label}</span>
      <span className="dn-kpi-num" aria-hidden="true">{formatCount(shown)}</span>
      <span className="dn-kpi-hint">{hint}</span>
      <span className="dn-kpi-track" aria-hidden="true"><span className="dn-kpi-bar" style={{ width: `${barWidth(shown, value) * 100}%` }} /></span>
    </Link>
  )
}
