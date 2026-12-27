// app/layout.js
import './globals.css'
import './donnie.css'
import './donnie-inicio.css'
import './donnie-ajustes.css'
import './donnie-motion.css'
import './donnie-clientes.css'
import './donnie-agenda.css'
import './donnie-catalogo.css'
import './donnie-negocio.css'
import './donnie-select.css'
import './donnie-config.css'
import AuthGate from '@/components/AuthGate'
import Sidebar from '@/components/Sidebar'
import Topbar from '@/components/Topbar'
import NavMemory from '@/components/NavMemory'

export const metadata = { title: 'Donnie' }
export const viewport = { width: 'device-width', initialScale: 1 }

export default function RootLayout({ children }) {
  return (
    <html lang="es">
      <body>
        <NavMemory />
        <AuthGate sidebar={<Sidebar />} topbar={<Topbar />}>{children}</AuthGate>
      </body>
    </html>
  )
}
