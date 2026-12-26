// components/ajustes/EmpresaSection.js — N3-K1: datos de contacto y logo.
'use client'
import { Affects, PhoneField, SettingsField } from './SettingsField'
import LogoCard from './LogoCard'

export default function EmpresaSection({ ctx, logoUrl, onLogoSaved }) {
  return (
    <>
      <Affects>
        <p>Se aplica a lo que <strong>publiques desde ahora</strong>. Las cotizaciones ya publicadas, su página pública y los recibos confirmados conservan sus datos y su logotipo.</p>
        <ul>
          <li>Sin el nombre, teléfono, correo y dirección de la empresa no se pueden publicar ni renovar cotizaciones.</li>
          <li>Si editas una cotización pendiente y la guardas, la versión nueva usa estos datos.</li>
          <li>Las cotizaciones y recibos antiguos que no guardaron una copia de la empresa se vuelven a generar con estos datos al descargarlos; si falta el nombre de la empresa, no se descargan.</li>
          <li>El correo y WhatsApp usan el nombre y el teléfono actuales, también al enviar documentos anteriores.</li>
          <li>El encabezado de Donnie muestra el nombre y el logotipo nuevos en cuanto se guardan.</li>
        </ul>
      </Affects>
      <section className="dn-card dn-cfg-card" aria-labelledby="cfg-h-datos">
        <h3 id="cfg-h-datos">Datos de la empresa</h3>
        <p className="dn-cfg-hint">Todos los datos son obligatorios.</p>
        <SettingsField name="company_name" ctx={ctx} autoComplete="organization" />
        <div className="dn-cfg-row">
          <PhoneField name="phone" ctx={ctx} />
          <SettingsField name="email" ctx={ctx} type="email" inputMode="email" autoComplete="email" />
        </div>
        <SettingsField name="address" ctx={ctx} autoComplete="street-address" />
      </section>
      <LogoCard url={logoUrl} onSaved={onLogoSaved} />
    </>
  )
}
