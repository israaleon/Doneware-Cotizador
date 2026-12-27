// components/NegocioMotion.js — cifras y gráficas de «Mi negocio» que crecen desde cero hasta su valor real.
// Cada tarjeta, dona y la tendencia tiene su propio <Grow>: un reloj para sus números y sus gráficas. Arranca cuando ya se ve buena parte de ESE elemento
// (no de la sección que lo contiene) y solo se repite si cambian sus datos (`clock`) o se vuelve a cargar la pantalla: desplazarse o regresar de un detalle
// no lo reinicia. Con «reducir movimiento» el avance es siempre 1. Los lectores de pantalla reciben solo el valor final.
'use client'
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { COUNT_MS } from '@/lib/kpiScale'

const REDUCE = '(prefers-reduced-motion: reduce)'
const subscribe = (notify) => {
  const query = window.matchMedia(REDUCE)
  query.addEventListener('change', notify)
  return () => query.removeEventListener('change', notify)
}
const useReducedMotion = () => useSyncExternalStore(subscribe, () => window.matchMedia(REDUCE).matches, () => false)

// Fracción que debe verse para empezar (de su alto, o del espacio libre si el elemento es más alto que la pantalla).
const ENOUGH = 0.6
const STEPS = Array.from({ length: 21 }, (_, i) => i / 20)

// Alto que tapan las barras fijas del móvil: lo que queda debajo de ellas no se está viendo.
function covered() {
  const shown = (el) => el && getComputedStyle(el).display !== 'none'
  const head = document.querySelector('.dn-mtop')
  const bar = document.querySelector('.dn-bottombar')
  return {
    top: shown(head) ? Math.round(head.getBoundingClientRect().height) : 0,
    bottom: shown(bar) ? Math.max(0, Math.round(window.innerHeight - bar.getBoundingClientRect().top)) : 0,
  }
}

// Llama `begin` una vez, cuando `el` se ve lo suficiente. Devuelve cómo cancelarlo.
function whenSeen(el, begin) {
  if (typeof IntersectionObserver === 'undefined') { begin(); return () => {} }
  const { top, bottom } = covered()
  const observer = new IntersectionObserver((entries) => {
    const seen = entries.some((e) => {
      if (!e.isIntersecting) return false
      const room = e.rootBounds ? e.rootBounds.height : window.innerHeight - top - bottom
      return e.intersectionRect.height >= Math.min(e.boundingClientRect.height, room) * ENOUGH - 1
    })
    if (!seen) return
    observer.disconnect()
    begin()
  }, { threshold: STEPS, rootMargin: `-${top}px 0px -${bottom}px 0px` })
  observer.observe(el)
  return () => observer.disconnect()
}

const Progress = createContext(1)
export const useProgress = () => useContext(Progress)

// `played`: último `clock` que este elemento terminó de animar (vive en la pantalla, sobrevive a abrir y cerrar un detalle). `onPlayed` debe ser estable.
// `watch`: parte interior que hay que ver para empezar (la gráfica); sin él, el elemento entero.
export function Grow({ id, clock, played, onPlayed, watch, children, ...props }) {
  const ref = useRef(null)
  const reduced = useReducedMotion()
  const [run, setRun] = useState({ clock: null, p: 0 })
  const done = played === clock
  const progress = reduced || done ? 1 : run.clock === clock ? run.p : 0

  useEffect(() => {
    if (reduced || done) return undefined
    let frame = 0
    let start = null
    const tick = (time) => {
      if (start === null) { start = time; onPlayed(id, null) } // empezó otro recorrido: volver a los filtros anteriores también se anima
      const t = Math.min(1, (time - start) / COUNT_MS)
      setRun({ clock, p: 1 - (1 - t) ** 3 })
      if (t < 1) frame = requestAnimationFrame(tick)
      else onPlayed(id, clock)
    }
    const target = (watch && ref.current.querySelector(watch)) || ref.current
    const stop = whenSeen(target, () => { frame = requestAnimationFrame(tick) })
    return () => { stop(); cancelAnimationFrame(frame) }
  }, [id, clock, reduced, done, onPlayed, watch])

  return <div ref={ref} {...props} data-grow={progress >= 1 ? 'done' : progress > 0 ? 'run' : 'wait'}><Progress value={progress}>{children}</Progress></div>
}

// Cifra que cuenta. `format` es el mismo que pinta el valor final: conserva moneda, separadores y decimales.
export function Count({ value, format = String }) {
  const p = useProgress()
  const final = format(value)
  if (p >= 1) return final
  const partial = Number.isInteger(value) ? Math.round(value * p) : Math.round(value * p * 10) / 10
  return <><span aria-hidden="true">{format(partial)}</span><span className="dn-sr">{final}</span></>
}
