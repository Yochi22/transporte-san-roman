import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import Login from './components/Login.jsx'
import { api } from './lib/api'
import { notifyWarning } from './lib/alerts'
import { borrarUsuarioLocal, esErrorDeRed, guardarUsuarioLocal, leerUsuarioLocal } from './lib/almacenLocal'

// El panel de staff y la app del chofer se descargan por separado: un chofer
// solo baja lo suyo (mucho mas liviano), nunca el panel completo.
const PanelApp = lazy(() => import('./App.jsx'))
const ChoferApp = lazy(() => import('./chofer/ChoferApp.jsx'))

function Cargando() {
  return (
    <div className="grid min-h-screen place-items-center bg-stone-50">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-neutral-300 border-t-neutral-700" />
    </div>
  )
}

// Si una parte de la app no se pudo descargar (sin senal, o una version
// vieja en cache tras una actualizacion), muestra como reintentar en vez de
// dejar la pantalla en blanco.
class ErrorDeCarga extends Component {
  constructor(props) {
    super(props)
    this.state = { fallo: false }
  }

  static getDerivedStateFromError() {
    return { fallo: true }
  }

  render() {
    if (!this.state.fallo) return this.props.children
    return (
      <div className="grid min-h-screen place-items-center bg-stone-50 px-6 text-center">
        <div className="max-w-sm space-y-3">
          <p className="text-base font-semibold text-neutral-900">No se pudo abrir la aplicacion</p>
          <p className="text-sm text-neutral-600">Revisa tu senal o conexion a internet e intenta de nuevo.</p>
          <button type="button" onClick={() => window.location.reload()} className="btn-primary w-full justify-center">Reintentar</button>
        </div>
      </div>
    )
  }
}

export default function Root() {
  // Un chofer que ya entro antes abre al instante con su sesion guardada,
  // aunque no tenga senal; el servidor sigue validando la cookie en cada
  // solicitud y, si ya no es valida, se vuelve al login.
  const [estado, setEstado] = useState(() => {
    const guardado = leerUsuarioLocal()
    return guardado?.rol === 'CHOFER' && guardado.choferId
      ? { verificando: false, usuario: guardado }
      : { verificando: true, usuario: null }
  })

  const loginAtRef = useRef(0)

  const cerrarSesion = useCallback(() => {
    borrarUsuarioLocal()
    setEstado({ verificando: false, usuario: null })
    // Si la sesion se pierde apenas entro, el navegador no guardo la cookie
    // de sesion (cookies bloqueadas, modo incognito o navegador dentro de
    // otra app). Se explica en vez de devolverlo al login sin decir nada.
    if (loginAtRef.current && Date.now() - loginAtRef.current < 60000) {
      loginAtRef.current = 0
      notifyWarning(
        'Tu navegador no guardo la sesion',
        'La clave es correcta, pero este navegador no permite guardar la sesion. Abre la pagina en Chrome o Safari (no desde WhatsApp ni en modo incognito) y revisa que las cookies esten permitidas.'
      )
    }
  }, [])

  const iniciarSesion = useCallback((usuario) => {
    loginAtRef.current = Date.now()
    guardarUsuarioLocal(usuario)
    setEstado({ verificando: false, usuario })
  }, [])

  useEffect(() => {
    let activo = true
    let reintento = null
    // Un 429, una caida momentanea del backend o la falta de senal no
    // significan "sin sesion": se reintenta antes de mandar al login.
    const verificar = (intentos = 0) => {
      api.get('/auth/perfil', { timeout: 15000 })
        .then((response) => {
          if (!activo) return
          const usuario = response.data?.data || null
          if (usuario) guardarUsuarioLocal(usuario)
          setEstado({ verificando: false, usuario })
        })
        .catch((err) => {
          if (!activo) return
          const status = err.response?.status
          if (status === 401 || status === 403) {
            borrarUsuarioLocal()
            setEstado({ verificando: false, usuario: null })
            return
          }
          const guardado = leerUsuarioLocal()
          if (esErrorDeRed(err) && guardado?.rol === 'CHOFER') {
            setEstado({ verificando: false, usuario: guardado })
            return
          }
          if ((status === 429 || status >= 500 || !status) && intentos < 3) {
            reintento = setTimeout(() => verificar(intentos + 1), status === 429 ? 15000 : 4000)
            return
          }
          setEstado({ verificando: false, usuario: null })
        })
    }
    verificar()
    return () => {
      activo = false
      clearTimeout(reintento)
    }
  }, [])

  if (estado.verificando) return <Cargando />
  if (!estado.usuario) return <Login onLogin={iniciarSesion} />

  return (
    <ErrorDeCarga>
      <Suspense fallback={<Cargando />}>
        {estado.usuario.rol === 'CHOFER'
          ? <ChoferApp key={estado.usuario.id} usuario={estado.usuario} onSesionCerrada={cerrarSesion} />
          : <PanelApp usuario={estado.usuario} onSesionCerrada={cerrarSesion} />}
      </Suspense>
    </ErrorDeCarga>
  )
}
