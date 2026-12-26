// components/DonnieDemo.js — demostración animada del banner de Inicio: cómo se usan las herramientas y qué viene después.
// ES SOLO UN DIBUJO ANIMADO: nombres, folios, importes y enlaces son inventados y fijos en este archivo. No importa datos ni clientes de la base, no
// tiene formularios, enlaces ni botones «de verdad» dentro de la escena y no lee, escribe ni envía nada. Los únicos controles eligen qué paso se ve.
'use client'
import { useEffect, useState } from 'react'
import DonnieIcon from './DonnieIcon'

export const SCENE_MS = 4600

const d = (seconds) => ({ '--d': `${seconds}s` })

const Field = ({ label, value, delay }) => (
  <div className="dn-dm-field dn-dm-in" style={d(delay)}><small>{label}</small><b>{value}</b></div>
)

export const SCENES = [
  {
    id: 'crear', title: 'Crea una cotización', icon: 'quote',
    text: 'Eliges el tipo, capturas al cliente y el folio queda listo.',
    body: (
      <>
        <div className="dn-dm-chips dn-dm-in" style={d(0.1)}><span className="dn-dm-chip dn-dm-on">Instalación</span><span className="dn-dm-chip">Servicios</span><span className="dn-dm-chip">Venta</span></div>
        <Field label="Cliente" value="Cliente de ejemplo" delay={0.6} />
        <Field label="Folio" value="DEMO-0001" delay={1.2} />
        <div className="dn-dm-fake dn-dm-in" style={d(2)}><DonnieIcon name="plus" />Nueva cotización</div>
      </>
    ),
  },
  {
    id: 'productos', title: 'Añade productos', icon: 'box',
    text: 'Agregas conceptos del catálogo y el total se calcula solo.',
    body: (
      <>
        <div className="dn-dm-line dn-dm-in" style={d(0.3)}><span>Cámara de ejemplo <em>× 2</em></span><b>$2,400.00</b></div>
        <div className="dn-dm-line dn-dm-in" style={d(1.1)}><span>Cableado de ejemplo <em>× 1</em></span><b>$600.00</b></div>
        <div className="dn-dm-line dn-dm-in" style={d(1.9)}><span>Mano de obra <em>× 1</em></span><b>$900.00</b></div>
        <div className="dn-dm-total dn-dm-in" style={d(2.7)}><span>Total</span><b>$3,900.00</b></div>
      </>
    ),
  },
  {
    id: 'compartir', title: 'Comparte el enlace', icon: 'link',
    text: 'Envías la cotización con un enlace que el cliente abre en su celular.',
    body: (
      <>
        <div className="dn-dm-msg dn-dm-out dn-dm-in" style={d(0.3)}>Hola, te comparto tu cotización</div>
        <div className="dn-dm-msg dn-dm-out dn-dm-link dn-dm-in" style={d(1.3)}><DonnieIcon name="link" /><span>Cotización DEMO-0001<em>donnie · enlace de ejemplo</em></span></div>
        <div className="dn-dm-typing dn-dm-in" style={d(2.4)}><i /><i /><i /></div>
      </>
    ),
  },
  {
    id: 'aceptacion', title: 'Recibe la aceptación', icon: 'check',
    text: 'El cliente acepta en línea y el estado cambia a Aceptada.',
    body: (
      <>
        <div className="dn-dm-msg dn-dm-inm dn-dm-in" style={d(0.3)}>Me parece bien, la acepto</div>
        <div className="dn-dm-card dn-dm-in" style={d(1.4)}>
          <span><b>DEMO-0001</b><em>Cliente de ejemplo · $3,900.00</em></span>
          <span className="dn-dm-stamp dn-dm-pop" style={d(2.1)}><DonnieIcon name="tick" />Aceptada</span>
        </div>
      </>
    ),
  },
  {
    id: 'agendar', title: 'Agenda el servicio', icon: 'calendar',
    text: 'Eliges día y hora; el servicio queda en tu agenda.',
    body: (
      <>
        <div className="dn-dm-week dn-dm-in" style={d(0.2)}>
          {['L', 'M', 'M', 'J', 'V', 'S'].map((day, i) => (
            <span key={i} className={i === 3 ? 'dn-dm-day dn-dm-picked' : 'dn-dm-day'}><small>{day}</small>{10 + i}</span>
          ))}
        </div>
        <Field label="Horario" value="Jueves 13 · 10:00 a 12:00" delay={1.6} />
        <div className="dn-dm-card dn-dm-in" style={d(2.5)}><span><b>Instalación DEMO-0001</b><em>Cliente de ejemplo</em></span><span className="dn-dm-stamp">Agendado</span></div>
      </>
    ),
  },
  {
    id: 'negocio', title: 'Tu negocio de un vistazo', icon: 'chart', soon: true,
    text: 'Mi negocio: un tablero con tus indicadores principales.',
    body: (
      <>
        <div className="dn-dm-bars dn-dm-in" style={d(0.1)}>
          {[38, 62, 47, 80, 70, 94].map((h, i) => <span key={i} className="dn-dm-bar" style={{ '--h': `${h}%`, '--d': `${0.3 + i * 0.18}s` }} />)}
        </div>
        <div className="dn-dm-note dn-dm-in" style={d(1.9)}>Cotizaciones, aceptaciones y servicios en un solo tablero.</div>
      </>
    ),
  },
  {
    id: 'pagos', title: 'Registra cobros', icon: 'cash', soon: true,
    text: 'Pagos: tu personal registra y verifica los cobros.',
    body: (
      <>
        <div className="dn-dm-line dn-dm-in" style={d(0.3)}><span>Anticipo · DEMO-0001</span><b>$1,950.00</b></div>
        <div className="dn-dm-card dn-dm-in" style={d(1.3)}><span><b>Revisado por tu personal</b><em>Antes de registrarlo</em></span><span className="dn-dm-stamp dn-dm-pop" style={d(2.1)}><DonnieIcon name="tick" />Verificado</span></div>
      </>
    ),
  },
  {
    id: 'inventario', title: 'Inventario y entregas', icon: 'layers', soon: true,
    text: 'Inventario y Entregas: aparta unidades al aceptar y registra la salida al entregar.',
    body: (
      <>
        <div className="dn-dm-line dn-dm-in" style={d(0.3)}><span>Cámara de ejemplo</span><b>8 en existencia</b></div>
        <div className="dn-dm-line dn-dm-in" style={d(1.2)}><span>Apartadas al aceptar</span><b>2</b></div>
        <div className="dn-dm-card dn-dm-in" style={d(2.1)}><span><b>Entrega con la instalación</b><em>Salida registrada</em></span><span className="dn-dm-stamp">Entregado</span></div>
      </>
    ),
  },
  {
    id: 'mas', title: 'Y más herramientas', icon: 'grid', soon: true,
    text: 'También están en camino Operaciones, Ventas, Facturación y Mi perfil.',
    body: (
      <div className="dn-dm-grid">
        {[['target', 'Operaciones'], ['trend', 'Ventas'], ['invoice', 'Facturación'], ['user', 'Mi perfil']].map(([icon, label], i) => (
          <span key={label} className="dn-dm-mod dn-dm-pop" style={d(0.2 + i * 0.35)}><DonnieIcon name={icon} />{label}</span>
        ))}
      </div>
    ),
  },
]

