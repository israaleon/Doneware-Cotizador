// components/DonnieHero.js — banner de Inicio: logotipo «Donnie.» (con el recorrido de su punto), lema, accesos a los módulos principales,
// fondo en movimiento suave y demostración de las herramientas. Un solo botón pausa todo el movimiento del banner; con «reducir movimiento» del
// sistema no hay nada que pausar: todo queda quieto y los pasos de la demostración se recorren a mano.
'use client'
import { useEffect, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { moduleById } from '@/lib/donnieNav'
import { announceSoon } from './DonnieToast'
import { useDonnieDot } from './useDonnieDot'
import DonnieDemo from './DonnieDemo'
import DonnieIcon from './DonnieIcon'

const REDUCED = '(prefers-reduced-motion: reduce)'
const subscribe = (cb) => { const m = window.matchMedia(REDUCED); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) }
const useReducedMotion = () => useSyncExternalStore(subscribe, () => window.matchMedia(REDUCED).matches, () => false)

// Cada cuánto viaja el punto y cuánto se queda sobre la «i».
const HOP_EVERY_MS = 7000
const HOP_STAY_MS = 2600

function HeroLogo({ playing }) {
  const { hostRef, jellyRef, giRef, dtRef, dotless, go, back, reset } = useDonnieDot()

  useEffect(() => {
    if (!playing) return undefined
    let stay = 0
    const hop = () => { if (document.hidden) return; go(); clearTimeout(stay); stay = setTimeout(back, HOP_STAY_MS) }
    const first = setTimeout(hop, 900)
    const every = setInterval(hop, HOP_EVERY_MS)
    window.addEventListener('resize', reset)
    return () => { clearTimeout(first); clearTimeout(stay); clearInterval(every); window.removeEventListener('resize', reset); back() }
  }, [playing, go, back, reset])

  return (
    <span className="dn-hlogo" ref={hostRef} data-testid="hero-logo">
      <span className="dn-sr">Donnie</span>
      <span className="dn-jelly" ref={jellyRef} aria-hidden="true" onAnimationEnd={(e) => e.currentTarget.classList.remove('dn-jel')}>
        Donn<span ref={giRef}>{dotless ? 'ı' : 'i'}</span>e<i className="dn-dot" ref={dtRef}>.</i>
      </span>
    </span>
  )
}

export default function DonnieHero() {
  const [paused, setPaused] = useState(false)
  const reduced = useReducedMotion()
  const playing = !paused && !reduced

  return (
    <section className="dn-hero" aria-labelledby="dn-h1" data-motion={playing ? 'on' : 'off'}>
      <div className="dn-hero-glow" aria-hidden="true"><span /><span /><span /></div>
      <div className="dn-hero-main">
        <div className="dn-hero-brand"><span className="dn-eyebrow">Bienvenido a</span><HeroLogo playing={playing} /></div>
        <h1 id="dn-h1">Nunca fue tan fácil gestionar tu negocio</h1>
        <p>Cotiza, da seguimiento a tus clientes y agenda tus servicios desde un solo lugar.</p>
        <div className="dn-hero-soon" role="group" aria-label="Módulos principales">
          {['mi-negocio', 'operaciones'].map(moduleById).map((m) => (m.state === 'ok' ? (
            <Link key={m.id} href={m.href} className="dn-hbtn dn-hbtn-go">
              <DonnieIcon name={m.icon} /><span>{m.label}<small>Ver tablero</small></span>
            </Link>
          ) : (
            <button key={m.id} type="button" className="dn-hbtn" aria-disabled="true" aria-label={`${m.label}, próximamente`} onClick={() => announceSoon(m.label)}>
              <DonnieIcon name={m.icon} /><span>{m.label}<small>Próximamente</small></span>
            </button>
          )))}
        </div>
        {!reduced && (
          <button type="button" className="dn-hero-pause" aria-pressed={paused} data-testid="hero-pause" onClick={() => setPaused((p) => !p)}>
            <DonnieIcon name={paused ? 'play' : 'pause'} />{paused ? 'Reanudar animaciones' : 'Pausar animaciones'}
          </button>
        )}
      </div>
      <DonnieDemo playing={playing} />
    </section>
  )
}
