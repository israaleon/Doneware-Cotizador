// components/DonnieReveal.js — aparición progresiva COMPARTIDA de tarjetas y registros en todo Donnie (montado una vez en AuthGate).
// Cada tarjeta o renglón aparece al entrar en pantalla. Los que comparten renglón (misma altura en una cuadrícula) aparecen juntos y el renglón siguiente
// empieza ROW_STEP ms después. Es mejora progresiva: sin IntersectionObserver o con «reducir movimiento» no se marca nada y todo se ve desde el principio.
// Solo toca atributos de presentación (`data-rv`, `--rv-d`; estilos en app/donnie-motion.css); no cambia datos ni estado de React, así que las pantallas no
// necesitan código propio. Al recibir el foco del teclado, un elemento aún oculto se muestra de inmediato.
// Dentro de un contenedor con `data-rv-replay` (Mi negocio) la aparición se repite al volver a entrar, bajando o subiendo: solo se reinicia cuando la
// tarjeta salió por completo de la pantalla y reaparece cuando ya asoma 24 px, así nunca parpadea mientras está a la vista.
'use client'
import { useLayoutEffect } from 'react'

export const ROW_STEP_MS = 60
export const REVEAL_SELECTOR = [
  '.dn-tile', '.dn-kpi:not(.dn-kpi-skel)', '.dn-recent > li', // Inicio
  '.dn-entry-card', '.dn-type-card', // Cotizador y Nueva cotización
  '.dn-card', '.panel', // tarjetas de sección (Borradores, detalle de cliente y de servicio, Ajustes, ARCO…)
  '.dn-h-row', '.dn-d-row', '.dn-c-row', '.dn-k-row', '.dn-cd-q', '.dn-cd-item', '.datatable tbody tr', // registros
  '.dn-a-card', '.dn-a-pick', // Agenda de servicios
  '.dn-n-row', // detalle de Mi negocio
].join(', ')

export default function DonnieReveal() {
  useLayoutEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return undefined
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined

    // Sentido del último desplazamiento. Solo lo usa la aparición repetida (Mi negocio): al subir, la tarjeta entra desde arriba y primero la más cercana a lo
    // que ya se ve. En las demás pantallas el orden es siempre de arriba abajo.
    let upward = false
    let lastY = window.scrollY
    const onScroll = () => { if (window.scrollY !== lastY) { upward = window.scrollY < lastY; lastY = window.scrollY } }
    window.addEventListener('scroll', onScroll, { passive: true })
    const enter = (entries, observer) => {
      const backwards = upward && observer === again
      const seen = entries.filter((e) => e.isIntersecting && e.target.getAttribute('data-rv') === '0')
      seen.sort((a, b) => (backwards ? -1 : 1) * (a.boundingClientRect.top - b.boundingClientRect.top))
      let row = -1, rowTop = null
      for (const e of seen) {
        if (rowTop === null || Math.abs(e.boundingClientRect.top - rowTop) > 8) { row += 1; rowTop = e.boundingClientRect.top } // nuevo renglón visual
        if (replays(e.target)) e.target.setAttribute('data-rv-from', upward ? 'top' : 'bottom')
        reveal(e.target, row * ROW_STEP_MS)
      }
    }
    const io = new IntersectionObserver(enter, { threshold: 0 })
    const again = new IntersectionObserver(enter, { threshold: 0, rootMargin: '-24px 0px' })
    const left = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting || !['1', 'done'].includes(e.target.getAttribute('data-rv'))) continue
        e.target.setAttribute('data-rv', '0')
        e.target.style.removeProperty('--rv-d')
      }
    }, { threshold: 0 })
    const replays = (el) => !!el.closest('[data-rv-replay]')

    function reveal(el, delay) {
      if (!replays(el)) io.unobserve(el)
      if (el.getAttribute('data-rv') !== '0') return
      el.style.setProperty('--rv-d', `${delay}ms`)
      el.setAttribute('data-rv', '1')
    }
    // Solo el área de contenido de la aplicación; los diálogos tienen su propia entrada.
    function watch(el) {
      if (el.hasAttribute('data-rv') || !el.closest('.dn-shell .main') || el.closest('[role="dialog"], [role="alertdialog"]')) return
      el.setAttribute('data-rv', '0')
      if (replays(el)) { again.observe(el); left.observe(el) } else io.observe(el)
    }
    function scan(node) {
      if (node.matches(REVEAL_SELECTOR)) watch(node)
      node.querySelectorAll(REVEAL_SELECTOR).forEach(watch)
    }

    scan(document.body)
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) scan(n)
    })
    mo.observe(document.body, { childList: true, subtree: true })

    const onFocus = (e) => {
      for (let el = e.target.closest && e.target.closest('[data-rv="0"]'); el; el = el.parentElement && el.parentElement.closest('[data-rv="0"]')) reveal(el, 0)
    }
    // Terminada la aparición se quita la animación: mover el nodo o volver a mostrarlo no la repite.
    const onEnd = (e) => {
      if (!['dn-rv', 'dn-rv-down'].includes(e.animationName) || e.target.getAttribute('data-rv') !== '1') return
      e.target.setAttribute('data-rv', 'done')
      e.target.style.removeProperty('--rv-d')
    }
    document.addEventListener('focusin', onFocus)
    document.addEventListener('animationend', onEnd, true)

    return () => {
      mo.disconnect()
      io.disconnect()
      again.disconnect()
      left.disconnect()
      window.removeEventListener('scroll', onScroll)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('animationend', onEnd, true)
      document.querySelectorAll('[data-rv="0"]').forEach((el) => el.removeAttribute('data-rv'))
    }
  }, [])
  return null
}
