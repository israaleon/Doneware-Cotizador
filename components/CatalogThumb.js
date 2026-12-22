// components/CatalogThumb.js — miniatura de una imagen privada del catálogo. Se ve completa (object-fit: contain), sin recortar ni deformar.
'use client'
import { useEffect, useState } from 'react'
import { getImageUrl } from '@/lib/catalogImages'

export default function CatalogThumb({ path, alt = '', size = 56 }) {
  const [state, setState] = useState({ path: null, url: null })
  useEffect(() => {
    let live = true
    getImageUrl(path).then((url) => { if (live) setState({ path, url }) })
    return () => { live = false }
  }, [path])
  const ready = state.path === path
  return (
    <span className="dn-thumb" style={{ width: size, height: size, flexBasis: size }} data-testid="miniatura" data-state={!ready ? 'loading' : state.url ? 'ready' : 'error'}>
      {ready && state.url && <img src={state.url} alt={alt} />}
      {ready && !state.url && <span className="dn-thumb-fail" role="img" aria-label="No se pudo cargar la imagen" title="No se pudo cargar la imagen">!</span>}
    </span>
  )
}
