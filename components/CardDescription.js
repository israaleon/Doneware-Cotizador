// components/CardDescription.js — descripción en la tarjeta o fila de Catálogo y precios (productos y servicios): plegada a 2 líneas y, SOLO si se corta,
// con «Ver completo» / «Ver menos».
'use client'
import { useRef, useState } from 'react'
import useClamped from './useClamped'

const LINES = 2 // debe coincidir con -webkit-line-clamp de .dn-k-desc

export default function CardDescription({ text }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const ref = useRef(null)
  const cut = useClamped(box, [ref], LINES, [text])
  return (
    <div ref={box}>
      <div ref={ref} className={`dn-k-desc${open ? ' is-open' : ''}`} data-testid="producto-descripcion" title={text}>{text}</div>
      {cut && (
        <button type="button" className="dn-q-more dn-k-more" aria-expanded={open} data-testid="producto-ver-mas" onClick={() => setOpen((o) => !o)}>
          {open ? 'Ver menos' : 'Ver completo'}
        </button>
      )}
    </div>
  )
}
