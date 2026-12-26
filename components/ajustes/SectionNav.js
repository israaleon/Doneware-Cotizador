// components/ajustes/SectionNav.js — N3-K1: selector de sección de Ajustes (índice en escritorio, pestañas en tablet y móvil).
// UN solo indicador de «vidrio líquido» (lenguaje del menú del sitio Doneware): transparente, con desenfoque y reflejo. Al cambiar de sección
// se estira como una gota (el borde delantero se adelanta y el trasero lo alcanza), rebota y se asienta, con un destello.
// El aspecto va en app/donnie-config.css; con «reducir movimiento» el indicador cambia de sitio sin animarse.
'use client'
import { useLayoutEffect, useRef } from 'react'
import { SECTIONS } from '@/lib/settingsForm'
import DonnieIcon from '@/components/DonnieIcon'

export const EASE = 'cubic-bezier(.3,.8,.3,1)'
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const mix = (a, b, t) => a + (b - a) * t

// Fotogramas de la gota entre dos cajas {x, y, w, h}. En el eje del movimiento cada borde avanza a su ritmo (por eso se estira y luego rebota);
// en el otro eje se adelgaza al estirarse y se ensancha un poco al frenar.
function liquidFrames(a, b) {
  const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)
  const [p, s, cp, cs] = horizontal ? ['x', 'w', 'y', 'h'] : ['y', 'h', 'x', 'w']
  const forward = b[p] >= a[p]
  const over = Math.min(0.05, 7 / Math.max(1, Math.abs(b[p] - a[p]))) // el rebote nunca pasa de 7 px
  // [momento, borde delantero, borde trasero, grosor]
  return [[0, 0, 0, 1], [0.32, 0.8, 0.12, 0.82], [0.58, 1 + over, 0.74, 0.94], [0.78, 1 - over / 2, 1 + over, 1.09], [1, 1, 1, 1]].map(([offset, lead, trail, thick]) => {
    const start = mix(a[p], b[p], forward ? trail : lead)
    const end = mix(a[p] + a[s], b[p] + b[s], forward ? lead : trail)
    const size = mix(a[cs], b[cs], lead > 1 ? 1 : lead) * thick
    const cross = mix(a[cp] + a[cs] / 2, b[cp] + b[cs] / 2, lead > 1 ? 1 : lead) - size / 2
    const box = { [p]: start, [s]: Math.max(8, end - start), [cp]: cross, [cs]: size }
    return { offset, transform: `translate(${box.x}px, ${box.y}px)`, width: `${box.w}px`, height: `${box.h}px`, easing: 'cubic-bezier(.4,.1,.3,1)' }
  })
}

export default function SectionNav({ view, hasChanges, missing, disabled, onPick }) {
  const navRef = useRef(null)
  const indRef = useRef(null)
  const shineRef = useRef(null)
  const flowRef = useRef(null) // animación en curso

  useLayoutEffect(() => {
    const nav = navRef.current
    const ind = indRef.current
    const current = () => nav.querySelector('[aria-current="page"]')
    const target = () => { const c = current(); return c && { x: c.offsetLeft, y: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight } }
    // Dónde se ve el indicador AHORA (también a mitad de un desplazamiento), en las mismas coordenadas que las secciones.
    const seen = () => {
      const i = ind.getBoundingClientRect(), n = nav.getBoundingClientRect()
      return { x: i.left - n.left - nav.clientLeft, y: i.top - n.top - nav.clientTop, w: i.width, h: i.height }
    }
    const place = () => {
      const to = target()
      if (!to) return
      ind.style.width = `${to.w}px`
      ind.style.height = `${to.h}px`
      ind.style.transform = `translate(${to.x}px, ${to.y}px)`
      nav.dataset.ind = 'on'
    }
    const before = nav.dataset.ind === 'on' ? seen() : null
    flowRef.current?.cancel()
    place()
    const to = target()
    if (before && to && !reducedMotion() && (Math.abs(before.x - to.x) > 1 || Math.abs(before.y - to.y) > 1)) {
      flowRef.current = ind.animate(liquidFrames(before, to), { duration: 620 })
      shineRef.current?.animate(
        [{ translate: '-130% 0', opacity: 0 }, { opacity: 1, offset: 0.25 }, { translate: '330% 0', opacity: 0 }],
        { duration: 700, delay: 60, easing: 'ease-out' },
      )
    }
    // Las secciones cambian de ancho cuando aparece algún punto: se vuelven a medir también ellas.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    ro?.observe(nav)
    for (const tab of nav.querySelectorAll('.dn-cfg-tab')) ro?.observe(tab)
    return () => ro?.disconnect()
  }, [view])

  return (
    <nav className="dn-cfg-nav" aria-label="Secciones de Ajustes" data-tone={view} ref={navRef}>
      <span className="dn-cfg-ind" aria-hidden="true" data-testid="nav-indicator" ref={indRef}><i className="dn-cfg-shine" ref={shineRef} /></span>
      {SECTIONS.map((s) => (
        <button key={s.id} type="button" className="dn-cfg-tab" data-tone={s.id} aria-current={s.id === view ? 'page' : undefined} disabled={disabled} data-testid={`tab-${s.id}`} onClick={() => onPick(s.id)}>
          <span className="dn-cfg-tabico"><DonnieIcon name={s.icon} /></span>
          <span className="dn-cfg-tabtx">{s.label}</span>
          {missing(s.id) && <span className="dn-cfg-need" data-testid={`need-${s.id}`} title="Falta información"><span className="dn-sr">: falta información</span></span>}
          {hasChanges(s.id) && <span className="dn-cfg-dot" data-testid={`dirty-${s.id}`} title="Cambios sin guardar"><span className="dn-sr">, con cambios sin guardar</span></span>}
        </button>
      ))}
    </nav>
  )
}
