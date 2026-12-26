// components/DonnieBrand.js — marca «Donnie.» del menú lateral, con su animación de escritorio.
//
// Animación (solo escritorio ≥1280 px con mouse y SIN «movimiento reducido»): al entrar el mouse, el punto naranja (el mismo «.» de la marca) viaja
// del final de la palabra al punto de la «i» y se queda ahí; «Donnie» hace una gelatina breve, una sola vez por entrada. Al salir, el punto regresa.
// El movimiento en sí vive en components/useDonnieDot.js (lo comparte el banner de Inicio).
// - Con movimiento reducido (o sin mouse) la marca queda estática. En tablet (carril) solo se muestra «D.» y en móvil la marca es estática.
'use client'
import { useEffect } from 'react'
import { useDonnieDot } from './useDonnieDot'

const MOTION_QUERY = '(min-width:1280px) and (hover:hover) and (prefers-reduced-motion:no-preference)'
const motionOK = () => typeof matchMedia === 'function' && matchMedia(MOTION_QUERY).matches

export default function DonnieBrand() {
  const { hostRef, jellyRef, giRef, dtRef, dotless, go, back, reset } = useDonnieDot()

  // Si la ventana deja de cumplir las condiciones (se achica, cambia la preferencia), la marca vuelve a su estado estático.
  useEffect(() => {
    const onResize = () => { if (!motionOK()) reset() }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [reset])

  return (
    <div className="dn-brand" ref={hostRef} onMouseEnter={() => { if (motionOK()) go() }} onMouseLeave={back}>
      <div className="dn-word">
        <span className="dn-sr">Donnie</span>
        <span className="dn-jelly" ref={jellyRef} aria-hidden="true" onAnimationEnd={(e) => e.currentTarget.classList.remove('dn-jel')}>
          D<span className="dn-rest">onn<span ref={giRef}>{dotless ? 'ı' : 'i'}</span>e</span><i className="dn-dot" ref={dtRef}>.</i>
        </span>
      </div>
      <div className="dn-lema">Nunca fue tan fácil gestionar tu negocio</div>
    </div>
  )
}
