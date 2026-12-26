// components/QuickIcon.js — iconos de los accesos rápidos de Inicio, partidos en piezas para que cada uno tenga su propio movimiento al pasar el
// cursor o enfocar la tarjeta (estilos en app/donnie-inicio.css). Los trazos son los mismos de DonnieIcon; un icono sin piezas usa el normal.
import DonnieIcon from './DonnieIcon'

const PARTS = {
  quote: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5" />
      <path className="dn-qi-a" d="M12 11v6 M9 14h6" />
    </>
  ),
  list: (
    <>
      <path className="dn-qi-a" d="M8 6h12 M4 6h.01" />
      <path className="dn-qi-b" d="M8 12h12 M4 12h.01" />
      <path className="dn-qi-c" d="M8 18h12 M4 18h.01" />
    </>
  ),
  users: (
    <>
      <path className="dn-qi-a" d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20 M10 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" />
      <path className="dn-qi-b" d="M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35 M15.5 5.2a3.5 3.5 0 0 1 0 6.6" />
    </>
  ),
  box: (
    <>
      <path d="M21 8v8l-9 5-9-5V8 M12 13v8" />
      <path className="dn-qi-a" d="M21 8 12 3 3 8l9 5z" />
    </>
  ),
  calendar: (
    <>
      <path d="M7 3v3 M17 3v3 M4 8h16 M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
      <path className="dn-qi-a" pathLength="1" d="M8.5 14l2.5 2.5 4.5-5" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h16 M4 17h16" />
      <path className="dn-qi-a dn-qi-knob" d="M16 5v4" />
      <path className="dn-qi-b dn-qi-knob" d="M8 15v4" />
    </>
  ),
}

export default function QuickIcon({ name }) {
  if (!PARTS[name]) return <DonnieIcon name={name} />
  return <svg className={`dn-ic dn-qi dn-qi-${name}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false">{PARTS[name]}</svg>
}
