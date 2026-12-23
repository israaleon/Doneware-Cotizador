'use client'
// components/DonnieSelectPanel.js — panel desplegable compartido de TODOS los selectores de Donnie (N3-H).
//
// Un solo componente, montado una vez en el marco de la aplicación (AuthGate). Reemplaza únicamente la LISTA que el navegador dibuja al abrir un
// <select> de una sola opción dentro de .dn-shell: el <select> nativo sigue en su lugar y sigue siendo la fuente de verdad (su valor, su nombre
// accesible, sus eventos `change`, `disabled`, `aria-invalid`, el teclado con el control cerrado y los formularios no cambian). Por eso ninguna
// pantalla necesita cambiar su código: al elegir una opción se escribe el valor en el <select> y se emite el mismo `change` que emitiría el navegador.
//
// Teclado (con el panel abierto; el foco se queda en el <select>): ↑ ↓ Inicio Fin RePág AvPág mueven la opción resaltada · Enter o Espacio la eligen ·
// Escape cierra SIN elegir y NO cierra el diálogo que contenga al selector · Tab cierra y sigue el orden normal · letras = búsqueda por prefijo.
// Abrir con el control cerrado: clic, Espacio, Enter, Alt+↓/↑ o F4. Táctil: toque abre; las opciones miden ≥ 48 px; se elige con un toque y se puede desplazar la lista.
// Las filas visibles al abrir aparecen en orden, ROW_STEP_MS entre una y otra (la primera al abrir). Es solo opacidad: el panel mide lo mismo desde el principio y
// se puede elegir o usar el teclado desde el primer momento; la fila que se resalta con teclado o cursor se muestra enseguida. Con «reducir movimiento» no hay animación.
// El panel es `position: fixed` en <body>: no lo recorta ninguna tarjeta ni diálogo; se abre hacia arriba si abajo no cabe y se acota a la pantalla.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

const GAP = 6
const EDGE = 8
const MAX_H = 340
const ROW_STEP_MS = 100

// Solo selectores de una opción habilitados, dentro del marco Donnie o de un diálogo (los diálogos se montan con createPortal en <body>, fuera de .dn-shell, p. ej. «Gestionar enlace»).
function eligible(el) {
  return typeof HTMLSelectElement !== 'undefined' && el instanceof HTMLSelectElement
    && !el.multiple && !el.hasAttribute('size') && !el.disabled && !!el.closest('.dn-shell, [role="dialog"]')
}

function readItems(sel) {
  const items = []
  const push = (opt, group) => { if (!opt.hidden) items.push({ kind: 'option', idx: opt.index, value: opt.value, label: opt.text, disabled: opt.disabled || !!group?.disabled, selected: opt.selected }) }
  for (const child of sel.children) {
    if (child.tagName === 'OPTGROUP') {
      items.push({ kind: 'group', label: child.label })
      for (const opt of child.children) if (opt.tagName === 'OPTION') push(opt, child)
    } else if (child.tagName === 'OPTION') push(child)
  }
  return items
}

function accessibleName(sel) {
  const a = sel.getAttribute('aria-label')
  if (a) return a
  const by = sel.getAttribute('aria-labelledby')
  if (by) { const t = by.split(/\s+/).map((i) => document.getElementById(i)?.textContent || '').join(' ').trim(); if (t) return t }
  const l = sel.labels && sel.labels[0]
  return l ? l.textContent.trim() : ''
}

// Escribe el valor como lo haría el navegador (React escucha `change` en el propio <select>).
function commit(sel, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
  setter.call(sel, value)
  sel.dispatchEvent(new Event('input', { bubbles: true }))
  sel.dispatchEvent(new Event('change', { bubbles: true }))
}

// Aparición en orden de las filas que se ven al abrir; las que quedan fuera del panel ya están cuando se llega a ellas.
function staggerRows(panel) {
  const current = panel.querySelector('[data-active="1"]')
  if (current && current.scrollIntoView) current.scrollIntoView({ block: 'nearest' })
  const top = panel.scrollTop, bottom = top + panel.clientHeight
  let step = 0
  for (const row of panel.children) {
    if (row.offsetTop + row.offsetHeight <= top || row.offsetTop >= bottom) continue
    row.style.animationDelay = `${step * ROW_STEP_MS}ms`
    row.setAttribute('data-step', String(step))
    step += 1
  }
}