// playing = avanza solo y anima la entrada; en pausa (o con movimiento reducido) cada paso se muestra completo y quieto.
export default function DonnieDemo({ playing }) {
  const [step, setStep] = useState(0)
  const [turn, setTurn] = useState(0) // elegir un paso reinicia su tiempo, aunque sea el que ya se ve
  const scene = SCENES[step]

  useEffect(() => {
    if (!playing) return undefined
    let timer = 0
    const next = () => {
      if (document.hidden) { timer = setTimeout(next, SCENE_MS); return } // pestaña oculta: no avanza a ciegas
      setStep((s) => (s + 1) % SCENES.length)
    }
    timer = setTimeout(next, SCENE_MS)
    return () => clearTimeout(timer)
  }, [playing, step, turn])

  function choose(i) { setStep(i); setTurn((t) => t + 1) }

  return (
    <div className="dn-dm" role="group" aria-label="Demostración de Donnie con datos ficticios" data-testid="demo">
      <div className="dn-dm-head">
        <span className="dn-dm-ico" aria-hidden="true"><DonnieIcon name={scene.icon} /></span>
        <span className="dn-dm-title"><small>Demostración · datos ficticios</small><b data-testid="demo-title">{scene.title}</b></span>
        {scene.soon && <span className="dn-dm-soon" data-testid="demo-soon">Próximamente</span>}
      </div>
      <p className="dn-sr">{scene.text}</p>
      <div key={`${scene.id}-${turn}`} className="dn-dm-stage" data-scene={scene.id} aria-hidden="true">{scene.body}</div>
      <div className="dn-dm-steps" role="group" aria-label="Pasos de la demostración">
        {SCENES.map((s, i) => (
          <button
            key={s.id} type="button" className={`dn-dm-step${s.soon ? ' dn-dm-step-soon' : ''}`} aria-current={i === step ? 'step' : undefined}
            aria-label={`${s.title}${s.soon ? ' (próximamente)' : ''}`} title={s.title} onClick={() => choose(i)}
          ><span /></button>
        ))}
      </div>
    </div>
  )
}
