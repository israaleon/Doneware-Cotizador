// components/Sidebar.js — marco de navegación Donnie (N2). Una sola fuente de módulos (lib/donnieNav.js), tres presentaciones por CSS:
//   ≥1280 px: menú lateral completo por categorías · 768–1279 px: carril de iconos con título bajo cada icono ·
//   ≤767 px: barra superior + barra inferior de cuatro controles (Inicio, Cotizar, Ventas, Más) y hoja «Todos los módulos».
// Los módulos próximos se muestran identificados como tales, sin ruta ni acción. No se muestra en /login ni en la página pública /q/[token].
'use client'
import { useEffect, useRef, useState } from 'react'
import GuardedLink from './GuardedLink'
import { usePathname } from 'next/navigation'
import { isPublicQuotePath } from '@/lib/publicRoutes'
import { NAV_CATEGORIES, NAV_MODULES, modulesByCategory, moduleById, isModuleActive } from '@/lib/donnieNav'
import DonnieBrand from './DonnieBrand'
import DonnieIcon from './DonnieIcon'
import DonnieToast, { announceSoon } from './DonnieToast'
import AccountMenu from './AccountMenu'
import { supabase } from '@/lib/supabaseClient'
import { fetchArcoBadge } from '@/lib/arcoApi'
import { CompanyChip } from './Topbar'
import { useIdentity } from './DonnieIdentity'
import { SECTIONS } from '@/lib/settingsForm'
import { sentenceList } from '@/lib/settingsStatus'

// Distintivo de pendientes (módulo ARCO): estilo en línea para no depender de una hoja de estilos que solo carga en /arco.
const BADGE_STYLE = { marginLeft: 'auto', minWidth: 18, padding: '0 6px', borderRadius: 999, background: '#C4573B', color: '#fff', fontSize: 11, fontWeight: 700, lineHeight: '18px', textAlign: 'center' }
const Badge = ({ n }) => (n > 0 ? <span style={BADGE_STYLE} aria-label={`${n} pendiente${n === 1 ? '' : 's'}`}>{n > 99 ? '99+' : n}</span> : null)

// Punto naranja junto a «Ajustes»: falta información en alguna sección. El texto lo explica a lectores de pantalla y al pasar el ratón.
const needText = (pending) => `Falta información en ${sentenceList(SECTIONS.filter((s) => pending.includes(s.id)).map((s) => s.label))}`
const NeedDot = ({ note }) => (note ? <span className="dn-need" data-testid="nav-need" aria-hidden="true" title={note} /> : null)

function NavItem({ mod, pathname, badge, note }) {
  const lab = mod.label
  if (mod.state === 'soon') {
    return (
      <button type="button" className="dn-future" data-label={`${lab} · Próximamente`} aria-disabled="true" aria-label={`${lab}, próximamente`} onClick={() => announceSoon(lab)}>
        <DonnieIcon name={mod.icon} /><span className="dn-txt">{lab}</span><span className="dn-pill">Pronto</span>
      </button>
    )
  }
  const cur = isModuleActive(mod, pathname)
  return (
    <GuardedLink href={mod.href} className={`dn-link${cur ? ' dn-cur' : ''}`} aria-current={cur ? 'page' : undefined} data-label={note ? `${lab} · ${note}` : lab} aria-label={note ? `${lab}. ${note}.` : undefined} title={note || undefined}>
      <DonnieIcon name={mod.icon} /><span className="dn-txt">{lab}</span>{badge ? <Badge n={badge} /> : null}<NeedDot note={note} />
    </GuardedLink>
  )
}

function SheetItem({ mod, badge, note }) {
  const lab = mod.label
  if (mod.state === 'soon') {
    return (
      <button type="button" className="dn-future" aria-disabled="true" aria-label={`${lab}, próximamente`} onClick={() => announceSoon(lab)}>
        <DonnieIcon name={mod.icon} /><span>{lab}<small>Próximamente</small></span>
      </button>
    )
  }
  return <GuardedLink href={mod.href} aria-label={note ? `${lab}. ${note}.` : undefined}><DonnieIcon name={mod.icon} /><span>{lab}{note ? <small>Falta información</small> : null}</span>{badge ? <Badge n={badge} /> : null}<NeedDot note={note} /></GuardedLink>
}

