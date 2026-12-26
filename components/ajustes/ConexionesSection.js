// components/ajustes/ConexionesSection.js — N3-K1: Google Calendar. Mismas rutas de siempre (status e init); solo cambian los textos y los estados.
// Donnie no comprueba el permiso con Google desde aquí: dice que la conexión está REGISTRADA, no que funcione.
'use client'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { formatYmdEs } from '@/lib/quoteValidity'
import { Affects } from './SettingsField'

const ymdMx = (iso) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(d)
}

export async function readGoogleStatus() {
  try {
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/google-oauth/status', { headers: { Authorization: `Bearer ${session?.access_token}` } })
    if (!res.ok) return { state: 'error' }
    const body = await res.json()
    return { state: body.connected ? 'connected' : 'none', ...body }
  } catch {
    return { state: 'error' }
  }
}

export default function ConexionesSection({ googleResult, onStatus }) {
  const [status, setStatus] = useState({ state: 'loading' })
  const [connecting, setConnecting] = useState(false)
  const [connectError, setConnectError] = useState('')

  useEffect(() => {
    let active = true
    readGoogleStatus().then((s) => { if (active) setStatus(s) })
    return () => { active = false }
  }, [])
  useEffect(() => { onStatus?.(status.state) }, [status.state, onStatus])
  const retry = useCallback(() => { setStatus({ state: 'loading' }); readGoogleStatus().then(setStatus) }, [])

  async function connect() {
    setConnecting(true)
    setConnectError('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setConnectError('No hay sesión activa — vuelve a iniciar sesión e intenta de nuevo.'); setConnecting(false); return }
      const res = await fetch('/api/google-oauth/init', { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` } })
      const text = await res.text()
      let json = {}
      try { json = JSON.parse(text) } catch { /* la respuesta no era JSON */ }
      if (!res.ok || !json.url) {
        setConnectError(`No se pudo iniciar la conexión (código ${res.status}): ${json.error || text.slice(0, 300) || 'sin más detalle'}`)
        setConnecting(false)
        return
      }
      window.location.assign(json.url)
    } catch (err) {
      setConnectError('No se pudo iniciar la conexión: ' + err.message)
      setConnecting(false)
    }
  }

  const since = status.connectedAt ? formatYmdEs(ymdMx(status.connectedAt)) : ''
  const button = (label, primary) => (
    <button type="button" className={`dn-h-btn${primary ? ' dn-h-primary' : ''}`} data-testid="google-connect" onClick={connect} disabled={connecting}>{connecting ? 'Conectando…' : label}</button>
  )

  return (
    <>
      <Affects>
        <p>La conexión es <strong>de cada persona</strong>, no del equipo: los servicios que agendes se crean en tu calendario. Conectar no cambia los eventos que ya existen.</p>
      </Affects>
      <section className="dn-card dn-cfg-card" aria-labelledby="cfg-h-google">
        <h3 id="cfg-h-google">Mi Google Calendar</h3>
        {googleResult === 'success' && <p className="dn-cfg-okline" role="status">Cuenta conectada correctamente.</p>}
        {googleResult === 'error' && <p className="dn-cfg-error" role="alert">No se pudo conectar tu cuenta. Intenta de nuevo.</p>}
        {connectError && <p className="dn-cfg-error" role="alert">{connectError}</p>}
        <div data-testid="google-state" data-state={status.state} aria-live="polite">
          {status.state === 'loading' && <p className="dn-cfg-hint">Comprobando…</p>}
          {status.state === 'error' && (
            <>
              <p className="dn-cfg-error">No se pudo consultar el estado de la conexión.</p>
              <button type="button" className="dn-h-btn" data-testid="google-retry" onClick={retry}>Reintentar</button>
            </>
          )}
          {status.state === 'connected' && (
            <>
              <p><span className="dn-h-chip dn-t-neutral">Conexión registrada</span> <span className="dn-cfg-mail">{status.googleEmail || 'cuenta sin correo registrado'}</span>{since ? <span className="dn-cfg-hint"> · desde el {since}</span> : null}</p>
              <p className="dn-cfg-hint">El permiso se comprueba al sincronizar un servicio. Si venció o se retiró, el aviso aparece en ese servicio y aquí puedes volver a conectar.</p>
              {button('Volver a conectar', false)}
            </>
          )}
          {status.state === 'none' && (
            <>
              <p><span className="dn-h-chip dn-t-neutral">Sin conectar · opcional</span></p>
              <p className="dn-cfg-hint">Sin conectar, los servicios se guardan en Donnie y no se crea evento en Google Calendar.</p>
              {button('Conectar mi Google Calendar', true)}
            </>
          )}
        </div>
      </section>
    </>
  )
}
