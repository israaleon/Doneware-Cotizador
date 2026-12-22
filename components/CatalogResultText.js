// components/CatalogResultText.js — un resultado de «Buscar en el catálogo» (Cotizador): miniatura (si hay imagen), título y, si existe, descripción.
// Ambos textos se muestran plegados a 2 líneas (ver .dn-q-cname-t y .dn-q-cdesc en donnie.css). «Ver completo» aparece SOLO si se corta el título, la descripción
// o ambos, muestra los dos textos completos y se convierte en «Ver menos» (ver components/useClamped.js).
'use client'
import { useRef, useState } from 'react'
import useClamped from './useClamped'
import CatalogThumb from './CatalogThumb'

const LINES = 2 // debe coincidir con -webkit-line-clamp de .dn-q-cname-t y .dn-q-cdesc

export default function CatalogResultText({ name, description, imagePath }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const titleRef = useRef(null)
  const descRef = useRef(null)
  const cut = useClamped(box, [titleRef, descRef], LINES, [name, description, imagePath])

  const hasDesc = typeof description === 'string' && description.trim() !== ''
  return (
    <div className={`dn-q-cname${imagePath ? ' dn-q-cname-img' : ''}`}>
      {imagePath && <CatalogThumb path={imagePath} alt={`Imagen de ${name}`} size={48} />}
      <div className="dn-q-ctext" ref={box}>
        <div ref={titleRef} className={`dn-q-cname-t ${open ? 'is-open' : ''}`} title={name}>{name}</div>
        {hasDesc && <div ref={descRef} className={`dn-q-cdesc ${open ? 'is-open' : ''}`} title={description}>{description}</div>}
        {cut && (
          <button type="button" className="dn-q-more" aria-expanded={open} data-testid="result-more" onClick={() => setOpen((o) => !o)}>
            {open ? 'Ver menos' : 'Ver completo'}
          </button>
        )}
      </div>
    </div>
  )
}