export default function Sidebar() {
  const pathname = usePathname()
  const { pending = [] } = useIdentity()
  const need = pending.length ? needText(pending) : ''
  const [sheetFor, setSheetFor] = useState(null) // ruta en la que se abrió la hoja: al cambiar de pantalla se cierra sola
  const [tip, setTip] = useState(null) // etiqueta del carril de tablet: { text, top, left }
  const sheetOpen = sheetFor === pathname
  const [arcoPending, setArcoPending] = useState(0) // solicitudes ARCO que requieren atención (nuevas o vencidas; las asignadas a mí o sin asignar)
  const asideRef = useRef(null)
  const indRef = useRef(null)

  // Indicador azul deslizante (escritorio y carril de tablet). Se coloca imperativamente (sin estado de React): mide el elemento activo (aria-current) y mueve UNA píldora hasta él; la transición
  // la hace el CSS (donnie-motion.css). Sigue a la ruta real (usePathname), así que también refleja Atrás y Adelante; no intercepta clics (pointer-events:none) ni retrasa la navegación.
  // Al cambiar de tamaño de pantalla se recoloca sin animar. En móvil la barra lateral no se muestra (ancho 0) y el indicador se apaga.
  useEffect(() => {
    const aside = asideRef.current, ind = indRef.current
    if (!aside || !ind) return undefined
    let raf = 0
    const place = (animate) => {
      const cur = aside.querySelector('.dn-link[aria-current="page"]')
      const a = aside.getBoundingClientRect()
      const r = cur ? cur.getBoundingClientRect() : null
      if (!r || !a.width || !r.width) { aside.dataset.ind = 'off'; return }
      ind.style.width = r.width + 'px'
      ind.style.height = r.height + 'px'
      ind.style.borderRadius = getComputedStyle(cur).borderRadius
      ind.style.transform = 'translate(' + (r.left - a.left + aside.scrollLeft) + 'px,' + (r.top - a.top + aside.scrollTop) + 'px)'
      aside.dataset.ind = 'on'
      aside.dataset.path = pathname
      if (animate) { aside.dataset.indAnim = '1' } else {
        delete aside.dataset.indAnim
        cancelAnimationFrame(raf)
        raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => { aside.dataset.indAnim = '1' }) })
      }
    }
    place(aside.dataset.ind === 'on')
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => place(false)) : null
    if (ro) ro.observe(aside)
    return () => { cancelAnimationFrame(raf); if (ro) ro.disconnect() }
  }, [pathname])

  // Distintivo ARCO: se consulta al entrar y cada minuto; si no hay sesión o las tablas aún no existen, simplemente no se muestra.
  useEffect(() => {
    if (pathname === '/login' || isPublicQuotePath(pathname)) return undefined
    let alive = true
    const poll = async () => {
      const { data } = await supabase.auth.getSession()
      if (!data.session) return
      const b = await fetchArcoBadge()
      if (alive) setArcoPending(b ? Math.max(0, b.atencion || 0) : 0)
    }
    poll()
    const t = setInterval(poll, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [pathname])

  useEffect(() => {
    if (!sheetOpen) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setSheetFor(null) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [sheetOpen])

  if (pathname === '/login' || isPublicQuotePath(pathname)) return null

  const showTip = (el) => {
    if (typeof innerWidth !== 'number' || innerWidth < 768 || innerWidth >= 1280) return // la etiqueta solo se usa en el carril de iconos
    const r = el.getBoundingClientRect()
    setTip({ text: el.dataset.label, top: r.top + r.height / 2, left: r.right + 10 })
  }
  const onOver = (e) => { const el = e.target.closest('[data-label]'); if (el) showTip(el); else setTip(null) }

  const inicio = moduleById('inicio')
  const ajustes = moduleById('ajustes')
  const inMore = !isModuleActive(inicio, pathname) && !isModuleActive(moduleById('cotizador'), pathname) // la página actual vive en «Más»

  return (
    <>
      {/* Escritorio y tablet */}
      <aside ref={asideRef} className="dn-side" onMouseOver={onOver} onMouseLeave={() => setTip(null)} onFocus={(e) => { const el = e.target.closest('[data-label]'); if (el) showTip(el) }} onBlur={() => setTip(null)}>
        <span ref={indRef} className="dn-ind" aria-hidden="true" />
        <DonnieBrand />
        <nav aria-label="Módulos de Donnie" className="dn-nav">
          <div className="dn-group dn-first"><div className="dn-items"><NavItem mod={inicio} pathname={pathname} /></div></div>
          {NAV_CATEGORIES.map((cat) => (
            <div className="dn-group" key={cat}>
              <div className="dn-cat">{cat}</div>
              <div className="dn-items">{modulesByCategory(cat).map((m) => <NavItem key={m.id} mod={m} pathname={pathname} badge={m.id === 'arco' ? arcoPending : 0} />)}</div>
            </div>
          ))}
        </nav>
        <div className="dn-group dn-bottom"><div className="dn-items"><NavItem mod={ajustes} pathname={pathname} note={need} /></div></div>
      </aside>
      {tip && <div className="dn-tip" role="presentation" style={{ top: tip.top, left: tip.left }}>{tip.text}</div>}

      {/* Móvil: barra superior */}
      <div className="dn-mtop">
        <div className="dn-mword" aria-label="Donnie">Donnie<i>.</i></div>
        <CompanyChip compact />
        <AccountMenu />
      </div>

      {/* Móvil: barra inferior de cuatro controles (icono pequeño + título; las áreas de pulsación conservan su tamaño) */}
      <nav className="dn-bottombar" aria-label="Navegación principal">
        <GuardedLink href="/" aria-current={isModuleActive(inicio, pathname) ? 'page' : undefined} aria-label="Inicio"><DonnieIcon name="home" /><span className="dn-lbl">Inicio</span></GuardedLink>
        <GuardedLink href="/cotizador" className="dn-cotizar" aria-current={isModuleActive(moduleById('cotizador'), pathname) ? 'page' : undefined} aria-label="Cotizar: nueva cotización o mis cotizaciones"><DonnieIcon name="plus" /><span className="dn-lbl">Cotizar</span></GuardedLink>
        <button type="button" className="dn-soon-ic" aria-disabled="true" aria-label="Ventas, próximamente" onClick={() => announceSoon('Ventas')}><DonnieIcon name="trend" /><span className="dn-lbl">Ventas</span><span className="dn-dotsoon" aria-hidden="true" /></button>
        <button type="button" className={inMore ? 'dn-in-more' : undefined} aria-haspopup="dialog" aria-expanded={sheetOpen} aria-label={need ? `Más módulos. Ajustes: ${need}.` : 'Más módulos'} onClick={() => setSheetFor(pathname)}><DonnieIcon name="grid" /><span className="dn-lbl">Más</span><NeedDot note={need} /></button>
      </nav>

      {/* Móvil: hoja con todos los módulos por categoría */}
      {sheetOpen && <div className="dn-scrim" onClick={() => setSheetFor(null)} />}
      <div className={`dn-sheet${sheetOpen ? ' dn-sheet-open' : ''}`} role="dialog" aria-modal="true" aria-label="Todos los módulos" aria-hidden={!sheetOpen}>
        <div className="dn-grab" />
        <div className="dn-sheet-head"><div className="dn-sheet-title">Todos los módulos</div><button type="button" className="dn-sheet-close" aria-label="Cerrar" tabIndex={sheetOpen ? 0 : -1} onClick={() => setSheetFor(null)}><DonnieIcon name="close" /></button></div>
        {[...NAV_CATEGORIES, 'Ajustes'].map((cat) => (
          <div key={cat}><h3>{cat}</h3><div className="dn-sheet-grid">{NAV_MODULES.filter((m) => m.cat === cat).map((m) => <SheetItem key={m.id} mod={m} badge={m.id === 'arco' ? arcoPending : 0} note={m.id === 'ajustes' ? need : ''} />)}</div></div>
        ))}
      </div>

      <DonnieToast />
    </>
  )
}
