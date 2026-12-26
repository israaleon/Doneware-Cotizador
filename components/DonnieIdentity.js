// components/DonnieIdentity.js — N2 (ronda Donnie): nombre y logo de la empresa (configuración existente) y correo de la sesión, cargados UNA vez
// para todo el marco interno. Sin sesión (p. ej. /login) no consulta nada. Un fallo no rompe ninguna pantalla: el marco muestra una representación neutral.
// Ajustes entrega con publish() la fila que el servidor acaba de confirmar, para que el nombre y el logo cambien sin recargar.
// `pending` = secciones de Ajustes a las que les falta información (punto del menú). Se relee al cambiar de pantalla y al volver a la ventana, así que
// refleja lo que otra persona o navegador haya guardado.
'use client'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { cleanCompanyName, cleanLogoUrl, loadCompanyIdentity, loadSessionEmail } from '@/lib/companyIdentity'
import { sectionGaps } from '@/lib/settingsStatus'

// status: 'loading' | 'ready' | 'error'  (ready con name '' = la empresa aún no tiene nombre en Ajustes)
const IdentityContext = createContext({ status: 'loading', name: '', logoUrl: '', email: '', pending: [], publish: () => {} })
export const useIdentity = () => useContext(IdentityContext)

export function IdentityProvider({ enabled, children }) {
  const pathname = usePathname()
  const [state, setState] = useState({ status: 'loading', name: '', logoUrl: '', email: '' })
  // Un fallo se reintenta al cambiar de pantalla (la sesión pudo renovarse); una carga correcta no se repite.
  const retryKey = state.status === 'error' ? pathname : 'once'

  const published = useRef(false) // lo publicado desde Ajustes es más nuevo que la carga inicial
  const [pending, setPending] = useState([])
  const turn = useRef(0) // una respuesta atrasada nunca pisa a una más nueva

  useEffect(() => {
    if (!enabled) return undefined
    const read = async () => {
      const mine = ++turn.current
      try {
        const { data, error } = await supabase.from('app_config').select('*').eq('id', 1).single()
        if (mine === turn.current && !error && data) setPending(Object.keys(sectionGaps(data)))
      } catch { /* sin conexión: se conserva lo último sabido */ }
    }
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [enabled, pathname])

  useEffect(() => {
    if (!enabled) return undefined
    let active = true
    Promise.all([loadCompanyIdentity(supabase), loadSessionEmail(supabase)]).then(([company, email]) => {
      if (!active) return
      if (published.current) { setState((s) => ({ ...s, email })); return }
      setState(company.ok ? { status: 'ready', name: company.name, logoUrl: company.logoUrl, email } : { status: 'error', name: '', logoUrl: '', email })
    })
    return () => { active = false }
  }, [enabled, retryKey])

  const publish = useCallback((row) => {
    if (!row) return
    published.current = true
    turn.current += 1
    setPending(Object.keys(sectionGaps(row)))
    setState((s) => ({ ...s, status: 'ready', name: cleanCompanyName(row.company_name), logoUrl: cleanLogoUrl(row.logo_url) }))
  }, [])
  const value = useMemo(() => ({ ...state, pending, publish }), [state, pending, publish])

  return <IdentityContext.Provider value={value}>{children}</IdentityContext.Provider>
}