export default function DonnieSelectPanel() {
  const uid = useId()
  const [view, setView] = useState(null) // { items, active, name, kb, seq, moved } mientras está abierto
  const panelRef = useRef(null)
  const api = useRef({})

  useEffect(() => {
    let cur = null // { sel, items, buf, bufAt }
    let seq = 0 // cada apertura es un panel nuevo: se coloca y anima desde cero
    const id = `dn-selp-${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`

    const enabled = () => cur.items.map((it, i) => (it.kind === 'option' && !it.disabled ? i : -1)).filter((i) => i >= 0)
    const show = (active, kb, moved = true) => {
      cur.active = active
      const it = cur.items[active]
      if (it) cur.sel.setAttribute('aria-activedescendant', `${id}-${active}`)
      setView({ items: cur.items, active, name: accessibleName(cur.sel), kb: !!kb, seq: cur.seq, moved })
    }
    const close = () => {
      if (!cur) return
      const s = cur.sel
      s.removeAttribute('aria-activedescendant'); s.removeAttribute('data-dn-open'); s.setAttribute('aria-expanded', 'false')
      cur = null
      setView(null)
    }
    const open = (sel, kb) => {
      if (cur) close()
      const items = readItems(sel)
      if (!items.some((i) => i.kind === 'option')) return
      cur = { sel, items, buf: '', bufAt: 0, active: 0, seq: ++seq }
      sel.setAttribute('aria-haspopup', 'listbox'); sel.setAttribute('aria-expanded', 'true'); sel.setAttribute('aria-controls', id); sel.setAttribute('data-dn-open', '1')
      const selectedAt = items.findIndex((i) => i.kind === 'option' && i.selected && !i.disabled)
      const first = enabled()[0]
      show(selectedAt >= 0 ? selectedAt : first ?? 0, kb, false)
    }
    const choose = (i) => {
      if (!cur) return
      const it = cur.items[i]
      if (!it || it.kind !== 'option' || it.disabled) return
      const s = cur.sel
      const changed = s.value !== it.value || s.selectedIndex !== it.idx
      close()
      s.focus({ preventScroll: true })
      if (changed) commit(s, it.value)
    }
    const move = (to, kb = true) => {
      const list = enabled(); if (!list.length) return
      show(Math.max(list[0], Math.min(list[list.length - 1], to)), kb)
    }
    const step = (dir, kb = true) => {
      const list = enabled(); if (!list.length) return
      const pos = list.indexOf(cur.active)
      const next = pos < 0 ? list[dir > 0 ? 0 : list.length - 1] : list[Math.max(0, Math.min(list.length - 1, pos + dir))]
      show(next, kb)
    }
    api.current = { choose, hover: (i) => { if (cur && cur.active !== i) show(i, false) } }

    const reposition = () => {
      const p = panelRef.current
      if (!cur || !p) return
      const r = cur.sel.getBoundingClientRect()
      const vw = document.documentElement.clientWidth, vh = window.innerHeight
      if (r.bottom < 0 || r.top > vh) { close(); return }
      p.style.maxHeight = 'none'
      const natural = p.scrollHeight
      const below = vh - r.bottom - GAP - EDGE, above = r.top - GAP - EDGE
      const place = below >= Math.min(natural, 200) || below >= above ? 'below' : 'above'
      const room = Math.max(120, place === 'below' ? below : above)
      const h = Math.min(natural, MAX_H, room)
      const w = Math.min(Math.max(r.width, 180), vw - EDGE * 2)
      p.style.maxHeight = h + 'px'
      p.style.width = w + 'px'
      p.style.left = Math.max(EDGE, Math.min(r.left, vw - w - EDGE)) + 'px'
      p.style.top = (place === 'below' ? r.bottom + GAP : r.top - GAP - h) + 'px'
      p.dataset.place = place
      p.style.visibility = 'visible'
    }
    api.current.reposition = reposition

    let swallowTimer = 0
    const swallowNextClick = () => {
      const stop = (e) => { e.stopPropagation(); e.preventDefault(); window.removeEventListener('click', stop, true); clearTimeout(swallowTimer) }
      window.addEventListener('click', stop, true)
      swallowTimer = window.setTimeout(() => window.removeEventListener('click', stop, true), 500)
    }

    const onMouseDown = (e) => {
      const t = e.target
      if (!(t instanceof Element)) return
      if (panelRef.current && panelRef.current.contains(t)) { e.preventDefault(); return } // el foco se queda en el <select>
      const sel = t.closest('select')
      if (sel && eligible(sel) && e.button === 0) {
        e.preventDefault() // evita la lista nativa
        sel.focus({ preventScroll: true })
        if (cur && cur.sel === sel) close(); else open(sel, false)
        return
      }
      if (cur) { // clic fuera: solo cierra el panel y no activa lo que haya debajo (como la lista nativa)
        close()
        if (!(sel && !eligible(sel))) { e.preventDefault(); e.stopPropagation(); swallowNextClick() } // sin stopPropagation el fondo de un diálogo (onMouseDown) se cerraría con el mismo clic
      }
    }
    const onKeyDown = (e) => {
      if (cur) {
        const k = e.key
        const handled = () => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation() }
        if (k === 'Escape') { handled(); close(); return }
        if (k === 'Tab') { close(); return }
        if (k === 'ArrowDown') { handled(); if (e.altKey) { close(); return } step(1); return }
        if (k === 'ArrowUp') { handled(); if (e.altKey) { close(); return } step(-1); return }
        if (k === 'Home') { handled(); move(0); return }
        if (k === 'End') { handled(); move(cur.items.length - 1); return }
        if (k === 'PageDown') { handled(); const l = enabled(); move(l[Math.min(l.length - 1, l.indexOf(cur.active) + 8)]); return }
        if (k === 'PageUp') { handled(); const l = enabled(); move(l[Math.max(0, l.indexOf(cur.active) - 8)]); return }
        const typing = k === ' ' && !!cur.buf && Date.now() - cur.bufAt < 600 // un espacio dentro de una búsqueda por prefijo («Venta de…») no elige
        if (k === 'Enter' || (k === ' ' && !typing)) { handled(); choose(cur.active); return }
        if (k === 'F4') { handled(); close(); return }
        if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { // búsqueda por prefijo
          handled()
          const now = Date.now()
          cur.buf = (now - cur.bufAt < 600 ? cur.buf : '') + k.toLowerCase(); cur.bufAt = now
          const list = enabled()
          const from = list.indexOf(cur.active)
          const order = [...list.slice(from + (cur.buf.length === 1 ? 1 : 0)), ...list.slice(0, from + (cur.buf.length === 1 ? 1 : 0))]
          const hit = order.find((i) => cur.items[i].label.trim().toLowerCase().startsWith(cur.buf))
          if (hit !== undefined) show(hit, true)
        }
        return
      }
      const t = e.target
      if (t instanceof HTMLSelectElement && eligible(t)) {
        if (((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.altKey) || e.key === 'F4' || e.key === ' ' || e.key === 'Enter') {
          e.preventDefault(); e.stopPropagation()
          open(t, true)
        }
      }
    }
    const onKeyUp = (e) => { if (e.key === ' ' && e.target instanceof HTMLSelectElement && eligible(e.target)) e.preventDefault() } // Chrome abre su lista al soltar Espacio
    const onFocusOut = (e) => { if (cur && e.target === cur.sel) close() }
    const onScrollResize = (e) => {
      if (!cur) return
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) return
      reposition()
    }
    const onBlur = () => close()

    window.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('focusout', onFocusOut, true)
    window.addEventListener('scroll', onScrollResize, true)
    window.addEventListener('resize', onScrollResize)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('focusout', onFocusOut, true)
      window.removeEventListener('scroll', onScrollResize, true)
      window.removeEventListener('resize', onScrollResize)
      window.removeEventListener('blur', onBlur)
      clearTimeout(swallowTimer)
      close()
    }
  }, [uid])

  // Posición: después de pintar la lista (para medir su alto) y cada vez que se abre.
  const openSeq = view ? view.seq : 0
  useLayoutEffect(() => {
    const p = panelRef.current
    if (!openSeq || !p) return
    if (api.current.reposition) api.current.reposition()
    staggerRows(p)
  }, [openSeq])
  // La opción resaltada siempre queda a la vista.
  useEffect(() => {
    if (!view || !panelRef.current) return
    const el = panelRef.current.querySelector('[data-active="1"]')
    if (el && view.moved) el.setAttribute('data-lit', '1') // resaltada con teclado o cursor: se muestra ya, aunque no le haya llegado su turno
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' })
  }, [view])

  if (!view || typeof document === 'undefined') return null
  const base = `dn-selp-${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`
  return createPortal(
    <div key={view.seq} ref={panelRef} id={base} className="dn-selp" role="listbox" aria-label={view.name || undefined} data-testid="dn-select-panel" data-kb={view.kb ? '1' : '0'} style={{ visibility: 'hidden' }}>
      {view.items.map((it, i) => it.kind === 'group' ? (
        <div key={`g${i}`} className="dn-selp-g" role="presentation">{it.label}</div>
      ) : (
        <div
          key={`o${i}`} id={`${base}-${i}`} role="option" className="dn-selp-o"
          aria-selected={it.selected} aria-disabled={it.disabled || undefined}
          data-active={view.active === i ? '1' : undefined} data-selected={it.selected ? '1' : undefined} data-disabled={it.disabled ? '1' : undefined} data-value={it.value}
          onMouseMove={() => api.current.hover && api.current.hover(i)}
          onClick={() => api.current.choose && api.current.choose(i)}
        >
          <span className="dn-selp-t">{it.label}</span>
          {it.selected && (
            <svg className="dn-selp-ck" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8" /></svg>
          )}
        </div>
      ))}
    </div>,
    document.body,
  )
}
