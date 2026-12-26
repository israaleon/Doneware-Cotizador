// app/configuracion/page.js — Ajustes (N3-K1): cuatro secciones (Empresa, Cotizaciones, Mensajes, Conexiones).
// Escritorio: índice lateral. Tablet y móvil: las cuatro pestañas arriba. Cada sección se puede reiniciar (lib/settingsReset.js) y después abre su guía.
// Guardado: por sección y SOLO los campos cambiados; si otra sesión cambió uno de ellos, se informa antes de escribir (lib/settingsSave.js).
// Lo escrito se conserva al cambiar de sección; salir de Ajustes con cambios pendientes pregunta antes.
'use client'
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { SECTIONS, sectionById, toForm, dirtyKeys, fieldByKey, sectionErrors, trimRequired, rebase, readValue, same } from '@/lib/settingsForm'
import { readConfig, saveSettings } from '@/lib/settingsSave'
import { isResetState, resetSection } from '@/lib/settingsReset'
import { sectionGaps, sentenceList } from '@/lib/settingsStatus'
import { registerUnsavedGuard, registerLeaveInterceptor } from '@/lib/unsavedGuard'
import DonnieModal from '@/components/DonnieModal'
import DonnieIcon from '@/components/DonnieIcon'
import { useIdentity } from '@/components/DonnieIdentity'
import { fieldId } from '@/components/ajustes/SettingsField'
import SectionNav, { reducedMotion } from '@/components/ajustes/SectionNav'
import EmpresaSection from '@/components/ajustes/EmpresaSection'
import CotizacionesSection from '@/components/ajustes/CotizacionesSection'
import MensajesSection from '@/components/ajustes/MensajesSection'
import ConexionesSection, { readGoogleStatus } from '@/components/ajustes/ConexionesSection'
import ResetSection from '@/components/ajustes/ResetSection'
import SectionTour from '@/components/ajustes/SectionTour'

const shown = (v) => (typeof v === 'boolean' ? (v ? 'Sí' : 'No') : String(v).trim() === '' ? '(vacío)' : String(v))
const countText = (n) => (n === 1 ? '1 cambio sin guardar' : `${n} cambios sin guardar`)
const fixText = (n) => (n === 1 ? 'Hay 1 dato por corregir. No se guardó nada.' : `Hay ${n} datos por corregir. No se guardó nada.`)
const ORDER = SECTIONS.map((s) => s.id) // para saber hacia qué lado entra la sección nueva

// Qué se dice en la sección a la que le falta algo (qué dispara el aviso: lib/settingsStatus.js).
const GAP_TEXT = {
  empresa: (list) => ['Pendiente de configurar', `Falta: ${list}. Sin estos datos no se puede publicar ninguna cotización.`],
  cotizaciones: (list) => ['Información recomendada pendiente', `Falta: ${list}. Puedes publicar, pero el PDF y el enlace de la cotización se generarán sin esa información.`],
  mensajes: (list) => ['Información recomendada pendiente', `Falta: ${list}. Ese texto saldrá en blanco al enviar.`],
}

