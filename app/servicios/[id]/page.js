// app/servicios/[id]/page.js
// N3-J — Detalle y edición de un servicio con el estilo Donnie. Misma lógica de seguridad que antes (contexto validado, solo consulta con contratación
// cancelada, plazos, resultado desconocido, nada se reintenta solo). Cambios de N3-J:
//   · el estado del SERVICIO y el de la SINCRONIZACIÓN con Calendar se muestran por separado (lib/serviceSyncView.js);
//   · franja de conexión de Calendar antes de guardar; si el calendario es de otra persona se nombra qué conexión requiere atención;
//   · «Agendado»/«Confirmado» exigen fecha; quitar la fecha retira el evento (clear-schedule); una reprogramación guardada en Donnie cuyo evento no se
//     actualizó lo dice con las dos fechas (lib/serviceFormRules.js, lib/serviceSyncView.js).
'use client'
import { useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { SERVICE_STATUS_OPTIONS as STATUS_OPTIONS, SERVICE_STATUS_BADGE as STATUS_BADGE, SERVICE_STATUS_LABEL as STATUS_LABEL, durationToMinutes, minutesToDuration } from '@/lib/serviceStatus'
import { CANCELLED_NOTICE, UNVERIFIED_NOTICE, resolveServiceAccess, loadServiceContext, mergeServiceContext, verifyQuoteWritable, canRetryCalendarCleanup } from '@/lib/serviceGuard'
import { describeServiceApiResult, describeServiceApiFailure, describeServiceWriteError, describeUnconfirmedOperation, isInfrastructureFailure, CLEANUP_RETRY_SUCCESS_MESSAGE } from '@/lib/serviceApiMessages'
import { withDeadline, fetchServiceApi } from '@/lib/serviceRequest'
import { clientSnapshotOf } from '@/lib/fiscalDisplay'
import { syncViewOf, describeSyncNotice, describeRescheduleFailure, classifySyncError } from '@/lib/serviceSyncView'
import { fetchCalendarConnection, describeConnection, syncContextOf, isNotConnected } from '@/lib/calendarConnection'
import { validateServiceForm, statusAfterDateChange, planSave, isReschedule, nonScheduleChanged, NEEDS_DATE } from '@/lib/serviceFormRules'
import { dateTimeLabel, multiDayRange, rangeLines } from '@/lib/agendaView'
import { toBusinessInput, instantFromInput, fromBusinessInput } from '@/lib/businessTime'
import FiscalLines from '@/components/FiscalLines'
import DonnieIcon from '@/components/DonnieIcon'
import DonnieDateTime from '@/components/DonnieDateTime'
import { useServiceLeave } from '@/components/useServiceLeave'

const RECREATED_MESSAGE = 'El evento ya no existía en Google Calendar; se creó de nuevo.'

function buildForm(svc) {
  const duration = svc.duration_value != null
    ? { value: svc.duration_value, unit: svc.duration_unit || 'horas' }
    : minutesToDuration(svc.duration_minutes)
  return {
    serviceType: svc.service_type || '',
    startAt: toBusinessInput(svc.start_at),
    durationValue: duration.value,
    durationUnit: duration.unit,
    address: svc.address || '',
    notes: svc.notes || '',
    status: svc.status,
  }
}

function Band({ tone, icon = 'alert', title, children, acts, testid }) {
  return (
    <div className="dn-a-band" data-tone={tone} role="status" data-testid={testid}>
      <DonnieIcon name={icon} />
      <div className="dn-a-band-main">{title ? <b>{title}</b> : null}{children}</div>
      {acts ? <div className="dn-a-band-acts">{acts}</div> : null}
    </div>
  )
}

export default function EditarServicioPage() {
  const { id } = useParams()
  const router = useRouter()
  // Fase 6.7C-1.3c / Etapa 1 — contexto { id, service, quote, serviceError, quoteError } de la última respuesta VIGENTE. La pantalla solo permite escribir
  // cuando la cotización se consultó con éxito y NO está cancelada (lib/serviceGuard.js). Cargando o con error => solo lectura.
  const [ctx, setCtx] = useState(null)
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')   // la operación se guardó pero hay algo que revisar (Calendar)
  const [info, setInfo] = useState('')         // éxito del reintento de limpieza de Calendar o de la sincronización
  const [fieldErr, setFieldErr] = useState('')
  const [conn, setConn] = useState(null)
  const [meId, setMeId] = useState(null)
  const reqRef = useRef(0)
  const busyRef = useRef(false)

  const current = ctx && ctx.id === id ? ctx : null
  const access = resolveServiceAccess(current)
  const service = current && current.service
  const quote = current && current.quote

  // «Regresar» + aviso de cambios sin guardar (ajuste 1): hay cambios si el formulario difiere del servicio cargado.
  const dirty = !!(access.canWrite && service && form && JSON.stringify(form) !== JSON.stringify(buildForm(service)))
  const { goBack, leaveModal } = useServiceLeave(dirty, '/servicios')
  const backButton = <div className="dn-a-backrow"><button type="button" className="dn-h-btn dn-h-sm dn-a-back" data-testid="back" onClick={goBack}><DonnieIcon name="left" />Regresar</button></div>

  async function load() {
    const req = ++reqRef.current
    const res = await loadServiceContext(supabase, id)
    if (req !== reqRef.current) return            // respuesta rezagada (otra carga más nueva o cambio de servicio): se descarta
    setCtx((prev) => mergeServiceContext(prev && prev.id === id ? prev : null, { id, ...res }))
    if (res.service) setForm(buildForm(res.service))
  }
  const invalidate = () => { reqRef.current += 1 }      // descarta cualquier carga en curso

  // Conexión de Calendar del dueño del evento (solo lectura). Si falla, la franja lo dice y se usa lo que se sabe del propio servicio.
  async function refreshConn() {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (session?.user?.id) setMeId(session.user.id)
      setConn(session?.access_token ? await fetchCalendarConnection(session.access_token, id) : { ok: false })
    } catch { setConn({ ok: false }) }
  }

  useEffect(() => { load(); refreshConn(); return invalidate }, [id])

  // Contexto de «de quién es el calendario»: lo que dijo el servidor o, si no hubo respuesta, lo que se deduce del servicio y de la sesión.
  function syncCtx() {
    const c = syncContextOf(conn)
    if (c) return c
    if (service && service.calendar_owner && meId && service.calendar_owner !== meId) return { ownerIsMe: false, ownerLabel: null }
    return null
  }

  // La cancelación es irreversible: una vez vista, los controles no se vuelven a habilitar.
  function markCancelled() {
    setCtx((prev) => (prev && prev.id === id ? { ...prev, quote: { ...(prev.quote || {}), lifecycle_status: 'cancelado' }, quoteError: null } : prev))
    load()
  }

  // Re-valida el estado contractual justo antes de escribir. Mejor esfuerzo desde el navegador: NO es definitivo ante una cancelación concurrente.
  async function ensureWritable() {
    if (!access.canWrite || !service) return false
    const v = await verifyQuoteWritable(supabase, service.quote_id)
    if (v.ok) return true
    setError(v.message)
    if (v.reason === 'cancelled') markCancelled()
    else setCtx((prev) => (prev && prev.id === id ? { ...prev, quoteError: v.message } : prev))
    return false
  }

  const setField = (patch) => {
    if (!access.canWrite) return
    setForm((f) => ({ ...f, ...patch }))
  }
  const onDateChange = (value) => {
    if (!access.canWrite) return
    setFieldErr('')
    setForm((f) => ({ ...f, startAt: value, status: statusAfterDateChange(f.status, value) }))
  }

  // Etapa 2.1 — muestra el resultado de una llamada a /api/services/*: un solo mensaje, en rojo (error) o en ámbar (guardado con advertencia).
  function report(desc) {
    if (!desc) return
    if (desc.level === 'warning') { setWarning(desc.message); setError('') }
    else { setError(desc.message); setWarning('') }
    if (desc.code === 'CONTRACT_CANCELLED') markCancelled()      // la API confirma la cancelación: la pantalla pasa a solo consulta
  }

  if (access.mode === 'checking') return <div className="dn-home dn-hist dn-a"><div className="dn-c-skel"><div className="dn-c-skel-row" /><div className="dn-c-skel-row" /></div></div>
  if (access.mode === 'service_error') {
    return (
      <div className="dn-home dn-hist dn-a">
        {backButton}
        <div className="dn-h-head"><div><h1 tabIndex={-1}>Servicio</h1></div></div>
        <div className="dn-h-empty">
          <b>No se pudo cargar el servicio.</b>
          <button type="button" className="dn-h-btn" onClick={() => router.push('/servicios')}>Volver a la Agenda</button>
        </div>
      </div>
    )
  }
  if (!form) return <div className="dn-home dn-hist dn-a"><div className="dn-c-skel"><div className="dn-c-skel-row" /><div className="dn-c-skel-row" /></div></div>

  const readOnly = !access.canWrite
  const sync = syncViewOf(service)
  const notice = describeSyncNotice(service, syncCtx())
  const hasEvent = !!service.google_event_id
  const durationMinutes = durationToMinutes(form.durationValue, form.durationUnit) || 60
  const range = multiDayRange(fromBusinessInput(form.startAt), durationMinutes) // solo si empieza y termina en fechas distintas
  const plan = planSave(service, form)
  const currentLocal = toBusinessInput(service.start_at)
  const rescheduling = !readOnly && isReschedule(service, form, currentLocal)
  const removingDate = !readOnly && plan === 'clear' && form.status !== 'cancelado' && !form.startAt
  const showConn = !readOnly && service.status !== 'cancelado' && (!!form.startAt || hasEvent)
  // Si el aviso de sincronización ya explica que la conexión falló, no se repite una franja «conectado» que parecería contradecirlo.
  const connDesc = showConn && !(notice && notice.needsConnection) ? describeConnection(conn, { hasEvent }) : null
  const connectHere = notice && notice.needsConnection && (!syncCtx() || syncCtx().ownerIsMe !== false)
  // Contratación cancelada con un evento que pudo quedar sin registrar (respuesta perdida): se puede comprobar y retirar, sin reactivar nada.
  const canCheckUnrecorded = access.mode === 'readonly' && service.status === 'cancelado' && sync.key === 'cleanup_unverified'

  async function handleSave() {
    if (!access.canWrite || busyRef.current) return
    setError(''); setWarning(''); setInfo(''); setFieldErr('')
    const v = validateServiceForm(form, service)
    if (!v.ok) { setFieldErr(v.message); return }
    busyRef.current = true
    setSaving(true)
    // Etapa 2.2a — qué se puede afirmar si algo lanza una excepción (red, sesión...). `stage` avanza solo hacia adelante:
    //   'not_started' aún no se envió nada | 'calendar_unknown' la ruta pudo ejecutarse (Calendar y/o base) sin respuesta
    //   'write_unknown' el UPDATE directo pudo aplicarse sin respuesta | 'calendar_after_save' el UPDATE se confirmó
    // Ante una excepción se muestra una advertencia sin afirmar éxito ni fracaso definitivo; NO se reintenta nada ni se recarga el formulario.
    let stage = 'not_started'
    try {
      if (!(await withDeadline(() => ensureWritable()))) return

      if (plan === 'cancel') {
        const { data: { session } } = await withDeadline(() => supabase.auth.getSession())
        stage = 'calendar_unknown'
        const res = await fetchServiceApi('/api/services/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
          body: JSON.stringify({ serviceId: service.id }),
        })
        // Etapa 2.2b: un 5xx sin el JSON de la API (infraestructura) es resultado desconocido, no un fallo definitivo.
        if (!res.ok) { report(describeServiceApiFailure(res, 'calendar_unknown', { fallback: 'No se pudo cancelar.' })); return }
        report(describeServiceApiResult({ ok: true, body: res.body }))
        load(); refreshConn()
        return
      }

      // «Pendiente de agendar» (elegido, o por quitar la fecha de un servicio que ya la tenía): no debe quedar ni fecha ni evento en Google Calendar.
      // Usa /api/services/clear-schedule (ruta existente). Lo demás que se capturó se guarda después, para no perderlo.
      if (plan === 'clear') {
        const { data: { session } } = await withDeadline(() => supabase.auth.getSession())
        stage = 'calendar_unknown'
        const res = await fetchServiceApi('/api/services/clear-schedule', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
          body: JSON.stringify({ serviceId: service.id }),
        })
        if (!res.ok) { report(describeServiceApiFailure(res, 'calendar_unknown', { fallback: 'No se pudo limpiar la fecha y el evento de calendario.' })); return }
        report(describeServiceApiResult({ ok: true, body: res.body }))
        if (nonScheduleChanged(service, form, durationMinutes)) {
          stage = 'write_unknown'
          const { error: restError, status: restStatus } = await withDeadline((signal) => supabase.from('services').update({
            service_type: form.serviceType,
            address: form.address,
            notes: form.notes,
            duration_value: form.durationValue === '' ? null : form.durationValue,
            duration_unit: form.durationUnit,
            duration_minutes: durationMinutes,
            updated_at: new Date().toISOString(),
          }).eq('id', service.id).abortSignal(signal))
          if (restError) {
            const failure = describeServiceWriteError(restError, restStatus)
            setError(`La fecha y el evento ya se retiraron, pero no se guardaron los demás cambios. ${failure.message}`)
            setWarning('')
            if (failure.contractCancelled) markCancelled()
            load(); refreshConn()
            return
          }
        }
        load(); refreshConn()
        return
      }

      const startAtIso = instantFromInput(form.startAt, service.start_at) // hora de Ciudad de México; sin cambios, el mismo instante
      const reschedule = { resched: isReschedule(service, form, currentLocal), prev: service.start_at, next: startAtIso }
      stage = 'write_unknown'
      const { error: updateError, status: updateStatus } = await withDeadline((signal) => supabase.from('services').update({
        service_type: form.serviceType,
        address: form.address,
        notes: form.notes,
        duration_value: form.durationValue === '' ? null : form.durationValue,
        duration_unit: form.durationUnit,
        duration_minutes: durationMinutes,
        start_at: startAtIso,
        status: form.status === 'pendiente_agendar' && startAtIso ? 'agendado' : form.status,
        updated_at: new Date().toISOString(),
      }).eq('id', service.id).abortSignal(signal))

      if (updateError) {
        // Etapa 2.2: el rechazo de la base se traduce a un mensaje seguro (nunca el texto crudo de PostgreSQL). Sin reintentos.
        // Etapa 2.2a: sin respuesta HTTP (status 0) el UPDATE pudo haberse aplicado: se avisa sin afirmar que falló.
        const failure = describeServiceWriteError(updateError, updateStatus)
        if (failure.unconfirmed) report(describeUnconfirmedOperation('write_unknown'))
        else setError(failure.message)
        if (failure.contractCancelled) markCancelled()      // DS001: la contratación está cancelada; la pantalla pasa a solo consulta
        return
      }
      stage = 'calendar_after_save'

      // N3-K1: sin evento, sin calendario asignado y sin Google conectado no hay nada que intentar: queda solo en Donnie (sin estado de error).
      let offline = false
      if (startAtIso && !service.google_event_id && !service.calendar_owner) {
        const { data: { session } } = await withDeadline(() => supabase.auth.getSession())
        const now = session?.access_token ? await fetchCalendarConnection(session.access_token, service.id) : { ok: false }
        offline = isNotConnected(now)
        if (offline) setInfo('Guardado solo en Donnie: tu Google Calendar no está conectado, así que no se creó ningún evento.')
      }

      if (startAtIso && !offline) {
        const ok = await syncCalendar(true, reschedule)   // el UPDATE del servicio ya se confirmó: una falla aquí es de la sincronización
        if (!ok) { load(); refreshConn(); return }
        if (ok.calendarEvent === 'recreated') setInfo(RECREATED_MESSAGE)
        else if (reschedule.resched) setInfo('Fecha actualizada en Donnie y en Google Calendar.')
      }

      load(); refreshConn()
    } catch {
      report(describeUnconfirmedOperation(stage))
    } finally {
      busyRef.current = false
      setSaving(false)
    }
  }

  async function syncCalendar(serviceSaved = false, rs = null) {
    if (!access.canWrite) return false
    let res
    try {
      const { data: { session } } = await withDeadline(() => supabase.auth.getSession())
      res = await fetchServiceApi('/api/services/sync-calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ serviceId: service.id }),
      })
    } catch {
      // Etapa 2.2a/2.2b: sin respuesta (red caída o plazo vencido) no se sabe si Calendar creó/actualizó el evento ni si la base lo registró; el plazo solo
      // cancela la espera, no el trabajo del servidor. No se reintenta.
      report(describeUnconfirmedOperation(serviceSaved ? 'calendar_after_save' : 'calendar_unknown'))
      return false
    }
    if (!res.ok) {
      const body = res.body || {}
      if (rs && rs.resched && body.code === 'CALENDAR_ERROR' && !isInfrastructureFailure(res)) {
        // La nueva fecha YA está en Donnie y Google conserva la anterior: se dice con las dos fechas y la causa.
        setError(describeRescheduleFailure({ prev: rs.prev, next: rs.next, cause: classifySyncError(body.error), ctx: syncCtx(), fmt: dateTimeLabel }))
        setWarning('')
        return false
      }
      // Etapa 2.2b: 5xx de infraestructura (sin el JSON de la API) => resultado desconocido; con el JSON de la API, mensajes por causa.
      report(describeServiceApiFailure(res, serviceSaved ? 'calendar_after_save' : 'calendar_unknown', { genericPrefix: 'No se pudo sincronizar con Google Calendar: ', fallback: 'error desconocido', serviceSaved, hasEvent: !!service.google_event_id, syncContext: syncCtx() || { ownerIsMe: true, ownerLabel: null } }))
      return false
    }
    return res.body || {}
  }

  // Reintento manual de la sincronización con Calendar: también exige contratación vigente confirmada. Una sola operación a la vez; con evento ya
  // registrado ACTUALIZA ese evento (no crea otro); sin evento lo crea una sola vez.
  async function retrySync() {
    if (!access.canWrite || busyRef.current) return
    busyRef.current = true
    setError(''); setWarning(''); setInfo('')
    setSaving(true)
    try {
      if (await withDeadline(() => ensureWritable())) {
        const ok = await syncCalendar()
        if (ok) setInfo(ok.calendarEvent === 'recreated' ? RECREATED_MESSAGE : 'Sincronizado: el evento de Google Calendar está al día.')
      }
    } catch {
      report(describeUnconfirmedOperation('not_started'))
    } finally {
      busyRef.current = false
      setSaving(false)
    }
    load(); refreshConn()
  }

  // P1 — reintento del retiro de un evento que quedó pendiente (servicio cancelado o sin fecha, contratación vigente). Cada ruta es idempotente.
  async function retryRetire() {
    if (!access.canWrite || busyRef.current) return
    busyRef.current = true
    setError(''); setWarning(''); setInfo('')
    setSaving(true)
    try {
      if (!(await withDeadline(() => ensureWritable()))) return
      const { data: { session } } = await withDeadline(() => supabase.auth.getSession())
      const res = await fetchServiceApi(service.status === 'cancelado' ? '/api/services/cancel' : '/api/services/clear-schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ serviceId: service.id }),
      })
      if (!res.ok) { report(describeServiceApiFailure(res, 'calendar_unknown', { fallback: 'No se pudo reintentar el retiro del evento.' })); return }
      const desc = describeServiceApiResult({ ok: true, body: res.body })
      if (desc) report(desc)
      else setInfo('Listo: el evento ya no está en Google Calendar.')
    } catch {
      report(describeUnconfirmedOperation('calendar_unknown'))
    } finally {
      busyRef.current = false
      setSaving(false)
      load(); refreshConn()
    }
  }

  // Reintento de la limpieza de Calendar con la contratación ya cancelada. Usa /api/services/cancel (ruta validada): solo puede dejar el servicio CANCELADO
  // (nunca lo reactiva) y borra la referencia únicamente si Google confirma que el evento ya no existe. No habilita edición.
  async function retryCalendarCleanup() {
    if (!(canRetryCalendarCleanup(access, service) || canCheckUnrecorded) || busyRef.current) return
    busyRef.current = true
    setError(''); setWarning(''); setInfo('')
    setSaving(true)
    try {
      const { data: { session } } = await withDeadline(() => supabase.auth.getSession())
      const res = await fetchServiceApi('/api/services/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ serviceId: service.id }),
      })
      if (!res.ok) { report(describeServiceApiFailure(res, 'calendar_unknown', { fallback: 'No se pudo reintentar la limpieza de Google Calendar.' })); return }
      const desc = describeServiceApiResult({ ok: true, body: res.body }, { readOnly: true })
      if (desc) report(desc)                      // limpieza pendiente (advertencia) o discrepancia
      else setInfo(CLEANUP_RETRY_SUCCESS_MESSAGE) // éxito completo
    } catch {
      report(describeUnconfirmedOperation('calendar_unknown'))
    } finally {
      busyRef.current = false
      setSaving(false)
      load(); refreshConn()
    }
  }

  const statusTone = STATUS_BADGE[service.status] || 'neutral'

  return (
    <div className="dn-home dn-hist dn-a dn-qpage">
      {backButton}
      <div className="dn-h-head">
        <div>
          <h1 tabIndex={-1}>{readOnly ? 'Servicio' : 'Editar servicio'}</h1>
          <p>Cotización {quote?.folio || '—'}{quote?.client_name ? ` · ${quote.client_name}` : ''}</p>
        </div>
        <div className="dn-a-state" data-testid="svc-chips">
          <span className={`dn-h-chip dn-t-${statusTone}`} data-testid="svc-status" title="Estado del servicio">Servicio: {STATUS_LABEL[service.status] || 'Estado no reconocido'}</span>
          {sync.label && <span className={`dn-h-chip dn-t-${sync.tone}`} data-testid="svc-sync" title={sync.title}>Calendar: {sync.label}</span>}
        </div>
      </div>

      {access.mode === 'readonly' && <Band tone="neutral" title={null} testid="band-readonly"><span>{CANCELLED_NOTICE}</span></Band>}
      {canRetryCalendarCleanup(access, service) && (
        <Band tone="warn" testid="band-cleanup" acts={<button type="button" className="dn-h-btn" disabled={saving} onClick={retryCalendarCleanup}>Reintentar limpieza de Calendar</button>}>
          <span>Este servicio conserva la referencia a un evento de Google Calendar. Si el evento no se pudo eliminar al cancelar la contratación, puedes reintentar la limpieza. El servicio permanece cancelado.</span>
        </Band>
      )}
      {access.mode === 'unverified' && (
        <Band tone="warn" testid="band-unverified" acts={<button type="button" className="dn-h-btn" onClick={() => load()}>Reintentar verificación</button>}><span>{UNVERIFIED_NOTICE}</span></Band>
      )}

      {notice && !canRetryCalendarCleanup(access, service) && (
        <Band tone={notice.level === 'error' ? 'error' : 'warn'} title={notice.title} testid="band-sync"
          acts={<>
            {!readOnly && notice.canRetry && <button type="button" className="dn-h-btn dn-h-primary" disabled={saving} onClick={retrySync} data-testid="retry-sync">Reintentar sincronización</button>}
            {canCheckUnrecorded && <button type="button" className="dn-h-btn dn-h-primary" disabled={saving} onClick={retryCalendarCleanup} data-testid="retry-unrecorded">Comprobar y retirar el evento</button>}
            {!readOnly && notice.canRetryCleanup && <button type="button" className="dn-h-btn dn-h-primary" disabled={saving} onClick={retryRetire} data-testid="retry-retire">Reintentar retiro del evento</button>}
            {connectHere && <a className="dn-h-btn" href="/configuracion?seccion=conexiones">Conectar mi Google Calendar</a>}
          </>}>
          <span data-testid="sync-notice-text">{notice.text}</span>
        </Band>
      )}

      <div className="dn-a-form">
        <div className="dn-card">
          <h3><span className="dn-a-ico"><DonnieIcon name="user" /></span>Cliente</h3>
          <div style={{ fontSize: 15, fontWeight: 700 }}>{quote?.client_name || '—'}</div>
          <div className="dn-a-meta">{quote?.client_phone} {quote?.client_phone && quote?.client_email ? '·' : ''} {quote?.client_email}</div>
          <FiscalLines snapshot={clientSnapshotOf(quote)} />
          {quote?.folio && <div className="dn-a-hint">Datos guardados en la cotización {quote.folio}.</div>}
        </div>

        <div className="dn-card">
          <h3><span className="dn-a-ico"><DonnieIcon name="calendar" /></span>Datos del servicio</h3>
          <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <div className="field">
              <label htmlFor="sv-tipo">Tipo de servicio</label>
              <input id="sv-tipo" value={form.serviceType} onChange={(e) => setField({ serviceType: e.target.value })} />
            </div>
            <div className="fieldrow">
              <div className="field">
                <label htmlFor="sv-fecha">Fecha y hora</label>
                <DonnieDateTime id="sv-fecha" value={form.startAt} invalid={!!fieldErr} describedBy="sv-fecha-h" onChange={onDateChange} />
                {fieldErr && <div className="dn-a-err" role="alert" data-testid="field-error">{fieldErr}</div>}
                <div className="dn-a-hint" id="sv-fecha-h" data-testid="date-hint">
                  {removingDate
                    ? 'Al guardar sin fecha, el servicio pasa a «Pendiente de agendar» y su evento se retira de Google Calendar.'
                    : rescheduling
                      ? 'Al guardar se actualizará el mismo evento de Google Calendar con la nueva fecha (no se crea otro).'
                      : 'Hora de Ciudad de México.'}
                </div>
              </div>
              <div className="field">
                <label htmlFor="sv-dur">Duración estimada</label>
                <div className="dn-a-dur">
                  <input id="sv-dur" type="number" min="0" step="0.5" value={form.durationValue} onChange={(e) => setField({ durationValue: e.target.value === '' ? '' : parseFloat(e.target.value) })} />
                  <select aria-label="Unidad de la duración" value={form.durationUnit} onChange={(e) => setField({ durationUnit: e.target.value })}>
                    <option value="horas">Horas</option>
                    <option value="dias">Días</option>
                  </select>
                </div>
              </div>
            </div>
            {range ? <p className="dn-a-range" data-testid="svc-range">{rangeLines(range).map((line) => <span key={line}>{line}</span>)}</p> : null}
            <div className="field">
              <label htmlFor="sv-dir">Dirección del servicio</label>
              <input id="sv-dir" value={form.address} onChange={(e) => setField({ address: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="sv-notas">Notas</label>
              <textarea id="sv-notas" rows={3} value={form.notes} onChange={(e) => setField({ notes: e.target.value })} />
            </div>
            <div className="field" style={{ maxWidth: 280, marginBottom: 0 }}>
              <label htmlFor="sv-estado">Estado del servicio</label>
              <select id="sv-estado" value={form.status} onChange={(e) => { setFieldErr(''); setField({ status: e.target.value }) }}>
                {STATUS_OPTIONS.map(([v, label]) => (
                  <option key={v} value={v} disabled={NEEDS_DATE.includes(v) && !form.startAt && form.status !== v}>{label}</option>
                ))}
              </select>
              <div className="dn-a-hint">«Agendado» y «Confirmado» requieren fecha y hora.</div>
            </div>
          </fieldset>
        </div>

        {connDesc && (
          <Band tone={connDesc.tone} icon={connDesc.tone === 'ok' ? 'check' : 'alert'} title="Google Calendar" testid="conn-band"
            acts={connDesc.action ? <a className="dn-h-btn" href={connDesc.action.href}>{connDesc.action.label}</a> : null}>
            <span>{connDesc.text}</span><small>{connDesc.note}</small>
          </Band>
        )}

        {error && <p className="dn-h-notice" role="alert" data-testid="form-error">{error}</p>}
        {warning && <p className="dn-h-notice" role="status" data-testid="form-warning">{warning}</p>}
        {info && <p className="dn-h-notice dn-h-notice-ok" role="status" data-testid="form-info">{info}</p>}
        <div className="dn-a-actions">
          {!readOnly && <button type="button" className="dn-h-btn dn-h-primary" disabled={saving} onClick={handleSave} data-testid="save">{saving ? 'Guardando…' : 'Guardar cambios'}</button>}
          <button type="button" className="dn-h-btn" data-testid="back-bottom" onClick={goBack}>Regresar</button>
          {service.google_event_link && <a className="dn-h-btn" href={service.google_event_link} target="_blank" rel="noopener" data-testid="open-calendar">Ver en Google Calendar</a>}
        </div>
      </div>
      {leaveModal}
    </div>
  )
}
