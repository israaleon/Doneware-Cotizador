// components/useServiceLeave.js — N3-J (ajuste 1): «Regresar» de los flujos de servicio (alta, detalle, edición) con aviso de cambios sin guardar.
// Reutiliza lib/unsavedGuard.js (el mismo que protege al Cotizador): el menú, la barra superior y el avatar ya consultan ese guardián, así que salir por
// cualquiera de ellos con cambios pendientes también pregunta. Además se avisa al cerrar/recargar la pestaña (beforeunload). El botón «Regresar» vuelve al
// origen (Agenda o Mis cotizaciones) con router.back() cuando hay un origen conocido; si no, a la lista por defecto (lib/navReturn.js).
'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { registerUnsavedGuard, registerLeaveInterceptor } from '@/lib/unsavedGuard'
import { goReturn } from '@/lib/navReturn'
import DonnieModal from './DonnieModal'

export function useServiceLeave(dirty, fallback = '/servicios') {
  const router = useRouter()
  const dirtyRef = useRef(dirty)
  const [ask, setAsk] = useState(null)               // { resolve } mientras el modal de salida está abierto
  const askRef = useRef(null)
  useEffect(() => { dirtyRef.current = dirty })
  useEffect(() => { askRef.current = ask })

  const askUser = useCallback(() => new Promise((resolve) => {
    if (askRef.current) askRef.current.resolve(false)   // una pregunta anterior sin responder se da por «quedarse»
    setAsk({ resolve })
  }), [])

  useEffect(() => {
    registerUnsavedGuard(() => dirtyRef.current)
    registerLeaveInterceptor(() => askUser())
    const onBeforeUnload = (e) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      registerUnsavedGuard(null)
      registerLeaveInterceptor(null)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [askUser])

  const answer = (ok) => { if (ask) ask.resolve(ok); setAsk(null) }

  // Regresar: pregunta solo si hay cambios sin guardar.
  const goBack = useCallback(async () => {
    if (dirtyRef.current && !(await askUser())) return
    goReturn(router, fallback)
  }, [askUser, router, fallback])

  const leaveModal = (
    <DonnieModal open={!!ask} title="Hay cambios sin guardar" icon="alert" tone="warn" id="dn-a-leave" onCancel={() => answer(false)}
      actions={<>
        <button type="button" className="dn-h-btn dn-h-primary" data-autofocus data-testid="leave-stay" onClick={() => answer(false)}>Seguir editando</button>
        <button type="button" className="dn-h-btn" data-testid="leave-go" onClick={() => answer(true)}>Salir sin guardar</button>
      </>}>
      <p>Si sales ahora, se perderán los cambios de este servicio.</p>
    </DonnieModal>
  )
  return { goBack, leaveModal }
}