// Conexiones: se borra la conexión que la persona vio en el modal (ruta propia; no habla con Google).
async function disconnectGoogle(seenStatus) {
  const failed = { status: 'error', message: 'No se pudo desconectar tu cuenta. Revisa tu conexión y vuelve a intentarlo.' }
  if (seenStatus?.state === 'none') return { status: 'ok' }
  try {
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/google-oauth/disconnect', {
      method: 'POST',
      headers: { Authorization: `Bearer ${session?.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ connectedAt: seenStatus?.connectedAt || null }),
    })
    if (res.ok) return { status: 'ok' }
    if (res.status !== 409) return failed
    const now = await readGoogleStatus()
    return { status: 'conflict', conflicts: [{ key: 'conexion', label: `La conexión cambió: ahora es ${now.googleEmail || 'otra cuenta'}`, theirs: now.connectedAt || '' }] }
  } catch {
    return failed
  }
}

export default function ConfiguracionPage() {
  return <Suspense fallback={<div>Cargando…</div>}><Ajustes /></Suspense>
}

function Ajustes() {
  const params = useSearchParams()
  const [googleResult] = useState(() => params.get('google'))
  const [picked, setPicked] = useState(() => (params.get('google') ? 'conexiones' : sectionById(params.get('seccion'))?.id || null))
  const view = picked || 'empresa'

  const [load, setLoad] = useState({ status: 'loading' })
  const [data, setData] = useState(null) // { row, base, form }
  const [busy, setBusy] = useState(false)
  const [attempted, setAttempted] = useState({}) // sección -> true tras intentar guardar
  const [notice, setNotice] = useState(null) // { section, tone, text }
  const [conflict, setConflict] = useState(null) // { section, conflicts, seen, row }
  const [ask, setAsk] = useState(null) // { resolve }
  const [jump, setJump] = useState(0) // cada guardado con errores en Empresa lleva la vista al aviso general
  const [trail, setTrail] = useState({ view, dir: '' }) // dir: '' al abrir; 'next' | 'prev' al cambiar de sección
  if (trail.view !== view) setTrail({ view, dir: ORDER.indexOf(view) > ORDER.indexOf(trail.view) ? 'next' : 'prev' })
  const summaryRef = useRef(null)
  const [google, setGoogle] = useState('loading') // estado de la conexión de Google (lo informa su tarjeta)
  const [tour, setTour] = useState('') // sección con la guía abierta
  const [version, setVersion] = useState({}) // sección -> veces reiniciada: vuelve a montar sus tarjetas

  const apply = useCallback((result) => {
    if (!result.ok) { setLoad({ status: 'error' }); return }
    const form = toForm(result.row)
    setData({ row: result.row, base: form, form })
    setLoad({ status: 'ready' })
  }, [])
  useEffect(() => { readConfig(supabase).then(apply) }, [apply])
  // Cada fila que entrega el servidor (al abrir, al guardar o al resolver un conflicto) actualiza también el nombre y el logo del marco, sin recargar.
  const { publish } = useIdentity()
  const serverRow = data?.row
  useEffect(() => { publish(serverRow) }, [serverRow, publish])
  const retryLoad = () => { setLoad({ status: 'loading' }); readConfig(supabase).then(apply) }

  const dirtyAll = data ? dirtyKeys(data.base, data.form) : []
  const dirtyIn = (section) => (data ? dirtyKeys(data.base, data.form, section) : [])
  const dirty = dirtyAll.length > 0

  // ---------- Salir con cambios pendientes ----------
  // Igual que el Cotizador: el menú de Donnie consulta lib/unsavedGuard; cerrar o recargar usa el aviso del navegador; «Atrás» usa UNA entrada
  // centinela en el historial.
  const latest = useRef({})
  const sentinel = useRef(false)
  const leaving = useRef(false) // confirmada la salida: no se vuelve a poner la entrada centinela mientras se navega
  const askRef = useRef(null)
  useEffect(() => { latest.current = { data, view, dirty } })

  const askUser = useCallback(() => new Promise((resolve) => {
    if (askRef.current) { resolve(false); return }
    askRef.current = { resolve }
    setAsk({ resolve })
  }), [])
  const answer = (ok) => { const a = askRef.current; askRef.current = null; if (ok) leaving.current = true; setAsk(null); if (a) a.resolve(ok) }

  const discard = useCallback((section) => {
    setData((d) => {
      if (!d) return d
      const form = { ...d.form }
      for (const k of dirtyKeys(d.base, d.form, section)) form[k] = d.base[k]
      return { ...d, form }
    })
    setAttempted((a) => (section ? { ...a, [section]: false } : {}))
    setNotice(null)
  }, [])

  const pushSentinel = useCallback(() => {
    if (sentinel.current || leaving.current) return
    window.history.pushState({ dnGuard: true }, '', window.location.href)
    sentinel.current = true
  }, [])
  const popSentinel = useCallback(() => new Promise((resolve) => {
    if (!sentinel.current) { resolve(); return }
    sentinel.current = false
    const t = setTimeout(resolve, 700)
    window.addEventListener('popstate', () => { clearTimeout(t); resolve() }, { once: true })
    window.history.back()
  }), [])

  useEffect(() => {
    registerUnsavedGuard(() => latest.current.dirty)
    registerLeaveInterceptor(async () => {
      if (!(await askUser())) return false
      latest.current = { ...latest.current, dirty: false }
      discard()
      await popSentinel()
      return true
    })
    const onBeforeUnload = (e) => { if (latest.current.dirty) { e.preventDefault(); e.returnValue = '' } }
    const onPop = () => {
      if (!sentinel.current) return
      sentinel.current = false
      const now = latest.current
      if (!now.dirty) { window.history.back(); return }
      askUser().then((ok) => {
        if (!ok) { pushSentinel(); return }
        latest.current = { ...latest.current, dirty: false }
        discard()
        window.history.back()
      })
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('popstate', onPop)
    return () => {
      registerUnsavedGuard(null)
      registerLeaveInterceptor(null)
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('popstate', onPop)
    }
  }, [askUser, discard, popSentinel, pushSentinel])

  // La dirección refleja la sección (recargar la conserva).
  useEffect(() => {
    const url = view ? `/configuracion?seccion=${view}` : '/configuracion'
    const { pathname, search } = window.location
    if (pathname !== '/configuracion' || pathname + search === url || (view === 'conexiones' && search.includes('google='))) return
    window.history.replaceState(null, '', url)
  }, [view])

  useEffect(() => { if (dirty && !ask) pushSentinel() }, [dirty, view, ask, pushSentinel])

  // ---------- Paso entre secciones ----------
  useLayoutEffect(() => {
    if (!trail.dir) return
    // Lo que ya queda a la vista entra en cascada junto con la sección (data-cascade) y no repite la aparición por tarjeta (DonnieReveal);
    // lo que está más abajo aparece al desplazarse, como en el resto de Donnie.
    const inView = [...document.querySelectorAll('.dn-cfg-content .dn-card')].filter((el) => el.getBoundingClientRect().top < window.innerHeight)
    inView.forEach((el, i) => { el.setAttribute('data-rv', 'done'); el.setAttribute('data-cascade', String(Math.min(i, 3))) })
  }, [trail])
  useEffect(() => {
    const box = jump ? summaryRef.current : null
    if (!box) return
    box.focus({ preventScroll: true })
    box.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [jump])

  // ---------- Edición y guardado ----------
  const set = (key, value) => {
    leaving.current = false
    setData((d) => ({ ...d, form: { ...d.form, [key]: value } }))
    setNotice(null)
  }

  // Errores visibles: solo tras intentar guardar esa sección.
  const errors = data && view && attempted[view] ? sectionErrors(view, data.base, data.form) : {}
  const errorKeys = Object.keys(errors)

  async function save(section, typed, seen = {}) {
    setNotice(null)
    const none = () => setNotice({ section, tone: 'ok', text: 'No quedaban cambios por guardar.' })
    const waiting = section === 'empresa' && !!sectionGaps(typed.row).empresa // con datos obligatorios por completar, «Guardar» los señala aunque no haya cambios
    if (!dirtyKeys(typed.base, typed.form, section).length && !waiting) { setData(typed); none(); return }
    const current = section === 'empresa' ? { ...typed, form: trimRequired(typed.form) } : typed
    const invalid = Object.keys(sectionErrors(section, current.base, current.form))
    if (invalid.length) {
      setData(typed)
      setAttempted((a) => ({ ...a, [section]: true }))
      if (section === 'empresa') { setJump((n) => n + 1); return }
      setNotice({ section, tone: 'error', text: fixText(invalid.length) })
      requestAnimationFrame(() => document.getElementById(fieldId(invalid[0]))?.focus())
      return
    }
    const keys = dirtyKeys(current.base, current.form, section)
    if (!keys.length) { setData(current); none(); return }
    setData(current)
    setBusy(true)
    const result = await saveSettings({ db: supabase, base: current.base, form: current.form, keys, seen })
    setBusy(false)
    if (result.status === 'conflict') { setConflict({ section, conflicts: result.conflicts, seen, row: result.row }); return }
    if (result.status === 'error') { setNotice({ section, tone: 'error', text: result.message }); return }
    const pending = dirtyKeys(current.base, current.form).filter((k) => !keys.includes(k))
    const others = Object.keys(current.base).filter((k) => !keys.includes(k) && !pending.includes(k) && !same(k, current.base[k], readValue(result.row, k)))
    setData({ row: result.row, ...rebase(result.row, current.base, current.form, pending) })
    setAttempted((a) => ({ ...a, [section]: false }))
    setTour('')
    const also = others.length ? ` También se actualizó en pantalla lo que cambió otra sesión: ${others.map((k) => fieldByKey(k).label).join(', ')}.` : ''
    setNotice({ section, tone: 'ok', text: (result.written.length ? 'Cambios guardados.' : 'Ya estaban guardados.') + also })
  }

  // ---------- Reiniciar una sección ----------
  const runReset = (section, { seen, google }) => (section === 'conexiones'
    ? disconnectGoogle(google)
    : resetSection({ db: supabase, section, base: data.base, baseLogo: data.row.logo_url || '', seen }))

  function afterReset(section, result) {
    if (result.row) {
      // Lo pendiente de las OTRAS secciones se conserva; lo de esta se descarta.
      setData((d) => ({ row: result.row, ...rebase(result.row, d.base, d.form, dirtyKeys(d.base, d.form).filter((k) => fieldByKey(k).section !== section)) }))
    }
    setAttempted((a) => ({ ...a, [section]: false }))
    setVersion((v) => ({ ...v, [section]: (v[section] || 0) + 1 }))
    setNotice({ section, tone: 'ok', reset: true, text: 'Sección reiniciada.' })
    setTour(section)
  }

  // (Las comprobaciones evitan que el compilador de React lea `data` o `conflict` durante el renderizado, cuando todavía son null.)
  function keepTheirs() {
    const c = conflict
    if (!c || !data) return
    setConflict(null)
    const base = { ...data.base }
    const form = { ...data.form }
    for (const x of c.conflicts) { base[x.key] = x.theirs; form[x.key] = x.theirs }
    save(c.section, { row: c.row, base, form }, c.seen)
  }
  function overwrite() {
    const c = conflict
    if (!c || !data) return
    setConflict(null)
    const seen = { ...c.seen }
    for (const x of c.conflicts) seen[x.key] = x.theirs
    save(c.section, data, seen)
  }

  // Cerrar el aviso de conflicto sin guardar: lo escrito sigue y el motivo queda a la vista junto a «Guardar».
  function cancelConflict() {
    const c = conflict
    if (!c) return
    setConflict(null)
    const names = c.conflicts.map((x) => `«${x.label}»`).join(', ')
    setNotice({ section: c.section, tone: 'error', text: `No se guardó: otra sesión cambió ${names}. Lo que escribiste sigue en pantalla.` })
  }

  const onLogoSaved = (row) => {
    setData((d) => ({ row, ...rebase(row, d.base, d.form, dirtyKeys(d.base, d.form)) }))
  }

  const go = (id) => { if (id === view) return; leaving.current = false; setNotice(null); setTour(''); setPicked(id); window.scrollTo(0, 0) }

  const head = (
    <div className="dn-h-head">
      <div>
        <h1>Ajustes</h1>
        <p>Configura los datos de tu empresa que compartes con todo el equipo</p>
      </div>
    </div>
  )

  if (load.status === 'loading') {
    return (
      <div className="dn-home dn-cfg" aria-busy="true">
        {head}
        <div className="dn-c-skel" role="status" data-testid="ajustes-loading">
          <span className="dn-sr">Cargando los ajustes…</span>
          {[0, 1, 2].map((i) => <div className="dn-c-skel-row" key={i} aria-hidden="true" />)}
        </div>
      </div>
    )
  }
  if (load.status === 'error') {
    return (
      <div className="dn-home dn-cfg">
        {head}
        <div className="dn-h-empty" data-testid="ajustes-error" role="alert">
          <b>No se pudieron cargar los ajustes</b>
          <span>Revisa tu conexión. No se cambió nada.</span>
          <button type="button" className="dn-h-btn dn-h-primary" onClick={retryLoad}>Reintentar</button>
        </div>
      </div>
    )
  }

  const ctx = { base: data.base, form: data.form, errors, set }
  const section = sectionById(view)
  const pendingHere = dirtyIn(view).length
  const gaps = sectionGaps(data.row) // lo que falta según lo GUARDADO
  const gap = gaps[view] ? GAP_TEXT[view](sentenceList(gaps[view])) : null
  const required = view === 'empresa' && !!gap
  // Sin nada que reiniciar no hay botón. Google: solo con una conexión registrada.
  const nothingToReset = view === 'conexiones' ? google !== 'connected' : isResetState(view, data.row)
  const note = notice?.section === view ? notice : null
  const saved = note?.tone === 'ok' && !note.reset && !pendingHere // recién confirmado por el servidor y sin nada pendiente

  return (
    <div className="dn-home dn-cfg" data-tour={tour === view ? '1' : undefined}>
      {head}
      <div className="dn-cfg-layout">
        <div className="dn-cfg-side">
          <SectionNav view={view} hasChanges={(id) => dirtyIn(id).length > 0} disabled={busy} missing={(id) => !!gaps[id]} onPick={go} />
        </div>
        <div className="dn-cfg-content" key={view} data-enter={trail.dir || undefined} data-tone={view}>
          <h2 className="dn-cfg-title"><span className="dn-cfg-titleico"><DonnieIcon name={section.icon} /></span>{section.label}</h2>
          {gap && (
            <div className="dn-cfg-missing" data-testid="missing">
              <span className="dn-cfg-pending" data-testid="pending-chip">{gap[0]}</span>
              <p>{gap[1]}</p>
            </div>
          )}
          {view === 'empresa' && errorKeys.length > 0 && (
            <div className="dn-cfg-summary" role="alert" tabIndex={-1} ref={summaryRef} data-testid="error-summary">
              <b>{fixText(errorKeys.length)}</b>
              <ul>
                {errorKeys.map((k) => (
                  <li key={k}><button type="button" data-testid={`goto-${k}`} onClick={() => document.getElementById(fieldId(k))?.focus()}>{errors[k]}</button></li>
                ))}
              </ul>
            </div>
          )}
          <fieldset className="dn-cfg-fields" disabled={busy} key={version[view] || 0}>
            {view === 'empresa' && <EmpresaSection ctx={ctx} logoUrl={data.row.logo_url || ''} onLogoSaved={onLogoSaved} />}
            {view === 'cotizaciones' && <CotizacionesSection ctx={ctx} />}
            {view === 'mensajes' && <MensajesSection ctx={ctx} />}
            {view === 'conexiones' && <ConexionesSection googleResult={version.conexiones ? null : googleResult} onStatus={setGoogle} />}
          </fieldset>
          {view === 'conexiones' && note && <p className="dn-cfg-okline" role="status" data-testid="reset-done">Conexión reiniciada.</p>}
          <ResetSection section={view} label={section.label} unsaved={pendingHere} disabled={busy} hidden={nothingToReset} run={runReset} onDone={afterReset} />
          {view !== 'conexiones' && (
            <div className="dn-cfg-savebar" data-testid="savebar" data-dirty={pendingHere ? '1' : undefined} data-saved={saved ? '1' : undefined}>
              <div className="dn-cfg-savetx">
                {note
                  ? <p className={note.tone === 'error' ? 'dn-cfg-error' : 'dn-cfg-okline'} role={note.tone === 'error' ? 'alert' : 'status'} data-testid="save-notice">{note.tone === 'ok' && <span className="dn-cfg-tick" aria-hidden="true"><DonnieIcon name="tick" /></span>}{note.text}</p>
                  : view === 'empresa' && errorKeys.length
                    ? <p className="dn-cfg-error" data-testid="save-errors">{fixText(errorKeys.length)}</p>
                    : <p className="dn-cfg-hint" data-testid="save-count">{pendingHere ? countText(pendingHere) : required ? 'Faltan datos obligatorios' : 'Sin cambios pendientes'}</p>}
              </div>
              <button type="button" className="dn-h-btn" data-testid="discard" disabled={busy || !pendingHere} onClick={() => discard(view)}>Descartar</button>
              <button type="button" className="dn-h-btn dn-h-primary" data-testid="save" disabled={busy || (!pendingHere && !required)} onClick={() => save(view, data)}>{busy ? 'Guardando…' : saved ? <><DonnieIcon name="tick" />Guardado</> : 'Guardar cambios'}</button>
            </div>
          )}
        </div>
      </div>
      {tour === view && <SectionTour key={`${view}-${version[view] || 0}`} section={view} onClose={() => setTour('')} />}

      <DonnieModal
        open={!!conflict} id="dn-cfg-conflict" icon="alert" tone="warn" className="dn-cfg-modal" onCancel={cancelConflict}
        title="Otra sesión cambió lo mismo que tú"
        actions={<>
          <button type="button" className="dn-h-btn dn-h-primary" data-autofocus data-testid="conflict-cancel" onClick={cancelConflict}>Volver sin guardar</button>
          <button type="button" className="dn-h-btn" data-testid="conflict-theirs" onClick={keepTheirs}>Conservar lo guardado y guardar lo demás</button>
          <button type="button" className="dn-h-btn" data-testid="conflict-mine" onClick={overwrite}>Reemplazar con lo mío</button>
        </>}
      >
        {conflict && (
          <>
            <p>No se ha guardado nada. Mientras editabas, se guardó otro valor en:</p>
            {conflict.conflicts.map((x) => (
              <div className="dn-cfg-diff" key={x.key} data-testid="conflict-item" data-key={x.key}>
                <b>{x.label}</b>
                <dl>
                  <dt>Guardado ahora</dt><dd data-testid="conflict-value-theirs">{shown(x.theirs)}</dd>
                  <dt>Lo tuyo</dt><dd data-testid="conflict-value-mine">{shown(x.mine)}</dd>
                </dl>
              </div>
            ))}
          </>
        )}
      </DonnieModal>

      <DonnieModal
        open={!!ask} id="dn-cfg-leave" icon="alert" tone="warn" onCancel={() => answer(false)} title="Hay cambios sin guardar"
        actions={<>
          <button type="button" className="dn-h-btn dn-h-primary" data-autofocus data-testid="leave-stay" onClick={() => answer(false)}>Seguir editando</button>
          <button type="button" className="dn-h-btn" data-testid="leave-go" onClick={() => answer(true)}>Salir sin guardar</button>
        </>}
      >
        <p>Si sales ahora, se perderán los cambios de Ajustes que no has guardado.</p>
      </DonnieModal>
    </div>
  )
}
