// components/useClamped.js — ¿alguno de estos textos está cortado a `lines` líneas? Se mide el texto real (no su número de caracteres) y se vuelve a medir
// cuando cambia el ancho (giro de pantalla, cambio de ventana). Sirve también con el texto ya desplegado, para poder ofrecer «Ver menos».
'use client'
import { useEffect, useState } from 'react'

function overflows(el, lines) {
  if (!el) return false
  const lh = parseFloat(getComputedStyle(el).lineHeight)
  if (!Number.isFinite(lh) || lh <= 0) return el.scrollHeight > el.clientHeight + 1
  return el.scrollHeight > lines * lh + 2
}

// boxRef: contenedor cuyo ancho se observa; textRefs: elementos plegados (un ref vacío se ignora). deps: lo que cambia el texto.
export default function useClamped(boxRef, textRefs, lines, deps) {
  const [cut, setCut] = useState(false)
  useEffect(() => {
    const node = boxRef.current
    if (!node) return undefined
    const measure = () => { const v = textRefs.some((r) => overflows(r.current, lines)); setCut((prev) => (prev === v ? prev : v)) }
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    if (ro) ro.observe(node)
    window.addEventListener('resize', measure)
    // fuentes web que terminan de cargar después del primer pintado cambian los saltos de línea
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure)
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', measure) }
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  return cut
}
