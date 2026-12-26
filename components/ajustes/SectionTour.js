// components/ajustes/SectionTour.js — N3-K1: guía paso a paso que se abre después de reiniciar una sección. No bloquea la pantalla: se puede
// escribir en el campo resaltado mientras está abierta. Teclado: Intro en los botones, Escape la salta. Con «reducir movimiento» no hay desplazamiento suave.
// «Saltar tutorial» solo cierra la guía: las validaciones del guardado no cambian.
'use client'
import { useEffect, useRef, useState } from 'react'
import { TOURS } from '@/lib/settingsTour'
import { reducedMotion } from './SectionNav'

const targetOf = (step) => {
  const el = document.querySelector(`.dn-cfg ${step.target}`)
  return el && step.wrap ? el.closest(step.wrap) || el : el
}

export default function SectionTour({ section, onClose }) {
  const [steps, setSteps] = useState([])
  const [at, setAt] = useState(0)
  const nextRef = useRef(null)
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })

  // Los pasos se eligen cuando la sección ya está en pantalla (una tarjeta como la de Google termina de cargar un momento después).
  useEffect(() => {
    const pick = () => setSteps((old) => {
      const found = (TOURS[section] || []).filter((s) => targetOf(s))
      return found.length === old.length ? old : found
    })
    const first = setTimeout(pick, 0)
    const later = setTimeout(pick, 700)
    return () => { clearTimeout(first); clearTimeout(later) }
  }, [section])

  const step = steps[Math.min(at, steps.length - 1)]
  useEffect(() => {
    if (!step) return undefined
    const el = targetOf(step)
    if (!el) return undefined
    el.setAttribute('data-tour-target', '1')
    el.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
    nextRef.current?.focus({ preventScroll: true })
    return () => el.removeAttribute('data-tour-target')
  }, [step])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.dn-modal')) closeRef.current() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  if (!step) return null
  const index = steps.indexOf(step)
  const last = index === steps.length - 1
  return (
    <aside className="dn-cfg-tour" role="dialog" aria-modal="false" aria-labelledby="dn-cfg-tour-t" data-testid="tour">
      <p className="dn-cfg-tour-n" data-testid="tour-progress">Paso {index + 1} de {steps.length}</p>
      <div aria-live="polite" key={step.id}>
        <h3 id="dn-cfg-tour-t" data-testid="tour-title">{step.title}</h3>
        <p><b>Para qué sirve: </b>{step.what}</p>
        <p><b>Cómo llenarlo: </b>{step.how}</p>
      </div>
      <div className="dn-cfg-tour-acts">
        <button type="button" className="dn-h-btn dn-cfg-tour-skip" data-testid="tour-skip" onClick={onClose}>Saltar tutorial</button>
        {index > 0 && <button type="button" className="dn-h-btn" data-testid="tour-prev" onClick={() => setAt(index - 1)}>Anterior</button>}
        <button type="button" className="dn-h-btn dn-h-primary" data-testid="tour-next" ref={nextRef} onClick={() => (last ? onClose() : setAt(index + 1))}>{last ? 'Terminar' : 'Siguiente'}</button>
      </div>
    </aside>
  )
}
