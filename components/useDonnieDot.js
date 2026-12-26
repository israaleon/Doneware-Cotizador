// components/useDonnieDot.js — el punto naranja de «Donnie.» viajando a la «i» (lo usan la marca del menú lateral y el banner de Inicio).
// - El destino se mide con las métricas reales de la tipografía en uso (canvas), sin coordenadas fijas.
// - La «i» pierde su propio punto solo mientras el naranja está sobre ella o a punto de estarlo (se pinta «ı» sin punto): nunca se ven dos puntos.
// - Solo se usa `transform`: la marca no cambia de tamaño ni de posición. Si se repite rápido, la gelatina no se reinicia ni se acumula.
// Quien lo usa decide CUÁNDO se mueve (mouse, temporizador) y bajo qué condiciones (ancho, movimiento reducido, pausa).
'use client'
import { useCallback, useEffect, useRef, useState } from 'react'

export function useDonnieDot() {
  const hostRef = useRef(null)
  const jellyRef = useRef(null)
  const giRef = useRef(null)
  const dtRef = useRef(null)
  const targetRef = useRef(null)
  const rafRef = useRef(0)
  const untilRef = useRef(0)
  const dotlessRef = useRef(false)
  const [dotless, setDotless] = useState(false)

  const measureTarget = useCallback(() => {
    const jelly = jellyRef.current, gi = giRef.current, dt = dtRef.current, host = hostRef.current
    if (!jelly || !gi || !dt || !host) return null
    const ctx = document.createElement('canvas').getContext('2d')
    if (!ctx) return null
    const cs = getComputedStyle(jelly)
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    const mi = ctx.measureText('i'), md = ctx.measureText('.'), ml = ctx.measureText('ı')
    const cx = (m) => (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2
    // Sin «ı» propia en la tipografía, la «i» conserva su punto y el naranja lo cubre (un poco más grande): sigue sin verse doble.
    const canSwap = Math.abs(ml.width - mi.width) < 0.01 && ml.actualBoundingBoxAscent < mi.actualBoundingBoxAscent - 1
    const t = {
      dx: gi.offsetLeft + cx(mi) - (dt.offsetLeft + cx(md)),
      dy: -(mi.actualBoundingBoxAscent - md.actualBoundingBoxAscent),
      r: Math.max(2.5, (md.actualBoundingBoxAscent + md.actualBoundingBoxDescent) / 2),
      canSwap,
    }
    host.style.setProperty('--dn-dx', t.dx.toFixed(2) + 'px')
    host.style.setProperty('--dn-dy', t.dy.toFixed(2) + 'px')
    host.style.setProperty('--dn-cover', canSwap ? '1' : '1.3')
    targetRef.current = t
    return t
  }, [])

  const syncGlyph = useCallback(() => {
    const t = targetRef.current, dt = dtRef.current
    if (!t || !dt || !t.canSwap) return
    const m = new DOMMatrix(getComputedStyle(dt).transform)
    const near = Math.hypot(m.e - t.dx, m.f - t.dy) < t.r * 2.2
    if (near !== dotlessRef.current) { dotlessRef.current = near; setDotless(near) }
  }, [])

  const watch = useCallback(() => {
    untilRef.current = performance.now() + 900
    if (rafRef.current) return
    const tick = () => {
      syncGlyph()
      rafRef.current = performance.now() < untilRef.current ? requestAnimationFrame(tick) : 0
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [syncGlyph])

  const go = useCallback(() => {
    if (!hostRef.current || !jellyRef.current) return
    measureTarget()
    hostRef.current.classList.add('dn-hot')
    const jelly = jellyRef.current
    if (!jelly.classList.contains('dn-jel')) jelly.classList.add('dn-jel') // si ya corre, no se reinicia ni se acumula
    watch()
  }, [measureTarget, watch])

  const back = useCallback(() => {
    if (!hostRef.current) return
    hostRef.current.classList.remove('dn-hot')
    watch()
  }, [watch])

  // Vuelta inmediata al estado estático (cambian el ancho o las preferencias).
  const reset = useCallback(() => {
    if (hostRef.current) hostRef.current.classList.remove('dn-hot')
    if (jellyRef.current) jellyRef.current.classList.remove('dn-jel')
    dotlessRef.current = false
    setDotless(false)
  }, [])

  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current) }, [])

  return { hostRef, jellyRef, giRef, dtRef, dotless, go, back, reset }
}
