// components/DonnieModal.js — N3-C.2: diálogo modal accesible del sistema Donnie (alertdialog).
// Foco inicial dentro del diálogo, Tab atrapado, Escape = cancelar (salvo mientras está ocupado), el foco vuelve a quien lo abrió y no se desplaza la página de fondo.
// Opcionales (los usos anteriores no cambian): `role` ('alertdialog' por defecto), `className`, `dismissOnOverlay` (una pulsación completa sobre el fondo —bajar y soltar ahí—
// cancela y no llega a nada de lo que hay debajo) y `closeLabel` (muestra un botón «×» que cancela).
'use client'
import { useEffect, useRef } from 'react'
import DonnieIcon from './DonnieIcon'

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export default function DonnieModal({ open, title, icon = 'alert', tone = 'warn', onCancel, busy = false, children, actions, id = 'dn-modal', role = 'alertdialog', className = '', dismissOnOverlay = false, closeLabel = '' }) {
  const ref = useRef(null)
  const downOnOverlay = useRef(false)
  const cancelRef = useRef(onCancel)
  useEffect(() => { cancelRef.current = onCancel })

  useEffect(() => {
    if (!open) return undefined
    const previous = document.activeElement
    const node = ref.current
    const first = node && node.querySelector('[data-autofocus]')
    ;(first || (node && node.querySelector(FOCUSABLE)) || node)?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => {
      if (!node) return
      if (e.key === 'Escape') { e.stopPropagation(); if (!busy && cancelRef.current) cancelRef.current(); return }
      if (e.key !== 'Tab') return
      const items = [...node.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null)
      if (!items.length) { e.preventDefault(); node.focus(); return }
      const a = items[0], z = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === a || document.activeElement === node)) { e.preventDefault(); z.focus() }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.body.style.overflow = overflow
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus()
    }
  }, [open, busy])

  if (!open) return null
  return (
    <div
      className="dn-modal-ov" data-testid="modal-overlay"
      onMouseDown={dismissOnOverlay ? (e) => { downOnOverlay.current = e.target === e.currentTarget } : undefined}
      onClick={dismissOnOverlay ? (e) => { const direct = e.target === e.currentTarget && downOnOverlay.current; downOnOverlay.current = false; if (direct) { e.preventDefault(); e.stopPropagation(); if (!busy && cancelRef.current) cancelRef.current() } } : undefined}
    >
      <div ref={ref} className={`dn-modal${className ? ' ' + className : ''}`} role={role} aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} tabIndex={-1} aria-busy={busy}>
        {closeLabel && <button type="button" className="dn-modal-x" aria-label={closeLabel} data-testid="modal-close" disabled={busy} onClick={() => cancelRef.current && cancelRef.current()}><DonnieIcon name="close" /></button>}
        <div className={`dn-modal-badge ${tone === 'danger' ? 'is-danger' : ''}`}><DonnieIcon name={icon} /></div>
        <h3 id={`${id}-t`}>{title}</h3>
        <div id={`${id}-d`} className="dn-modal-body">{children}</div>
        <div className="dn-modal-actions">{actions}</div>
      </div>
    </div>
  )
}
