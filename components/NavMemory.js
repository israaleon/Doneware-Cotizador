// components/NavMemory.js — N3-J: anota cuándo la navegación fue un «volver» (Atrás del navegador o router.back) para que Agenda y Mis cotizaciones
// recuperen sus filtros y posición solo en ese caso (lib/navReturn.js). No pinta nada.
'use client'
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { markPop, trackPath } from '@/lib/navReturn'

export default function NavMemory() {
  const pathname = usePathname()
  useEffect(() => { trackPath(pathname) }, [pathname])
  useEffect(() => {
    window.addEventListener('popstate', markPop)
    return () => window.removeEventListener('popstate', markPop)
  }, [])
  return null
}
