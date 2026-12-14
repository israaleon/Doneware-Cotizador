// app/q/[token]/error.js — límite de errores de la página pública: mensaje genérico, sin detalles técnicos ni registro de nada.
// Idioma: solo la pista del enlace (&l=en); aquí no hay documento cargado.
'use client'
import { publicText } from '@/lib/publicText'

export default function PublicQuoteError({ reset }) {
  const en = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('l') === 'en'
  const t = publicText(en ? 'en' : 'es')
  return (
    <div lang={en ? 'en' : 'es'} style={{ maxWidth: 560, margin: '0 auto', padding: '48px 20px', fontFamily: 'inherit' }}>
      <h1 style={{ fontSize: 22, margin: '0 0 10px' }}>{t.boundaryTitle}</h1>
      <p style={{ color: '#5B6B7C', margin: '0 0 18px' }}>{t.boundaryText}</p>
      <button type="button" onClick={() => reset()} style={{ padding: '12px 18px', borderRadius: 8, border: 0, background: '#151B23', color: '#fff', fontSize: 15, cursor: 'pointer' }}>{t.retry}</button>
    </div>
  )
}
