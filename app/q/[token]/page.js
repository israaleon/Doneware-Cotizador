// app/q/[token]/page.js — página pública de una cotización (Fase 6.7 / bloque 6). Única ruta sin sesión (ver lib/publicRoutes.js).
// Componente de servidor mínimo: no consulta datos ni registra nada; entrega el token y la pista ?v= al componente de cliente, que
// usa solo la API existente. Cabeceras no-store / noindex / no-referrer: next.config.ts (source /q/:path*) y metadatos de abajo.
import PublicQuote from './PublicQuote'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ searchParams }) {
  // Idioma: solo la pista del enlace (&l=en) para el título; el documento ya cargado manda sobre ella dentro de la página.
  const sp = (await searchParams) || {}
  return {
    title: sp.l === 'en' ? 'Quote' : 'Cotización',
    robots: { index: false, follow: false, nocache: true, noarchive: true },
    referrer: 'no-referrer',
  }
}

export default async function PublicQuotePage({ params, searchParams }) {
  const { token } = await params
  const sp = (await searchParams) || {}
  // Pista de versión (?v=): solo experiencia de usuario; la base decide con la revisión enviada. Se acota y se ignora si no es texto.
  const hint = typeof sp.v === 'string' ? sp.v.slice(0, 32) : ''
  // Pista de idioma (&l=en): solo vale para los estados sin documento (cargando, enlace no válido, vencida…). Con documento manda su idioma.
  const hintLang = sp.l === 'en' ? 'en' : 'es'
  return <PublicQuote token={String(token).slice(0, 128)} hint={hint} hintLang={hintLang} />
}
