// components/DonnieReveal.js — aparición progresiva COMPARTIDA de tarjetas y registros en todo Donnie (montado una vez en AuthGate).
// Cada tarjeta o renglón aparece al entrar en pantalla. Los que comparten renglón (misma altura en una cuadrícula) aparecen juntos y el renglón siguiente
// empieza ROW_STEP ms después. Es mejora progresiva: sin IntersectionObserver o con «reducir movimiento» no se marca nada y todo se ve desde el principio.
// Solo toca atributos de presentación (`data-rv`, `--rv-d`; estilos en app/donnie-motion.css); no cambia datos ni estado de React, así que las pantallas no
// necesitan código propio. Al recibir el foco del teclado, un elemento aún oculto se muestra de inmediato.
'use client'
import { useLayoutEffect } from 'react'

export const ROW_STEP_MS = 60
export const REVEAL_SELECTOR = [
  '.dn-tile', '.dn-kpi:not(.dn-kpi-skel)', '.dn-recent > li', // Inicio
  '.dn-entry-card', '.dn-type-card', // Cotizador y Nueva cotización
  '.dn-card', '.panel', // tarjetas de sección (Borradores, detalle de cliente y de servicio, Ajustes, ARCO…)
  '.dn-h-row', '.dn-d-row', '.dn-c-row', '.dn-k-row', '.dn-cd-q', '.dn-cd-item', '.datatable tbody tr', // registros
  '.dn-a-card', '.dn-a-pick', // Agenda de servicios
].join(', ')

export default function DonnieReveal() {
  useLayoutEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return undefined
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined

    const io = new IntersectionObserver((entries) => {
      const seen = entries.filter((e) => e.isIntersecting && e.target.getAttribute('data-rv') === '0')
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
      let row = -1, rowTop = -Infinity
      for (const e of seen) {
        if (e.boundingClientRect.top - rowTop > 8) { row += 1; rowTop = e.boundingClientRect.top } // nuevo renglón visual
        reveal(e.target, row * ROW_STEP_MS)
      }
    }, { threshold: 0 })

    function reveal(el, delay) {
      io.unobserve(el)
      if (el.getAttribute('data-rv') !== '0') return
      el.style.setProperty('--rv-d', `${delay}ms`)
      el.setAttribute('data-rv', '1')
    }
    // Solo el área de contenido de la aplicación; los diálogos tienen su propia entrada.
    function watch(el) {
      if (el.hasAttribute('data-rv') || !el.closest('.dn-shell .main') || el.closest('[role="dialog"], [role="alertdialog"]')) return
      el.setAttribute('data-rv', '0')
      io.observe(el)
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
      if (e.animationName !== 'dn-rv' || e.target.getAttribute('data-rv') !== '1') return
      e.target.setAttribute('data-rv', 'done')
      e.target.style.removeProperty('--rv-d')
    }
    document.addEventListener('focusin', onFocus)
    document.addEventListener('animationend', onEnd, true)

    return () => {
      mo.disconnect()
      io.disconnect()
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('animationend', onEnd, true)
      document.querySelectorAll('[data-rv="0"]').forEach((el) => el.removeAttribute('data-rv'))
    }
  }, [])
  return null
}
