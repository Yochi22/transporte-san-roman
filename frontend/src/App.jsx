import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { io } from 'socket.io-client'
import Swal from 'sweetalert2'
import logo from './assets/logo.png'
import GpsMap from './components/GpsMap.jsx'
import VencimientosView from './components/VencimientosView.jsx'
import DocumentosModal from './components/DocumentosModal.jsx'
import ExportarExcel from './components/ExportarExcel.jsx'
import { MarcaVencimiento } from './components/DocumentoEstado.jsx'
import { totalUrgentes } from './lib/documentos'
import { api, SOCKET_URL } from './lib/api'
import { alertOptions, confirmAction, notifyError, notifySuccess, notifyWarning, requestNumber } from './lib/alerts'
import { comprimirImagen } from './lib/imagenes'
import {
  AlertTriangle,
  Archive,
  Banknote,
  Bell,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Package,
  Calculator,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCheck,
  FileSpreadsheet,
  Fuel,
  LayoutDashboard,
  LogOut,
  MapPin,
  MapPinned,
  Menu,
  Plus,
  RefreshCw,
  Route,
  Search,
  Send,
  Truck,
  Trash2,
  User,
  UserX,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react'

// Solo long-polling: algunas redes corporativas (inspeccion SSL profunda) rompen
// el upgrade a WebSocket aunque el resto del trafico HTTPS funcione bien. El polling
// usa peticiones HTTPS normales y es mucho mas confiable detras de ese tipo de firewall.
const socket = io(SOCKET_URL, { autoConnect: false, withCredentials: true, transports: ['polling'] })

const createClientId = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  const randomPart = Math.random().toString(36).slice(2)
  return `tmp-${Date.now().toString(36)}-${randomPart}`
}

const UBICACIONES_DISPONIBLE = ['TSR1', 'TSR2', 'Estacionamiento Cagua']

const tabs = [
  { id: 'monitor', label: 'Resumen', icon: LayoutDashboard },
  { id: 'viajes', label: 'Viajes', icon: Route },
  { id: 'archivo', label: 'Archivo', icon: Archive },
  { id: 'reportes', label: 'Reportes', icon: ClipboardList },
  { id: 'retornables', label: 'Retornables', icon: Package },
  { id: 'despacho', label: 'Agendamiento', icon: Send },
  { id: 'empresas', label: 'Empresas', icon: Building2 },
  { id: 'recursos', label: 'Recursos', icon: Users },
  { id: 'usuarios', label: 'Usuarios', icon: User },
  { id: 'taller', label: 'Taller', icon: Wrench },
  { id: 'combustible', label: 'Combustible', icon: Fuel },
  { id: 'liquidaciones', label: 'Liquidaciones', icon: Calculator },
]

const paradaStyles = {
  PENDIENTE: 'border-neutral-200 bg-white text-neutral-500',
  EN_CURSO: 'border-blue-300 bg-blue-50 text-blue-700',
  COMPLETADA: 'border-emerald-300 bg-emerald-50 text-emerald-700',
}

const reporteStyles = {
  LLEGADA: 'bg-sky-50 text-sky-700',
  CARGANDO: 'bg-blue-50 text-blue-700',
  EN_RUTA: 'bg-neutral-100 text-neutral-700',
  DESCARGADO: 'bg-emerald-50 text-emerald-700',
  ESPERANDO_INSTRUCCIONES: 'bg-amber-50 text-amber-700',
  EN_PERNOCTA: 'bg-indigo-50 text-indigo-700',
  LIBRE: 'bg-emerald-50 text-emerald-700',
  NOVEDAD: 'bg-amber-100 text-amber-800',
  OTRO: 'bg-neutral-100 text-neutral-600',
}

export default function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [authChecking, setAuthChecking] = useState(true)
  const [usuario, setUsuario] = useState(null)
  const [activeTab, setActiveTab] = useState('monitor')
  const [menuOpen, setMenuOpen] = useState(false)
  const [selectedViaje, setSelectedViaje] = useState(null)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [alertas, setAlertas] = useState([])
  const [whatsappStatus, setWhatsappStatus] = useState({
    conectado: false,
    qrDisponible: false,
    loading: false,
  })

  const [viajes, setViajes] = useState([])
  const [choferes, setChoferes] = useState([])
  const [camiones, setCamiones] = useState([])
  const [empresas, setEmpresas] = useState([])
  const [retornables, setRetornables] = useState([])
  const [controlesCombustible, setControlesCombustible] = useState([])
  const [docResumen, setDocResumen] = useState(null)
  const [recursosSeccion, setRecursosSeccion] = useState('choferes')
  const [exportarAbierto, setExportarAbierto] = useState(false)

  const logout = useCallback(() => {
    setIsAuthenticated(false)
    setUsuario(null)
    setSelectedViaje(null)
  }, [])

  const confirmLogout = async () => {
    const result = await confirmAction('Cerrar sesión', 'Tendrás que ingresar nuevamente para acceder al panel.', 'Salir')
    if (result.isConfirmed) {
      try {
        await api.post('/auth/logout', {})
      } finally {
        logout()
      }
    }
  }

  const fetchData = useCallback(async ({ refreshSelected = false } = {}) => {
    if (!isAuthenticated) return
    setLoading(true)
    setError('')

    const sinAcceso = Promise.resolve({ data: { data: [] } })
    const soloCombustibleTaller = usuario?.rol === 'COMBUSTIBLE_TALLER'

    try {
      const resultados = await Promise.allSettled([
        soloCombustibleTaller ? sinAcceso : api.get('/viajes'),
        api.get('/choferes', { params: { estado: 'todos' } }),
        api.get('/camiones', { params: { estado: 'todos' } }),
        soloCombustibleTaller ? sinAcceso : api.get('/empresas', { params: { estado: 'todos' } }),
        soloCombustibleTaller ? sinAcceso : api.get('/retornables', { params: { estado: 'todos', pageSize: 500 } }),
        api.get('/combustible/controles', { params: { estado: 'ABIERTO', pageSize: 100 } }),
        api.get('/documentos/resumen'),
      ])
      const [viajesResult, choferesResult, camionesResult, empresasResult, retornablesResult, combustibleResult, documentosResult] = resultados
      const rechazado = resultados.find((resultado) => resultado.status === 'rejected')
      if (rechazado?.reason?.response?.status === 401) {
        logout()
        return
      }

      const nextViajes = viajesResult.status === 'fulfilled' ? viajesResult.value.data?.data || [] : null
      if (nextViajes) setViajes(nextViajes)
      if (choferesResult.status === 'fulfilled') setChoferes(choferesResult.value.data?.data || [])
      if (camionesResult.status === 'fulfilled') setCamiones(camionesResult.value.data?.data || [])
      if (empresasResult.status === 'fulfilled') setEmpresas(empresasResult.value.data?.data || [])
      if (retornablesResult.status === 'fulfilled') {
        const dataRetornables = retornablesResult.value.data?.data
        setRetornables(dataRetornables?.items || dataRetornables || [])
      }
      if (combustibleResult.status === 'fulfilled') {
        const dataCombustible = combustibleResult.value.data?.data
        setControlesCombustible(dataCombustible?.items || dataCombustible || [])
      }
      if (documentosResult.status === 'fulfilled') setDocResumen(documentosResult.value.data?.data || null)
      if (rechazado) setError('Parte de la informacion no pudo cargarse. Revisa el detalle e intenta actualizar.')

      if (refreshSelected && nextViajes) {
        setSelectedViaje((current) => {
          if (!current) return current
          return nextViajes.find((viaje) => viaje.id === current.id) || current
        })
      }
    } catch (err) {
      if (err.response?.status === 401) {
        logout()
      } else {
        setError('No se pudo cargar la operacion.')
      }
    } finally {
      setLoading(false)
    }
  }, [isAuthenticated, logout, usuario?.rol])

  const cargarWhatsappStatus = useCallback(async () => {
    if (!isAuthenticated || usuario?.rol !== 'ADMIN') return
    setWhatsappStatus((current) => ({ ...current, loading: true }))
    try {
      const response = await api.get('/whatsapp/status')
      setWhatsappStatus({
        conectado: Boolean(response.data?.conectado),
        qrDisponible: Boolean(response.data?.qrDisponible),
        loading: false,
      })
    } catch {
      setWhatsappStatus((current) => ({ ...current, loading: false }))
    }
  }, [isAuthenticated, usuario?.rol])

  const abrirWhatsappQr = useCallback(() => {
    window.open(new URL('/whatsapp-qr', SOCKET_URL).toString(), '_blank', 'noopener,noreferrer')
  }, [])

  const reiniciarWhatsapp = useCallback(async () => {
    const result = await confirmAction(
      'Reiniciar WhatsApp',
      'Se cerrará la sesión actual y se generará un QR nuevo para vincular el teléfono.',
      'Reiniciar'
    )
    if (!result.isConfirmed) return

    setWhatsappStatus((current) => ({ ...current, loading: true }))
    try {
      const response = await api.post('/whatsapp/reiniciar', {})
      setWhatsappStatus({
        conectado: Boolean(response.data?.data?.conectado),
        qrDisponible: Boolean(response.data?.data?.qrDisponible),
        loading: false,
      })
      await notifySuccess('WhatsApp reiniciado', 'Abre el QR y vincula el telefono.')
      abrirWhatsappQr()
    } catch (err) {
      setWhatsappStatus((current) => ({ ...current, loading: false }))
      notifyError(err.response?.data?.mensaje || 'No se pudo reiniciar WhatsApp.')
    }
  }, [abrirWhatsappQr])

  useEffect(() => {
    let mounted = true
    localStorage.removeItem('token')

    // Un 429 o una caida momentanea del backend no significan "sin sesion":
    // se reintenta antes de mandar al usuario al login (si no, pierde la
    // sesion valida y al intentar entrar vuelve a chocar con el mismo limite).
    let reintento = null
    const verificarSesion = (intentos = 0) => {
      api.get('/auth/perfil')
        .then((response) => {
          if (!mounted) return
          setUsuario(response.data?.data || null)
          setIsAuthenticated(true)
          setAuthChecking(false)
        })
        .catch((err) => {
          if (!mounted) return
          const status = err.response?.status
          const transitorio = status === 429 || status >= 500 || !status
          if (transitorio && intentos < 3) {
            const espera = status === 429 ? 15000 : 4000
            reintento = setTimeout(() => verificarSesion(intentos + 1), espera)
            return
          }
          setIsAuthenticated(false)
          setAuthChecking(false)
        })
    }
    verificarSesion()

    return () => {
      mounted = false
      clearTimeout(reintento)
    }
  }, [])

  useEffect(() => {
    if (!isAuthenticated || usuario?.rol === 'CHOFER') return

    const initialRefresh = setTimeout(() => fetchData(), 0)
    socket.connect()

    // Varios eventos de socket seguidos (una tanda de reportes de choferes)
    // se agrupan en un solo refresco, en vez de disparar la carga completa
    // del panel por cada uno.
    let refreshPendiente = null
    const refresh = () => {
      if (refreshPendiente) return
      refreshPendiente = setTimeout(() => {
        refreshPendiente = null
        fetchData({ refreshSelected: true })
      }, 1500)
    }
    const handleReporte = (payload) => {
      playAlertSound()
      if (payload?.reporte?.tipoReporte === 'NOVEDAD') {
        refresh()
        return
      }
      setAlertas((prev) => [{
        ...payload,
        id: createClientId(),
        at: new Date(),
        mensaje: payload?.mensaje || `Nuevo reporte de ${payload?.chofer?.nombre || 'chofer'}`,
      }, ...prev].slice(0, 8))
      refresh()
    }
    const pushAlerta = (alerta) => {
      playAlertSound()
      setAlertas((prev) => {
        const clave = [alerta?.tipo, alerta?.chofer?.id, alerta?.viaje?.id, alerta?.mensaje].filter(Boolean).join('|')
        const filtradas = prev.filter((item) => (
          [item?.tipo, item?.chofer?.id, item?.viaje?.id, item?.mensaje].filter(Boolean).join('|') !== clave
        ))
        return [{ ...alerta, id: createClientId(), at: new Date() }, ...filtradas].slice(0, 5)
      })
      refresh()
    }

    socket.on('reporte:nuevo', handleReporte)
    socket.on('gasto:nuevo', refresh)
    socket.on('viaje_actualizado', refresh)
    socket.on('operaciones:alerta', pushAlerta)

    const interval = setInterval(refresh, 30000)
    return () => {
      clearInterval(interval)
      clearTimeout(initialRefresh)
      clearTimeout(refreshPendiente)
      socket.off('reporte:nuevo', handleReporte)
      socket.off('gasto:nuevo', refresh)
      socket.off('viaje_actualizado', refresh)
      socket.off('operaciones:alerta', pushAlerta)
      socket.disconnect()
    }
  }, [fetchData, isAuthenticated, usuario?.rol])

  const data = useMemo(() => buildOperationalData({ viajes, choferes, camiones, retornables, query }), [viajes, choferes, camiones, retornables, query])
  const isAdmin = usuario?.rol === 'ADMIN'
  const isCombustibleTaller = usuario?.rol === 'COMBUSTIBLE_TALLER'

  useEffect(() => {
    if (!isAuthenticated || !isAdmin) return

    cargarWhatsappStatus()
    const interval = setInterval(cargarWhatsappStatus, 60000)
    return () => clearInterval(interval)
  }, [cargarWhatsappStatus, isAdmin, isAuthenticated])

  const visibleTabs = useMemo(() => {
    if (isCombustibleTaller) return tabs.filter((tab) => ['combustible', 'taller', 'recursos'].includes(tab.id))
    return tabs.filter((tab) => !['liquidaciones', 'usuarios'].includes(tab.id) || isAdmin)
  }, [isAdmin, isCombustibleTaller])

  const effectiveTab = isCombustibleTaller && !['combustible', 'taller', 'recursos'].includes(activeTab) ? 'combustible' : activeTab

  if (authChecking) {
    return (
      <div className="grid min-h-screen place-items-center bg-stone-50">
        <RefreshCw className="animate-spin text-neutral-500" size={24} />
      </div>
    )
  }

  if (!isAuthenticated) {
    return <Login onLogin={(nextUsuario) => { setUsuario(nextUsuario); setIsAuthenticated(true) }} />
  }

  if (usuario?.rol === 'CHOFER') {
    return <ChoferApp onLogout={confirmLogout} />
  }

  return (
    <div className="min-h-screen bg-stone-50 text-neutral-950">
      <div className="flex min-h-screen">
        <aside className={`fixed inset-y-0 left-0 z-40 w-72 border-r border-neutral-200 bg-white transition-transform lg:static lg:translate-x-0 ${menuOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          <div className="flex h-full flex-col overflow-y-auto px-5 py-6">
            <div className="flex items-center gap-3 px-2 py-2">
              <img src={logo} alt="Transporte San Román" className="h-12 w-20 rounded-md object-cover object-center" />
              <div>
                <p className="text-sm font-semibold tracking-wide">San Román</p>
                <p className="text-xs text-neutral-500">Control operativo</p>
              </div>
            </div>

            <nav className="mt-8 space-y-1.5">
              {visibleTabs.map((tab) => {
                const Icon = tab.icon
                const active = effectiveTab === tab.id
                return (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setActiveTab(tab.id)
                      setMenuOpen(false)
                    }}
                    className={`flex h-10 w-full items-center gap-3 rounded-md px-3 text-[13px] font-medium transition ${active ? 'bg-neutral-950 text-white' : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'}`}
                  >
                    <Icon size={18} />
                    {tab.label}
                    {tab.id === 'recursos' && totalUrgentes(docResumen) > 0 && (
                      <span title="Documentos vencidos o por vencer en 30 dias" className="ml-auto rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">
                        {totalUrgentes(docResumen)}
                      </span>
                    )}
                  </button>
                )
              })}
            </nav>

            <div className="mt-auto space-y-3 pt-4">
              <button onClick={() => { setExportarAbierto(true); setMenuOpen(false) }} className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-neutral-200 text-[13px] font-medium text-neutral-700 hover:bg-neutral-50">
                <FileSpreadsheet size={16} />
                Exportar a Excel
              </button>
              <button onClick={() => fetchData({ refreshSelected: true })} className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-neutral-200 text-[13px] font-medium text-neutral-700 hover:bg-neutral-50">
                <RefreshCw size={16} />
                Actualizar
              </button>
              <button onClick={confirmLogout} className="flex h-9 w-full items-center justify-center gap-2 rounded-md text-[13px] font-medium text-red-600 hover:bg-red-50">
                <LogOut size={16} />
                Salir
              </button>
            </div>
          </div>
        </aside>

        {menuOpen && <button className="fixed inset-0 z-30 bg-neutral-950/20 lg:hidden" onClick={() => setMenuOpen(false)} />}

        <main className="min-w-0 flex-1">
          <header className="sticky top-0 z-20 border-b border-neutral-200 bg-stone-50/90 backdrop-blur-xl">
            <div className="flex min-h-[72px] items-center gap-3 px-4 sm:px-6 lg:px-8">
              <button onClick={() => setMenuOpen(true)} className="grid h-10 w-10 place-items-center rounded-md border border-neutral-200 bg-white lg:hidden">
                <Menu size={18} />
              </button>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-base font-semibold">{pageTitle(effectiveTab)}</h1>
                <p className="hidden text-xs text-neutral-500 sm:block">{data.activos.length} viajes en curso · {data.pendientesLiquidacion.length} por liquidar</p>
              </div>
              <div className="relative hidden w-full max-w-sm md:block">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" size={16} />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Buscar viaje, chofer o placa"
                  className="h-9 w-full rounded-md border border-neutral-200 bg-white pl-9 pr-3 text-[13px] outline-none focus:border-neutral-400"
                />
              </div>
            </div>
          </header>

          <div className="px-4 py-6 sm:px-6 lg:px-8">
            <div className="relative mb-4 md:hidden">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" size={16} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar en el modulo"
                className="h-9 w-full rounded-md border border-neutral-200 bg-white pl-9 pr-3 text-[13px] outline-none focus:border-neutral-400"
              />
            </div>
            {error && <Banner tone="danger" icon={AlertTriangle} text={error} />}
            {loading && <Banner tone="neutral" icon={RefreshCw} text="Actualizando datos..." />}

            {effectiveTab === 'monitor' && (
              <Monitor
                data={data}
                alertas={alertas}
                isAdmin={isAdmin}
                whatsappStatus={whatsappStatus}
                onOpenWhatsappQr={abrirWhatsappQr}
                onResetWhatsapp={reiniciarWhatsapp}
                onRefreshWhatsapp={cargarWhatsappStatus}
                onSelect={setSelectedViaje}
                docResumen={docResumen}
                onVerVencimientos={() => { setRecursosSeccion('vencimientos'); setActiveTab('recursos') }}
              />
            )}
            {effectiveTab === 'viajes' && (
              <ViajesView data={data} empresas={empresas} camiones={data.camionesActivosTodos} onSelect={setSelectedViaje} />
            )}
            {effectiveTab === 'archivo' && (
              <ArchivoView empresas={empresas} camiones={data.camionesActivosTodos} onSelect={setSelectedViaje} />
            )}
            {effectiveTab === 'reportes' && (
              <ReportesTableView reportes={data.reportes} onSelectViaje={setSelectedViaje} />
            )}
            {effectiveTab === 'retornables' && (
              <RetornablesView retornables={data.retornables} viajes={viajes} choferes={choferes} camiones={camiones} onDone={() => fetchData({ refreshSelected: true })} />
            )}
            {effectiveTab === 'despacho' && (
              <DespachoView choferes={data.choferesOperativos} camiones={data.camionesActivosTodos} empresas={empresas.filter((empresa) => empresa.activo)} viajesPendientes={data.pendientesLiquidacion} onDone={() => fetchData()} />
            )}
            {effectiveTab === 'empresas' && (
              <EmpresasView empresas={empresas} isAdmin={isAdmin} onDone={() => fetchData()} />
            )}
            {effectiveTab === 'recursos' && (
              <RecursosView data={data} isAdmin={isAdmin} onDone={() => fetchData()} docResumen={docResumen} seccion={recursosSeccion} onSeccion={setRecursosSeccion} />
            )}
            {isAdmin && effectiveTab === 'usuarios' && (
              <UsuariosView currentUser={usuario} />
            )}
            {effectiveTab === 'taller' && (
              <TallerView camiones={data.camionesActivosTodos} onDone={() => fetchData()} />
            )}
            {effectiveTab === 'combustible' && (
              <CombustibleView camiones={data.camionesActivosTodos} choferes={data.choferesOperativos} viajesActivos={data.activos} controlesAbiertos={controlesCombustible} isAdmin={isAdmin || isCombustibleTaller} onDone={() => fetchData()} />
            )}
            {isAdmin && effectiveTab === 'liquidaciones' && (
              <LiquidacionesView viajes={data.liquidados} choferes={choferes} empresas={empresas} camiones={data.camionesActivosTodos} onDone={() => fetchData()} />
            )}
          </div>
        </main>
      </div>

      {selectedViaje && (
        <ViajeDrawer
          viaje={selectedViaje}
          isAdmin={isAdmin}
          empresas={empresas}
          onClose={() => setSelectedViaje(null)}
          onDone={() => fetchData({ refreshSelected: true })}
        />
      )}
      {exportarAbierto && <ExportarExcel onClose={() => setExportarAbierto(false)} />}
    </div>
  )
}

function Monitor({
  data,
  alertas,
  isAdmin,
  whatsappStatus,
  onOpenWhatsappQr,
  onResetWhatsapp,
  onRefreshWhatsapp,
  onSelect,
  docResumen,
  onVerVencimientos,
}) {
  const [tripPage, setTripPage] = useState(1)
  const [reportPage, setReportPage] = useState(1)
  const [seleccionFlota, setSeleccionFlota] = useState(null)
  const tripPageSize = 6
  const reportPageSize = 6
  const activeTrips = paginate(data.activos, tripPage, tripPageSize)
  const latestReports = paginate(data.reportes, reportPage, reportPageSize)
  useClampPage(tripPage, data.activos.length, tripPageSize, setTripPage)
  useClampPage(reportPage, data.reportes.length, reportPageSize, setReportPage)

  const flota = data.camionesActivosTodos || []
  const camionViajeMap = new Map()
  data.activos.forEach((viaje) => {
    tripUnitIds(viaje).forEach((camionId) => {
      if (!camionViajeMap.has(camionId)) camionViajeMap.set(camionId, viaje)
    })
  })
  const unidadesEnViaje = new Set(camionViajeMap.keys())
  const enViaje = flota.filter((camion) => unidadesEnViaje.has(camion.id)).length
  const enTaller = flota.filter((camion) => camion.estado === 'EN_TALLER').length
  const disponibles = flota.filter((camion) => !unidadesEnViaje.has(camion.id) && camion.estado !== 'EN_TALLER')
  const ubicacionDeFlota = (camion) => camion.ubicacionReportada ?? camion.ubicacionActual
  const contarPorUbicacion = (nombre) => disponibles.filter((camion) => normalize(ubicacionDeFlota(camion)) === normalize(nombre)).length
  const esOtraUbicacion = (camion) => !UBICACIONES_DISPONIBLE.some((nombre) => normalize(ubicacionDeFlota(camion)) === normalize(nombre))
  const enOtraUbicacion = disponibles.filter(esOtraUbicacion).length

  const alternarSeleccion = (clave) => setSeleccionFlota((actual) => (actual === clave ? null : clave))

  const listaSeleccion = (() => {
    if (seleccionFlota === 'viaje') return flota.filter((camion) => unidadesEnViaje.has(camion.id))
    if (seleccionFlota === 'taller') return flota.filter((camion) => camion.estado === 'EN_TALLER')
    if (seleccionFlota === 'otra') return disponibles.filter(esOtraUbicacion)
    if (seleccionFlota) return disponibles.filter((camion) => normalize(ubicacionDeFlota(camion)) === normalize(seleccionFlota))
    return []
  })()

  return (
    <div className="space-y-5">
      {totalUrgentes(docResumen) > 0 && (
        <button type="button" onClick={onVerVencimientos} className="flex w-full items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-left text-[13px] text-red-700 hover:bg-red-100">
          <FileCheck size={16} className="shrink-0" />
          <span className="min-w-0 flex-1">
            Documentos: {docResumen.vencidos} vencidos y {docResumen.porVencer} por vencer en 30 dias o menos.
          </span>
          <span className="shrink-0 font-medium underline">Ver</span>
        </button>
      )}
      <section className="grid gap-3 sm:grid-cols-3">
        <Metric title="Viajes en curso" value={data.activos.length} icon={Route} />
        <Metric title="Por liquidar" value={data.pendientesLiquidacion.length} icon={Wallet} tone="blue" />
        <Metric
          title="En taller"
          value={enTaller}
          icon={Wrench}
          tone="amber"
          active={seleccionFlota === 'taller'}
          onClick={() => alternarSeleccion('taller')}
        />
      </section>

      <section className="space-y-2">
        <SectionTitle title="Disponibilidad de la flota" subtitle={`${flota.length} unidades activas - haz clic en una tarjeta para ver el detalle`} />
        <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
          <Metric
            title="Unidades en viaje"
            value={enViaje}
            icon={Route}
            active={seleccionFlota === 'viaje'}
            onClick={() => alternarSeleccion('viaje')}
          />
          {UBICACIONES_DISPONIBLE.map((nombre) => (
            <Metric
              key={nombre}
              title={nombre}
              value={contarPorUbicacion(nombre)}
              icon={MapPin}
              tone="emerald"
              active={seleccionFlota === nombre}
              onClick={() => alternarSeleccion(nombre)}
            />
          ))}
          <Metric
            title="Otra ubicacion"
            value={enOtraUbicacion}
            icon={MapPin}
            active={seleccionFlota === 'otra'}
            onClick={() => alternarSeleccion('otra')}
          />
        </div>
        {seleccionFlota && (
          <div className="overflow-hidden rounded-md border border-neutral-200 bg-white">
            {listaSeleccion.map((camion) => {
              const viaje = camionViajeMap.get(camion.id)
              return (
                <button
                  key={camion.id}
                  type="button"
                  onClick={() => viaje && onSelect(viaje)}
                  disabled={!viaje}
                  className="flex w-full items-center justify-between gap-3 border-b border-neutral-100 px-4 py-3 text-left last:border-b-0 hover:bg-neutral-50 disabled:cursor-default disabled:hover:bg-white"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{vehicleLabel(camion)}</p>
                    <p className="truncate text-xs text-neutral-500">
                      {viaje ? `${viaje.codigo} - ${viaje.chofer?.nombre || 'Sin chofer'}` : formatUnitDrivers(camion)}
                    </p>
                  </div>
                  {viaje && <ChevronRight className="shrink-0 text-neutral-400" size={18} />}
                </button>
              )
            })}
            {listaSeleccion.length === 0 && <Empty text="Sin unidades en esta categoria." />}
          </div>
        )}
      </section>

      {isAdmin && (
        <WhatsAppStatusCard
          status={whatsappStatus}
          onOpenQr={onOpenWhatsappQr}
          onReset={onResetWhatsapp}
          onRefresh={onRefreshWhatsapp}
        />
      )}

      {data.camionesTaller.length > 0 && (
        <Banner
          tone="danger"
          icon={Wrench}
          text={`${data.camionesTaller.length} unidades fuera de servicio: ${data.camionesTaller.map((camion) => camion.placa).join(', ')}`}
        />
      )}

      {alertas.length > 0 && (
        <section className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-[13px] font-medium text-amber-900">
              <Bell size={16} />
              Alertas recientes
            </div>
            <span className="text-xs text-amber-800">Abre Reportes para ver el detalle completo.</span>
          </div>
          <div className="mt-2 grid gap-2 lg:grid-cols-2">
            {alertas.map((alerta) => (
              <div key={alerta.id} className="truncate rounded-md border border-amber-200 bg-white px-3 py-2 text-[13px] text-amber-900">
                {alerta.mensaje || alerta.tipo || 'Alerta operativa'}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(320px,0.8fr)]">
        <div className="space-y-3">
          <SectionTitle title="Viajes activos" subtitle="Seguimiento logistico por paradas" />
          <div className="grid gap-3 lg:grid-cols-2">
            {activeTrips.map((viaje) => (
              <TripCard key={viaje.id} viaje={viaje} onSelect={onSelect} />
            ))}
            {data.activos.length === 0 && <Empty text="No hay viajes en curso." />}
          </div>
          <Pagination page={tripPage} total={data.activos.length} pageSize={tripPageSize} onChange={setTripPage} />
        </div>

        <div className="space-y-3">
          <SectionTitle title="Últimos reportes" subtitle="Mensajes recibidos de choferes" />
          <div className="rounded-md border border-neutral-200 bg-white">
            {latestReports.map((reporte) => (
              <ReportRow key={reporte.id} reporte={reporte} compact />
            ))}
            {latestReports.length === 0 && <Empty text="Sin reportes recientes." />}
          </div>
          <Pagination page={reportPage} total={data.reportes.length} pageSize={reportPageSize} onChange={setReportPage} />
        </div>
      </section>
    </div>
  )
}

function WhatsAppStatusCard({ status, onOpenQr, onReset, onRefresh }) {
  const conectado = Boolean(status?.conectado)
  const qrDisponible = Boolean(status?.qrDisponible)

  return (
    <section className="rounded-md border border-neutral-200 bg-white px-4 py-4">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">WhatsApp del bot</p>
            <span className={`rounded px-2 py-1 text-xs font-medium ${conectado ? 'bg-emerald-50 text-emerald-700' : qrDisponible ? 'bg-amber-50 text-amber-700' : 'bg-neutral-100 text-neutral-600'}`}>
              {conectado ? 'Conectado' : qrDisponible ? 'QR listo' : 'Esperando QR'}
            </span>
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            {conectado
              ? 'La sesión está activa para recibir reportes.'
              : 'Abre el QR para vincular el teléfono operativo.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={status?.loading}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-neutral-200 bg-white px-3 text-[13px] font-medium text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={status?.loading ? 'animate-spin' : ''} size={16} />
            Actualizar
          </button>
          <button
            type="button"
            onClick={onOpenQr}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-neutral-200 bg-white px-3 text-[13px] font-medium text-neutral-700 hover:bg-neutral-50"
          >
            <Send size={16} />
            Ver QR
          </button>
          <button
            type="button"
            onClick={onReset}
            disabled={status?.loading}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-md bg-neutral-950 px-3 text-[13px] font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw size={16} />
            Reiniciar vinculación
          </button>
        </div>
      </div>
    </section>
  )
}

function ViajesView({ data, empresas, camiones, onSelect }) {
  const [empresaId, setEmpresaId] = useState('')
  const [camionId, setCamionId] = useState('')
  const activos = data.activos.filter((viaje) => matchesCompanyFilter(viaje, empresaId) && matchesUnitFilter(viaje, camionId))
  const opciones = companyFilterOptions(empresas)
  const opcionesUnidad = unitFilterOptions(camiones)

  const descargarReporteViaticos = async () => {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ])
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
    const logoData = await imageToDataUrl(logo)
    doc.addImage(logoData, 'PNG', 14, 10, 30, 17)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(14)
    doc.text('Viajes en curso - Viaticos', 50, 17)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(90)
    doc.text(`Empresa: ${empresaId ? (opciones.find((opcion) => opcion.value === empresaId)?.label || 'Sin empresa') : 'Todas'} | Unidad: ${camionId ? (opcionesUnidad.find((opcion) => opcion.value === camionId)?.label || '') : 'Todas'}`, 50, 23)
    doc.text(`Generado: ${new Date().toLocaleString('es-VE')}`, 50, 28)

    autoTable(doc, {
      startY: 36,
      theme: 'grid',
      head: [['Chofer', 'Ruta', 'Fecha de agendamiento']],
      body: activos.map((viaje) => [
        viaje.chofer?.nombre || 'Sin chofer',
        formatRoute(viaje),
        formatDate(viaje.createdAt),
      ]),
      styles: { fontSize: 9, cellPadding: 3 },
      headStyles: { fillColor: [24, 24, 27], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    })

    doc.save(`viajes-en-curso-${new Date().toISOString().slice(0, 10)}.pdf`)
    await notifySuccess('PDF generado', 'El reporte de viajes en curso fue descargado.')
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-4 border-b border-neutral-200 pb-4 sm:grid-cols-2 sm:max-w-2xl">
        <Field label="Filtrar viajes por empresa">
          <SearchableSelect
            value={empresaId}
            options={opciones}
            onChange={setEmpresaId}
            placeholder="Todas las empresas"
          />
        </Field>
        <Field label="Filtrar viajes por unidad">
          <SearchableSelect
            value={camionId}
            options={opcionesUnidad}
            onChange={setCamionId}
            placeholder="Todas las unidades"
          />
        </Field>
      </section>
      <TripList
        title="En curso"
        viajes={activos}
        onSelect={onSelect}
        actions={(
          <button type="button" onClick={descargarReporteViaticos} disabled={activos.length === 0} className="btn-secondary">
            <Download size={16} />
            Reporte de viaticos
          </button>
        )}
      />
      <PendientesLiquidacion key={'pendientes-' + empresaId + camionId} empresaId={empresaId} camionId={camionId} onSelect={onSelect} />
    </div>
  )
}

function ReportesTableView({ reportes, onSelectViaje }) {
  const [page, setPage] = useState(1)
  const [expandedId, setExpandedId] = useState(null)
  const [filtroTipo, setFiltroTipo] = useState('todos')
  const pageSize = 12
  const reportesFiltrados = reportes.filter((reporte) => {
    if (filtroTipo === 'novedades') return reporte.tipoReporte === 'NOVEDAD'
    if (filtroTipo === 'transito') return reporte.tipoReporte !== 'NOVEDAD'
    return true
  })
  const visibleReports = paginate(reportesFiltrados, page, pageSize)
  useClampPage(page, reportesFiltrados.length, pageSize, setPage)

  const descargarPdf = async () => {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ])
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
    const logoData = await imageToDataUrl(logo)
    doc.addImage(logoData, 'PNG', 14, 10, 30, 17)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(14)
    const titulo = filtroTipo === 'novedades' ? 'Reporte de novedades' : filtroTipo === 'transito' ? 'Reporte de transito' : 'Reporte de choferes (todos)'
    doc.text(titulo, 50, 17)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(90)
    doc.text(`Generado: ${new Date().toLocaleString('es-VE')} | Registros: ${reportesFiltrados.length}`, 50, 23)

    autoTable(doc, {
      startY: 32,
      theme: 'grid',
      head: [['Fecha', 'Chofer', 'Viaje', 'Tipo', 'Ubicacion', 'Reporte', 'Origen']],
      body: reportesFiltrados.map((reporte) => [
        formatDate(reporte.createdAt),
        reporte.chofer?.nombre || reporte.viaje?.chofer?.nombre || 'Sin chofer',
        reporte.viaje?.codigo || 'Sin viaje',
        labelReporte(reporte.tipoReporte),
        reporte.ubicacion || 'Sin ubicacion',
        formatReportTitle(reporte),
        reporte.origen === 'APP' ? 'App' : 'WhatsApp',
      ]),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [24, 24, 27], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    })

    doc.save(`reportes-${filtroTipo}-${new Date().toISOString().slice(0, 10)}.pdf`)
    await notifySuccess('PDF generado', 'El reporte fue descargado.')
  }

  return (
    <div className="space-y-4">
      <section className="border border-neutral-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-neutral-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <SectionTitle title="Reportes de choferes" subtitle={`${reportesFiltrados.length} registros`} />
          <span className="text-xs text-neutral-500">Conservación automática: 5 días</span>
        </div>
        <div className="flex flex-col gap-3 border-b border-neutral-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex rounded-md border border-neutral-200 bg-white p-1">
            {[
              ['todos', 'Todos'],
              ['transito', 'Transito'],
              ['novedades', 'Novedades'],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => { setFiltroTipo(value); setPage(1) }}
                className={`h-8 px-3 text-xs font-medium ${filtroTipo === value ? 'rounded bg-neutral-950 text-white' : 'text-neutral-600'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" onClick={descargarPdf} disabled={reportesFiltrados.length === 0} className="btn-secondary">
            <Download size={16} />
            Descargar PDF
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse text-left">
            <thead className="border-b border-neutral-200 bg-neutral-50">
              <tr className="text-xs font-semibold uppercase text-neutral-500">
                <th className="w-36 px-4 py-3">Fecha</th>
                <th className="w-44 px-4 py-3">Chofer</th>
                <th className="w-40 px-4 py-3">Viaje</th>
                <th className="w-36 px-4 py-3">Tipo</th>
                <th className="w-48 px-4 py-3">Ubicacion</th>
                <th className="px-4 py-3">Reporte</th>
                <th className="w-32 px-4 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {visibleReports.map((reporte) => {
                const expanded = expandedId === reporte.id
                const chofer = reporte.chofer?.nombre || reporte.viaje?.chofer?.nombre || 'Sin chofer'
                const viaje = reporte.viaje
                const mensaje = reporte.mensajeOriginal || 'Sin mensaje'

                return (
                  <Fragment key={reporte.id}>
                    <tr className="align-top text-sm hover:bg-neutral-50">
                      <td className="px-4 py-3 text-xs text-neutral-500">{formatDate(reporte.createdAt)}</td>
                      <td className="px-4 py-3 font-medium text-neutral-950">{chofer}</td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => viaje && onSelectViaje(viaje)}
                          disabled={!viaje}
                          className="text-sm font-semibold text-neutral-950 underline-offset-4 hover:underline disabled:cursor-default disabled:text-neutral-400 disabled:no-underline"
                        >
                          {viaje?.codigo || 'Sin viaje'}
                        </button>
                        {viaje && <p className="mt-1 truncate text-xs text-neutral-500">{formatRoute(viaje)}</p>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded px-2 py-1 text-xs font-medium ${reporteStyles[reporte.tipoReporte] || reporteStyles.OTRO}`}>
                          {labelReporte(reporte.tipoReporte)}
                        </span>
                        <p className="mt-1 text-[11px] text-neutral-400">{reporte.origen === 'APP' ? 'App' : 'WhatsApp'}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-neutral-600">{reporte.ubicacion || 'Sin ubicacion'}</td>
                      <td className="px-4 py-3">
                        <p className="max-w-xl truncate font-medium text-neutral-950">{formatReportTitle(reporte)}</p>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setExpandedId(expanded ? null : reporte.id)}
                          className="h-8 rounded border border-neutral-200 px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
                        >
                          {expanded ? 'Cerrar' : 'Detalle'}
                        </button>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="bg-stone-50">
                        <td colSpan={7} className="px-4 py-4">
                          <div className="grid gap-4 text-sm md:grid-cols-[1.4fr_0.8fr_1fr]">
                            <InfoBlock label="Mensaje recibido" value={mensaje} />
                            <InfoBlock label="Ubicacion" value={reporte.ubicacion || 'Sin ubicacion reportada'} />
                            <InfoBlock label="Viaje" value={viaje ? `${viaje.codigo}  -  ${formatRoute(viaje)}` : 'Sin viaje asociado'} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          {visibleReports.length === 0 && <Empty text="Sin reportes recientes." />}
        </div>
      </section>

      <Pagination page={page} total={reportesFiltrados.length} pageSize={pageSize} onChange={setPage} />
    </div>
  )
}

function PendientesLiquidacion({ empresaId, camionId, onSelect }) {
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ items: [], total: 0, pageSize: 10 })
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  useClampPage(page, data.total, data.pageSize, setPage)

  useEffect(() => {
    let active = true
    const cargar = async () => {
      setLoading(true)
      setLoadError('')
      try {
        const response = await api.get('/viajes/pendientes-liquidacion/listado', {
          params: { page, pageSize: data.pageSize, empresaId: empresaId || undefined, camionId: camionId || undefined },
        })
        if (active) setData(response.data?.data || { items: [], total: 0, pageSize: 10 })
      } catch (err) {
        if (active) setLoadError(err.response?.data?.mensaje || 'No se pudieron consultar los viajes pendientes.')
      } finally {
        if (active) setLoading(false)
      }
    }
    cargar()
    return () => {
      active = false
    }
  }, [page, data.pageSize, empresaId, camionId])

  return (
    <section className="space-y-3">
      <SectionTitle title="Pendientes de liquidacion" subtitle={`${data.total} registros`} />
      {loadError && <Banner tone="danger" icon={AlertTriangle} text={loadError} />}
      <div className="overflow-hidden rounded-md border border-neutral-200 bg-white">
        {data.items.map((viaje) => (
          <button key={viaje.id} onClick={() => onSelect(viaje)} className="grid w-full gap-2 border-b border-neutral-100 px-4 py-3 text-left last:border-b-0 hover:bg-neutral-50 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_140px_120px_24px] sm:items-center">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{viaje.codigo}</p>
              <p className="truncate text-xs text-neutral-500">{companyName(viaje)} - {formatRoute(viaje)}</p>
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{viaje.chofer?.nombre || 'Sin chofer'}</p>
              <p className="truncate text-xs text-neutral-500">{formatTripUnits(viaje)}</p>
            </div>
            <div>
              <p className="text-sm font-medium">{ves(balance(viaje))}</p>
              <p className="text-xs text-neutral-500">Balance</p>
            </div>
            <div>
              <p className="text-sm font-medium">{formatDate(viaje.fechaCierre)}</p>
              <p className="text-xs text-neutral-500">Cierre logistico</p>
            </div>
            <ChevronRight className="hidden text-neutral-400 sm:block" size={18} />
          </button>
        ))}
        {!loading && !loadError && data.items.length === 0 && <Empty text="Sin viajes pendientes de liquidacion." />}
        {loading && <Empty text="Cargando pendientes..." />}
      </div>
      <Pagination page={page} total={data.total} pageSize={data.pageSize} onChange={setPage} />
    </section>
  )
}

function ArchivoView({ empresas, camiones, onSelect }) {
  const [empresaId, setEmpresaId] = useState('')
  const [camionId, setCamionId] = useState('')
  const [periodo, setPeriodo] = useState('todos')
  const [fecha, setFecha] = useState(() => new Date().toISOString().slice(0, 10))
  const [estadoFinanciero, setEstadoFinanciero] = useState('')
  const [page, setPage] = useState(1)
  const [archivo, setArchivo] = useState({ items: [], total: 0, pageSize: 10 })
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [descargando, setDescargando] = useState(false)
  const opciones = companyFilterOptions(empresas)
  const opcionesUnidad = unitFilterOptions(camiones)
  useClampPage(page, archivo.total, archivo.pageSize, setPage)

  const parametrosFiltro = {
    periodo,
    fecha,
    empresaId: empresaId || undefined,
    camionId: camionId || undefined,
    estadoFinanciero: estadoFinanciero || undefined,
  }

  useEffect(() => {
    let active = true
    const cargar = async () => {
      setLoading(true)
      setLoadError('')
      try {
        const response = await api.get('/viajes/archivo/listado', {
          params: {
            periodo,
            fecha,
            empresaId: empresaId || undefined,
            camionId: camionId || undefined,
            estadoFinanciero: estadoFinanciero || undefined,
            page,
            pageSize: archivo.pageSize,
          },
        })
        if (active) setArchivo(response.data?.data || { items: [], total: 0, pageSize: 10 })
      } catch (err) {
        if (active) setLoadError(err.response?.data?.mensaje || 'No se pudo consultar el archivo logistico.')
      } finally {
        if (active) setLoading(false)
      }
    }
    cargar()
    return () => {
      active = false
    }
  }, [periodo, fecha, page, archivo.pageSize, empresaId, camionId, estadoFinanciero])

  const cambiarEmpresa = (value) => {
    setEmpresaId(value)
    setPage(1)
  }

  const cambiarUnidad = (value) => {
    setCamionId(value)
    setPage(1)
  }

  const cambiarPeriodo = (value) => {
    setPeriodo(value)
    setPage(1)
  }

  const cambiarEstadoFinanciero = (value) => {
    setEstadoFinanciero(value)
    setPage(1)
  }

  const descargarPdf = async () => {
    setDescargando(true)
    try {
      const response = await api.get('/viajes/archivo/listado', {
        params: { ...parametrosFiltro, page: 1, pageSize: Math.min(archivo.total || 500, 500) },
      })
      const items = response.data?.data?.items || []
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ])
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
      const logoData = await imageToDataUrl(logo)
      doc.addImage(logoData, 'PNG', 14, 10, 30, 17)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(14)
      doc.text('Archivo logistico', 50, 17)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(9)
      doc.setTextColor(90)
      const empresaLabel = empresaId ? (opciones.find((o) => o.value === empresaId)?.label || '') : 'Todas'
      const unidadLabel = camionId ? (opcionesUnidad.find((o) => o.value === camionId)?.label || '') : 'Todas'
      doc.text(`Empresa: ${empresaLabel} | Unidad: ${unidadLabel} | Periodo: ${periodo === 'todos' ? 'Todos' : periodo}`, 50, 23)
      doc.text(`Generado: ${new Date().toLocaleString('es-VE')} | Registros: ${items.length}`, 50, 28)

      autoTable(doc, {
        startY: 36,
        theme: 'grid',
        head: [['Viaje', 'Empresa', 'Chofer', 'Unidad', 'Ruta', 'Cierre', 'Estado financiero']],
        body: items.map((viaje) => [
          viaje.codigo,
          companyName(viaje),
          viaje.chofer?.nombre || 'Sin chofer',
          formatTripUnits(viaje),
          formatRoute(viaje),
          formatDate(viaje.fechaCierre),
          formatStatus(viaje.estadoFinanciero),
        ]),
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [24, 24, 27], textColor: 255 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
      })

      doc.save(`archivo-logistico-${new Date().toISOString().slice(0, 10)}.pdf`)
      await notifySuccess('PDF generado', 'El archivo filtrado fue descargado.')
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo generar el PDF.')
    } finally {
      setDescargando(false)
    }
  }

  return (
    <div className="space-y-4">
      <section className="space-y-4 border-b border-neutral-200 pb-4">
        <div className="grid gap-4 sm:grid-cols-2 sm:max-w-2xl">
          <Field label="Filtrar por empresa">
            <SearchableSelect value={empresaId} options={opciones} onChange={cambiarEmpresa} placeholder="Todas las empresas" />
          </Field>
          <Field label="Filtrar por unidad">
            <SearchableSelect value={camionId} options={opcionesUnidad} onChange={cambiarUnidad} placeholder="Todas las unidades" />
          </Field>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="flex flex-wrap rounded-md border border-neutral-200 bg-white p-1">
            {[
              ['todos', 'Todos'],
              ['dia', 'Dia'],
              ['semana', 'Semana'],
              ['mes', 'Mes'],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => cambiarPeriodo(value)}
                className={`h-8 px-3 text-xs font-medium ${periodo === value ? 'rounded bg-neutral-950 text-white' : 'text-neutral-600'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {periodo !== 'todos' && (
            <input
              type="date"
              value={fecha}
              onChange={(event) => {
                setFecha(event.target.value)
                setPage(1)
              }}
              className="input sm:w-40"
            />
          )}
          <div className="flex flex-wrap rounded-md border border-neutral-200 bg-white p-1">
            {[
              ['', 'Todos'],
              ['LIQUIDADO', 'Liquidados'],
              ['PENDIENTE', 'Pendientes'],
            ].map(([value, label]) => (
              <button
                key={value || 'todos-financiero'}
                type="button"
                onClick={() => cambiarEstadoFinanciero(value)}
                className={`h-8 px-3 text-xs font-medium ${estadoFinanciero === value ? 'rounded bg-neutral-950 text-white' : 'text-neutral-600'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <SectionTitle title="Archivo logistico" subtitle={`${archivo.total} registros`} />
          <button type="button" onClick={descargarPdf} disabled={descargando || archivo.total === 0} className="btn-secondary">
            <Download size={16} />
            {descargando ? 'Generando...' : 'Descargar PDF'}
          </button>
        </div>
        {loadError && <Banner tone="danger" icon={AlertTriangle} text={loadError} />}
        <div className="overflow-hidden rounded-md border border-neutral-200 bg-white">
          {archivo.items.map((viaje) => (
            <button key={viaje.id} onClick={() => onSelect(viaje)} className="flex w-full items-center gap-3 border-b border-neutral-100 px-4 py-3 text-left last:border-b-0 hover:bg-neutral-50">
              <StatusDot estado={viaje.estadoLogistico} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{viaje.codigo}</p>
                <p className="truncate text-xs text-neutral-500">{companyName(viaje)} - {viaje.chofer?.nombre || 'Sin chofer'} - {formatRoute(viaje)}</p>
              </div>
              <div className="hidden text-right sm:block">
                <p className="text-sm font-medium">{formatDate(viaje.fechaCierre)}</p>
                <p className="text-xs text-neutral-500">{formatStatus(viaje.estadoFinanciero)}</p>
              </div>
              <ChevronRight className="text-neutral-400" size={18} />
            </button>
          ))}
          {!loading && !loadError && archivo.items.length === 0 && <Empty text="Sin registros para este periodo." />}
          {loading && <Empty text="Cargando archivo..." />}
        </div>
        <Pagination page={page} total={archivo.total} pageSize={archivo.pageSize} onChange={setPage} />
      </section>
    </div>
  )
}

function TripList({ title, viajes, onSelect, actions = null }) {
  const [page, setPage] = useState(1)
  const pageSize = 8
  const pageItems = paginate(viajes, page, pageSize)
  useClampPage(page, viajes.length, pageSize, setPage)

  return (
    <section className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SectionTitle title={title} subtitle={`${viajes.length} registros`} />
        {actions}
      </div>
      <div className="overflow-hidden rounded-md border border-neutral-200 bg-white">
        {pageItems.map((viaje) => (
          <button key={viaje.id} onClick={() => onSelect(viaje)} className="flex w-full items-center gap-3 border-b border-neutral-100 px-4 py-3 text-left last:border-b-0 hover:bg-neutral-50">
            <StatusDot estado={viaje.estadoLogistico} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{viaje.codigo} <span className="font-normal text-neutral-400">- Agendado: {formatDate(viaje.createdAt)}</span></p>
              <p className="truncate text-xs text-neutral-500">{companyName(viaje)} - {viaje.chofer?.nombre || 'Sin chofer'} - {formatRoute(viaje)}</p>
              <p className="mt-0.5 truncate text-xs text-neutral-400">{tripLastReportSummary(viaje)}</p>
            </div>
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium">{ves(balance(viaje))}</p>
              <p className="text-xs text-neutral-500">{formatStatus(viaje.estadoFinanciero)}</p>
            </div>
            <ChevronRight className="text-neutral-400" size={18} />
          </button>
        ))}
        {viajes.length === 0 && <Empty text="Sin registros." />}
      </div>
      <Pagination page={page} total={viajes.length} pageSize={pageSize} onChange={setPage} />
    </section>
  )
}

function TripCard({ viaje, onSelect }) {
  const progreso = getProgress(viaje)
  const ultimoReporte = viaje.reportes?.[0]

  return (
    <button onClick={() => onSelect(viaje)} className="rounded-md border border-neutral-200 bg-white p-4 text-left transition hover:border-neutral-300 hover:shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-neutral-500">{formatTripUnits(viaje) || 'Sin placa'}</p>
          <h3 className="mt-1 truncate text-base font-semibold">{viaje.codigo}</h3>
          <div className="mt-2 flex min-w-0 items-center gap-1.5 text-sm font-semibold text-neutral-800">
            <Building2 className="shrink-0 text-neutral-500" size={14} />
            <span className="truncate">Empresa: {companyName(viaje)}</span>
          </div>
          <p className="mt-1 truncate text-sm text-neutral-600">{viaje.chofer?.nombre || 'Sin chofer'}</p>
        </div>
        <span className="rounded-md bg-neutral-950 px-2 py-1 text-xs font-medium text-white">{formatStatus(viaje.estadoLogistico)}</span>
      </div>

      <div className="mt-4">
        <div className="mb-2 flex justify-between text-xs text-neutral-500">
          <span>{formatRoute(viaje)}</span>
          <span>{progreso.completadas}/{progreso.total}</span>
        </div>
        <div className="h-2 rounded-full bg-neutral-100">
          <div className="h-2 rounded-full bg-emerald-500" style={{ width: `${progreso.percent}%` }} />
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2 text-xs text-neutral-500">
        <MapPin size={14} />
        {viaje.chofer?.ubicacionActual || 'Sin ubicacion reportada'}
      </div>

      <div className="mt-4 grid gap-2">
        {viaje.paradas?.slice(0, 3).map((parada) => (
          <ParadaPill key={parada.id} parada={parada} />
        ))}
      </div>

      {ultimoReporte && (
        <div className="mt-4 border-t border-neutral-100 pt-3 text-xs text-neutral-500">
          {labelReporte(ultimoReporte.tipoReporte)}: {ultimoReporte.ubicacion || ultimoReporte.mensajeOriginal}
        </div>
      )}
    </button>
  )
}

function RetornablesView({ retornables, viajes, choferes, camiones, onDone }) {
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState(emptyRetornableForm())
  const pageSize = 12
  const abiertos = retornables.filter((item) => ['PENDIENTE', 'PARCIAL'].includes(item.estado))
  const pageItems = paginate(retornables, page, pageSize)
  useClampPage(page, retornables.length, pageSize, setPage)

  const submit = async (event) => {
    event.preventDefault()
    try {
      await api.post('/retornables', normalizarRetornablePayload(form))
      setForm(emptyRetornableForm())
      setOpen(false)
      await notifySuccess('Retornable registrado')
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo registrar el retornable.')
    }
  }

  return (
    <div className="space-y-5">
      <section className="grid gap-3 md:grid-cols-3">
        <Fact icon={ClipboardList} label="Pendientes" value={abiertos.reduce((total, item) => total + Number(item.cantidadPendiente || 0), 0)} />
        <Fact icon={Check} label="Registros abiertos" value={abiertos.length} />
        <Fact icon={Truck} label="Empresas" value={new Set(abiertos.map((item) => item.empresa)).size} />
      </section>

      <section className="rounded-md border border-neutral-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-neutral-100 px-4 py-4 md:flex-row md:items-center md:justify-between">
          <SectionTitle title="Retornables" subtitle="Cartones, paletas y saldos por devolver" />
          <button onClick={() => setOpen((value) => !value)} className="btn-primary">
            <Plus size={16} />
            Registrar
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-neutral-50 text-xs text-neutral-500">
              <tr>
                <th className="px-4 py-3">Empresa</th>
                <th className="px-4 py-3">Tipo</th>
                <th className="px-4 py-3">Pendiente</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3">Origen</th>
                <th className="px-4 py-3">Ultima ubicacion</th>
                <th className="px-4 py-3">Antiguedad</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((item) => {
                const ultimo = item.movimientos?.[0]
                return (
                  <tr key={item.id} onClick={() => setSelected(item)} className="cursor-pointer border-t border-neutral-100 hover:bg-neutral-50">
                    <td className="px-4 py-3 font-medium">{item.empresa}</td>
                    <td className="px-4 py-3">{labelRetornableTipo(item.tipo)}</td>
                    <td className="px-4 py-3 font-medium">{item.cantidadPendiente} / {item.cantidadInicial}</td>
                    <td className="px-4 py-3"><span className={`rounded-md px-2 py-1 text-xs font-medium ${retornableStatusClass(item.estado)}`}>{formatStatus(item.estado)}</span></td>
                    <td className="px-4 py-3 text-neutral-500">{item.viajeOrigen?.codigo || 'Sin viaje'}</td>
                    <td className="px-4 py-3 text-neutral-500">{ultimo?.destino || ultimo?.ubicacion || ultimo?.camion?.placa || 'Sin ubicacion'}</td>
                    <td className="px-4 py-3 text-neutral-500">
                      {item.estado === 'DEVUELTO' && item.fechaDevolucionTotal
                        ? `Devuelto hace ${daysSince(item.fechaDevolucionTotal)} dias`
                        : `${daysSince(item.createdAt)} dias`}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {retornables.length === 0 && <Empty text="Sin retornables registrados." />}
        </div>
        <div className="px-4 py-3">
          <Pagination page={page} total={retornables.length} pageSize={pageSize} onChange={setPage} />
        </div>
      </section>

      {open && (
        <RetornableModal title="Registrar retornable" subtitle="Cartones, paletas y saldos vinculados al viaje o a la sede" onClose={() => setOpen(false)}>
          <RetornableForm form={form} setForm={setForm} viajes={viajes} choferes={choferes} camiones={camiones} onSubmit={submit} modal />
        </RetornableModal>
      )}

      {selected && (
        <RetornableDrawer item={selected} viajes={viajes} choferes={choferes} camiones={camiones} onClose={() => setSelected(null)} onDone={onDone} />
      )}
    </div>
  )
}

function RetornablesTripSection({ viaje, onDone }) {
  const [items, setItems] = useState([])
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState(() => ({ ...emptyRetornableForm(), viajeId: viaje.id, choferId: viaje.choferId || '', camionId: tripUnitIds(viaje)[0] || '', ubicacion: 'En unidad' }))
  const camionesViaje = tripUnits(viaje)
  const [page, setPage] = useState(1)
  const pageSize = 6
  const pageItems = paginate(items, page, pageSize)
  useClampPage(page, items.length, pageSize, setPage)

  const cargar = useCallback(async () => {
    try {
      const response = await api.get(`/retornables/viajes/${viaje.id}`)
      setItems(response.data?.data || [])
    } catch {
      setItems([])
    }
  }, [viaje.id])

  useEffect(() => { cargar() }, [cargar])

  const submit = async (event) => {
    event.preventDefault()
    try {
      await api.post('/retornables', normalizarRetornablePayload(form))
      setForm({ ...emptyRetornableForm(), viajeId: viaje.id, choferId: viaje.choferId || '', camionId: tripUnitIds(viaje)[0] || '', ubicacion: 'En unidad' })
      setOpen(false)
      await notifySuccess('Retornable registrado')
      await cargar()
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo registrar el retornable.')
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <SectionTitle title="Retornables" subtitle={`${items.length} registros vinculados al viaje`} />
        <button onClick={() => setOpen((value) => !value)} className="btn-secondary">
          <Plus size={16} />
          Registrar
        </button>
      </div>
      <div className="overflow-hidden rounded-md border border-neutral-200 bg-white">
        {pageItems.map((item) => {
          const ultimo = item.movimientos?.[0]
          return (
            <button key={item.id} type="button" onClick={() => setSelected(item)} className="grid w-full gap-2 border-b border-neutral-100 px-4 py-3 text-left text-sm last:border-b-0 md:grid-cols-[1fr_110px_120px_1fr]">
              <div>
                <p className="font-medium">{item.empresa}</p>
                <p className="text-xs text-neutral-500">{labelRetornableTipo(item.tipo)}</p>
              </div>
              <p className="font-medium">{item.cantidadPendiente} / {item.cantidadInicial}</p>
              <span className={`w-fit rounded-md px-2 py-1 text-xs font-medium ${retornableStatusClass(item.estado)}`}>{formatStatus(item.estado)}</span>
              <p className="truncate text-xs text-neutral-500">{ultimo?.destino || ultimo?.ubicacion || ultimo?.observacion || 'Sin ubicacion'}</p>
            </button>
          )
        })}
        {items.length === 0 && <Empty text="Sin retornables vinculados a este viaje." />}
      </div>
      <Pagination page={page} total={items.length} pageSize={pageSize} onChange={setPage} />
      {open && (
        <RetornableModal title="Registrar retornable" subtitle={viaje.codigo} onClose={() => setOpen(false)}>
          <RetornableForm form={form} setForm={setForm} viajes={[viaje]} choferes={[viaje.chofer].filter(Boolean)} camiones={camionesViaje} onSubmit={submit} modal lockViaje />
        </RetornableModal>
      )}
      {selected && <RetornableDrawer item={selected} viajes={[viaje]} choferes={[viaje.chofer].filter(Boolean)} camiones={camionesViaje} onClose={() => setSelected(null)} onDone={async () => { await cargar(); onDone() }} />}
    </section>
  )
}

// Solo lectura: el control de combustible se abre/cierra desde Combustible
// o desde la app del chofer, no desde aqui. Esto es para que, al revisar un
// viaje puntual (ej. Barquisimeto-Caracas), se pueda comparar de un vistazo
// la ruta con los km y el consumo reales de esa unidad en ese viaje.
function CombustibleTripSection({ viaje }) {
  const [controles, setControles] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    setLoading(true)
    api.get('/combustible/controles', { params: { viajeId: viaje.id, pageSize: 10 } })
      .then(({ data }) => { if (active) setControles(data?.data?.items || []) })
      .catch(() => { if (active) setControles([]) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [viaje.id])

  if (loading) return null

  return (
    <section className="space-y-3">
      <SectionTitle title="Combustible" subtitle={`Ruta: ${formatRoute(viaje)}`} />
      <div className="overflow-hidden rounded-md border border-neutral-200 bg-white">
        {controles.map((control) => (
          <div key={control.id} className="grid gap-1 border-b border-neutral-100 px-4 py-3 text-sm last:border-b-0 sm:grid-cols-[1fr_1fr_1fr_auto]">
            <div>
              <p className="font-medium">{control.camion?.placa || 'Sin unidad'}</p>
              <p className="text-xs text-neutral-500">{control.estado === 'ABIERTO' ? 'Control abierto' : 'Control cerrado'}</p>
            </div>
            <p className="text-xs text-neutral-500">
              Odometro: {control.odometroInicial} km{control.odometroFinal ? ` -> ${control.odometroFinal} km` : ''}
              {control.kmRecorridos != null && ` (${control.kmRecorridos.toFixed(0)} km)`}
            </p>
            <p className="text-xs text-neutral-500">
              {control.consumoNetoLitros != null ? `Consumo: ${control.consumoNetoLitros.toFixed(1)} L` : 'Aun sin cerrar'}
              {control.rendimientoKmLitro != null && ` - ${control.rendimientoKmLitro.toFixed(2)} km/L`}
            </p>
            {control.clasificacion && (
              <span className={`w-fit self-center rounded-md px-2 py-1 text-xs font-medium ${CLASIFICACION_STYLES[control.clasificacion] || ''}`}>{formatStatus(control.clasificacion)}</span>
            )}
          </div>
        ))}
        {controles.length === 0 && <Empty text="Sin control de combustible vinculado a este viaje." />}
      </div>
    </section>
  )
}

function RetornableModal({ title, subtitle, children, onClose }) {
  return (
    <div className="fixed inset-0 z-[70] grid min-h-[100svh] place-items-center bg-neutral-950/40 p-4">
      <div className="max-h-[92svh] w-full max-w-3xl overflow-hidden rounded-md border border-neutral-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-neutral-100 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold">{title}</h3>
            {subtitle && <p className="mt-1 text-xs text-neutral-500">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-md hover:bg-neutral-100"><X size={16} /></button>
        </div>
        <div className="max-h-[calc(92svh-74px)] overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  )
}
function RetornableForm({ form, setForm, viajes, choferes, camiones, onSubmit, compact = false, lockViaje = false, modal = false }) {
  const hasViaje = Boolean(form.viajeId)
  const updateViaje = (viajeId) => {
    const viaje = viajes.find((item) => item.id === viajeId)
    setForm({
      ...form,
      viajeId,
      choferId: viaje?.choferId || form.choferId,
      camionId: viajeId ? '' : form.camionId,
      ubicacion: viajeId ? 'En viaje' : form.ubicacion,
    })
  }

  return (
    <form onSubmit={onSubmit} className={`grid gap-3 ${modal ? '' : 'border-b border-neutral-100 bg-neutral-50 p-4'} ${compact ? 'md:grid-cols-3' : 'md:grid-cols-4'}`}>
      <select value={form.tipo} onChange={(event) => setForm({ ...form, tipo: event.target.value })} className="input">
        <option value="CARTON">Cartones</option>
        <option value="PALETA">Paletas</option>
        <option value="SEPARADOR">Separadores</option>
        <option value="OTRO">Otro</option>
      </select>
      <input required value={form.empresa} onChange={(event) => setForm({ ...form, empresa: event.target.value })} className="input" placeholder="Empresa propietaria" />
      <input required type="number" min="1" step="1" value={form.cantidad} onChange={(event) => setForm({ ...form, cantidad: event.target.value })} className="input" placeholder="Cantidad" />
      <TripPicker viajes={viajes} value={form.viajeId} onChange={updateViaje} disabled={lockViaje} />
      <select value={form.choferId} onChange={(event) => setForm({ ...form, choferId: event.target.value })} className="input" disabled={hasViaje}>
        <option value="">Sin chofer</option>
        {choferes.map((chofer) => <option key={chofer.id} value={chofer.id}>{chofer.nombre}</option>)}
      </select>
      {!hasViaje && (
        <select value={form.camionId} onChange={(event) => setForm({ ...form, camionId: event.target.value })} className="input">
          <option value="">Sin unidad</option>
          {camiones.map((camion) => <option key={camion.id} value={camion.id}>{vehicleLabel(camion)}</option>)}
        </select>
      )}
      <input value={form.ubicacion} onChange={(event) => setForm({ ...form, ubicacion: event.target.value })} className="input" placeholder={hasViaje ? 'Ubicacion dentro del viaje' : 'Sede, unidad u otro lugar'} />
      <input value={form.observacion} onChange={(event) => setForm({ ...form, observacion: event.target.value })} className="input" placeholder="Observacion" />
      <button className="btn-primary md:col-span-full">
        <Check size={16} />
        Guardar retornable
      </button>
    </form>
  )
}

function TripPicker({ viajes, value, onChange, disabled = false }) {
  const [query, setQuery] = useState('')
  const selected = viajes.find((viaje) => viaje.id === value)
  const visible = useMemo(() => filterTripPickerOptions(viajes, query, value), [viajes, query, value])

  if (disabled) {
    return <input className="input bg-neutral-100" value={selected ? tripPickerLabel(selected) : 'Sin viaje'} disabled />
  }

  return (
    <div className="space-y-2 md:col-span-2">
      <input value={query} onChange={(event) => setQuery(event.target.value)} className="input" placeholder="Buscar viaje por codigo, chofer o ruta" />
      <select value={value} onChange={(event) => onChange(event.target.value)} className="input">
        <option value="">Sin viaje</option>
        {visible.map((viaje) => <option key={viaje.id} value={viaje.id}>{tripPickerLabel(viaje)}</option>)}
      </select>
      <p className="text-xs text-neutral-500">Muestra viajes recientes de 15 dias. Puedes buscar por codigo para ubicar anteriores.</p>
    </div>
  )
}
function RetornableDrawer({ item, viajes, choferes, onClose, onDone }) {
  const [form, setForm] = useState({ tipoMovimiento: 'DEVOLUCION_PARCIAL', cantidad: item.cantidadPendiente || '', viajeId: '', choferId: '', observacion: '' })
  const pendiente = Number(item.cantidadPendiente || 0)

  const updateTipoMovimiento = (tipoMovimiento) => {
    setForm({
      ...form,
      tipoMovimiento,
      cantidad: tipoMovimiento === 'DEVOLUCION_TOTAL' ? pendiente : form.cantidad,
    })
  }

  const updateViaje = (viajeId) => {
    const viaje = viajes.find((item) => item.id === viajeId)
    setForm({
      ...form,
      viajeId,
      choferId: viaje?.choferId || form.choferId,
    })
  }

  const submit = async (event) => {
    event.preventDefault()
    try {
      await api.post(`/retornables/${item.id}/movimientos`, {
        tipoMovimiento: form.tipoMovimiento,
        cantidad: form.tipoMovimiento === 'DEVOLUCION_TOTAL' ? pendiente : Number(form.cantidad),
        viajeId: form.viajeId || null,
        choferId: form.choferId || null,
        observacion: form.observacion || null,
      })
      await notifySuccess('Devolucion registrada')
      onClose()
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo registrar la devolucion.')
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex justify-end bg-neutral-950/30">
      <aside className="h-full w-full max-w-2xl overflow-y-auto bg-white shadow-xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-neutral-200 bg-white px-5 py-4">
          <div>
            <p className="text-xs text-neutral-500">{labelRetornableTipo(item.tipo)} - {formatStatus(item.estado)}</p>
            <h3 className="text-lg font-semibold">{item.empresa}</h3>
          </div>
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-md hover:bg-neutral-100"><X size={16} /></button>
        </div>
        <div className="space-y-5 p-5">
          <section className="grid gap-3 sm:grid-cols-3">
            <Fact icon={ClipboardList} label="Inicial" value={item.cantidadInicial} />
            <Fact icon={AlertTriangle} label="Pendiente" value={item.cantidadPendiente} />
            <Fact icon={Route} label="Origen" value={item.viajeOrigen?.codigo || 'Sin viaje'} />
          </section>

          <form onSubmit={submit} className="grid gap-3 rounded-md border border-neutral-200 bg-neutral-50 p-4 md:grid-cols-2">
            <div className="grid grid-cols-2 gap-2 md:col-span-2">
              <button type="button" onClick={() => updateTipoMovimiento('DEVOLUCION_PARCIAL')} className={form.tipoMovimiento === 'DEVOLUCION_PARCIAL' ? 'btn-primary justify-center' : 'btn-secondary justify-center'}>Parcial</button>
              <button type="button" onClick={() => updateTipoMovimiento('DEVOLUCION_TOTAL')} className={form.tipoMovimiento === 'DEVOLUCION_TOTAL' ? 'btn-primary justify-center' : 'btn-secondary justify-center'}>Total</button>
            </div>
            <Field label="Cantidad devuelta">
              <input required type="number" min="1" max={pendiente || undefined} step="1" value={form.cantidad} disabled={form.tipoMovimiento === 'DEVOLUCION_TOTAL'} onChange={(event) => setForm({ ...form, cantidad: event.target.value })} className="input" />
            </Field>
            <Field label="Entregado por">
              <select required value={form.choferId} onChange={(event) => setForm({ ...form, choferId: event.target.value })} className="input">
                <option value="">Seleccionar chofer</option>
                {choferes.map((chofer) => <option key={chofer.id} value={chofer.id}>{chofer.nombre}</option>)}
              </select>
            </Field>
            <div className="md:col-span-2">
              <TripPicker viajes={viajes} value={form.viajeId} onChange={updateViaje} />
            </div>
            <Field label="Observacion">
              <input value={form.observacion} onChange={(event) => setForm({ ...form, observacion: event.target.value })} className="input" placeholder="Opcional" />
            </Field>
            <button className="btn-primary md:col-span-2"><Check size={16} />Guardar devolucion</button>
          </form>

          <section className="rounded-md border border-neutral-200 bg-white">
            <div className="border-b border-neutral-100 px-4 py-3"><SectionTitle title="Historial" subtitle={`${item.movimientos?.length || 0} movimientos`} /></div>
            {(item.movimientos || []).map((movimiento) => (
              <div key={movimiento.id} className="border-b border-neutral-100 px-4 py-3 text-sm last:border-b-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{formatStatus(movimiento.tipoMovimiento)} - {movimiento.cantidad}</p>
                  <p className="text-xs text-neutral-500">{formatDate(movimiento.createdAt)}</p>
                </div>
                <p className="mt-1 text-xs text-neutral-500">{formatReturnableMovementContext(movimiento)}</p>
                {movimiento.observacion && <p className="mt-1 text-xs text-neutral-500">{movimiento.observacion}</p>}
              </div>
            ))}
          </section>
        </div>
      </aside>
    </div>
  )
}
function formatReturnableMovementContext(movimiento) {
  if (movimiento.tipoMovimiento === 'REGISTRO') {
    return [movimiento.chofer?.nombre, movimiento.viaje?.codigo].filter(Boolean).join(' - ') || 'Registro inicial'
  }
  const partes = []
  if (movimiento.chofer?.nombre) partes.push(`Entrego: ${movimiento.chofer.nombre}`)
  if (movimiento.viaje?.codigo) partes.push(`Viaje: ${movimiento.viaje.codigo}`)
  return partes.join(' - ') || 'Sin responsable vinculado'
}
function emptyRetornableForm() {
  return { tipo: 'CARTON', empresa: '', cantidad: '', viajeId: '', choferId: '', camionId: '', ubicacion: '', observacion: '' }
}

function normalizarRetornablePayload(form) {
  return {
    ...form,
    cantidad: Number(form.cantidad),
    viajeId: form.viajeId || null,
    choferId: form.choferId || null,
    camionId: form.viajeId ? null : form.camionId || null,
  }
}
function DespachoView({ choferes, camiones, empresas, viajesPendientes, onDone }) {
  const [form, setForm] = useState({ empresaId: '', choferId: '', camionIds: [], viaticosDepositados: '', tipoAgendamiento: 'NUEVO', viajeContinuacionId: '' })
  const [paradas, setParadas] = useState([
    { id: createClientId(), tipo: 'CARGA', empresaSedeId: '', lugar: '', ciudad: '', fechaProgramada: '', programacion: 'SIN_PROGRAMAR' },
    { id: createClientId(), tipo: 'DESCARGA', empresaSedeId: '', lugar: '', ciudad: '', fechaProgramada: '', programacion: 'SIN_PROGRAMAR' },
  ])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const selectedChofer = choferes.find((chofer) => chofer.id === form.choferId)
  const selectedEmpresa = empresas.find((empresa) => empresa.id === form.empresaId)
  const sedesActivas = (selectedEmpresa?.sedes || []).filter((sede) => sede.activo)
  const unidadesAsignadas = useMemo(
    () => (selectedChofer?.unidadesAsignadas || [])
      .map((asignacion) => asignacion.camion)
      .filter((camion) => camion?.activo !== false && camion.estado !== 'EN_TALLER'),
    [selectedChofer]
  )
  const propietarioPorUnidad = useMemo(() => buildAssignedUnitsMap(choferes), [choferes])
  const extraUnidades = useMemo(
    () => form.camionIds
      .filter((id) => !unidadesAsignadas.some((camion) => camion.id === id))
      .map((id) => camiones.find((camion) => camion.id === id))
      .filter(Boolean),
    [form.camionIds, unidadesAsignadas, camiones]
  )
  const otrasUnidadesOpciones = useMemo(
    () => camiones
      .filter((camion) => camion.activo !== false && (camion.estadoCalculado || camion.estado) === 'DISPONIBLE')
      .filter((camion) => !form.camionIds.includes(camion.id))
      .filter((camion) => !unidadesAsignadas.some((asignada) => asignada.id === camion.id))
      .map((camion) => {
        const propietario = propietarioPorUnidad.get(camion.id)
        return {
          value: camion.id,
          label: `${vehicleLabel(camion)}${propietario ? ` - de ${propietario.nombre}` : ''}`,
        }
      }),
    [camiones, form.camionIds, propietarioPorUnidad, unidadesAsignadas]
  )
  const continuacionesDisponibles = useMemo(
    () => viajesPendientes.filter((viaje) => (
      viaje.choferId === form.choferId
      && (!viaje.empresaId || empresas.some((empresa) => empresa.id === viaje.empresaId))
    )),
    [empresas, form.choferId, viajesPendientes]
  )
  const viajeExistente = continuacionesDisponibles.find((viaje) => viaje.id === form.viajeContinuacionId)

  useEffect(() => {
    if (!form.choferId) {
      if (form.camionIds.length > 0) setForm((current) => ({ ...current, camionIds: [] }))
      return
    }
    if (form.camionIds.length === 0 && unidadesAsignadas.length === 1) {
      setForm((current) => ({ ...current, camionIds: [unidadesAsignadas[0].id] }))
    }
  }, [form.choferId, form.camionIds.length, unidadesAsignadas])

  const toggleUnidadViaje = (camionId) => {
    setForm((current) => {
      const selected = new Set(current.camionIds)
      if (selected.has(camionId)) selected.delete(camionId)
      else selected.add(camionId)
      return { ...current, camionIds: Array.from(selected) }
    })
  }

  const agregarUnidadExtra = (camionId) => {
    if (!camionId) return
    setForm((current) => (
      current.camionIds.includes(camionId) ? current : { ...current, camionIds: [...current.camionIds, camionId] }
    ))
  }

  const quitarUnidadExtra = (camionId) => {
    setForm((current) => ({ ...current, camionIds: current.camionIds.filter((id) => id !== camionId) }))
  }

  const seleccionarContinuacion = (viajeId) => {
    const viaje = continuacionesDisponibles.find((item) => item.id === viajeId)
    setForm((current) => ({
      ...current,
      viajeContinuacionId: viajeId,
      camionIds: viaje ? tripUnitIds(viaje) : current.camionIds,
      empresaId: viaje?.empresaId || current.empresaId,
    }))
  }

  const seleccionarEmpresa = (empresaId) => {
    setForm((current) => ({ ...current, empresaId }))
    setParadas((current) => current.map((parada) => (
      parada.empresaSedeId ? { ...parada, empresaSedeId: '' } : parada
    )))
  }

  const seleccionarSede = (paradaId, sedeId) => {
    const sede = sedesActivas.find((item) => item.id === sedeId)
    updateParada(paradaId, {
      empresaSedeId: sedeId,
      ...(sede ? { lugar: sede.nombre, ciudad: sede.ciudad } : {})
    })
  }

  const updateParada = (id, patch) => {
    setParadas((prev) => prev.map((parada) => (parada.id === id ? { ...parada, ...patch } : parada)))
  }

  const addParada = () => {
    setParadas((prev) => [...prev, { id: createClientId(), tipo: 'DESCARGA', empresaSedeId: '', lugar: '', ciudad: '', fechaProgramada: '', programacion: 'SIN_PROGRAMAR' }])
  }

  const removeParada = (id) => {
    setParadas((prev) => (prev.length > 2 ? prev.filter((parada) => parada.id !== id) : prev))
  }

  const submit = async (event) => {
    event.preventDefault()
    setSaving(true)
    setError('')

    try {
      await api.post('/viajes', {
        camionId: form.camionIds[0],
        camionIds: form.camionIds,
        empresaId: form.empresaId,
        choferId: form.choferId,
        viaticosDepositados: Number(form.viaticosDepositados) || 0,
        tipoAgendamiento: form.tipoAgendamiento,
        viajeContinuacionId: form.tipoAgendamiento === 'CONTINUAR' ? form.viajeContinuacionId : null,
        paradas: paradas.map(({ tipo, empresaSedeId, lugar, ciudad, fechaProgramada, programacion }) => ({
          tipo,
          empresaSedeId: (tipo === 'CARGA' || tipo === 'DESCARGA') ? empresaSedeId || null : null,
          lugar,
          ciudad,
          fechaProgramada: tipo === 'CARGA' && programacion === 'FECHA_HORA' ? fechaProgramada : null,
          cargarAlDescargar: tipo === 'CARGA' && programacion === 'AL_DESCARGAR',
        })),
      })
      setForm({ empresaId: '', choferId: '', camionIds: [], viaticosDepositados: '', tipoAgendamiento: 'NUEVO', viajeContinuacionId: '' })
      setParadas([
        { id: createClientId(), tipo: 'CARGA', empresaSedeId: '', lugar: '', ciudad: '', fechaProgramada: '', programacion: 'SIN_PROGRAMAR' },
        { id: createClientId(), tipo: 'DESCARGA', empresaSedeId: '', lugar: '', ciudad: '', fechaProgramada: '', programacion: 'SIN_PROGRAMAR' },
      ])
      await notifySuccess(viajeExistente ? 'Tramo agregado' : 'Viaje agendado', 'El chofer recibira el detalle por WhatsApp.')
      onDone()
    } catch (err) {
      const message = err.response?.data?.mensaje || 'No se pudo crear el viaje.'
      setError(message)
      await notifyError(message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-6xl space-y-5">
      {error && <Banner tone="danger" icon={AlertTriangle} text={error} />}
      {viajeExistente && (
        <Banner
          tone="neutral"
          icon={Route}
          text={`Se agregara un nuevo tramo a ${viajeExistente.codigo}.`}
        />
      )}
      {form.choferId && unidadesAsignadas.length === 0 && form.tipoAgendamiento !== 'CONTINUAR' && (
        <Banner tone="neutral" icon={AlertTriangle} text="Este chofer no tiene unidades asignadas por defecto. Agregale una unidad disponible en el campo de abajo para este despacho." />
      )}

      <section className="rounded-md border border-neutral-200 bg-white p-4 sm:p-5">
        <SectionTitle title="Nuevo despacho" subtitle="Empresa, chofer, unidades, viaticos en Bs y ruta" />
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Empresa">
            <SearchableSelect
              required
              value={form.empresaId}
              options={empresas.map((empresa) => ({ value: empresa.id, label: empresa.nombre }))}
              onChange={seleccionarEmpresa}
              disabled={Boolean(viajeExistente?.empresaId)}
              placeholder="Buscar empresa"
            />
          </Field>
          <Field label="Chofer">
            <select required value={form.choferId} onChange={(event) => setForm({ ...form, choferId: event.target.value, camionIds: [], tipoAgendamiento: 'NUEVO', viajeContinuacionId: '' })} className="input">
              <option value="">Seleccionar</option>
              {choferes.map((chofer) => <option key={chofer.id} value={chofer.id}>{chofer.nombre}  -  {formatStatus(chofer.estadoCalculado)}</option>)}
            </select>
          </Field>
          <Field label="Unidades del viaje">
            <div className="min-h-10 rounded-md border border-neutral-200 bg-white">
              {!form.choferId && <p className="px-3 py-2 text-sm text-neutral-400">Selecciona un chofer primero</p>}
              {form.choferId && unidadesAsignadas.length === 0 && extraUnidades.length === 0 && (
                <p className="px-3 py-2 text-sm text-neutral-400">Sin unidades asignadas</p>
              )}
              {unidadesAsignadas.map((camion) => (
                <label key={camion.id} className="flex items-center gap-3 border-b border-neutral-100 px-3 py-2 last:border-b-0 hover:bg-neutral-50">
                  <input type="checkbox" checked={form.camionIds.includes(camion.id)} onChange={() => toggleUnidadViaje(camion.id)} className="h-4 w-4 accent-neutral-950" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{camion.placa}</span>
                    <span className="block truncate text-xs text-neutral-500">{formatStatus(camion.tipoVehiculo)} - {formatStatus(camion.estadoCalculado || camion.estado)}</span>
                  </span>
                </label>
              ))}
              {extraUnidades.map((camion) => {
                const propietario = propietarioPorUnidad.get(camion.id)
                return (
                  <div key={camion.id} className="flex items-center justify-between gap-3 border-b border-neutral-100 bg-amber-50 px-3 py-2 last:border-b-0">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{camion.placa}</span>
                      <span className="block truncate text-xs text-amber-700">
                        Unidad prestada{propietario ? ` - regularmente de ${propietario.nombre}` : ' - sin chofer regular'}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => quitarUnidadExtra(camion.id)}
                      title="Quitar unidad prestada"
                      className="grid h-7 w-7 shrink-0 place-items-center rounded text-neutral-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )
              })}
            </div>
            {form.choferId && form.tipoAgendamiento !== 'CONTINUAR' && (
              <div className="mt-2">
                <SearchableSelect
                  value=""
                  options={otrasUnidadesOpciones}
                  onChange={agregarUnidadExtra}
                  placeholder="Prestar otra unidad disponible"
                />
              </div>
            )}
          </Field>
          <Field label="Viaticos en Bs (opcional)">
            <input type="number" min="0" step="0.01" value={form.viaticosDepositados} onChange={(event) => setForm({ ...form, viaticosDepositados: event.target.value })} className="input" placeholder="Sin viaticos en Bs" />
          </Field>
        </div>
        {form.choferId && continuacionesDisponibles.length > 0 && (
          <div className="mt-4 border-t border-neutral-100 pt-4">
            <Field label="Este despacho corresponde a">
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setForm((current) => ({ ...current, tipoAgendamiento: 'NUEVO', viajeContinuacionId: '' }))} className={form.tipoAgendamiento === 'NUEVO' ? 'btn-primary' : 'btn-secondary'}>Viaje nuevo</button>
                <button type="button" onClick={() => { const id = continuacionesDisponibles[0]?.id || ''; setForm((current) => ({ ...current, tipoAgendamiento: 'CONTINUAR' })); seleccionarContinuacion(id) }} className={form.tipoAgendamiento === 'CONTINUAR' ? 'btn-primary' : 'btn-secondary'}>Nuevo tramo</button>
              </div>
            </Field>
            {form.tipoAgendamiento === 'CONTINUAR' && (
              <div className="mt-3 max-w-2xl">
                <Field label="Viaje pendiente que se continuara">
                  <select required value={form.viajeContinuacionId} onChange={(event) => seleccionarContinuacion(event.target.value)} className="input">
                    {continuacionesDisponibles.map((viaje) => (
                      <option key={viaje.id} value={viaje.id}>{viaje.codigo} - {formatRoute(viaje)} - {formatDate(viaje.fechaCierre)}</option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="rounded-md border border-neutral-200 bg-white p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <SectionTitle title="Paradas" subtitle="Orden logistico del viaje" />
          <button type="button" onClick={addParada} className="btn-secondary">
            <Plus size={16} />
            Agregar
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {paradas.map((parada, index) => (
            <div key={parada.id} className="grid gap-3 rounded-md border border-neutral-200 p-3 md:grid-cols-[52px_130px_1fr_1fr_220px_40px]">
              <div className="flex h-9 items-center text-[13px] font-medium text-neutral-500">#{index + 1}</div>
              <select value={parada.tipo} onChange={(event) => updateParada(parada.id, { tipo: event.target.value, empresaSedeId: event.target.value === 'CARGA' || event.target.value === 'DESCARGA' ? parada.empresaSedeId : '', fechaProgramada: event.target.value === 'CARGA' ? parada.fechaProgramada : '', programacion: 'SIN_PROGRAMAR' })} className="input">
                <option value="CARGA">Carga</option>
                <option value="DESCARGA">Descarga</option>
                <option value="PERNOCTA">Pernocta</option>
              </select>
              <input required value={parada.lugar} onChange={(event) => updateParada(parada.id, { lugar: event.target.value })} className="input" placeholder="Lugar" />
              <input required value={parada.ciudad} onChange={(event) => updateParada(parada.id, { ciudad: event.target.value })} className="input" placeholder="Ciudad" />
              {parada.tipo === 'CARGA' ? (
                <div className="space-y-2">
                  <select value={parada.programacion} onChange={(event) => updateParada(parada.id, { programacion: event.target.value, fechaProgramada: event.target.value === 'FECHA_HORA' ? parada.fechaProgramada : '' })} className="input">
                    <option value="SIN_PROGRAMAR">Sin programar</option>
                    <option value="FECHA_HORA">Fecha y hora</option>
                    <option value="AL_DESCARGAR">Al descargar</option>
                  </select>
                  {parada.programacion === 'FECHA_HORA' && (
                    <input required type="datetime-local" value={parada.fechaProgramada} onChange={(event) => updateParada(parada.id, { fechaProgramada: event.target.value })} className="input" />
                  )}
                </div>
              ) : (
                <div className="flex h-10 items-center text-xs text-neutral-400">Sin hora programada</div>
              )}
              <button type="button" onClick={() => removeParada(parada.id)} className="grid h-10 w-10 place-items-center rounded-md text-neutral-400 hover:bg-red-50 hover:text-red-600">
                <X size={16} />
              </button>
              {(parada.tipo === 'CARGA' || parada.tipo === 'DESCARGA') && (
                <div className="md:col-start-3 md:col-span-4">
                  <p className="mb-1 text-xs font-medium text-neutral-600">Punto de {parada.tipo === 'CARGA' ? 'carga' : 'descarga'} de {selectedEmpresa?.nombre || 'la empresa'}</p>
                  <SearchableSelect
                    value={parada.empresaSedeId}
                    options={sedesActivas.map((sede) => ({
                      value: sede.id,
                      label: `${sede.nombre} - ${sede.ciudad}`,
                      keywords: sede.direccion || ''
                    }))}
                    onChange={(sedeId) => seleccionarSede(parada.id, sedeId)}
                    disabled={!form.empresaId || sedesActivas.length === 0}
                    placeholder={sedesActivas.length > 0 ? 'Buscar punto (opcional, tambien puedes escribir lugar y ciudad)' : 'Sin puntos registrados; completa lugar y ciudad'}
                    allowClear
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="mt-5 flex justify-end">
          <button disabled={saving || !form.empresaId || form.camionIds.length === 0} className="btn-primary">
            <Send size={16} />
            {saving ? 'Guardando' : form.tipoAgendamiento === 'CONTINUAR' ? 'Agregar tramo' : 'Crear viaje'}
          </button>
        </div>
      </section>
    </form>
  )
}

function EmpresasView({ empresas, isAdmin, onDone }) {
  const [query, setQuery] = useState('')
  const [expandedId, setExpandedId] = useState(null)
  const [empresaForm, setEmpresaForm] = useState(null)
  const [sedeForm, setSedeForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const q = normalize(query)
  const filtered = empresas.filter((empresa) => !q || [
    empresa.nombre,
    ...(empresa.sedes || []).flatMap((sede) => [sede.nombre, sede.ciudad, sede.direccion]),
  ].some((value) => normalize(value).includes(q)))

  const guardarEmpresa = async (event) => {
    event.preventDefault()
    setSaving(true)
    try {
      if (empresaForm.id) await api.put('/empresas/' + empresaForm.id, { nombre: empresaForm.nombre })
      else await api.post('/empresas', { nombre: empresaForm.nombre })
      const editando = Boolean(empresaForm.id)
      setEmpresaForm(null)
      await onDone()
      await notifySuccess(editando ? 'Empresa actualizada' : 'Empresa creada')
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo guardar la empresa.')
    } finally {
      setSaving(false)
    }
  }

  const cambiarEstadoEmpresa = async (empresa) => {
    try {
      await api.patch('/empresas/' + empresa.id + '/' + (empresa.activo ? 'inactivar' : 'reactivar'), {})
      await onDone()
      await notifySuccess(empresa.activo ? 'Empresa inactivada' : 'Empresa reactivada')
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo cambiar el estado.')
    }
  }

  const eliminarEmpresa = async (empresa) => {
    const result = await confirmAction('Eliminar empresa', 'Solo se eliminara si no tiene viajes ni sedes utilizadas.', 'Eliminar')
    if (!result.isConfirmed) return
    try {
      await api.delete('/empresas/' + empresa.id)
      await onDone()
      await notifySuccess('Empresa eliminada')
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo eliminar la empresa.')
    }
  }

  const guardarSede = async (event) => {
    event.preventDefault()
    setSaving(true)
    const payload = { nombre: sedeForm.nombre, ciudad: sedeForm.ciudad, direccion: sedeForm.direccion }
    try {
      if (sedeForm.id) await api.put('/empresas/' + sedeForm.empresaId + '/sedes/' + sedeForm.id, payload)
      else await api.post('/empresas/' + sedeForm.empresaId + '/sedes', payload)
      const editando = Boolean(sedeForm.id)
      setSedeForm(null)
      await onDone()
      await notifySuccess(editando ? 'Punto actualizado' : 'Punto de carga creado')
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo guardar el punto de carga.')
    } finally {
      setSaving(false)
    }
  }

  const cambiarEstadoSede = async (empresa, sede) => {
    try {
      await api.patch('/empresas/' + empresa.id + '/sedes/' + sede.id + '/' + (sede.activo ? 'inactivar' : 'reactivar'), {})
      await onDone()
      await notifySuccess(sede.activo ? 'Punto inactivado' : 'Punto reactivado')
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo cambiar el punto de carga.')
    }
  }

  const eliminarSede = async (empresa, sede) => {
    const result = await confirmAction('Eliminar punto de carga', 'Solo se eliminara si nunca fue utilizado en una parada.', 'Eliminar')
    if (!result.isConfirmed) return
    try {
      await api.delete('/empresas/' + empresa.id + '/sedes/' + sede.id)
      await onDone()
      await notifySuccess('Punto de carga eliminado')
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo eliminar el punto de carga.')
    }
  }

  return (
    <div className="space-y-5">
      <section className="border border-neutral-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-neutral-200 p-4 sm:flex-row sm:items-center sm:justify-between">
          <SectionTitle title="Empresas" subtitle={empresas.length + ' registradas'} />
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" size={15} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} className="input pl-9 sm:w-72" placeholder="Buscar empresa, sede o ciudad" />
            </div>
            {isAdmin && <button type="button" onClick={() => setEmpresaForm({ id: '', nombre: '' })} className="btn-primary"><Plus size={16} />Nueva empresa</button>}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-neutral-50 text-xs font-semibold uppercase text-neutral-500">
              <tr><th className="w-12 px-4 py-3"></th><th className="px-4 py-3">Empresa</th><th className="px-4 py-3">Puntos</th><th className="px-4 py-3">Estado</th><th className="w-36 px-4 py-3 text-right">Acciones</th></tr>
            </thead>
            <tbody>
              {filtered.map((empresa) => (
                <Fragment key={empresa.id}>
                  <tr className="border-t border-neutral-100">
                    <td className="px-4 py-3"><button type="button" title="Ver puntos de carga" onClick={() => setExpandedId(expandedId === empresa.id ? null : empresa.id)} className="grid h-8 w-8 place-items-center rounded hover:bg-neutral-100"><ChevronRight size={16} className={expandedId === empresa.id ? 'rotate-90 transition' : 'transition'} /></button></td>
                    <td className="px-4 py-3 font-medium">{empresa.nombre}</td>
                    <td className="px-4 py-3">{(empresa.sedes || []).filter((sede) => sede.activo).length}</td>
                    <td className="px-4 py-3"><span className={'rounded px-2 py-1 text-xs font-medium ' + (empresa.activo ? 'bg-emerald-50 text-emerald-700' : 'bg-neutral-100 text-neutral-500')}>{empresa.activo ? 'ACTIVA' : 'INACTIVA'}</span></td>
                    <td className="px-4 py-3">{isAdmin && <div className="flex justify-end gap-1">
                      <button type="button" title="Editar empresa" onClick={() => setEmpresaForm({ id: empresa.id, nombre: empresa.nombre })} className="grid h-8 w-8 place-items-center rounded hover:bg-neutral-100"><Edit3 size={14} /></button>
                      <button type="button" title={empresa.activo ? 'Inactivar empresa' : 'Reactivar empresa'} onClick={() => cambiarEstadoEmpresa(empresa)} className="grid h-8 w-8 place-items-center rounded hover:bg-neutral-100">{empresa.activo ? <EyeOff size={14} /> : <Eye size={14} />}</button>
                      <button type="button" title="Eliminar empresa" onClick={() => eliminarEmpresa(empresa)} className="grid h-8 w-8 place-items-center rounded hover:bg-red-50 hover:text-red-600"><Trash2 size={14} /></button>
                    </div>}</td>
                  </tr>
                  {expandedId === empresa.id && <tr className="bg-stone-50"><td colSpan={5} className="px-6 py-4">
                    <div className="mb-3 flex items-center justify-between"><p className="text-xs font-semibold uppercase text-neutral-500">Puntos de carga</p>{isAdmin && empresa.activo && <button type="button" onClick={() => setSedeForm({ empresaId: empresa.id, id: '', nombre: '', ciudad: '', direccion: '' })} className="btn-secondary"><Plus size={15} />Agregar punto</button>}</div>
                    <div className="divide-y divide-neutral-200 border-y border-neutral-200">
                      {(empresa.sedes || []).map((sede) => <div key={sede.id} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_100px_120px] sm:items-center">
                        <div><p className="font-medium">{sede.nombre}</p><p className="text-xs text-neutral-500">{sede.direccion || 'Sin direccion adicional'}</p></div>
                        <p className="text-neutral-600">{sede.ciudad}</p>
                        <span className={sede.activo ? 'text-xs font-medium text-emerald-700' : 'text-xs font-medium text-neutral-400'}>{sede.activo ? 'ACTIVO' : 'INACTIVO'}</span>
                        {isAdmin && <div className="flex justify-end gap-1">
                          <button type="button" title="Editar punto" onClick={() => setSedeForm({ empresaId: empresa.id, id: sede.id, nombre: sede.nombre, ciudad: sede.ciudad, direccion: sede.direccion || '' })} className="grid h-8 w-8 place-items-center rounded hover:bg-white"><Edit3 size={14} /></button>
                          <button type="button" title={sede.activo ? 'Inactivar punto' : 'Reactivar punto'} onClick={() => cambiarEstadoSede(empresa, sede)} className="grid h-8 w-8 place-items-center rounded hover:bg-white">{sede.activo ? <EyeOff size={14} /> : <Eye size={14} />}</button>
                          <button type="button" title="Eliminar punto" onClick={() => eliminarSede(empresa, sede)} className="grid h-8 w-8 place-items-center rounded hover:bg-red-50 hover:text-red-600"><Trash2 size={14} /></button>
                        </div>}
                      </div>)}
                      {(empresa.sedes || []).length === 0 && <Empty text="Esta empresa aun no tiene puntos de carga." />}
                    </div>
                  </td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && <Empty text="No se encontraron empresas." />}
        </div>
      </section>
      {empresaForm && <div className="fixed inset-0 z-50 grid place-items-center bg-neutral-950/35 px-4"><form onSubmit={guardarEmpresa} className="w-full max-w-md rounded-md border border-neutral-200 bg-white p-5 shadow-xl">
        <SectionTitle title={empresaForm.id ? 'Editar empresa' : 'Nueva empresa'} subtitle="Nombre comercial para viajes y estadisticas" />
        <div className="mt-4"><Field label="Nombre"><input autoFocus required maxLength={120} value={empresaForm.nombre} onChange={(event) => setEmpresaForm({ ...empresaForm, nombre: event.target.value })} className="input" placeholder="Ej. Pepsico" /></Field></div>
        <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setEmpresaForm(null)} className="btn-secondary">Cancelar</button><button disabled={saving} className="btn-primary"><Check size={16} />Guardar</button></div>
      </form></div>}
      {sedeForm && <div className="fixed inset-0 z-50 grid place-items-center bg-neutral-950/35 px-4"><form onSubmit={guardarSede} className="w-full max-w-lg rounded-md border border-neutral-200 bg-white p-5 shadow-xl">
        <SectionTitle title={sedeForm.id ? 'Editar punto de carga' : 'Nuevo punto de carga'} subtitle="Sede operativa de la empresa" />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Nombre"><input autoFocus required maxLength={120} value={sedeForm.nombre} onChange={(event) => setSedeForm({ ...sedeForm, nombre: event.target.value })} className="input" placeholder="Ej. Mixing Maracay" /></Field>
          <Field label="Ciudad"><input required maxLength={100} value={sedeForm.ciudad} onChange={(event) => setSedeForm({ ...sedeForm, ciudad: event.target.value })} className="input" placeholder="Maracay" /></Field>
          <div className="sm:col-span-2"><Field label="Direccion o referencia (opcional)"><input maxLength={250} value={sedeForm.direccion} onChange={(event) => setSedeForm({ ...sedeForm, direccion: event.target.value })} className="input" placeholder="Zona industrial, avenida o referencia" /></Field></div>
        </div>
        <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setSedeForm(null)} className="btn-secondary">Cancelar</button><button disabled={saving} className="btn-primary"><MapPinned size={16} />Guardar punto</button></div>
      </form></div>}
    </div>
  )
}

function RecursosView({ data, isAdmin, onDone, docResumen, seccion, onSeccion }) {
  const urgentes = totalUrgentes(docResumen)
  const secciones = [
    ['choferes', 'Choferes'],
    ['unidades', 'Unidades'],
    ['vencimientos', 'Vencimientos'],
  ]
  return (
    <div className="space-y-4">
      <div className="inline-flex flex-wrap gap-1 rounded-md border border-neutral-200 bg-white p-1">
        {secciones.map(([valor, etiqueta]) => (
          <button
            key={valor}
            type="button"
            onClick={() => onSeccion(valor)}
            className={`flex h-9 items-center gap-2 px-4 text-[13px] font-medium ${seccion === valor ? 'rounded bg-neutral-950 text-white' : 'text-neutral-600 hover:text-neutral-950'}`}
          >
            {etiqueta}
            {valor === 'vencimientos' && urgentes > 0 && (
              <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">{urgentes}</span>
            )}
          </button>
        ))}
      </div>
      {seccion === 'choferes' && (
        <ResourcePanel title="Choferes" items={data.choferesRecursos} type="chofer" isAdmin={isAdmin} onDone={onDone} camiones={data.camionesActivosTodos} docEstados={docResumen?.choferes} />
      )}
      {seccion === 'unidades' && (
        <ResourcePanel title="Unidades" items={data.camionesRecursos} type="camion" isAdmin={isAdmin} onDone={onDone} docEstados={docResumen?.camiones} />
      )}
      {seccion === 'vencimientos' && <VencimientosView isAdmin={isAdmin} resumen={docResumen} onChange={onDone} />}
    </div>
  )
}

function ResourcePanel({ title, items, type, isAdmin, onDone, camiones = [], docEstados = {} }) {
  const [open, setOpen] = useState(false)
  const [documentosDe, setDocumentosDe] = useState(null)
  const [estadoFiltro, setEstadoFiltro] = useState('activos')
  const emptyForm = () => type === 'chofer'
    ? { nombre: '', cedula: '', telefono: '', unidadIds: [] }
    : { tipoVehiculo: 'NPR', placa: '', marcaModelo: '', gpsImei: '' }
  const [form, setForm] = useState(emptyForm)
  const [error, setError] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [page, setPage] = useState(1)
  const pageSize = 8
  const visibleItems = items.filter((item) => estadoFiltro === 'inactivos' ? !item.activo : item.activo)
  const pageItems = paginate(visibleItems, page, pageSize)
  useClampPage(page, visibleItems.length, pageSize, setPage)
  const assignedUnits = type === 'chofer' ? buildAssignedUnitsMap(items) : new Map()

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    try {
      const endpoint = type === 'chofer' ? '/choferes' : '/camiones'
      if (editingId) {
        await api.put(`${endpoint}/${editingId}`, form)
      } else {
        await api.post(endpoint, form)
      }
      setForm(emptyForm())
      setEditingId(null)
      setOpen(false)
      await notifySuccess(editingId ? 'Registro actualizado' : 'Registro creado')
      onDone()
    } catch (err) {
      const message = err.response?.data?.mensaje || 'No se pudo guardar.'
      setError(message)
      await notifyError(message)
    }
  }

  const crearNuevo = () => {
    setEditingId(null)
    setForm(emptyForm())
    setError('')
    setOpen(true)
  }

  const editar = (item) => {
    setEditingId(item.id)
    setError('')
    setForm(
      type === 'chofer'
        ? { nombre: item.nombre, cedula: item.cedula, telefono: item.telefono, unidadIds: (item.unidadesAsignadas || []).map((asignacion) => asignacion.camion?.id).filter(Boolean) }
        : {
            tipoVehiculo: item.tipoVehiculo || 'NPR',
            placa: item.placa,
            marcaModelo: item.marcaModelo,
            gpsImei: item.gpsImei || '',
          }
    )
    setOpen(true)
  }

  const cerrarModal = () => {
    setOpen(false)
    setEditingId(null)
    setForm(emptyForm())
    setError('')
  }

  const toggleUnidad = (camionId) => {
    setForm((current) => {
      const selected = new Set(current.unidadIds || [])
      if (selected.has(camionId)) selected.delete(camionId)
      else selected.add(camionId)
      return { ...current, unidadIds: Array.from(selected) }
    })
  }

  const eliminar = async (item) => {
    const name = type === 'chofer' ? item.nombre : item.placa
    const result = await confirmAction(
      `Eliminar ${name}`,
      type === 'chofer'
        ? 'Se borrara permanentemente el chofer y toda su data operativa relacionada.'
        : 'Se borrara permanentemente la unidad y toda su data operativa relacionada.',
      'Eliminar'
    )
    if (!result.isConfirmed) return
    try {
      await api.delete(`/${type === 'chofer' ? 'choferes' : 'camiones'}/${item.id}`)
      await notifySuccess('Registro eliminado')
      onDone()
    } catch (err) {
      const message = err.response?.data?.mensaje || 'No se pudo eliminar.'
      setError(message)
      await notifyError(message)
    }
  }

  const gestionarAcceso = async (item, accion) => {
    if (accion === 'revocar') {
      const result = await confirmAction(
        'Revocar acceso',
        `${item.nombre} no podra volver a entrar a la app hasta que reactives su acceso.`,
        'Revocar'
      )
      if (!result.isConfirmed) return
    }
    const rutas = {
      crear: { metodo: 'post', sufijo: 'acceso' },
      resetear: { metodo: 'patch', sufijo: 'acceso/resetear' },
      revocar: { metodo: 'patch', sufijo: 'acceso/revocar' },
      reactivar: { metodo: 'patch', sufijo: 'acceso/reactivar' },
    }
    const { metodo, sufijo } = rutas[accion]
    const payload = {}
    if (accion === 'crear' || accion === 'resetear') {
      const pedido = await Swal.fire({
        ...alertOptions,
        title: accion === 'crear' ? `Crear acceso - ${item.nombre}` : `Nueva clave - ${item.nombre}`,
        text: 'Escribe la clave que quieres asignarle (minimo 8 caracteres, sin espacios) o dejala vacia para generar una aleatoria.',
        input: 'text',
        inputPlaceholder: 'Clave (opcional)',
        inputAttributes: { autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' },
        showCancelButton: true,
        confirmButtonText: accion === 'crear' ? 'Crear acceso' : 'Asignar clave',
        cancelButtonText: 'Cancelar',
        reverseButtons: true,
        inputValidator: (valor) => {
          const clave = (valor || '').trim()
          if (!clave) return undefined
          if (clave.length < 8) return 'La clave debe tener al menos 8 caracteres'
          if (clave.length > 128) return 'La clave es demasiado larga'
          if (/\s/.test(clave)) return 'La clave no puede tener espacios'
          return undefined
        },
      })
      if (!pedido.isConfirmed) return
      const clave = (pedido.value || '').trim()
      if (clave) payload.clave = clave
    }
    try {
      const response = await api[metodo](`/choferes/${item.id}/${sufijo}`, payload)
      const { username, claveTemporal, definidaPorAdmin } = response.data?.data || {}
      if (claveTemporal) {
        await Swal.fire({
          ...alertOptions,
          title: accion === 'crear' ? 'Acceso creado' : 'Clave asignada',
          html: [
            '<p class="sanroman-alert-label">Usuario (cedula)</p>',
            `<p style="font-weight:600">${username}</p>`,
            `<p class="sanroman-alert-label" style="margin-top:12px">${definidaPorAdmin ? 'Clave asignada' : 'Clave generada'}</p>`,
            `<p style="font-weight:600;font-size:18px;letter-spacing:1px">${claveTemporal}</p>`,
            '<p style="margin-top:12px;font-size:12px;color:#78716c">El sistema no guarda la clave en texto: si el chofer la olvida, vuelve a asignarla desde aqui.</p>',
          ].join(''),
          confirmButtonText: 'Listo',
        })
      } else {
        await notifySuccess(accion === 'revocar' ? 'Acceso revocado' : 'Acceso reactivado')
      }
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo completar la accion.')
    }
  }

  const inactivar = async (item) => {
    const name = type === 'chofer' ? item.nombre : item.placa
    const result = await confirmAction(
      `Inactivar ${name}`,
      type === 'chofer'
        ? 'Dejara de aparecer para agendar viajes, se conservara su historial y se liberaran sus unidades.'
        : 'Dejara de aparecer para operaciones, se conservara su historial y se liberara de choferes.',
      'Inactivar'
    )
    if (!result.isConfirmed) return
    try {
      await api.patch(`/${type === 'chofer' ? 'choferes' : 'camiones'}/${item.id}/inactivar`, {})
      await notifySuccess('Registro inactivado')
      onDone()
    } catch (err) {
      const message = err.response?.data?.mensaje || 'No se pudo inactivar.'
      setError(message)
      await notifyError(message)
    }
  }

  const reactivar = async (item) => {
    try {
      await api.patch(`/${type === 'chofer' ? 'choferes' : 'camiones'}/${item.id}/reactivar`, {})
      await notifySuccess('Registro reactivado')
      onDone()
    } catch (err) {
      const message = err.response?.data?.mensaje || 'No se pudo reactivar.'
      setError(message)
      await notifyError(message)
    }
  }

  return (
    <section className="rounded-md border border-neutral-200 bg-white">
      <div className="flex items-center justify-between border-b border-neutral-100 px-4 py-3">
        <div className="space-y-2">
          <SectionTitle title={title} subtitle={`${visibleItems.length} registros`} />
          <div className="flex rounded-md border border-neutral-200 bg-white p-1">
            {[
              ['activos', 'Activos'],
              ['inactivos', 'Inactivos'],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => { setEstadoFiltro(value); setPage(1) }}
                className={`h-8 px-3 text-xs font-medium ${estadoFiltro === value ? 'rounded bg-neutral-950 text-white' : 'text-neutral-600'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {isAdmin && (
          <button onClick={crearNuevo} className="btn-secondary">
            <Plus size={16} />
            Nuevo
          </button>
        )}
      </div>

      {false && (
        <form onSubmit={submit} className="grid gap-3 border-b border-neutral-100 bg-neutral-50 px-4 py-4 md:grid-cols-3">
          {type === 'chofer' ? (
            <>
              <input required value={form.nombre} onChange={(event) => setForm({ ...form, nombre: event.target.value })} className="input" placeholder="Nombre" />
              <input required value={form.cedula} onChange={(event) => setForm({ ...form, cedula: event.target.value })} className="input" placeholder="Cedula" />
              <input required value={form.telefono} onChange={(event) => setForm({ ...form, telefono: event.target.value })} className="input" placeholder="Telefono" />
              <select multiple value={form.unidadIds} onChange={(event) => setForm({ ...form, unidadIds: Array.from(event.target.selectedOptions).map((option) => option.value) })} className="input md:col-span-3 min-h-28">
                {camiones.map((camion) => <option key={camion.id} value={camion.id}>{vehicleLabel(camion)}  -  {formatStatus(camion.estadoCalculado)}</option>)}
              </select>
            </>
          ) : (
            <>
              <select value={form.tipoVehiculo} onChange={(event) => setForm({ ...form, tipoVehiculo: event.target.value })} className="input">
                <option value="NPR">NPR</option>
                <option value="TORONTO">Toronto</option>
                <option value="FURGON">Furgon</option>
                <option value="CHUTO">Chuto</option>
                <option value="CORTINERO">Cortinero</option>
                <option value="BATEA">Batea</option>
              </select>
              <input required value={form.placa} onChange={(event) => setForm({ ...form, placa: event.target.value })} className="input md:col-span-2" placeholder="Placa" />
              <input value={form.marcaModelo} onChange={(event) => setForm({ ...form, marcaModelo: event.target.value })} className="input md:col-span-3" placeholder="Marca / modelo (opcional)" />
              <input value={form.gpsImei} onChange={(event) => setForm({ ...form, gpsImei: event.target.value })} className="input md:col-span-3" placeholder="IMEI GPS Baanool / Coban (opcional)" />
            </>
          )}
          <button className="btn-primary md:col-span-3">
            <Check size={16} />
            {editingId ? 'Actualizar' : 'Guardar'}
          </button>
          {error && <p className="text-sm text-red-600 md:col-span-3">{error}</p>}
        </form>
      )}

      <div>
        {pageItems.map((item) => (
          <div key={item.id} className="flex items-center justify-between gap-3 border-b border-neutral-100 px-4 py-3 last:border-b-0">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium text-neutral-950">
                <span className="truncate">{type === 'chofer' ? item.nombre : item.placa}</span>
                <MarcaVencimiento estado={docEstados?.[item.id]} />
              </p>
              <p className="truncate text-xs text-neutral-500">
                {type === 'chofer'
                  ? item.telefono
                  : `${formatStatus(item.tipoVehiculo || 'NPR')} - ${item.marcaModelo || item.placa}`}
              </p>
              {type === 'chofer' && (
                <p className="mt-1 truncate text-xs text-neutral-400">A cargo: {formatAssignedUnits(item)}</p>
              )}
              {type === 'camion' && (
                <p className="mt-1 truncate text-xs text-neutral-400">A cargo: {formatUnitDrivers(item)}</p>
              )}
              <p className="mt-1 flex items-center gap-1 truncate text-xs text-neutral-400">
                <MapPin size={12} />
                {item.ubicacionActual || 'Sin ubicacion reportada'}
              </p>
              {type === 'camion' && item.gpsImei && (
                <p className="mt-1 truncate text-xs text-neutral-400">GPS {item.gpsImei}</p>
              )}
              {type === 'chofer' && isAdmin && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-md px-2 py-1 text-xs font-medium ${item.usuario ? (item.usuario.activo ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700') : 'bg-neutral-100 text-neutral-500'}`}>
                    {item.usuario ? (item.usuario.activo ? 'Acceso activo' : 'Acceso revocado') : 'Sin acceso'}
                  </span>
                  {!item.usuario && item.activo && (
                    <button type="button" onClick={() => gestionarAcceso(item, 'crear')} className="h-7 rounded-md border border-neutral-200 px-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
                      Crear acceso
                    </button>
                  )}
                  {item.usuario?.activo && (
                    <>
                      <button type="button" onClick={() => gestionarAcceso(item, 'resetear')} className="h-7 rounded-md border border-neutral-200 px-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
                        Resetear clave
                      </button>
                      <button type="button" onClick={() => gestionarAcceso(item, 'revocar')} className="h-7 rounded-md border border-neutral-200 px-2 text-xs font-medium text-red-600 hover:bg-red-50">
                        Revocar
                      </button>
                    </>
                  )}
                  {item.usuario && !item.usuario.activo && (
                    <button type="button" onClick={() => gestionarAcceso(item, 'reactivar')} className="h-7 rounded-md border border-neutral-200 px-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
                      Reactivar
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <span className={`rounded-md px-2 py-1 text-xs font-medium ${resourceStatusClass(item.estadoCalculado)}`}>
                {item.activo ? formatStatus(item.estadoCalculado) : 'INACTIVO'}
              </span>
              <button onClick={() => setDocumentosDe(item)} title="Documentos y vencimientos" className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 hover:bg-neutral-100">
                <FileCheck size={14} />
              </button>
              {isAdmin && (
                <button onClick={() => editar(item)} title="Editar" className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 hover:bg-neutral-100">
                  <Edit3 size={14} />
                </button>
              )}
              {isAdmin && item.activo && (
                <button onClick={() => inactivar(item)} title="Inactivar" className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 hover:bg-amber-50 hover:text-amber-700">
                  <UserX size={14} />
                </button>
              )}
              {isAdmin && !item.activo && (
                <button onClick={() => reactivar(item)} title="Reactivar" className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 hover:bg-emerald-50 hover:text-emerald-700">
                  <Eye size={14} />
                </button>
              )}
              {isAdmin && (
                <button onClick={() => eliminar(item)} title="Eliminar permanentemente" className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 hover:bg-red-50 hover:text-red-700">
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>
        ))}
        {visibleItems.length === 0 && <Empty text={estadoFiltro === 'inactivos' ? 'Sin registros inactivos.' : 'Sin registros activos.'} />}
      </div>
      <div className="px-4 py-3">
        <Pagination page={page} total={visibleItems.length} pageSize={pageSize} onChange={setPage} />
      </div>

      {open && (
        <ResourceModal
          title={type === 'chofer' ? (editingId ? 'Editar chofer' : 'Nuevo chofer') : (editingId ? 'Editar unidad' : 'Nueva unidad')}
          type={type}
          form={form}
          setForm={setForm}
          error={error}
          editingId={editingId}
          camiones={camiones}
          assignedUnits={assignedUnits}
          onSubmit={submit}
          onClose={cerrarModal}
          onToggleUnidad={toggleUnidad}
        />
      )}
      {documentosDe && (
        <DocumentosModal
          entidad={type}
          titular={{ id: documentosDe.id, nombre: type === 'chofer' ? documentosDe.nombre : documentosDe.placa }}
          isAdmin={isAdmin}
          onClose={() => setDocumentosDe(null)}
          onChange={onDone}
        />
      )}
    </section>
  )
}

function ResourceModal({ title, type, form, setForm, error, editingId, camiones, assignedUnits, onSubmit, onClose, onToggleUnidad }) {
  const [unidadQuery, setUnidadQuery] = useState('')
  const camionesFiltrados = camiones.filter((camion) => {
    const query = normalizeText(unidadQuery)
    if (!query) return true
    return normalizeText(`${vehicleLabel(camion)} ${camion.marcaModelo || ''}`).includes(query)
  })

  return (
    <div className="fixed inset-0 z-50 grid min-h-[100svh] place-items-center bg-neutral-950/40 p-4">
      <form onSubmit={onSubmit} className="max-h-[92svh] w-full max-w-2xl overflow-y-auto rounded-md border border-neutral-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-4">
          <SectionTitle title={title} subtitle={type === 'chofer' ? 'Datos y unidades a cargo' : 'Datos de la unidad'} />
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-md text-neutral-500 hover:bg-neutral-100">
            <X size={18} />
          </button>
        </div>

        <div className="grid gap-4 p-5 md:grid-cols-3">
          {type === 'chofer' ? (
            <>
              <Field label="Nombre">
                <input required value={form.nombre} onChange={(event) => setForm({ ...form, nombre: event.target.value })} className="input" placeholder="Nombre" />
              </Field>
              <Field label="Cedula">
                <input required value={form.cedula} onChange={(event) => setForm({ ...form, cedula: event.target.value })} className="input" placeholder="Cedula" />
              </Field>
              <Field label="Telefono">
                <input required value={form.telefono} onChange={(event) => setForm({ ...form, telefono: event.target.value })} className="input" placeholder="Telefono" />
              </Field>
              <div className="md:col-span-3">
                <Field label="Unidades asignadas">
                  <div className="relative mb-2">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" size={16} />
                    <input
                      value={unidadQuery}
                      onChange={(event) => setUnidadQuery(event.target.value)}
                      placeholder="Buscar unidad por placa o tipo"
                      className="input pl-9"
                    />
                  </div>
                  <div className="max-h-72 overflow-y-auto rounded-md border border-neutral-200 bg-white">
                    {camionesFiltrados.map((camion) => {
                      const owner = assignedUnits.get(camion.id)
                      const assignedToOther = owner && owner.choferId !== editingId
                      const checked = (form.unidadIds || []).includes(camion.id)
                      return (
                        <label key={camion.id} className={`flex items-start gap-3 border-b border-neutral-100 px-3 py-3 last:border-b-0 ${assignedToOther ? 'bg-neutral-50 text-neutral-400' : 'hover:bg-neutral-50'}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={assignedToOther}
                            onChange={() => onToggleUnidad(camion.id)}
                            className="mt-1 h-4 w-4 accent-neutral-950"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-neutral-900">{vehicleLabel(camion)}</span>
                            <span className="block truncate text-xs text-neutral-500">
                              {assignedToOther ? `Asignada a ${owner.nombre}. Primero liberala para reasignarla.` : formatStatus(camion.estadoCalculado || camion.estado)}
                            </span>
                          </span>
                        </label>
                      )
                    })}
                    {camiones.length === 0 && <Empty text="No hay unidades registradas." />}
                    {camiones.length > 0 && camionesFiltrados.length === 0 && <Empty text="Sin unidades que coincidan con la busqueda." />}
                  </div>
                </Field>
              </div>
            </>
          ) : (
            <>
              <Field label="Tipo de vehiculo">
                <select value={form.tipoVehiculo} onChange={(event) => setForm({ ...form, tipoVehiculo: event.target.value })} className="input">
                  <option value="NPR">NPR</option>
                  <option value="TORONTO">Toronto</option>
                  <option value="FURGON">Furgon</option>
                  <option value="CHUTO">Chuto</option>
                  <option value="CORTINERO">Cortinero</option>
                  <option value="BATEA">Batea</option>
                </select>
              </Field>
              <div className="md:col-span-2">
                <Field label="Placa">
                  <input required value={form.placa} onChange={(event) => setForm({ ...form, placa: event.target.value })} className="input" placeholder="Placa" />
                </Field>
              </div>
              <div className="md:col-span-3">
                <Field label="Marca / modelo">
                  <input value={form.marcaModelo} onChange={(event) => setForm({ ...form, marcaModelo: event.target.value })} className="input" placeholder="Opcional" />
                </Field>
              </div>
              <div className="md:col-span-3">
                <Field label="IMEI GPS">
                  <input value={form.gpsImei} onChange={(event) => setForm({ ...form, gpsImei: event.target.value })} className="input" placeholder="Opcional" />
                </Field>
              </div>
            </>
          )}
          {error && <p className="text-sm text-red-600 md:col-span-3">{error}</p>}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-neutral-100 px-5 py-4 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="btn-secondary justify-center">Cancelar</button>
          <button className="btn-primary justify-center">
            <Check size={16} />
            {editingId ? 'Actualizar' : 'Guardar'}
          </button>
        </div>
      </form>
    </div>
  )
}

function TallerView({ camiones, onDone }) {
  const emptyForm = {
    camionId: '',
    tipo: 'REPARACION',
    falla: '',
    descripcion: '',
    kilometraje: '',
    costo: '',
    fechaIngreso: new Date().toISOString().slice(0, 10),
  }
  const [form, setForm] = useState(emptyForm)
  const [open, setOpen] = useState(false)
  const [estado, setEstado] = useState('TODOS')
  const [camionId, setCamionId] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ items: [], total: 0, activos: 0, pageSize: 10 })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  useClampPage(page, data.total, data.pageSize, setPage)

  useEffect(() => {
    let active = true
    const cargar = async () => {
      setLoading(true)
      try {
        const response = await api.get('/taller', { params: { estado, camionId, page, pageSize: data.pageSize } })
        if (active) setData(response.data?.data || { items: [], total: 0, activos: 0, pageSize: 10 })
      } finally {
        if (active) setLoading(false)
      }
    }
    cargar()
    return () => {
      active = false
    }
  }, [estado, camionId, page, data.pageSize, refreshKey])

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    try {
      await api.post('/taller', form)
      setForm(emptyForm)
      setOpen(false)
      setPage(1)
      setRefreshKey((value) => value + 1)
      await notifySuccess('Ingreso registrado', 'La unidad ahora aparece fuera de servicio.')
      onDone()
    } catch (err) {
      const message = err.response?.data?.mensaje || 'No se pudo registrar el ingreso al taller.'
      setError(message)
      await notifyError(message)
    }
  }

  const completar = async (item) => {
    const result = await Swal.fire({
      ...alertOptions,
      title: 'Completar trabajo de taller',
      html: `
        <label class="sanroman-alert-label">Costo final</label>
        <input id="taller-costo" class="swal2-input sanroman-alert-field" type="number" min="0" step="0.01">
        <label class="sanroman-alert-label">Trabajo realizado u observaciones</label>
        <textarea id="taller-descripcion" class="swal2-textarea sanroman-alert-field"></textarea>
      `,
      showCancelButton: true,
      confirmButtonText: 'Completar',
      cancelButtonText: 'Cancelar',
      reverseButtons: true,
      didOpen: () => {
        document.getElementById('taller-costo').value = Number(item.costo || 0)
        document.getElementById('taller-descripcion').value = item.descripcion || ''
      },
      preConfirm: () => ({
        costo: document.getElementById('taller-costo').value,
        descripcion: document.getElementById('taller-descripcion').value,
      }),
    })
    if (!result.isConfirmed) return
    try {
      await api.patch(`/taller/${item.id}/completar`, result.value)
      setRefreshKey((value) => value + 1)
      await notifySuccess('Trabajo completado', 'La unidad fue actualizada correctamente.')
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo completar el trabajo.')
    }
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-3">
        <Metric title="Trabajos activos" value={data.activos} icon={Wrench} tone="amber" />
        <Metric title="Unidades fuera de servicio" value={camiones.filter((camion) => camion.estado === 'EN_TALLER').length} icon={Truck} tone="neutral" />
        <Metric title="Registros encontrados" value={data.total} icon={ClipboardList} tone="blue" />
      </section>

      <section className="rounded-md border border-neutral-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-neutral-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <SectionTitle title="Control de taller" subtitle="Reparaciones y mantenimientos de la flota" />
          <button onClick={() => setOpen((value) => !value)} className="btn-primary">
            <Plus size={16} />
            Registrar ingreso
          </button>
        </div>

        {open && (
          <form onSubmit={submit} className="grid gap-3 border-b border-neutral-100 bg-neutral-50 p-4 md:grid-cols-3">
            <Field label="Unidad">
              <select required value={form.camionId} onChange={(event) => setForm({ ...form, camionId: event.target.value })} className="input">
                <option value="">Seleccionar</option>
                {camiones.map((camion) => <option key={camion.id} value={camion.id}>{vehicleLabel(camion)}</option>)}
              </select>
            </Field>
            <Field label="Tipo de trabajo">
              <select value={form.tipo} onChange={(event) => setForm({ ...form, tipo: event.target.value })} className="input">
                <option value="REPARACION">Reparacion</option>
                <option value="CAMBIO_ACEITE">Cambio de aceite</option>
                <option value="CAUCHOS">Cauchos</option>
                <option value="FRENOS">Frenos</option>
                <option value="BATERIA">Bateria</option>
                <option value="REVISION">Revision</option>
                <option value="OTRO">Otro</option>
              </select>
            </Field>
            <Field label="Fecha de ingreso">
              <input required type="date" value={form.fechaIngreso} onChange={(event) => setForm({ ...form, fechaIngreso: event.target.value })} className="input" />
            </Field>
            <Field label="Falla o trabajo">
              <input required value={form.falla} onChange={(event) => setForm({ ...form, falla: event.target.value })} className="input" placeholder="Ej. fuga de aceite" />
            </Field>
            <Field label="Kilometraje">
              <input type="number" min="0" value={form.kilometraje} onChange={(event) => setForm({ ...form, kilometraje: event.target.value })} className="input" placeholder="Opcional" />
            </Field>
            <Field label="Costo estimado">
              <input type="number" min="0" step="0.01" value={form.costo} onChange={(event) => setForm({ ...form, costo: event.target.value })} className="input" placeholder="0.00" />
            </Field>
            <div className="md:col-span-3">
              <Field label="Descripcion">
                <input value={form.descripcion} onChange={(event) => setForm({ ...form, descripcion: event.target.value })} className="input" placeholder="Detalles, repuestos o diagnostico" />
              </Field>
            </div>
            {error && <p className="text-sm text-red-600 md:col-span-3">{error}</p>}
            <button className="btn-primary md:col-span-3">
              <Check size={16} />
              Guardar ingreso
            </button>
          </form>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <SectionTitle title="Historial de unidades" subtitle={`${data.total} registros`} />
          <div className="flex flex-col gap-2 sm:flex-row">
            <select value={estado} onChange={(event) => { setEstado(event.target.value); setPage(1) }} className="input sm:w-44">
              <option value="TODOS">Todos los estados</option>
              <option value="EN_PROCESO">En proceso</option>
              <option value="COMPLETADO">Completados</option>
            </select>
            <select value={camionId} onChange={(event) => { setCamionId(event.target.value); setPage(1) }} className="input sm:w-56">
              <option value="">Toda la flota</option>
              {camiones.map((camion) => <option key={camion.id} value={camion.id}>{vehicleLabel(camion)}</option>)}
            </select>
          </div>
        </div>
        <div className="overflow-hidden rounded-md border border-neutral-200 bg-white">
          {data.items.map((item) => (
            <div key={item.id} className="grid gap-3 border-b border-neutral-100 px-4 py-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_150px_150px_130px_auto] md:items-center">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-neutral-950">{vehicleLabel(item.camion)}</p>
                <p className="truncate text-sm text-neutral-700">{labelMantenimiento(item.tipo)}: {item.falla}</p>
                <p className="mt-1 truncate text-xs text-neutral-500">{item.descripcion || 'Sin detalles adicionales'}</p>
              </div>
              <div>
                <p className="text-sm font-medium">{formatDate(item.fechaIngreso)}</p>
                <p className="text-xs text-neutral-500">Ingreso</p>
              </div>
              <div>
                <p className="text-sm font-medium">{item.kilometraje ? `${item.kilometraje.toLocaleString()} km` : 'Sin registro'}</p>
                <p className="text-xs text-neutral-500">Kilometraje</p>
              </div>
              <div>
                <p className="text-sm font-medium">{money(item.costo)}</p>
                <p className="text-xs text-neutral-500">{item.estado === 'EN_PROCESO' ? 'Estimado' : 'Costo final'}</p>
              </div>
              {item.estado === 'EN_PROCESO' ? (
                <button onClick={() => completar(item)} className="btn-secondary">
                  <Check size={16} />
                  Completar
                </button>
              ) : (
                <span className="rounded-md bg-emerald-50 px-2 py-1 text-center text-xs font-medium text-emerald-700">COMPLETADO</span>
              )}
            </div>
          ))}
          {!loading && data.items.length === 0 && <Empty text="Sin registros de taller." />}
          {loading && <Empty text="Cargando historial..." />}
        </div>
        <Pagination page={page} total={data.total} pageSize={data.pageSize} onChange={setPage} />
      </section>
    </div>
  )
}

const CLASIFICACION_STYLES = {
  OPTIMO: 'bg-emerald-50 text-emerald-700',
  DEFICIENTE: 'bg-amber-50 text-amber-700',
  CRITICO: 'bg-red-50 text-red-700',
  REVISAR: 'bg-purple-50 text-purple-700',
}

function CombustibleView({ camiones, choferes, viajesActivos, controlesAbiertos, isAdmin, onDone }) {
  const [subTab, setSubTab] = useState('activos')
  const subTabs = [
    { id: 'activos', label: 'Controles activos' },
    { id: 'nivel', label: 'Nivel actual por unidad' },
    { id: 'configuracion', label: 'Configuracion de unidades' },
    { id: 'historico', label: 'Historico' },
  ]

  return (
    <div className="space-y-5">
      <AlertasRendimientoCritico onSelect={() => setSubTab('historico')} />

      <div className="flex gap-1 overflow-x-auto border-b border-neutral-200">
        {subTabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setSubTab(tab.id)}
            className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium ${subTab === tab.id ? 'border-neutral-950 text-neutral-950' : 'border-transparent text-neutral-500 hover:text-neutral-800'}`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {subTab === 'activos' && <ControlesCombustibleActivos camiones={camiones} viajesActivos={viajesActivos} controlesAbiertos={controlesAbiertos} onDone={onDone} />}
      {subTab === 'nivel' && <NivelActualCombustibleView camiones={camiones} />}
      {subTab === 'configuracion' && <ConfiguracionCombustibleView camiones={camiones} isAdmin={isAdmin} />}
      {subTab === 'historico' && <HistoricoCombustibleView camiones={camiones} choferes={choferes} />}
    </div>
  )
}

const FUENTE_NIVEL_LABEL = {
  CONTROL_ABIERTO: 'Calculado desde el control abierto',
  ULTIMO_CIERRE: 'Lectura del ultimo cierre',
  SIN_DATOS: 'Sin controles registrados para esta unidad',
}

// Busca una unidad por placa y responde "cuanto deberia tener ahora", sin
// necesidad de medir con varilla: si tiene un control abierto, parte de la
// lectura inicial mas los eventos registrados; si no, usa lo que marco el
// ultimo cierre. Es una consulta directa, no agrega ningun dato nuevo.
function NivelActualCombustibleView({ camiones }) {
  const [camionId, setCamionId] = useState('')
  const [nivel, setNivel] = useState(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!camionId) { setNivel(null); return }
    let active = true
    setLoading(true)
    api.get(`/combustible/nivel/${camionId}`)
      .then(({ data }) => { if (active) setNivel(data?.data || null) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [camionId])

  const porcentaje = nivel?.nivelEstimado != null && nivel.capacidadTotal > 0
    ? Math.min(100, Math.round((nivel.nivelEstimado / nivel.capacidadTotal) * 100))
    : null

  return (
    <section className="space-y-4">
      <div className="max-w-sm">
        <Field label="Buscar unidad por placa">
          <SearchableSelect value={camionId} options={unitFilterOptions(camiones)} onChange={setCamionId} placeholder="Buscar unidad" />
        </Field>
      </div>

      {!camionId && <Empty text="Busca una unidad para ver cuanto combustible deberia tener." />}
      {camionId && loading && <Empty text="Consultando..." />}

      {camionId && !loading && nivel && (
        <div className="rounded-md border border-neutral-200 bg-white p-4">
          <p className="text-sm font-semibold">{nivel.placa}</p>
          {nivel.fuente === 'SIN_DATOS' ? (
            <p className="mt-2 text-sm text-neutral-500">Esta unidad no tiene ningun control de combustible registrado.</p>
          ) : (
            <>
              <p className="mt-2 text-2xl font-semibold">
                {nivel.nivelEstimado.toFixed(1)} L
                {nivel.capacidadTotal > 0 && <span className="text-sm font-normal text-neutral-500"> / {nivel.capacidadTotal} L ({porcentaje}%)</span>}
              </p>
              <p className="mt-1 text-xs text-neutral-500">{FUENTE_NIVEL_LABEL[nivel.fuente]} - {formatDate(nivel.actualizadoAt)}</p>
            </>
          )}
        </div>
      )}
    </section>
  )
}

// Aparte del flujo de alertas de reportes/novedades (que tiene sonido y vive
// en el Resumen): esto es un indicador propio del modulo de combustible,
// visible solo mientras se esta viendo esta seccion, sin sonido ni mezcla
// con las notificaciones operativas.
function AlertasRendimientoCritico({ onSelect }) {
  const [controles, setControles] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    api.get('/combustible/controles', { params: { estado: 'CERRADO', clasificacion: 'CRITICO', pageSize: 5 } })
      .then(({ data }) => { if (active) setControles(data?.data?.items || []) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  if (loading || controles.length === 0) return null

  return (
    <button type="button" onClick={onSelect} className="flex w-full items-start gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-left hover:bg-red-100">
      <AlertTriangle className="mt-0.5 shrink-0 text-red-600" size={18} />
      <div className="min-w-0">
        <p className="text-sm font-semibold text-red-700">Rendimiento critico en {controles.length} {controles.length === 1 ? 'control' : 'controles'} recientes</p>
        <p className="mt-0.5 truncate text-xs text-red-600">
          {controles.map((control) => `${control.camion?.placa || 'Unidad'} (${control.rendimientoKmLitro?.toFixed(2)} km/L)`).join(' - ')}
        </p>
      </div>
    </button>
  )
}

function ControlesCombustibleActivos({ camiones, viajesActivos = [], controlesAbiertos, onDone }) {
  const [abrirForm, setAbrirForm] = useState(false)
  const [camionId, setCamionId] = useState('')
  const [viajeId, setViajeId] = useState('')
  const [configuracion, setConfiguracion] = useState(null)
  const [cargandoConfig, setCargandoConfig] = useState(false)
  const [odometroInicial, setOdometroInicial] = useState('')
  const [lecturas, setLecturas] = useState({})
  const [saving, setSaving] = useState(false)
  const [expandido, setExpandido] = useState(null)

  const opcionesCamion = unitFilterOptions(camiones)
  const opcionesViaje = viajesActivos
    .filter((viaje) => tripUnitIds(viaje).includes(camionId))
    .map((viaje) => ({ value: viaje.id, label: `${viaje.codigo} - ${formatRoute(viaje)}` }))

  useEffect(() => {
    setViajeId('')
    if (!camionId) { setConfiguracion(null); return }
    let active = true
    setCargandoConfig(true)
    api.get(`/combustible/configuracion/${camionId}`)
      .then(({ data }) => { if (active) setConfiguracion(data?.data || null) })
      .catch(() => { if (active) setConfiguracion(null) })
      .finally(() => { if (active) setCargandoConfig(false) })
    return () => { active = false }
  }, [camionId])

  const abrir = async (event) => {
    event.preventDefault()
    setSaving(true)
    try {
      const viajeVinculado = viajeId ? viajesActivos.find((viaje) => viaje.id === viajeId) : null
      const payload = {
        camionId,
        viajeId: viajeId || undefined,
        choferId: viajeVinculado?.choferId || undefined,
        odometroInicial: Number(odometroInicial),
        lecturas: (configuracion?.tanques || [])
          .filter((tanque) => tanque.requiereVarilla !== false)
          .map((tanque) => ({ numero: tanque.numero, alturaCm: Number(lecturas[tanque.numero] || 0) })),
      }
      const { data } = await api.post('/combustible/controles', payload)
      setAbrirForm(false)
      setCamionId('')
      setViajeId('')
      setOdometroInicial('')
      setLecturas({})
      const advertencia = data?.data?.advertenciaNivel
      if (advertencia) {
        await notifyWarning('Nivel de combustible inesperado', advertencia.mensaje)
      } else {
        await notifySuccess('Control de combustible abierto')
      }
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo abrir el control.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-md border border-neutral-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-neutral-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <SectionTitle title="Controles abiertos" subtitle="Lectura inicial, eventos en ruta y cierre por unidad" />
          <button onClick={() => setAbrirForm((value) => !value)} className="btn-primary">
            <Plus size={16} />
            Abrir control
          </button>
        </div>

        {abrirForm && (
          <form onSubmit={abrir} className="space-y-3 border-b border-neutral-100 bg-neutral-50 p-4">
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Unidad">
                <SearchableSelect value={camionId} options={opcionesCamion} onChange={setCamionId} placeholder="Buscar unidad" />
              </Field>
              <Field label="Odometro inicial (km)">
                <input required type="number" min="0" value={odometroInicial} onChange={(event) => setOdometroInicial(event.target.value)} className="input" />
              </Field>
            </div>
            {opcionesViaje.length > 0 && (
              <Field label="Vincular a un viaje en curso de esta unidad (opcional)">
                <SearchableSelect value={viajeId} options={opcionesViaje} onChange={setViajeId} placeholder="Sin vincular a ningun viaje" allowClear />
              </Field>
            )}
            {cargandoConfig && <p className="text-xs text-neutral-500">Cargando configuracion de la unidad...</p>}
            {camionId && !cargandoConfig && !configuracion && (
              <Banner tone="danger" icon={AlertTriangle} text="Esta unidad no tiene tanques/calibracion configurados. Ve a Configuracion de unidades primero." />
            )}
            {configuracion?.tanques?.length > 0 && (
              <div className="grid gap-3 md:grid-cols-2">
                {configuracion.tanques.map((tanque) => tanque.requiereVarilla === false ? (
                  <p key={tanque.numero} className="text-xs text-neutral-500">Tanque {tanque.numero}: no se mide con varilla, se asume lleno ({tanque.capacidadLitros} L).</p>
                ) : (
                  <Field key={tanque.numero} label={`Tanque ${tanque.numero} - lectura de varilla (cm)`}>
                    <input
                      required
                      type="number"
                      min="0"
                      step="0.1"
                      value={lecturas[tanque.numero] || ''}
                      onChange={(event) => setLecturas((prev) => ({ ...prev, [tanque.numero]: event.target.value }))}
                      className="input"
                    />
                  </Field>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAbrirForm(false)} className="btn-secondary">Cancelar</button>
              <button disabled={saving || !configuracion} className="btn-primary">{saving ? 'Guardando' : 'Abrir control'}</button>
            </div>
          </form>
        )}

        <div>
          {controlesAbiertos.length === 0 && <Empty text="No hay controles de combustible abiertos." />}
          {controlesAbiertos.map((control) => (
            <ControlCombustibleRow
              key={control.id}
              control={control}
              expandido={expandido === control.id}
              onToggle={() => setExpandido((value) => (value === control.id ? null : control.id))}
              camiones={camiones}
              onDone={onDone}
            />
          ))}
        </div>
      </section>
    </div>
  )
}

function ControlCombustibleRow({ control, expandido, onToggle, camiones, onDone }) {
  const [tipoEvento, setTipoEvento] = useState('RECARGA_ESTACION')
  const [litros, setLitros] = useState('')
  const [costo, setCosto] = useState('')
  const [moneda, setMoneda] = useState('VES')
  const [ubicacion, setUbicacion] = useState('')
  const [observacion, setObservacion] = useState('')
  const [camionDestinoId, setCamionDestinoId] = useState('')
  const [saving, setSaving] = useState(false)

  const litrosIniciales = control.lecturasInicialesTanques?.reduce((total, lectura) => total + lectura.litros, 0) || control.litrosInicialesTotal

  const registrarEvento = async (event) => {
    event.preventDefault()
    setSaving(true)
    try {
      await api.post(`/combustible/controles/${control.id}/eventos`, {
        tipo: tipoEvento,
        litros: Number(litros),
        costo: costo ? Number(costo) : undefined,
        moneda: costo ? moneda : undefined,
        ubicacion: ubicacion || undefined,
        observacion: observacion || undefined,
        camionDestinoId: tipoEvento === 'TRANSFERENCIA_SALIDA' ? camionDestinoId : undefined,
      })
      setLitros(''); setCosto(''); setUbicacion(''); setObservacion(''); setCamionDestinoId('')
      await notifySuccess('Evento registrado')
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo registrar el evento.')
    } finally {
      setSaving(false)
    }
  }

  const cerrar = async () => {
    const tanquesConVarilla = (control.lecturasInicialesTanques || []).filter((lectura) => lectura.modo !== 'FULL')
    const tanquesSinVarilla = (control.lecturasInicialesTanques || []).filter((lectura) => lectura.modo === 'FULL')
    const result = await Swal.fire({
      ...alertOptions,
      title: `Cerrar control - ${control.camion?.placa || ''}`,
      html: `
        <label class="sanroman-alert-label">Odometro final (km)</label>
        <input id="cc-odometro" class="swal2-input sanroman-alert-field" type="number" min="0">
        ${tanquesConVarilla.map((lectura) => `
          <label class="sanroman-alert-label">Tanque ${lectura.numero} - lectura final (cm)</label>
          <input id="cc-tanque-${lectura.numero}" class="swal2-input sanroman-alert-field" type="number" min="0" step="0.1">
        `).join('')}
        ${tanquesSinVarilla.map((lectura) => `
          <p class="sanroman-alert-label">Tanque ${lectura.numero}: no se mide con varilla, se asume lleno (${lectura.litros} L).</p>
        `).join('')}
      `,
      showCancelButton: true,
      confirmButtonText: 'Cerrar control',
      cancelButtonText: 'Cancelar',
      reverseButtons: true,
      preConfirm: () => ({
        odometroFinal: document.getElementById('cc-odometro').value,
        lecturas: tanquesConVarilla.map((lectura) => ({
          numero: lectura.numero,
          alturaCm: document.getElementById(`cc-tanque-${lectura.numero}`).value,
        })),
      }),
    })
    if (!result.isConfirmed) return
    try {
      const { data } = await api.post(`/combustible/controles/${control.id}/cerrar`, result.value)
      const cerrado = data?.data
      await notifySuccess(
        'Control cerrado',
        `Km recorridos: ${cerrado?.kmRecorridos?.toFixed(1) ?? '-'} | Consumo: ${cerrado?.consumoNetoLitros?.toFixed(1) ?? '-'} L | Rendimiento: ${cerrado?.rendimientoKmLitro?.toFixed(2) ?? '-'} km/L (${formatStatus(cerrado?.clasificacion || '')})`
      )
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo cerrar el control.')
    }
  }

  const otrasUnidades = camiones.filter((camion) => camion.id !== control.camionId)

  return (
    <div className="border-b border-neutral-100 last:border-b-0">
      <button onClick={onToggle} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-neutral-50">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{control.camion?.placa || 'Sin unidad'} {control.chofer?.nombre ? `- ${control.chofer.nombre}` : ''}</p>
          <p className="truncate text-xs text-neutral-500">Odometro inicial: {control.odometroInicial} km - Litros iniciales: {litrosIniciales?.toFixed(1)} L - {control.eventos?.length || 0} eventos</p>
        </div>
        <ChevronRight className={`shrink-0 text-neutral-400 transition-transform ${expandido ? 'rotate-90' : ''}`} size={18} />
      </button>
      {expandido && (
        <div className="space-y-4 border-t border-neutral-100 bg-neutral-50 px-4 py-4">
          {control.eventos?.length === 0 && <p className="text-xs text-neutral-500">Sin eventos registrados todavia.</p>}
          {control.eventos?.length > 0 && (
            <div>
              {control.eventos.map((evento) => (
                <div key={evento.id} className="flex items-center justify-between border-b border-neutral-200 py-1.5 text-xs last:border-b-0">
                  <span>{formatStatus(evento.tipo)} - {evento.litros} L{evento.ubicacion ? ` - ${evento.ubicacion}` : ''}</span>
                  <span className="text-neutral-400">{formatDate(evento.createdAt)}</span>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={registrarEvento} className="grid gap-3 md:grid-cols-3">
            <Field label="Tipo de evento">
              <select value={tipoEvento} onChange={(event) => setTipoEvento(event.target.value)} className="input">
                <option value="RECARGA_TRANSPORTE">Recarga en el transporte</option>
                <option value="RECARGA_ESTACION">Recarga en estacion</option>
                <option value="TRANSFERENCIA_SALIDA">Transferencia a otra unidad</option>
              </select>
            </Field>
            <Field label="Litros">
              <input required type="number" min="0" step="0.1" value={litros} onChange={(event) => setLitros(event.target.value)} className="input" />
            </Field>
            {tipoEvento === 'TRANSFERENCIA_SALIDA' ? (
              <Field label="Unidad destino">
                <SearchableSelect value={camionDestinoId} options={unitFilterOptions(otrasUnidades)} onChange={setCamionDestinoId} placeholder="Unidad que recibe" />
              </Field>
            ) : (
              <Field label="Costo (opcional)">
                <div className="flex gap-2">
                  <input type="number" min="0" step="0.01" value={costo} onChange={(event) => setCosto(event.target.value)} className="input" placeholder="0.00" />
                  <select value={moneda} onChange={(event) => setMoneda(event.target.value)} className="input w-24">
                    <option value="VES">VES</option>
                    <option value="USD">USD</option>
                  </select>
                </div>
              </Field>
            )}
            <Field label="Ubicacion (opcional)">
              <input value={ubicacion} onChange={(event) => setUbicacion(event.target.value)} className="input" />
            </Field>
            <div className="md:col-span-2">
              <Field label="Observacion (opcional)">
                <input value={observacion} onChange={(event) => setObservacion(event.target.value)} className="input" />
              </Field>
            </div>
            <div className="flex items-end">
              <button disabled={saving} className="btn-secondary w-full justify-center">{saving ? 'Guardando' : 'Registrar evento'}</button>
            </div>
          </form>

          <div className="flex justify-end">
            <button onClick={cerrar} className="btn-primary">Cerrar control</button>
          </div>
        </div>
      )}
    </div>
  )
}

function ConfiguracionCombustibleView({ camiones, isAdmin }) {
  const [camionId, setCamionId] = useState('')
  const [tanques, setTanques] = useState([])
  const [umbralOptimo, setUmbralOptimo] = useState('')
  const [umbralDeficiente, setUmbralDeficiente] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  const tanqueVacio = (numero) => ({ numero, capacidadLitros: '', requiereVarilla: true, puntosCalibracion: [{ alturaCm: '', litros: '' }, { alturaCm: '', litros: '' }] })

  const cargarEnFormulario = (config) => {
    setTanques(config?.tanques?.length > 0
      ? config.tanques.map((tanque) => ({ ...tanque, requiereVarilla: tanque.requiereVarilla !== false, puntosCalibracion: [...tanque.puntosCalibracion] }))
      : [tanqueVacio(1)])
    setUmbralOptimo(config?.umbralOptimoKmLitro ?? '')
    setUmbralDeficiente(config?.umbralDeficienteKmLitro ?? '')
  }

  useEffect(() => {
    if (!camionId) { setTanques([]); return }
    let active = true
    setLoading(true)
    api.get(`/combustible/configuracion/${camionId}`)
      .then(({ data }) => { if (active) cargarEnFormulario(data?.data || null) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [camionId])

  const actualizarPunto = (tanqueIdx, puntoIdx, campo, valor) => {
    setTanques((prev) => prev.map((tanque, i) => i !== tanqueIdx ? tanque : {
      ...tanque,
      puntosCalibracion: tanque.puntosCalibracion.map((punto, j) => j !== puntoIdx ? punto : { ...punto, [campo]: valor }),
    }))
  }

  const agregarPunto = (tanqueIdx) => {
    setTanques((prev) => prev.map((tanque, i) => i !== tanqueIdx ? tanque : {
      ...tanque,
      puntosCalibracion: [...tanque.puntosCalibracion, { alturaCm: '', litros: '' }],
    }))
  }

  const quitarPunto = (tanqueIdx, puntoIdx) => {
    setTanques((prev) => prev.map((tanque, i) => i !== tanqueIdx ? tanque : {
      ...tanque,
      puntosCalibracion: tanque.puntosCalibracion.filter((_, j) => j !== puntoIdx),
    }))
  }

  const agregarTanque = () => {
    if (tanques.length >= 2) return
    const numero = tanques.some((t) => t.numero === 1) ? 2 : 1
    setTanques((prev) => [...prev, tanqueVacio(numero)])
  }

  const alternarRequiereVarilla = (tanqueIdx) => {
    setTanques((prev) => prev.map((tanque, i) => i !== tanqueIdx ? tanque : {
      ...tanque,
      requiereVarilla: !(tanque.requiereVarilla !== false),
      puntosCalibracion: tanque.puntosCalibracion.length > 0 ? tanque.puntosCalibracion : [{ alturaCm: '', litros: '' }, { alturaCm: '', litros: '' }],
    }))
  }

  const quitarTanque = (tanqueIdx) => {
    setTanques((prev) => prev.filter((_, i) => i !== tanqueIdx))
  }

  const guardar = async (event) => {
    event.preventDefault()
    setSaving(true)
    try {
      await api.put(`/combustible/configuracion/${camionId}`, {
        umbralOptimoKmLitro: Number(umbralOptimo),
        umbralDeficienteKmLitro: Number(umbralDeficiente),
        tanques: tanques.map((tanque) => ({
          numero: tanque.numero,
          capacidadLitros: Number(tanque.capacidadLitros),
          requiereVarilla: tanque.requiereVarilla !== false,
          puntosCalibracion: tanque.requiereVarilla === false
            ? []
            : tanque.puntosCalibracion.map((punto) => ({ alturaCm: Number(punto.alturaCm), litros: Number(punto.litros) })),
        })),
      })
      await notifySuccess('Configuracion guardada')
      const { data } = await api.get(`/combustible/configuracion/${camionId}`)
      cargarEnFormulario(data?.data || null)
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo guardar la configuracion.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="space-y-4 rounded-md border border-neutral-200 bg-white p-4">
      <SectionTitle title="Configuracion de combustible por unidad" subtitle="Tanques, tabla de calibracion (cm a litros) y umbrales de rendimiento" />
      <Field label="Unidad">
        <SearchableSelect value={camionId} options={unitFilterOptions(camiones)} onChange={setCamionId} placeholder="Buscar unidad" />
      </Field>

      {loading && <p className="text-xs text-neutral-500">Cargando...</p>}

      {camionId && !loading && (
        <form onSubmit={guardar} className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Umbral optimo (km/L o mas)">
              <input required type="number" min="0" step="0.1" value={umbralOptimo} onChange={(event) => setUmbralOptimo(event.target.value)} className="input" disabled={!isAdmin} />
            </Field>
            <Field label="Umbral deficiente (km/L o mas; debajo es critico)">
              <input required type="number" min="0" step="0.1" value={umbralDeficiente} onChange={(event) => setUmbralDeficiente(event.target.value)} className="input" disabled={!isAdmin} />
            </Field>
          </div>

          {tanques.map((tanque, tanqueIdx) => (
            <div key={tanqueIdx} className="space-y-3 border-t border-neutral-200 pt-4 first:border-t-0 first:pt-0">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">Tanque {tanque.numero}</p>
                {isAdmin && tanques.length > 1 && (
                  <button type="button" onClick={() => quitarTanque(tanqueIdx)} className="text-xs font-medium text-red-600">Quitar tanque</button>
                )}
              </div>
              <Field label="Capacidad total (litros)">
                <input required type="number" min="0" value={tanque.capacidadLitros} onChange={(event) => setTanques((prev) => prev.map((t, i) => i !== tanqueIdx ? t : { ...t, capacidadLitros: event.target.value }))} className="input" disabled={!isAdmin} />
              </Field>
              <label className="flex items-center gap-2 text-xs text-neutral-600">
                <input type="checkbox" checked={tanque.requiereVarilla === false} onChange={() => alternarRequiereVarilla(tanqueIdx)} disabled={!isAdmin} />
                No se mide con varilla: siempre se carga full y el consumo de la ruta es lo que se equipa en estacion
              </label>
              {tanque.requiereVarilla === false ? (
                <p className="text-xs text-neutral-500">Cada control de esta unidad abrira y cerrara asumiendo el tanque lleno ({tanque.capacidadLitros || '?'} L); no se pide lectura de varilla.</p>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-neutral-600">Tabla de calibracion (altura de varilla en cm -&gt; litros)</p>
                  {tanque.puntosCalibracion.map((punto, puntoIdx) => (
                    <div key={puntoIdx} className="flex items-center gap-2">
                      <input type="number" min="0" step="0.1" value={punto.alturaCm} onChange={(event) => actualizarPunto(tanqueIdx, puntoIdx, 'alturaCm', event.target.value)} className="input" placeholder="cm" disabled={!isAdmin} />
                      <input type="number" min="0" step="0.1" value={punto.litros} onChange={(event) => actualizarPunto(tanqueIdx, puntoIdx, 'litros', event.target.value)} className="input" placeholder="litros" disabled={!isAdmin} />
                      {isAdmin && tanque.puntosCalibracion.length > 2 && (
                        <button type="button" onClick={() => quitarPunto(tanqueIdx, puntoIdx)} className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-neutral-400 hover:bg-red-50 hover:text-red-600">
                          <X size={16} />
                        </button>
                      )}
                    </div>
                  ))}
                  {isAdmin && (
                    <button type="button" onClick={() => agregarPunto(tanqueIdx)} className="text-xs font-medium text-neutral-600 hover:text-neutral-950">+ Agregar punto</button>
                  )}
                </div>
              )}
            </div>
          ))}

          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {tanques.length < 2 ? (
                <button type="button" onClick={agregarTanque} className="btn-secondary">+ Agregar segundo tanque</button>
              ) : <span />}
              <button disabled={saving} className="btn-primary">{saving ? 'Guardando' : 'Guardar configuracion'}</button>
            </div>
          )}
        </form>
      )}
    </section>
  )
}

function HistoricoCombustibleView({ camiones, choferes }) {
  const [camionId, setCamionId] = useState('')
  const [choferId, setChoferId] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ items: [], total: 0, pageSize: 20 })
  const [loading, setLoading] = useState(false)
  const [expandido, setExpandido] = useState(null)
  useClampPage(page, data.total, data.pageSize, setPage)

  useEffect(() => {
    let active = true
    setLoading(true)
    api.get('/combustible/controles', { params: { estado: 'CERRADO', camionId: camionId || undefined, choferId: choferId || undefined, page, pageSize: data.pageSize } })
      .then(({ data: response }) => { if (active) setData(response?.data || { items: [], total: 0, pageSize: 20 }) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [camionId, choferId, page, data.pageSize])

  const descargarReporte = async () => {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
    const logoData = await imageToDataUrl(logo)
    doc.addImage(logoData, 'PNG', 14, 10, 30, 17)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(14)
    doc.text('Historico de rendimiento de combustible', 50, 17)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(90)
    doc.text(`Generado: ${new Date().toLocaleString('es-VE')}`, 50, 23)

    autoTable(doc, {
      startY: 32,
      theme: 'grid',
      head: [['Unidad', 'Chofer', 'Km recorridos', 'Consumo neto (L)', 'Rendimiento (km/L)', 'Clasificacion', 'Cierre']],
      body: data.items.map((control) => [
        control.camion?.placa || '-',
        control.chofer?.nombre || '-',
        control.kmRecorridos?.toFixed(1) ?? '-',
        control.consumoNetoLitros?.toFixed(1) ?? '-',
        control.rendimientoKmLitro?.toFixed(2) ?? '-',
        formatStatus(control.clasificacion || ''),
        formatDate(control.cerradoAt),
      ]),
      styles: { fontSize: 9, cellPadding: 3 },
      headStyles: { fillColor: [24, 24, 27], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    })

    doc.save(`combustible-historico-${new Date().toISOString().slice(0, 10)}.pdf`)
    await notifySuccess('PDF generado')
  }

  return (
    <section className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 sm:max-w-xl">
        <Field label="Filtrar por unidad">
          <SearchableSelect value={camionId} options={unitFilterOptions(camiones)} onChange={setCamionId} placeholder="Todas las unidades" />
        </Field>
        <Field label="Filtrar por chofer">
          <SearchableSelect value={choferId} options={choferes.map((chofer) => ({ value: chofer.id, label: chofer.nombre }))} onChange={setChoferId} placeholder="Todos los choferes" />
        </Field>
      </div>

      <div className="rounded-md border border-neutral-200 bg-white">
        <div className="flex items-center justify-between border-b border-neutral-100 px-4 py-3">
          <SectionTitle title="Controles cerrados" subtitle={`${data.total} registros`} />
          <button onClick={descargarReporte} disabled={data.items.length === 0} className="btn-secondary">
            <Download size={16} />
            Exportar PDF
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] text-left text-sm">
            <thead className="bg-neutral-50 text-xs text-neutral-500">
              <tr>
                <th className="px-4 py-3"></th>
                <th className="px-4 py-3">Unidad</th>
                <th className="px-4 py-3">Chofer</th>
                <th className="px-4 py-3">Km</th>
                <th className="px-4 py-3">Consumo (L)</th>
                <th className="px-4 py-3">Rendimiento</th>
                <th className="px-4 py-3">Clasificacion</th>
                <th className="px-4 py-3">Cierre</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((control) => {
                const abierta = expandido === control.id
                const litrosIniciales = control.lecturasInicialesTanques?.reduce((total, lectura) => total + lectura.litros, 0) ?? control.litrosInicialesTotal
                const litrosFinales = control.lecturasFinalesTanques?.reduce((total, lectura) => total + lectura.litros, 0) ?? control.litrosFinalesTotal
                return (
                  <Fragment key={control.id}>
                    <tr className="cursor-pointer border-t border-neutral-100 hover:bg-neutral-50" onClick={() => setExpandido(abierta ? null : control.id)}>
                      <td className="px-4 py-3">
                        <ChevronRight className={`text-neutral-400 transition-transform ${abierta ? 'rotate-90' : ''}`} size={16} />
                      </td>
                      <td className="px-4 py-3 font-medium">{control.camion?.placa || '-'}</td>
                      <td className="px-4 py-3 text-neutral-500">{control.chofer?.nombre || '-'}</td>
                      <td className="px-4 py-3 text-neutral-500">{control.kmRecorridos?.toFixed(1) ?? '-'}</td>
                      <td className="px-4 py-3 text-neutral-500">{control.consumoNetoLitros?.toFixed(1) ?? '-'}</td>
                      <td className="px-4 py-3 text-neutral-500">{control.rendimientoKmLitro?.toFixed(2) ?? '-'} km/L</td>
                      <td className="px-4 py-3">
                        {control.clasificacion && (
                          <span className={`rounded-md px-2 py-1 text-xs font-medium ${CLASIFICACION_STYLES[control.clasificacion] || ''}`}>{formatStatus(control.clasificacion)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-neutral-500">{formatDate(control.cerradoAt)}</td>
                    </tr>
                    {abierta && (
                      <tr className="border-t border-neutral-100 bg-neutral-50">
                        <td colSpan={8} className="px-4 py-4">
                          <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-1 text-xs text-neutral-600">
                              <p><span className="text-neutral-400">Odometro:</span> {control.odometroInicial} km &rarr; {control.odometroFinal} km</p>
                              <p><span className="text-neutral-400">Salio con:</span> {litrosIniciales?.toFixed(1)} L</p>
                              <p><span className="text-neutral-400">Llego con:</span> {litrosFinales?.toFixed(1)} L</p>
                              {control.notaNivelApertura && (
                                <p className="text-amber-700">{control.notaNivelApertura}</p>
                              )}
                            </div>
                            <div>
                              <p className="mb-1 text-xs font-medium text-neutral-500">Eventos ({control.eventos?.length || 0})</p>
                              {control.eventos?.length === 0 && <p className="text-xs text-neutral-400">Sin recargas ni transferencias registradas.</p>}
                              {control.eventos?.length > 0 && (
                                <div className="divide-y divide-neutral-200">
                                  {control.eventos.map((evento) => (
                                    <div key={evento.id} className="flex items-center justify-between py-1.5 text-xs">
                                      <span>{formatStatus(evento.tipo)} - {evento.litros} L{evento.ubicacion ? ` - ${evento.ubicacion}` : ''}{evento.observacion ? ` (${evento.observacion})` : ''}</span>
                                      <span className="shrink-0 text-neutral-400">{formatDate(evento.createdAt)}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          {!loading && data.items.length === 0 && <Empty text="Sin controles cerrados en este filtro." />}
          {loading && <Empty text="Cargando historico..." />}
        </div>
        <Pagination page={page} total={data.total} pageSize={data.pageSize} onChange={setPage} />
      </div>
    </section>
  )
}

function LiquidacionesView({ viajes, choferes, empresas, camiones }) {
  const [periodo, setPeriodo] = useState('mes')
  const [choferId, setChoferId] = useState('')
  const [empresaId, setEmpresaId] = useState('')
  const [camionId, setCamionId] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 10
  const desde = periodStart(periodo)
  const filtrados = viajes.filter((viaje) => {
    const fecha = new Date(viaje.fechaLiquidacion || viaje.fechaCierre || viaje.updatedAt)
    return fecha >= desde
      && (!choferId || viaje.choferId === choferId)
      && matchesCompanyFilter(viaje, empresaId)
      && matchesUnitFilter(viaje, camionId)
  })
  const pageItems = paginate(filtrados, page, pageSize)
  const totalGastos = filtrados.reduce((total, viaje) => total + Number(viaje.viaticosGastados || 0), 0)
  const totalDepositado = filtrados.reduce((total, viaje) => total + Number(viaje.viaticosDepositados || 0), 0)
  useClampPage(page, filtrados.length, pageSize, setPage)

  const descargarPdf = async () => {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ])
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
    const logoData = await imageToDataUrl(logo)
    doc.addImage(logoData, 'PNG', 14, 10, 38, 22)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(18)
    doc.text('Resumen de liquidaciones', 58, 18)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(90)
    doc.text(`Periodo: ${periodLabel(periodo)} | Chofer: ${choferes.find((chofer) => chofer.id === choferId)?.nombre || 'Todos'} | Empresa: ${empresaId ? (empresas.find((empresa) => empresa.id === empresaId)?.nombre || 'Sin empresa') : 'Todas'} | Unidad: ${camionId ? (camiones.find((camion) => camion.id === camionId) ? vehicleLabel(camiones.find((camion) => camion.id === camionId)) : '') : 'Todas'}`, 58, 24)
    doc.text(`Generado: ${new Date().toLocaleString('es-VE')}`, 58, 29)

    autoTable(doc, {
      startY: 38,
      theme: 'grid',
      head: [['Viaje', 'Empresa', 'Guia', 'Chofer', 'Unidad', 'Ruta', 'Liquidado', 'Viaticos Bs', 'Gastos Bs']],
      body: filtrados.map((viaje) => [
        viaje.codigo,
        companyName(viaje),
        viaje.numeroGuia || 'Sin guia',
        viaje.chofer?.nombre || '',
        formatTripUnits(viaje),
        formatRoute(viaje),
        formatDate(viaje.fechaLiquidacion || viaje.fechaCierre),
        ves(viaje.viaticosDepositados),
        ves(viaje.viaticosGastados),
      ]),
      styles: { fontSize: 7, cellPadding: 2 },
      headStyles: { fillColor: [24, 24, 27], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    })

    const expenses = filtrados.flatMap((viaje) =>
      (viaje.gastos || []).map((gasto) => [
        viaje.codigo,
        gasto.tipo,
        gasto.origen || 'ADMIN',
        gasto.descripcion || '',
        gasto.moneda === 'USD' ? `${usd(gasto.montoOriginal || gasto.monto)} / ${ves(gasto.monto)}` : money(gasto.monto),
      ])
    )

    if (expenses.length > 0) {
      autoTable(doc, {
        startY: doc.lastAutoTable.finalY + 8,
        theme: 'striped',
        head: [['Viaje', 'Tipo de gasto', 'Origen', 'Descripcion', 'Monto']],
        body: expenses,
        styles: { fontSize: 8 },
        headStyles: { fillColor: [55, 65, 81], textColor: 255 },
      })
    }

    const y = Math.min((doc.lastAutoTable?.finalY || 40) + 10, 185)
    doc.setFillColor(245, 245, 244)
    doc.roundedRect(14, y, 269, 18, 2, 2, 'F')
    doc.setTextColor(24)
    doc.setFont('helvetica', 'bold')
    doc.text(`Viajes: ${filtrados.length}`, 20, y + 7)
    doc.text(`Viaticos: ${ves(totalDepositado)}`, 65, y + 7)
    doc.text(`Gastos: ${ves(totalGastos)}`, 130, y + 7)
    doc.text(`Total gastos: ${ves(totalGastos)}`, 20, y + 14)
    doc.save(`liquidaciones-${periodo}-${new Date().toISOString().slice(0, 10)}.pdf`)
    await notifySuccess('PDF generado', 'El resumen de liquidaciones fue descargado.')
  }

  return (
    <div className="space-y-5">
      <section className="grid gap-3 sm:grid-cols-2">
        <Metric title="Viajes liquidados" value={filtrados.length} icon={FileCheck} />
        <Metric title="Gastos liquidados" value={ves(totalGastos)} icon={Wallet} tone="emerald" />
      </section>

      <section className="rounded-md border border-neutral-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-neutral-100 px-4 py-4 md:flex-row md:items-center md:justify-between">
          <SectionTitle title="Liquidaciones" subtitle="Viaticos en Bs, gastos y equivalencias BCV" />
          <div className="flex flex-wrap gap-2">
            <button onClick={descargarPdf} disabled={filtrados.length === 0} className="btn-primary">
              <Download size={16} />
              Descargar PDF
            </button>
            <select value={periodo} onChange={(event) => { setPeriodo(event.target.value); setPage(1) }} className="input w-auto">
              <option value="dia">Diario</option>
              <option value="semana">Semanal</option>
              <option value="mes">Mensual</option>
              <option value="todo">Todo</option>
            </select>
            <select value={choferId} onChange={(event) => { setChoferId(event.target.value); setPage(1) }} className="input w-auto">
              <option value="">Todos los choferes</option>
              {choferes.map((chofer) => <option key={chofer.id} value={chofer.id}>{chofer.nombre}</option>)}
            </select>
            <div className="w-full sm:w-60">
              <SearchableSelect
                value={empresaId}
                options={companyFilterOptions(empresas)}
                onChange={(value) => { setEmpresaId(value); setPage(1) }}
                placeholder="Todas las empresas"
              />
            </div>
            <div className="w-full sm:w-60">
              <SearchableSelect
                value={camionId}
                options={unitFilterOptions(camiones)}
                onChange={(value) => { setCamionId(value); setPage(1) }}
                placeholder="Todas las unidades"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-neutral-50 text-xs text-neutral-500">
              <tr>
                <th className="px-4 py-3">Viaje</th>
                <th className="px-4 py-3">Empresa</th>
                <th className="px-4 py-3">Chofer</th>
                <th className="px-4 py-3">Guia</th>
                <th className="px-4 py-3">Fecha</th>
                <th className="px-4 py-3">Gastos</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((viaje) => (
                <tr key={viaje.id} className="border-t border-neutral-100">
                  <td className="px-4 py-3 font-medium">{viaje.codigo}</td>
                  <td className="px-4 py-3">{companyName(viaje)}</td>
                  <td className="px-4 py-3">{viaje.chofer?.nombre}</td>
                  <td className="px-4 py-3">{viaje.numeroGuia || 'Sin guia'}</td>
                  <td className="px-4 py-3 text-neutral-500">{formatDate(viaje.fechaLiquidacion || viaje.fechaCierre)}</td>
                  <td className="px-4 py-3">{ves(viaje.viaticosGastados)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtrados.length === 0 && <Empty text="Sin liquidaciones para este periodo." />}
        </div>
        <div className="px-4 py-3">
          <Pagination page={page} total={filtrados.length} pageSize={pageSize} onChange={setPage} />
        </div>
      </section>
    </div>
  )
}

function ViajeDrawer({ viaje, isAdmin, empresas, onClose, onDone }) {
  const [saving, setSaving] = useState('')
  const [gastoForm, setGastoForm] = useState({ tipo: 'PEAJE', monto: '', moneda: 'VES', tasaBcv: '', tasaFuente: '', tasaFecha: '', descripcion: '' })
  const [tasaBcv, setTasaBcv] = useState(null)
  const [showGastoForm, setShowGastoForm] = useState(false)
  const [reportPage, setReportPage] = useState(1)
  const [noveltyPage, setNoveltyPage] = useState(1)
  const [expensePage, setExpensePage] = useState(1)
  const [showLiquidarModal, setShowLiquidarModal] = useState(false)
  const [showRutaEditor, setShowRutaEditor] = useState(false)
  const [numeroGuia, setNumeroGuia] = useState(viaje.numeroGuia || '')
  const puedeCancelar = canCancelTrip(viaje)
  const detailPageSize = 8
  const tramos = groupByTramo(viaje.paradas || [])
  const totalGastado = (viaje.gastos || []).reduce((total, gasto) => total + Number(gasto.monto), 0)
  const ultimaUbicacion = getCurrentLocationDetails(viaje)
  const gpsTruckIds = tripUnitIds(viaje)
  const gpsInitialPositions = tripGpsPositions(viaje)
  const novedades = (viaje.reportes || []).filter((reporte) => reporte.tipoReporte === 'NOVEDAD')
  const reportesOperativos = (viaje.reportes || []).filter((reporte) => reporte.tipoReporte !== 'NOVEDAD')
  useClampPage(reportPage, reportesOperativos.length, detailPageSize, setReportPage)
  useClampPage(noveltyPage, novedades.length, detailPageSize, setNoveltyPage)
  useClampPage(expensePage, viaje.gastos?.length || 0, detailPageSize, setExpensePage)

  const cargarTasaBcv = async () => {
    try {
      const response = await api.get('/tasas/bcv')
      const data = response.data?.data || {}
      const tasa = data.tasa
      if (tasa) {
        setTasaBcv(tasa)
        setGastoForm((current) => current.tasaBcv ? { ...current, tasaFuente: current.tasaFuente || data.fuente || '', tasaFecha: current.tasaFecha || data.fecha || '' } : { ...current, tasaBcv: String(tasa), tasaFuente: data.fuente || '', tasaFecha: data.fecha || '' })
      }
    } catch {
      // Tasa BCV opcional: si falla la consulta, el campo queda vacio para ingreso manual.
    }
  }

  useEffect(() => {
    if (showGastoForm) cargarTasaBcv()
  }, [showGastoForm])

  const recargar = async () => {
    const result = await requestNumber('Recargar viaticos en Bs')
    if (!result.isConfirmed) return
    setSaving('recarga')
    try {
      await api.patch(`/viajes/${viaje.id}/recarga`, { monto: Number(result.value) })
      await notifySuccess('Viaticos en Bs recargados')
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudieron recargar los viaticos.')
    } finally {
      setSaving('')
    }
  }

  const ejecutarCierre = async (soloLogistica, guia = viaje.numeroGuia) => {
    setSaving(soloLogistica ? 'cerrar' : 'liquidar')
    try {
      const response = await api.post(`/viajes/${viaje.id}/cerrar`, {
        soloLogistica,
        numeroGuia: guia?.trim() || null,
      })
      const actualizado = response.data?.data
      if (!soloLogistica && actualizado?.estadoFinanciero !== 'LIQUIDADO') {
        throw new Error('El viaje no cambio a estado liquidado.')
      }
      setShowLiquidarModal(false)
      await notifySuccess(soloLogistica ? 'Logistica completada' : 'Viaje liquidado')
      onDone()
      onClose()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || err.message || 'No se pudo cerrar el viaje.')
    } finally {
      setSaving('')
    }
  }

  const cerrar = async (soloLogistica) => {
    if (!soloLogistica) {
      setShowLiquidarModal(true)
      return
    }
    const result = await confirmAction(
      'Completar tramo logistico',
      'El chofer y las unidades quedaran disponibles en la ultima descarga. El viaje seguira abierto para liquidacion o nuevo tramo.',
      'Completar tramo'
    )
    if (!result.isConfirmed) return
    await ejecutarCierre(true)
  }

  const cancelarViaje = async () => {
    const result = await confirmAction(
      'Cancelar viaje',
      'Solo se permite si no ha iniciado la carga, no hay reportes, gastos ni retornables vinculados.',
      'Cancelar viaje'
    )
    if (!result.isConfirmed) return
    setSaving('cancelar')
    try {
      await api.post(`/viajes/${viaje.id}/cancelar`, {})
      await notifySuccess('Viaje cancelado')
      onDone()
      onClose()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo cancelar el viaje.')
    } finally {
      setSaving('')
    }
  }

  const cambiarEstadoParada = async (paradaId, estado) => {
    setSaving(paradaId)
    try {
      await api.patch(`/viajes/${viaje.id}/paradas/${paradaId}`, { estado })
      await notifySuccess('Parada actualizada')
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo actualizar la parada.')
    } finally {
      setSaving('')
    }
  }

  const marcarLlegada = async (paradaId) => {
    setSaving(paradaId)
    try {
      await api.patch(`/viajes/${viaje.id}/paradas/${paradaId}/llegada`, {})
      await notifySuccess('Llegada registrada')
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo registrar la llegada.')
    } finally {
      setSaving('')
    }
  }

  const registrarGasto = async (event) => {
    event.preventDefault()
    setSaving('gasto')
    try {
      await api.post('/gastos', {
        viajeId: viaje.id,
        tipo: gastoForm.tipo,
        monto: Number(gastoForm.monto),
        moneda: gastoForm.moneda,
        tasaBcv: gastoForm.moneda === 'USD' ? Number(gastoForm.tasaBcv) : null,
        tasaFuente: gastoForm.moneda === 'USD' ? gastoForm.tasaFuente || null : null,
        tasaFecha: gastoForm.moneda === 'USD' ? gastoForm.tasaFecha || null : null,
        descripcion: gastoForm.descripcion,
      })
      setGastoForm({ tipo: 'PEAJE', monto: '', moneda: 'VES', tasaBcv: tasaBcv ? String(tasaBcv) : '', tasaFuente: gastoForm.tasaFuente || '', tasaFecha: gastoForm.tasaFecha || '', descripcion: '' })
      setShowGastoForm(false)
      await notifySuccess('Gasto registrado')
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo registrar el gasto.')
    } finally {
      setSaving('')
    }
  }

  const eliminarGasto = async (gastoId) => {
    const result = await confirmAction('Eliminar gasto', 'Esta accion retirara el gasto del balance del viaje.', 'Eliminar')
    if (!result.isConfirmed) return
    setSaving(gastoId)
    try {
      await api.delete(`/gastos/${gastoId}`)
      await notifySuccess('Gasto eliminado')
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo eliminar el gasto.')
    } finally {
      setSaving('')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex h-screen min-h-[100svh] justify-end">
      <button className="absolute inset-0 bg-neutral-950/30" onClick={onClose} />
      <aside className="relative h-screen min-h-[100svh] w-full max-w-3xl overflow-y-auto bg-white shadow-xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-neutral-200 bg-white px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <p className="text-xs font-medium text-neutral-500">{formatStatus(viaje.estadoLogistico)}  -  {formatStatus(viaje.estadoFinanciero)}</p>
            <h2 className="truncate text-lg font-semibold">{viaje.codigo}</h2>
            <p className="text-xs text-neutral-400">Agendado: {formatDate(viaje.createdAt)}</p>
          </div>
          <button onClick={onClose} className="grid h-10 w-10 place-items-center rounded-md hover:bg-neutral-100">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-6 px-4 py-5 sm:px-6">
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Fact icon={Building2} label="Empresa" value={companyName(viaje)} />
            <Fact icon={User} label="Chofer" value={viaje.chofer?.nombre || 'Sin chofer'} />
            <Fact icon={Truck} label="Unidades" value={formatTripUnits(viaje) || 'Sin unidades'} />
            <Fact icon={MapPin} label="Ultima ubicacion" value={<LocationValue data={ultimaUbicacion} />} />
            <Fact icon={Banknote} label="Disponible en Bs" value={ves(balance(viaje))} />
          </section>
          {viaje.numeroGuia && <Banner tone="neutral" icon={FileCheck} text={`Guia entregada: ${viaje.numeroGuia}`} />}

          <GpsMap truckIds={gpsTruckIds} initialPositions={gpsInitialPositions} />

          <RetornablesTripSection viaje={viaje} onDone={onDone} />

          <CombustibleTripSection viaje={viaje} />

          <section className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <SectionTitle title="Ruta" subtitle={formatRoute(viaje)} />
              {viaje.estadoFinanciero !== 'LIQUIDADO' && (
                <button type="button" onClick={() => setShowRutaEditor(true)} className="btn-secondary sm:self-start">
                  <Edit3 size={16} />
                  Editar ruta
                </button>
              )}
            </div>
            <div className="space-y-3">
              {tramos.map(([tramo, paradas]) => (
                <div key={tramo} className="overflow-hidden rounded-md border border-neutral-200">
                  <div className="border-b border-neutral-100 bg-neutral-50 px-4 py-2 text-xs font-semibold text-neutral-600">
                    Tramo {tramo}: {formatParadasRoute(paradas)}
                  </div>
                  {paradas.map((parada) => (
                    <div key={parada.id} className="grid gap-3 border-b border-neutral-100 px-4 py-3 last:border-b-0 lg:grid-cols-[48px_110px_1fr_auto]">
                      <span className="text-sm font-medium text-neutral-500">#{parada.orden}</span>
                      <span className="text-sm font-medium">{parada.tipo}</span>
                      <div>
                        <p className="text-sm font-medium">{parada.lugar}</p>
                        <p className="text-xs text-neutral-500">{parada.ciudad}</p>
                        {parada.empresaSede && <p className="mt-1 text-xs font-medium text-neutral-600">Punto registrado: {parada.empresaSede.nombre}</p>}
                        {parada.fechaProgramada && (
                          <p className="mt-1 text-xs font-medium text-blue-700">Carga programada: {formatDate(parada.fechaProgramada)}</p>
                        )}
                        {parada.llegadaAt && (
                          <p className="mt-1 text-xs font-medium text-neutral-600">Llego al sitio: {formatDate(parada.llegadaAt)}</p>
                        )}
                        {parada.completadaAt && (
                          <p className="mt-1 text-xs font-medium text-emerald-700">{formatStatus(parada.tipo)} completada: {formatDate(parada.completadaAt)}</p>
                        )}
                        {parada.cargarAlDescargar && (
                          <p className="mt-1 text-xs font-medium text-amber-700">Carga: al descargar el viaje anterior</p>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {!parada.llegadaAt && (
                          <button
                            onClick={() => marcarLlegada(parada.id)}
                            disabled={Boolean(saving)}
                            className="rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-500 hover:bg-neutral-50"
                          >
                            Marcar llegada
                          </button>
                        )}
                        {['PENDIENTE', 'EN_CURSO', 'COMPLETADA'].map((estado) => (
                          <button
                            key={estado}
                            onClick={() => cambiarEstadoParada(parada.id, estado)}
                            disabled={Boolean(saving) || parada.estado === estado}
                            className={`rounded-md border px-2 py-1 text-xs font-medium ${parada.estado === estado ? paradaStyles[estado] : 'border-neutral-200 bg-white text-neutral-500 hover:bg-neutral-50'}`}
                          >
                            {formatStatus(estado)}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>

          {isAdmin && (
            <section className="grid gap-3 sm:grid-cols-3">
              <Fact icon={Wallet} label="Viaticos en Bs" value={ves(viaje.viaticosDepositados)} />
              <Fact icon={Banknote} label="Gastos en Bs" value={ves(totalGastado)} />
              <Fact icon={Check} label="Disponible en Bs" value={ves(balance(viaje))} />
            </section>
          )}

          <section className={`grid gap-5 ${isAdmin ? 'xl:grid-cols-2' : ''}`}>
            {isAdmin && <div className="space-y-3">
              <SectionTitle title="Novedades" subtitle={`${novedades.length} registros`} />
              <div className="rounded-md border border-amber-200 bg-amber-50/40">
                {paginate(novedades, noveltyPage, detailPageSize).map((reporte) => <ReportRow key={reporte.id} reporte={reporte} />)}
                {novedades.length === 0 && <Empty text="Sin novedades registradas." />}
              </div>
              <Pagination page={noveltyPage} total={novedades.length} pageSize={detailPageSize} onChange={setNoveltyPage} />

              <SectionTitle title="Reportes" subtitle={`${reportesOperativos.length} mensajes`} />
              <div className="rounded-md border border-neutral-200">
                {paginate(reportesOperativos, reportPage, detailPageSize).map((reporte) => <ReportRow key={reporte.id} reporte={reporte} />)}
                {reportesOperativos.length === 0 && <Empty text="Sin reportes." />}
              </div>
              <Pagination page={reportPage} total={reportesOperativos.length} pageSize={detailPageSize} onChange={setReportPage} />
            </div>}

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <SectionTitle title="Gastos" subtitle={`${viaje.gastos?.length || 0} registros  -  ${ves(totalGastado)}`} />
                <button onClick={() => setShowGastoForm((value) => !value)} className="btn-secondary">
                  <Plus size={16} />
                  Registrar
                </button>
              </div>
              {showGastoForm && (
                <form onSubmit={registrarGasto} className="grid gap-2 rounded-md border border-neutral-200 bg-neutral-50 p-3">
                  <select value={gastoForm.tipo} onChange={(event) => {
                    const tipo = event.target.value
                    setGastoForm({ ...gastoForm, tipo, moneda: tipo === 'COMIDA' ? 'USD' : gastoForm.moneda })
                  }} className="input">
                    <option value="PEAJE">Peaje</option>
                    <option value="COMIDA">Comida</option>
                    <option value="HOSPEDAJE">Hospedaje</option>
                    <option value="REPARACION">Reparacion</option>
                    <option value="OTRO">Otro</option>
                  </select>
                  <div className="grid gap-2 sm:grid-cols-[1fr_120px]">
                    <input required type="number" min="0.01" step="0.01" value={gastoForm.monto} onChange={(event) => setGastoForm({ ...gastoForm, monto: event.target.value })} className="input" placeholder={gastoForm.moneda === 'USD' ? 'Monto USD' : 'Monto Bs'} />
                    <select value={gastoForm.moneda} onChange={(event) => setGastoForm({ ...gastoForm, moneda: event.target.value })} className="input">
                      <option value="VES">Bs</option>
                      <option value="USD">USD</option>
                    </select>
                  </div>
                  {gastoForm.moneda === 'USD' && (
                    <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                      <input required type="number" min="0.01" step="0.0001" value={gastoForm.tasaBcv} onChange={(event) => setGastoForm({ ...gastoForm, tasaBcv: event.target.value })} className="input" placeholder="Tasa BCV" />
                      <button type="button" onClick={cargarTasaBcv} className="btn-secondary">BCV</button>
                    </div>
                  )}
                  {gastoForm.moneda === 'USD' && gastoForm.monto && gastoForm.tasaBcv && (
                    <p className="text-xs text-neutral-500">Equivalente: {ves(Number(gastoForm.monto) * Number(gastoForm.tasaBcv))}{gastoForm.tasaFuente ? ` - ${gastoForm.tasaFuente}` : ''}</p>
                  )}
                  <input value={gastoForm.descripcion} onChange={(event) => setGastoForm({ ...gastoForm, descripcion: event.target.value })} className="input" placeholder="Descripcion" />
                  <button disabled={Boolean(saving)} className="btn-primary">
                    <Check size={16} />
                    Guardar gasto
                  </button>
                </form>
              )}
              <div className="rounded-md border border-neutral-200">
                {paginate(viaje.gastos || [], expensePage, detailPageSize).map((gasto) => (
                  <div key={gasto.id} className="flex items-center justify-between gap-3 border-b border-neutral-100 px-4 py-3 last:border-b-0">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{gasto.tipo}  -  {gasto.origen || 'ADMIN'}</p>
                      <p className="truncate text-xs text-neutral-500">{formatExpenseDetail(gasto)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-red-600">-{ves(gasto.monto)}</span>
                      <button onClick={() => eliminarGasto(gasto.id)} disabled={Boolean(saving)} className="grid h-8 w-8 place-items-center rounded-md text-neutral-400 hover:bg-red-50 hover:text-red-600">
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                ))}
                {(viaje.gastos?.length || 0) === 0 && <Empty text="Sin gastos." />}
              </div>
              <Pagination page={expensePage} total={viaje.gastos?.length || 0} pageSize={detailPageSize} onChange={setExpensePage} />
            </div>
          </section>

          {isAdmin && (
            <section className="border-t border-neutral-200 pt-5">
              <SectionTitle title="Relacion de gastos del chofer" subtitle="Foto entregada desde la app al volver disponible" />
              {viaje.relacionGastosSubidaAt ? (
                <a href={`/api/viajes/${viaje.id}/relacion-gastos`} target="_blank" rel="noreferrer" className="mt-2 block">
                  <img src={`/api/viajes/${viaje.id}/relacion-gastos`} alt="Relacion de gastos" className="max-h-64 rounded-md border border-neutral-200 object-contain" />
                  <p className="mt-1 text-xs text-neutral-400">Subida {formatDate(viaje.relacionGastosSubidaAt)} - click para ver completa</p>
                </a>
              ) : (
                <Empty text="El chofer aun no ha subido la foto de este viaje." />
              )}
            </section>
          )}

          <section className="flex flex-col gap-2 border-t border-neutral-200 pt-5 sm:flex-row sm:justify-end">
            {isAdmin && (
              <button onClick={recargar} disabled={Boolean(saving)} className="btn-secondary">
                <Wallet size={16} />
                Recargar viaticos
              </button>
            )}
            {puedeCancelar && (
              <button onClick={cancelarViaje} disabled={Boolean(saving)} className="btn-secondary text-red-700 hover:bg-red-50">
                <X size={16} />
                Cancelar viaje
              </button>
            )}
            {hasPendingLogistics(viaje) && (
              <button onClick={() => cerrar(true)} disabled={Boolean(saving)} className="btn-secondary">
                <FileCheck size={16} />
                Completar tramo
              </button>
            )}
            {isAdmin && viaje.estadoFinanciero !== 'LIQUIDADO' && (
              <button onClick={() => cerrar(false)} disabled={Boolean(saving)} className="btn-primary">
                <Check size={16} />
                Liquidar
              </button>
            )}
          </section>
        </div>
      </aside>

      {showRutaEditor && (
        <RutaEditorModal
          viaje={viaje}
          empresas={empresas}
          onClose={() => setShowRutaEditor(false)}
          onSaved={async () => {
            setShowRutaEditor(false)
            await notifySuccess('Ruta actualizada')
            onDone()
          }}
        />
      )}

      {isAdmin && showLiquidarModal && (
        <div className="absolute inset-0 z-20 grid place-items-center bg-neutral-950/40 px-4">
          <div className="w-full max-w-md rounded-md border border-neutral-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">Liquidar viaje</h3>
                <p className="mt-1 text-sm text-neutral-500">
                  Registra el numero de guia entregado por el chofer, si esta disponible.
                </p>
              </div>
              <button onClick={() => setShowLiquidarModal(false)} className="grid h-9 w-9 place-items-center rounded-md hover:bg-neutral-100">
                <X size={16} />
              </button>
            </div>
            <Field label="Numero de guia (opcional)">
              <input
                autoFocus
                value={numeroGuia}
                onChange={(event) => setNumeroGuia(event.target.value)}
                className="input"
                placeholder="Ej. GUIA-2026-001"
              />
            </Field>
            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              <button onClick={() => ejecutarCierre(false, numeroGuia)} disabled={Boolean(saving)} className="btn-primary">
                <Check size={16} />
                Liquidar
              </button>
              <button onClick={() => ejecutarCierre(false, null)} disabled={Boolean(saving)} className="btn-secondary">
                Liquidar sin guia
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function RutaEditorModal({ viaje, empresas, onClose, onSaved }) {
  const [paradas, setParadas] = useState(() => (viaje.paradas || []).map((parada) => ({
    ...parada,
    clientId: parada.id,
    fechaProgramada: toDateTimeLocal(parada.fechaProgramada),
    programacion: parada.fechaProgramada ? 'FECHA_HORA' : parada.cargarAlDescargar ? 'AL_DESCARGAR' : 'SIN_PROGRAMAR',
  })))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const selectedEmpresa = (empresas || []).find((empresa) => empresa.id === viaje.empresaId)
  const sedesActivas = (selectedEmpresa?.sedes || []).filter((sede) => sede.activo)

  const updateParada = (clientId, patch) => {
    setParadas((current) => current.map((parada) => (parada.clientId === clientId ? { ...parada, ...patch } : parada)))
  }

  const seleccionarSede = (clientId, sedeId) => {
    const sede = sedesActivas.find((item) => item.id === sedeId)
    updateParada(clientId, {
      empresaSedeId: sedeId,
      ...(sede ? { lugar: sede.nombre, ciudad: sede.ciudad } : {})
    })
  }

  const addParada = () => {
    const ultimoTramo = paradas.reduce((max, parada) => Math.max(max, Number(parada.tramo) || 1), 1)
    setParadas((current) => [...current, {
      clientId: createClientId(),
      tipo: 'DESCARGA',
      lugar: '',
      ciudad: '',
      estado: 'PENDIENTE',
      tramo: ultimoTramo,
      fechaProgramada: '',
      programacion: 'SIN_PROGRAMAR',
    }])
  }

  const removeParada = (clientId) => {
    setParadas((current) => current.length > 2 ? current.filter((parada) => parada.clientId !== clientId) : current)
  }

  const submit = async (event) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      await api.patch(`/viajes/${viaje.id}/ruta`, {
        paradas: paradas.map((parada) => ({
          id: parada.id && !String(parada.id).startsWith('tmp-') ? parada.id : undefined,
          tipo: parada.tipo,
          empresaSedeId: (parada.tipo === 'CARGA' || parada.tipo === 'DESCARGA') ? parada.empresaSedeId || null : null,
          lugar: parada.lugar,
          ciudad: parada.ciudad,
          tramo: parada.tramo || 1,
          fechaProgramada: parada.tipo === 'CARGA' && parada.programacion === 'FECHA_HORA' ? parada.fechaProgramada : null,
          cargarAlDescargar: parada.tipo === 'CARGA' && parada.programacion === 'AL_DESCARGAR',
        }))
      })
      await onSaved()
    } catch (err) {
      const message = err.response?.data?.mensaje || 'No se pudo actualizar la ruta.'
      setError(message)
      await notifyError(message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="absolute inset-0 z-20 grid place-items-center bg-neutral-950/40 px-3 py-6">
      <form onSubmit={submit} className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-md border border-neutral-200 bg-white shadow-xl">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-neutral-200 bg-white px-4 py-4 sm:px-5">
          <div>
            <p className="text-xs font-medium text-neutral-500">{viaje.codigo}</p>
            <h3 className="text-base font-semibold">Editar ruta</h3>
            <p className="mt-1 text-xs text-neutral-500">Las paradas con avance conservan su estado e historial.</p>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-md hover:bg-neutral-100">
            <X size={16} />
          </button>
        </div>

        <div className="space-y-4 p-4 sm:p-5">
          {error && <Banner tone="danger" icon={AlertTriangle} text={error} />}
          <div className="space-y-3">
            {paradas.map((parada, index) => {
              const avanzada = parada.estado && parada.estado !== 'PENDIENTE'
              return (
                <div key={parada.clientId} className="grid gap-3 rounded-md border border-neutral-200 p-3 lg:grid-cols-[52px_130px_1fr_1fr_220px_92px_40px]">
                  <div className="flex h-10 items-center text-[13px] font-medium text-neutral-500">#{index + 1}</div>
                  <select
                    value={parada.tipo}
                    disabled={avanzada}
                    onChange={(event) => updateParada(parada.clientId, { tipo: event.target.value, fechaProgramada: event.target.value === 'CARGA' ? parada.fechaProgramada : '', programacion: 'SIN_PROGRAMAR' })}
                    className="input"
                  >
                    <option value="CARGA">Carga</option>
                    <option value="DESCARGA">Descarga</option>
                    <option value="PERNOCTA">Pernocta</option>
                  </select>
                  <input required value={parada.lugar} onChange={(event) => updateParada(parada.clientId, { lugar: event.target.value })} className="input" placeholder="Lugar" />
                  <input required value={parada.ciudad} onChange={(event) => updateParada(parada.clientId, { ciudad: event.target.value })} className="input" placeholder="Ciudad" />
                  {parada.tipo === 'CARGA' ? (
                    <div className="space-y-2">
                      <select value={parada.programacion} onChange={(event) => updateParada(parada.clientId, { programacion: event.target.value, fechaProgramada: event.target.value === 'FECHA_HORA' ? parada.fechaProgramada : '' })} className="input">
                        <option value="SIN_PROGRAMAR">Sin programar</option>
                        <option value="FECHA_HORA">Fecha y hora</option>
                        <option value="AL_DESCARGAR">Al descargar</option>
                      </select>
                      {parada.programacion === 'FECHA_HORA' && (
                        <input required type="datetime-local" value={parada.fechaProgramada} onChange={(event) => updateParada(parada.clientId, { fechaProgramada: event.target.value })} className="input" />
                      )}
                    </div>
                  ) : (
                    <div className="flex h-10 items-center text-xs text-neutral-400">Sin hora programada</div>
                  )}
                  <div className="flex h-10 items-center">
                    <span className={`rounded-md px-2 py-1 text-xs font-medium ${paradaStyles[parada.estado] || paradaStyles.PENDIENTE}`}>{formatStatus(parada.estado || 'PENDIENTE')}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeParada(parada.clientId)}
                    disabled={paradas.length <= 2 || avanzada}
                    title={avanzada ? 'Solo se pueden quitar paradas pendientes' : 'Quitar parada'}
                    className="grid h-10 w-10 place-items-center rounded-md text-neutral-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-neutral-400"
                  >
                    <X size={16} />
                  </button>
                  {(parada.tipo === 'CARGA' || parada.tipo === 'DESCARGA') && viaje.empresaId && (
                    <div className="lg:col-start-3 lg:col-span-4">
                      <p className="mb-1 text-xs font-medium text-neutral-600">Punto de {parada.tipo === 'CARGA' ? 'carga' : 'descarga'} de {selectedEmpresa?.nombre || 'la empresa'}</p>
                      <SearchableSelect
                        value={parada.empresaSedeId || ''}
                        options={sedesActivas.map((sede) => ({
                          value: sede.id,
                          label: `${sede.nombre} - ${sede.ciudad}`,
                          keywords: sede.direccion || ''
                        }))}
                        onChange={(sedeId) => seleccionarSede(parada.clientId, sedeId)}
                        disabled={sedesActivas.length === 0}
                        placeholder={sedesActivas.length > 0 ? 'Buscar punto (opcional, tambien puedes escribir lugar y ciudad)' : 'Sin puntos registrados; completa lugar y ciudad'}
                        allowClear
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-neutral-200 pt-4 sm:flex-row sm:justify-between">
            <button type="button" onClick={addParada} className="btn-secondary">
              <Plus size={16} />
              Agregar parada
            </button>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" onClick={onClose} className="btn-secondary">Cancelar</button>
              <button disabled={saving} className="btn-primary">
                <Check size={16} />
                {saving ? 'Guardando' : 'Guardar ruta'}
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  )
}

function UsuariosView({ currentUser }) {
  const emptyForm = () => ({ nombre: '', email: '', rol: 'OPERACIONES', password: '' })
  const [usuarios, setUsuarios] = useState([])
  const [estadoFiltro, setEstadoFiltro] = useState('activos')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const pageSize = 10
  const visible = usuarios.filter((usuario) => estadoFiltro === 'inactivos' ? !usuario.activo : usuario.activo)
  const pageItems = paginate(visible, page, pageSize)
  useClampPage(page, visible.length, pageSize, setPage)

  const cargar = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await api.get('/usuarios', { params: { estado: 'todos' } })
      setUsuarios(response.data?.data || [])
    } catch (err) {
      const message = err.response?.data?.mensaje || 'No se pudieron cargar los usuarios.'
      setError(message)
      await notifyError(message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { cargar() }, [cargar])

  const cerrarModal = () => {
    setOpen(false)
    setEditingId(null)
    setShowPassword(false)
    setForm(emptyForm())
    setError('')
  }

  const crearNuevo = () => {
    setEditingId(null)
    setForm(emptyForm())
    setShowPassword(false)
    setError('')
    setOpen(true)
  }

  const editar = (usuario) => {
    setEditingId(usuario.id)
    setForm({ nombre: usuario.nombre, email: usuario.email, rol: usuario.rol, password: '' })
    setShowPassword(false)
    setError('')
    setOpen(true)
  }

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    try {
      const payload = { ...form, password: form.password || undefined }
      if (editingId) await api.put(`/usuarios/${editingId}`, payload)
      else await api.post('/usuarios', payload)
      await notifySuccess(editingId ? 'Usuario actualizado' : 'Usuario creado')
      cerrarModal()
      await cargar()
    } catch (err) {
      const message = err.response?.data?.mensaje || 'No se pudo guardar el usuario.'
      setError(message)
      await notifyError(message)
    }
  }

  const desactivar = async (usuario) => {
    const result = await confirmAction('Desactivar usuario', `${usuario.nombre} no podra ingresar al panel.`, 'Desactivar')
    if (!result.isConfirmed) return
    try {
      await api.delete(`/usuarios/${usuario.id}`)
      await notifySuccess('Usuario desactivado')
      await cargar()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo desactivar el usuario.')
    }
  }

  const reactivar = async (usuario) => {
    try {
      await api.patch(`/usuarios/${usuario.id}/reactivar`, {})
      await notifySuccess('Usuario reactivado')
      await cargar()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo reactivar el usuario.')
    }
  }

  return (
    <section className="rounded-md border border-neutral-200 bg-white">
      <div className="flex flex-col gap-3 border-b border-neutral-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <SectionTitle title="Usuarios" subtitle={`${visible.length} registros`} />
          <div className="flex w-fit rounded-md border border-neutral-200 bg-white p-1">
            {[
              ['activos', 'Activos'],
              ['inactivos', 'Inactivos'],
            ].map(([value, label]) => (
              <button key={value} type="button" onClick={() => { setEstadoFiltro(value); setPage(1) }} className={`h-8 px-3 text-xs font-medium ${estadoFiltro === value ? 'rounded bg-neutral-950 text-white' : 'text-neutral-600'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <button onClick={crearNuevo} className="btn-secondary">
          <Plus size={16} />
          Nuevo usuario
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-neutral-50 text-xs text-neutral-500">
            <tr>
              <th className="px-4 py-3">Nombre</th>
              <th className="px-4 py-3">Correo</th>
              <th className="px-4 py-3">Rol</th>
              <th className="px-4 py-3">Estado</th>
              <th className="px-4 py-3 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {pageItems.map((usuario) => (
              <tr key={usuario.id} className="border-t border-neutral-100">
                <td className="px-4 py-3 font-medium">{usuario.nombre}</td>
                <td className="px-4 py-3 text-neutral-600">{usuario.email}</td>
                <td className="px-4 py-3">{formatStatus(usuario.rol)}</td>
                <td className="px-4 py-3">
                  <span className={`rounded-md px-2 py-1 text-xs font-medium ${usuario.activo ? 'bg-emerald-50 text-emerald-700' : 'bg-neutral-100 text-neutral-600'}`}>{usuario.activo ? 'ACTIVO' : 'INACTIVO'}</span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-1">
                    <button onClick={() => editar(usuario)} title="Editar" className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 hover:bg-neutral-100"><Edit3 size={14} /></button>
                    {usuario.activo ? (
                      <button onClick={() => desactivar(usuario)} disabled={usuario.id === currentUser?.id} title="Desactivar" className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 hover:bg-amber-50 hover:text-amber-700 disabled:opacity-35"><UserX size={14} /></button>
                    ) : (
                      <button onClick={() => reactivar(usuario)} title="Reactivar" className="grid h-8 w-8 place-items-center rounded-md text-neutral-500 hover:bg-emerald-50 hover:text-emerald-700"><Check size={14} /></button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && visible.length === 0 && <Empty text="Sin usuarios en este filtro." />}
        {loading && <Empty text="Cargando usuarios..." />}
      </div>
      <div className="px-4 py-3">
        <Pagination page={page} total={visible.length} pageSize={pageSize} onChange={setPage} />
      </div>

      {open && (
        <div className="fixed inset-0 z-50 grid min-h-[100svh] place-items-center bg-neutral-950/40 p-4">
          <form onSubmit={submit} className="w-full max-w-lg rounded-md border border-neutral-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-neutral-100 px-5 py-4">
              <SectionTitle title={editingId ? 'Editar usuario' : 'Nuevo usuario'} subtitle="Acceso y permisos del panel" />
              <button type="button" onClick={cerrarModal} className="grid h-9 w-9 place-items-center rounded-md text-neutral-500 hover:bg-neutral-100"><X size={18} /></button>
            </div>
            <div className="grid gap-4 p-5">
              <Field label="Nombre">
                <input required value={form.nombre} onChange={(event) => setForm({ ...form, nombre: event.target.value })} className="input" placeholder="Nombre" />
              </Field>
              <Field label="Correo">
                <input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} className="input" placeholder="correo@empresa.com" />
              </Field>
              <Field label="Rol">
                <select value={form.rol} onChange={(event) => setForm({ ...form, rol: event.target.value })} className="input">
                  <option value="OPERACIONES">Operaciones</option>
                  <option value="ADMIN">Admin</option>
                  <option value="COMBUSTIBLE_TALLER">Combustible y Taller</option>
                </select>
              </Field>
              <Field label={editingId ? 'Nueva clave (opcional)' : 'Clave'}>
                <div className="relative">
                  <input required={!editingId} type={showPassword ? 'text' : 'password'} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} className="input pr-11" placeholder="Minimo 12 caracteres" autoComplete="new-password" />
                  <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-neutral-500 hover:bg-neutral-100">
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </Field>
              {error && <p className="text-sm text-red-600">{error}</p>}
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-neutral-100 px-5 py-4 sm:flex-row sm:justify-end">
              <button type="button" onClick={cerrarModal} className="btn-secondary justify-center">Cancelar</button>
              <button className="btn-primary justify-center"><Check size={16} />Guardar</button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}

function Login({ onLogin }) {
  const [email, setEmail] = useState('admin@sanroman.com')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (event) => {
    event.preventDefault()
    setLoading(true)
    setError('')
    try {
      const res = await api.post('/auth/login', { email, password })
      const usuario = res.data?.data?.usuario
      if (!usuario) throw new Error('Usuario no recibido')
      await notifySuccess('Bienvenido', 'Sesion iniciada correctamente.')
      onLogin(usuario)
    } catch {
      setError('Credenciales invalidas.')
      await notifyError('Correo o clave incorrectos.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-stone-50 px-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-md border border-neutral-200 bg-white p-6 shadow-sm sm:p-7">
        <div className="mb-6 flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-md bg-neutral-950 text-white">
            <img src={logo} alt="Transporte San Román" className="h-11 w-16 rounded-md object-cover" />
          </div>
          <div>
            <h1 className="text-base font-semibold">San Román</h1>
            <p className="text-xs text-neutral-500">Panel operativo</p>
          </div>
        </div>
        <div className="space-y-3">
          <Field label="Correo o cedula">
            <input value={email} onChange={(event) => setEmail(event.target.value)} className="input" autoComplete="username" />
          </Field>
          <Field label="Clave">
            <div className="relative">
              <input value={password} onChange={(event) => setPassword(event.target.value)} className="input pr-11" type={showPassword ? 'text' : 'password'} autoComplete="current-password" />
              <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-neutral-500 hover:bg-neutral-100">
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </Field>
          {error && <p className="text-[13px] text-red-600">{error}</p>}
          <button disabled={loading} className="btn-primary w-full">
            <LockIcon />
            {loading ? 'Entrando' : 'Entrar'}
          </button>
        </div>
      </form>
    </div>
  )
}

function ChoferApp({ onLogout }) {
  const [data, setData] = useState({ chofer: null, viajes: [] })
  const [combustible, setCombustible] = useState({ controlesAbiertos: [], unidadesDisponibles: [] })
  const [historicoCombustible, setHistoricoCombustible] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState('')
  const [novedadAbierta, setNovedadAbierta] = useState(null)
  const [novedadTexto, setNovedadTexto] = useState('')
  const [reporteAbierto, setReporteAbierto] = useState(null)
  const [reporteTexto, setReporteTexto] = useState('')
  const [disponibleAbierto, setDisponibleAbierto] = useState(null)
  const [fotosGastos, setFotosGastos] = useState({})
  const [filtroViajes, setFiltroViajes] = useState('EN_CURSO')
  const [cargadoAt, setCargadoAt] = useState(0)

  const cargar = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [viajeResponse, combustibleResponse, historicoResponse] = await Promise.allSettled([
        api.get('/mi/viaje'),
        api.get('/mi/combustible'),
        api.get('/mi/combustible/historico', { params: { pageSize: 10 } }),
      ])
      if (viajeResponse.status === 'fulfilled') {
        setData(viajeResponse.value.data?.data || { chofer: null, viajes: [] })
        setCargadoAt(Date.now())
      } else {
        setError(viajeResponse.reason?.response?.data?.mensaje || 'No se pudo cargar tu viaje.')
      }
      if (combustibleResponse.status === 'fulfilled') {
        setCombustible(combustibleResponse.value.data?.data || { controlesAbiertos: [], unidadesDisponibles: [] })
      }
      if (historicoResponse.status === 'fulfilled') {
        setHistoricoCombustible(historicoResponse.value.data?.data?.items || [])
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { cargar() }, [cargar])

  const enviarReporte = async (viajeId, payload) => {
    const clave = viajeId + payload.tipoReporte
    setEnviando(clave)
    try {
      await api.post('/mi/reportes', { viajeId, ...payload })
      await notifySuccess('Reporte enviado', 'Operaciones ya puede verlo en el panel.')
      setNovedadAbierta(null)
      setNovedadTexto('')
      setReporteAbierto(null)
      setReporteTexto('')
      setDisponibleAbierto(null)
      await cargar()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo enviar el reporte.')
    } finally {
      setEnviando('')
    }
  }

  // Al volver disponible, exige la foto de la relacion de gastos (si todavia
  // no se subio para este viaje): se comprime en el telefono antes de
  // enviarla, el chofer no tiene que hacer nada por su cuenta.
  const marcarDisponible = async (viaje, ubicacion) => {
    const clave = viaje.id + 'LIBRE'
    const yaSubida = Boolean(viaje.relacionGastosSubidaAt)
    const archivo = fotosGastos[viaje.id]
    if (!yaSubida && !archivo) {
      await notifyError('Adjunta la foto de la relacion de gastos antes de marcarte disponible.')
      return
    }
    setEnviando(clave)
    try {
      if (!yaSubida) {
        const comprimida = await comprimirImagen(archivo)
        const formData = new FormData()
        formData.append('imagen', comprimida, 'relacion-gastos.jpg')
        await api.post(`/mi/viaje/${viaje.id}/relacion-gastos`, formData)
      }
      await api.post('/mi/reportes', { viajeId: viaje.id, tipoReporte: 'LIBRE', ubicacion })
      await notifySuccess('Reporte enviado', 'Operaciones ya puede verlo en el panel.')
      setDisponibleAbierto(null)
      setFotosGastos((prev) => { const siguiente = { ...prev }; delete siguiente[viaje.id]; return siguiente })
      await cargar()
    } catch (err) {
      const mensaje = err.response?.status === 413
        ? 'La foto supera el limite permitido. Intenta tomarla nuevamente con menor resolucion.'
        : err.response?.data?.mensaje || err.message || 'No se pudo enviar el reporte.'
      await notifyError(mensaje)
    } finally {
      setEnviando('')
    }
  }

  // "Regresamos / Disponible" (LIBRE) cierra todos los viajes del chofer a la
  // vez, pero el reporte queda en uno solo: se toma el mas reciente de todos.
  const ultimoLibreAt = Math.max(0, ...data.viajes.flatMap((viaje) => (viaje.reportes || [])
    .filter((reporte) => reporte.tipoReporte === 'LIBRE')
    .map((reporte) => new Date(reporte.createdAt).getTime())))
  const viajesPorGrupo = { EN_CURSO: [], POR_LIQUIDAR: [] }
  data.viajes.forEach((viaje) => {
    viajesPorGrupo[grupoViajeChofer(viaje, { controlesAbiertos: combustible.controlesAbiertos, ultimoLibreAt, ahora: cargadoAt })].push(viaje)
  })
  const viajesVisibles = viajesPorGrupo[filtroViajes]

  if (loading && !data.chofer) {
    return (
      <div className="grid min-h-screen place-items-center bg-stone-50">
        <RefreshCw className="animate-spin text-neutral-500" size={24} />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-stone-50 text-neutral-950">
      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-white px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{data.chofer?.nombre || 'Chofer'}</p>
            <p className="truncate text-xs text-neutral-500">{data.chofer?.ubicacionActual || 'Sin ubicacion'}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={cargar} className="grid h-10 w-10 place-items-center rounded-md border border-neutral-200 text-neutral-600">
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
            <button type="button" onClick={onLogout} className="grid h-10 w-10 place-items-center rounded-md border border-neutral-200 text-red-600">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-lg space-y-4 px-4 py-4">
        {error && <Banner tone="danger" icon={AlertTriangle} text={error} />}

        {historicoCombustible.length > 0 && (
          <section className="rounded-md border border-neutral-200 bg-white p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-neutral-600"><Fuel size={14} /> Tu rendimiento de combustible</p>
            <div className="mt-2 divide-y divide-neutral-100">
              {historicoCombustible.map((control) => (
                <div key={control.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{control.camion?.placa}</p>
                    <p className="truncate text-xs text-neutral-500">
                      {formatDate(control.cerradoAt)} · {control.rendimientoKmLitro != null ? `${control.rendimientoKmLitro.toFixed(2)} km/L` : 'Sin rendimiento'}
                    </p>
                  </div>
                  {control.clasificacion && (
                    <span className={`shrink-0 rounded-md px-2 py-1 text-xs font-medium ${CLASIFICACION_STYLES[control.clasificacion] || ''}`}>{formatStatus(control.clasificacion)}</span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {data.viajes.length > 0 && (
          <div className="grid grid-cols-2 gap-1 rounded-md border border-neutral-200 bg-white p-1">
            {[
              ['EN_CURSO', 'En curso'],
              ['POR_LIQUIDAR', 'Por liquidar'],
            ].map(([valor, etiqueta]) => (
              <button
                key={valor}
                type="button"
                onClick={() => setFiltroViajes(valor)}
                className={`flex h-10 items-center justify-center gap-2 rounded text-sm font-medium ${filtroViajes === valor ? 'bg-neutral-950 text-white' : 'text-neutral-600'}`}
              >
                {etiqueta}
                <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${filtroViajes === valor ? 'bg-white/20 text-white' : 'bg-neutral-100 text-neutral-600'}`}>
                  {viajesPorGrupo[valor].length}
                </span>
              </button>
            ))}
          </div>
        )}

        {!loading && data.viajes.length === 0 && (
          <div className="rounded-md border border-neutral-200 bg-white p-6 text-center text-sm text-neutral-500">
            No tienes un viaje asignado por ahora.
          </div>
        )}

        {!loading && data.viajes.length > 0 && viajesVisibles.length === 0 && (
          <div className="rounded-md border border-neutral-200 bg-white p-6 text-center text-sm text-neutral-500">
            {filtroViajes === 'EN_CURSO' ? 'No tienes viajes en curso por ahora.' : 'No tienes viajes pendientes por liquidar.'}
          </div>
        )}

        {viajesVisibles.map((viaje) => {
          const paradaActual = viaje.paradas.find((parada) => parada.estado !== 'COMPLETADA')
          const todasCompletas = viaje.paradas.length > 0 && viaje.paradas.every((parada) => parada.estado === 'COMPLETADA')
          const yaDisponible = viaje.reportes?.[0]?.tipoReporte === 'LIBRE'
          const unidades = (viaje.unidades || []).map((unidad) => unidad.camion?.placa).filter(Boolean).join(' + ') || viaje.camion?.placa || 'Sin unidad'
          const bloqueado = Boolean(enviando)

          return (
            <section key={viaje.id} className="space-y-3 rounded-md border border-neutral-200 bg-white p-4">
              <div>
                <p className="text-xs font-medium uppercase text-neutral-400">{viaje.codigo}</p>
                <p className="text-sm font-semibold">{viaje.empresa?.nombre || 'Sin empresa'}</p>
                <p className="text-xs text-neutral-500">Unidad: {unidades}</p>
              </div>

              <div className="space-y-1.5">
                {viaje.paradas.map((parada) => (
                  <div key={parada.id} className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${paradaStyles[parada.estado] || paradaStyles.PENDIENTE}`}>
                    <StatusDot estado={parada.estado === 'COMPLETADA' ? 'COMPLETADO' : parada.estado === 'EN_CURSO' ? 'EN_CURSO' : ''} />
                    <span className="min-w-0 flex-1 truncate">
                      {parada.oculta
                        ? 'Siguiente etapa - se revela al completar la actual'
                        : `${formatStatus(parada.tipo)} - ${parada.lugar}, ${parada.ciudad}`}
                      {parada.llegadaAt && !parada.oculta && (
                        <span className="ml-1 font-normal text-neutral-500">(llego {formatDate(parada.llegadaAt)})</span>
                      )}
                    </span>
                  </div>
                ))}
              </div>

              {yaDisponible ? (
                <p className="rounded-md bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
                  Marcaste disponible para este viaje. Gracias.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {todasCompletas && (
                    <p className="w-full rounded-md bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
                      Carga y descarga completas. Si ya volviste a la sede o quedaste disponible en otro lugar, confirmalo abajo.
                    </p>
                  )}
                  {paradaActual && !paradaActual.oculta && !paradaActual.llegadaAt && (
                    <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'LLEGADA', paradaId: paradaActual.id, ubicacion: `${paradaActual.lugar}, ${paradaActual.ciudad}` })} className="btn-primary">Llegue al sitio</button>
                  )}
                  {paradaActual?.tipo === 'CARGA' && (
                    <>
                      <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'CARGANDO', paradaId: paradaActual.id, estadoParada: 'EN_CURSO', ubicacion: `${paradaActual.lugar}, ${paradaActual.ciudad}` })} className="btn-secondary">Cargando</button>
                      <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'CARGANDO', paradaId: paradaActual.id, estadoParada: 'COMPLETADA', ubicacion: `${paradaActual.lugar}, ${paradaActual.ciudad}` })} className="btn-primary">Carga lista</button>
                    </>
                  )}
                  {paradaActual?.tipo === 'DESCARGA' && (
                    <>
                      <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'DESCARGADO', paradaId: paradaActual.id, estadoParada: 'EN_CURSO', ubicacion: `${paradaActual.lugar}, ${paradaActual.ciudad}` })} className="btn-secondary">Descargando</button>
                      <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'DESCARGADO', paradaId: paradaActual.id, estadoParada: 'COMPLETADA', ubicacion: `${paradaActual.lugar}, ${paradaActual.ciudad}` })} className="btn-primary">Descarga lista</button>
                    </>
                  )}
                  <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'ESPERANDO_INSTRUCCIONES' })} className="btn-secondary">Esperando instrucciones</button>
                  <button type="button" disabled={bloqueado} onClick={() => setReporteAbierto(reporteAbierto === viaje.id ? null : viaje.id)} className="btn-secondary">
                    <Send size={16} />
                    Escribir reporte
                  </button>
                  <button type="button" disabled={bloqueado} onClick={() => setNovedadAbierta(novedadAbierta === viaje.id ? null : viaje.id)} className="btn-secondary">
                    <AlertTriangle size={16} />
                    Novedad
                  </button>
                  <button type="button" disabled={bloqueado} onClick={() => setDisponibleAbierto(disponibleAbierto === viaje.id ? null : viaje.id)} className="btn-secondary">
                    Regresamos / Disponible
                  </button>
                </div>
              )}

              {reporteAbierto === viaje.id && (
                <div className="space-y-2 rounded-md border border-neutral-200 bg-stone-50 p-3">
                  <textarea
                    value={reporteTexto}
                    onChange={(event) => setReporteTexto(event.target.value)}
                    placeholder="Escribe lo que quieras reportar (ubicacion, estado del viaje, lo que sea)"
                    className="input min-h-20"
                  />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setReporteAbierto(null)} className="btn-secondary">Cancelar</button>
                    <button
                      type="button"
                      disabled={!reporteTexto.trim() || bloqueado}
                      onClick={() => enviarReporte(viaje.id, { tipoReporte: 'OTRO', mensaje: reporteTexto })}
                      className="btn-primary"
                    >
                      Enviar reporte
                    </button>
                  </div>
                </div>
              )}

              {novedadAbierta === viaje.id && (
                <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3">
                  <textarea
                    value={novedadTexto}
                    onChange={(event) => setNovedadTexto(event.target.value)}
                    placeholder="Describe la novedad"
                    className="input min-h-20"
                  />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setNovedadAbierta(null)} className="btn-secondary">Cancelar</button>
                    <button
                      type="button"
                      disabled={!novedadTexto.trim() || bloqueado}
                      onClick={() => enviarReporte(viaje.id, { tipoReporte: 'NOVEDAD', mensaje: novedadTexto })}
                      className="btn-primary"
                    >
                      Enviar novedad
                    </button>
                  </div>
                </div>
              )}

              {disponibleAbierto === viaje.id && (
                <div className="space-y-3 rounded-md border border-neutral-200 bg-stone-50 p-3">
                  <div>
                    <p className="text-xs font-medium text-neutral-600">Foto de la relacion de gastos</p>
                    {viaje.relacionGastosSubidaAt ? (
                      <p className="mt-1 text-xs text-emerald-600">Ya subiste la foto de este viaje.</p>
                    ) : (
                      <>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={(event) => setFotosGastos((prev) => ({ ...prev, [viaje.id]: event.target.files?.[0] || null }))}
                          className="mt-1 block w-full text-xs"
                        />
                        {fotosGastos[viaje.id] && <p className="mt-1 text-xs text-neutral-500">Foto lista, se sube al confirmar.</p>}
                      </>
                    )}
                  </div>
                  <div>
                    <p className="text-xs font-medium text-neutral-600">Donde quedaron disponibles</p>
                    <div className="mt-1 grid gap-2 sm:grid-cols-3">
                      {UBICACIONES_DISPONIBLE.map((ubicacion) => (
                        <button
                          key={ubicacion}
                          type="button"
                          disabled={bloqueado || (!viaje.relacionGastosSubidaAt && !fotosGastos[viaje.id])}
                          onClick={() => marcarDisponible(viaje, ubicacion)}
                          className="btn-primary justify-center"
                        >
                          {ubicacion}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button type="button" onClick={() => setDisponibleAbierto(null)} className="btn-secondary">Cancelar</button>
                  </div>
                </div>
              )}

              <ChoferCombustibleSection
                viaje={viaje}
                unidadesDisponibles={combustible.unidadesDisponibles.filter((unidad) => unidad.viajeId === viaje.id)}
                controlesAbiertos={combustible.controlesAbiertos.filter((control) => control.viaje?.id === viaje.id || combustible.unidadesDisponibles.some((u) => u.viajeId === viaje.id && u.id === control.camion?.id))}
                onDone={cargar}
              />

              {viaje.reportes?.length > 0 && (
                <details className="text-xs text-neutral-500">
                  <summary className="cursor-pointer select-none font-medium text-neutral-600">Tus ultimos reportes</summary>
                  <ul className="mt-2 space-y-1">
                    {viaje.reportes.map((reporte) => (
                      <li key={reporte.id} className="flex items-center justify-between gap-2 border-b border-neutral-100 py-1 last:border-b-0">
                        <span className="truncate">{labelReporte(reporte.tipoReporte)}{reporte.ubicacion ? ` - ${reporte.ubicacion}` : ''}</span>
                        <span className="shrink-0 text-neutral-400">{formatDate(reporte.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )
        })}
      </main>
    </div>
  )
}

// Un viaje terminado (todas las paradas completas) sigue "En curso" mientras
// el chofer tenga algo pendiente en el: marcar "Regresamos / Disponible" con
// la foto de relacion de gastos, o cerrar un control de combustible abierto.
// Para no arrastrar viajes viejos sin esa marca (anteriores a la foto, o cuyo
// reporte LIBRE ya se depuro), esa espera dura como maximo 3 dias desde que
// se completo la ultima parada; despues pasa a "Por liquidar", donde las
// mismas acciones siguen disponibles.
const DIAS_ESPERA_CIERRE_CHOFER = 3

function grupoViajeChofer(viaje, { controlesAbiertos = [], ultimoLibreAt = 0, ahora = 0 } = {}) {
  const paradas = viaje.paradas || []
  const todasCompletas = paradas.length > 0 && paradas.every((parada) => parada.estado === 'COMPLETADA')
  if (!todasCompletas) return 'EN_CURSO'

  const unidadIds = new Set([viaje.camion?.id, ...(viaje.unidades || []).map((unidad) => unidad.camion?.id)].filter(Boolean))
  const tieneControlAbierto = controlesAbiertos.some((control) => (
    control.viaje ? control.viaje.id === viaje.id : unidadIds.has(control.camion?.id)
  ))
  if (tieneControlAbierto) return 'EN_CURSO'

  const terminadoAt = Math.max(0, ...paradas.map((parada) => new Date(parada.completadaAt || 0).getTime()))
  // LIBRE completa las paradas un instante despues de guardar el reporte: margen de un minuto.
  const marcoDisponible = Boolean(viaje.relacionGastosSubidaAt) || (ultimoLibreAt > 0 && terminadoAt <= ultimoLibreAt + 60 * 1000)
  if (marcoDisponible) return 'POR_LIQUIDAR'

  const reciente = terminadoAt > 0 && ahora - terminadoAt < DIAS_ESPERA_CIERRE_CHOFER * 24 * 60 * 60 * 1000
  return reciente ? 'EN_CURSO' : 'POR_LIQUIDAR'
}

function ChoferCombustibleSection({ unidadesDisponibles, controlesAbiertos, onDone }) {
  const [unidadAbierta, setUnidadAbierta] = useState(null)
  const [odometroInicial, setOdometroInicial] = useState('')
  const [lecturas, setLecturas] = useState({})
  const [saving, setSaving] = useState(false)
  const [eventoAbierto, setEventoAbierto] = useState(null)
  const [tipoEvento, setTipoEvento] = useState('RECARGA_ESTACION')
  const [litrosEvento, setLitrosEvento] = useState('')
  const [cierreAbierto, setCierreAbierto] = useState(null)
  const [odometroFinal, setOdometroFinal] = useState('')
  const [lecturasFinales, setLecturasFinales] = useState({})

  if (unidadesDisponibles.length === 0) return null

  const abrir = async (unidad, event) => {
    event.preventDefault()
    setSaving(true)
    try {
      const { data } = await api.post('/mi/combustible/controles', {
        camionId: unidad.id,
        odometroInicial: Number(odometroInicial),
        lecturas: unidad.tanques.filter((tanque) => tanque.requiereVarilla !== false).map((tanque) => ({ numero: tanque.numero, alturaCm: Number(lecturas[tanque.numero] || 0) })),
      })
      setUnidadAbierta(null)
      setOdometroInicial('')
      setLecturas({})
      const advertencia = data?.data?.advertenciaNivel
      if (advertencia) {
        await notifyWarning('Nivel de combustible inesperado', advertencia.mensaje)
      } else {
        await notifySuccess('Control de combustible abierto')
      }
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo abrir el control de combustible.')
    } finally {
      setSaving(false)
    }
  }

  const registrarEvento = async (control, event) => {
    event.preventDefault()
    setSaving(true)
    try {
      await api.post(`/mi/combustible/controles/${control.id}/eventos`, { tipo: tipoEvento, litros: Number(litrosEvento) })
      setEventoAbierto(null)
      setLitrosEvento('')
      await notifySuccess('Evento de combustible registrado')
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo registrar el evento.')
    } finally {
      setSaving(false)
    }
  }

  const cerrar = async (control, event) => {
    event.preventDefault()
    setSaving(true)
    try {
      const unidad = unidadesDisponibles.find((u) => u.id === control.camion?.id)
      await api.post(`/mi/combustible/controles/${control.id}/cerrar`, {
        odometroFinal: Number(odometroFinal),
        lecturas: (unidad?.tanques || []).filter((tanque) => tanque.requiereVarilla !== false).map((tanque) => ({ numero: tanque.numero, alturaCm: Number(lecturasFinales[tanque.numero] || 0) })),
      })
      setCierreAbierto(null)
      setOdometroFinal('')
      setLecturasFinales({})
      await notifySuccess('Control de combustible cerrado')
      onDone()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo cerrar el control de combustible.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-neutral-200 bg-white p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-neutral-600"><Fuel size={14} /> Combustible</p>

      {unidadesDisponibles.map((unidad) => {
        const control = controlesAbiertos.find((c) => c.camion?.id === unidad.id)

        if (!control) {
          return (
            <div key={unidad.id} className="space-y-2">
              {unidadAbierta !== unidad.id ? (
                <button type="button" onClick={() => setUnidadAbierta(unidad.id)} className="btn-secondary w-full justify-center">
                  Registrar combustible - {unidad.placa}
                </button>
              ) : (
                <form onSubmit={(event) => abrir(unidad, event)} className="space-y-2 rounded-md border border-neutral-200 bg-stone-50 p-3">
                  <p className="text-xs font-medium text-neutral-600">Lectura inicial - {unidad.placa}</p>
                  <input required type="number" min="0" placeholder="Odometro (km)" value={odometroInicial} onChange={(event) => setOdometroInicial(event.target.value)} className="input" />
                  {unidad.tanques.map((tanque) => tanque.requiereVarilla === false ? (
                    <p key={tanque.numero} className="text-xs text-neutral-500">Tanque {tanque.numero}: sin varilla, se asume lleno ({tanque.capacidadLitros} L).</p>
                  ) : (
                    <input
                      key={tanque.numero}
                      required
                      type="number"
                      min="0"
                      step="0.1"
                      placeholder={`Tanque ${tanque.numero} - varilla (cm)`}
                      value={lecturas[tanque.numero] || ''}
                      onChange={(event) => setLecturas((prev) => ({ ...prev, [tanque.numero]: event.target.value }))}
                      className="input"
                    />
                  ))}
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setUnidadAbierta(null)} className="btn-secondary">Cancelar</button>
                    <button disabled={saving} className="btn-primary">{saving ? 'Guardando' : 'Abrir'}</button>
                  </div>
                </form>
              )}
            </div>
          )
        }

        return (
          <div key={unidad.id} className="space-y-2 rounded-md border border-neutral-200 bg-stone-50 p-3">
            <p className="text-xs font-medium text-neutral-600">{unidad.placa} - control abierto ({control.eventos?.length || 0} eventos)</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setEventoAbierto(eventoAbierto === control.id ? null : control.id)} className="btn-secondary">Registrar recarga</button>
              <button type="button" onClick={() => setCierreAbierto(cierreAbierto === control.id ? null : control.id)} className="btn-secondary">Cerrar control</button>
            </div>

            {eventoAbierto === control.id && (
              <form onSubmit={(event) => registrarEvento(control, event)} className="space-y-2 rounded-md border border-neutral-200 bg-white p-3">
                <select value={tipoEvento} onChange={(event) => setTipoEvento(event.target.value)} className="input">
                  <option value="RECARGA_ESTACION">Recarga en estacion</option>
                  <option value="RECARGA_TRANSPORTE">Recarga en el transporte</option>
                </select>
                <input required type="number" min="0" step="0.1" placeholder="Litros" value={litrosEvento} onChange={(event) => setLitrosEvento(event.target.value)} className="input" />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEventoAbierto(null)} className="btn-secondary">Cancelar</button>
                  <button disabled={saving} className="btn-primary">{saving ? 'Guardando' : 'Registrar'}</button>
                </div>
              </form>
            )}

            {cierreAbierto === control.id && (
              <form onSubmit={(event) => cerrar(control, event)} className="space-y-2 rounded-md border border-neutral-200 bg-white p-3">
                <p className="text-xs font-medium text-neutral-600">Lectura final</p>
                <input required type="number" min="0" placeholder="Odometro final (km)" value={odometroFinal} onChange={(event) => setOdometroFinal(event.target.value)} className="input" />
                {unidad.tanques.map((tanque) => tanque.requiereVarilla === false ? (
                  <p key={tanque.numero} className="text-xs text-neutral-500">Tanque {tanque.numero}: sin varilla, se asume lleno ({tanque.capacidadLitros} L).</p>
                ) : (
                  <input
                    key={tanque.numero}
                    required
                    type="number"
                    min="0"
                    step="0.1"
                    placeholder={`Tanque ${tanque.numero} - varilla (cm)`}
                    value={lecturasFinales[tanque.numero] || ''}
                    onChange={(event) => setLecturasFinales((prev) => ({ ...prev, [tanque.numero]: event.target.value }))}
                    className="input"
                  />
                ))}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setCierreAbierto(null)} className="btn-secondary">Cancelar</button>
                  <button disabled={saving} className="btn-primary">{saving ? 'Guardando' : 'Cerrar control'}</button>
                </div>
              </form>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Metric({ title, value, icon: Icon, tone = 'neutral', onClick, active = false }) {
  const tones = {
    neutral: 'bg-neutral-950 text-white',
    amber: 'bg-amber-100 text-amber-800',
    blue: 'bg-blue-100 text-blue-800',
    emerald: 'bg-emerald-100 text-emerald-800',
  }
  const Comp = onClick ? 'button' : 'div'

  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`w-full rounded-md border bg-white p-4 text-left transition ${active ? 'border-neutral-950 ring-1 ring-neutral-950' : 'border-neutral-200'} ${onClick ? 'cursor-pointer hover:border-neutral-400' : ''}`}
    >
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-neutral-500">{title}</p>
        <div className={`grid h-8 w-8 place-items-center rounded-md ${tones[tone]}`}>
          <Icon size={16} />
        </div>
      </div>
      <p className="mt-4 text-3xl font-semibold tabular-nums">{value}</p>
    </Comp>
  )
}

function ReportRow({ reporte, compact = false }) {
  const titulo = formatReportTitle(reporte)
  const chofer = reporte.chofer?.nombre || reporte.viaje?.chofer?.nombre || ''
  const viaje = reporte.viaje?.codigo || ''
  const contexto = [chofer, viaje].filter(Boolean).join('  -  ')

  return (
    <div className="border-b border-neutral-100 px-4 py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{titulo}</p>
          {contexto && <p className="mt-1 truncate text-xs text-neutral-500">{contexto}</p>}
          {reporte.ubicacion && <p className="mt-1 truncate text-xs text-neutral-400">{reporte.ubicacion}</p>}
          {!compact && !reporte.ubicacion && <p className="mt-1 text-xs text-neutral-500">Sin ubicacion</p>}
        </div>
        <span className={`shrink-0 rounded-md px-2 py-1 text-xs font-medium ${reporteStyles[reporte.tipoReporte] || reporteStyles.OTRO}`}>
          {labelReporte(reporte.tipoReporte)}
        </span>
      </div>
      <p className="mt-2 flex items-center gap-2 text-xs text-neutral-400">
        {formatDate(reporte.createdAt)}
        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium text-neutral-500">
          {reporte.origen === 'APP' ? 'App' : 'WhatsApp'}
        </span>
      </p>
    </div>
  )
}

function SearchableSelect({
  value,
  options,
  onChange,
  placeholder,
  disabled = false,
  required = false,
  allowClear = false,
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const selected = options.find((option) => option.value === value)
  const filtered = options.filter((option) => {
    const query = normalize(search)
    return !query || normalize(`${option.label} ${option.keywords || ''}`).includes(query)
  })

  const select = (nextValue) => {
    onChange(nextValue)
    setSearch('')
    setOpen(false)
  }

  return (
    <div className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" size={15} />
        <input
          required={required}
          disabled={disabled}
          value={open ? search : selected?.label || ''}
          onFocus={() => {
            setSearch('')
            setOpen(true)
          }}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setSearch(event.target.value)
            setOpen(true)
          }}
          onBlur={() => setOpen(false)}
          className="input pl-9 pr-9"
          placeholder={placeholder}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
        />
        {allowClear && value ? (
          <button
            type="button"
            title="Limpiar seleccion"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => select('')}
            className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          >
            <X size={14} />
          </button>
        ) : (
          <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400" size={15} />
        )}
      </div>
      {open && !disabled && (
        <div className="absolute z-40 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-neutral-200 bg-white py-1 shadow-lg">
          {filtered.map((option) => (
            <button
              key={option.value || '__all__'}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => select(option.value)}
              className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-neutral-50 ${option.value === value ? 'bg-neutral-100 font-medium' : ''}`}
            >
              <span className="truncate">{option.label}</span>
              {option.value === value && <Check size={14} className="shrink-0" />}
            </button>
          ))}
          {filtered.length === 0 && <p className="px-3 py-3 text-sm text-neutral-500">Sin resultados</p>}
        </div>
      )}
    </div>
  )
}

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-neutral-500">{label}</span>
      {children}
    </label>
  )
}

function InfoBlock({ label, value }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-neutral-500">{label}</p>
      <p className="mt-1 break-words text-sm font-medium text-neutral-900">{value}</p>
    </div>
  )
}

function Fact({ icon: Icon, label, value }) {
  return (
    <div className="rounded-md border border-neutral-200 bg-white p-3">
      <div className="mb-2 flex items-center gap-2 text-xs text-neutral-500">
        <Icon size={15} />
        {label}
      </div>
      <div className="min-w-0 text-sm font-medium text-neutral-950">{value}</div>
    </div>
  )
}

function LocationValue({ data }) {
  const gps = data?.gps || ''
  const reporte = data?.reporte || ''
  const fallback = data?.fallback || 'Sin ubicacion'

  return (
    <div className="space-y-1">
      <p className="truncate">{gps || fallback}</p>
      {reporte && <p className="truncate text-xs font-medium text-neutral-500">{reporte}</p>}
    </div>
  )
}

function SectionTitle({ title, subtitle }) {
  return (
    <div>
      <h2 className="text-sm font-semibold text-neutral-950">{title}</h2>
      {subtitle && <p className="text-xs text-neutral-500">{subtitle}</p>}
    </div>
  )
}

function Banner({ icon: Icon, text, tone }) {
  const className = tone === 'danger'
    ? 'border-red-200 bg-red-50 text-red-700'
    : 'border-neutral-200 bg-white text-neutral-600'

  return (
    <div className={`mb-4 flex items-center gap-2 rounded-md border px-3 py-2 text-[13px] ${className}`}>
      <Icon size={16} />
      {text}
    </div>
  )
}

function Empty({ text }) {
  return <div className="px-4 py-8 text-center text-[13px] text-neutral-500">{text}</div>
}

function ParadaPill({ parada }) {
  return (
    <div className={`rounded-md border px-2 py-1 text-xs ${paradaStyles[parada.estado] || paradaStyles.PENDIENTE}`}>
      <span className="font-medium">{parada.tipo}</span>  -  {parada.ciudad}
    </div>
  )
}

function StatusDot({ estado }) {
  const color = estado === 'COMPLETADO' ? 'bg-emerald-500' : estado === 'EN_CURSO' ? 'bg-blue-500' : 'bg-neutral-400'
  return <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${color}`} />
}

function LockIcon() {
  return <ClipboardList size={16} />
}

function labelRetornableTipo(value) {
  const labels = { CARTON: 'Cartones', PALETA: 'Paletas', SEPARADOR: 'Separadores', OTRO: 'Otro' }
  return labels[value] || formatStatus(value)
}

function retornableStatusClass(value) {
  if (value === 'DEVUELTO') return 'bg-emerald-50 text-emerald-700'
  if (value === 'PARCIAL') return 'bg-amber-50 text-amber-700'
  if (value === 'AJUSTADO') return 'bg-neutral-100 text-neutral-700'
  return 'bg-blue-50 text-blue-700'
}

function daysSince(value) {
  if (!value) return 0
  const diff = Date.now() - new Date(value).getTime()
  return Math.max(0, Math.floor(diff / 86400000))
}

function tripUnits(viaje) {
  const unidades = (viaje.unidades || []).map((unidad) => unidad.camion).filter(Boolean)
  const fallback = viaje.camion ? [viaje.camion] : []
  const byId = new Map([...fallback, ...unidades].filter(Boolean).map((camion) => [camion.id, camion]))
  return [...byId.values()]
}
function hasPendingLogistics(viaje) {
  return (viaje.paradas || []).some((parada) => parada.estado !== 'COMPLETADA')
}

function isOperationallyActive(viaje) {
  return viaje.estadoLogistico === 'EN_CURSO' && hasPendingLogistics(viaje)
}

function isPendingSettlement(viaje) {
  return viaje.estadoFinanciero === 'PENDIENTE' && !hasPendingLogistics(viaje) && viaje.estadoLogistico !== 'CANCELADO'
}

function canCancelTrip(viaje) {
  if (!viaje || viaje.estadoLogistico === 'CANCELADO' || viaje.estadoFinanciero === 'LIQUIDADO') return false
  if ((viaje.reportes || []).length > 0 || (viaje.gastos || []).length > 0) return false
  return (viaje.paradas || []).length > 0 && viaje.paradas.every((parada) => parada.estado === 'PENDIENTE')
}

function buildOperationalStatusMaps(viajesActivos) {
  const choferes = new Map()
  const camiones = new Map()

  viajesActivos.forEach((viaje) => {
    const estado = getTripOperationalStatus(viaje)
    const currentChofer = choferes.get(viaje.choferId)
    if (!currentChofer || estado.timestamp >= currentChofer.timestamp) {
      choferes.set(viaje.choferId, estado)
    }

    tripUnitIds(viaje).forEach((camionId) => {
      const currentCamion = camiones.get(camionId)
      if (!currentCamion || estado.timestamp >= currentCamion.timestamp) {
        camiones.set(camionId, estado)
      }
    })
  })

  return { choferes, camiones }
}

function getTripOperationalStatus(viaje) {
  const reporte = viaje.reportes?.find((item) => item.tipoReporte !== 'NOVEDAD') || null
  const mensaje = normalize(reporte?.mensajeOriginal)
  const timestamp = new Date(reporte?.createdAt || viaje.updatedAt || viaje.createdAt || 0).getTime()

  if (reporte?.tipoReporte === 'CARGANDO') {
    return { estado: mensaje === '2' || mensaje.includes('lista la carga') ? 'CARGA LISTA' : 'CARGANDO', timestamp }
  }
  if (reporte?.tipoReporte === 'DESCARGADO') {
    return { estado: mensaje === '3' || mensaje.includes('descargando') ? 'DESCARGANDO' : 'DESCARGA LISTA', timestamp }
  }
  if (reporte?.tipoReporte === 'ESPERANDO_INSTRUCCIONES') return { estado: 'ESPERANDO', timestamp }
  if (reporte?.tipoReporte === 'EN_PERNOCTA') return { estado: 'PERNOCTA', timestamp }
  if (reporte?.tipoReporte === 'LIBRE') return { estado: 'DISPONIBLE', timestamp }
  if (reporte?.tipoReporte === 'EN_RUTA') return { estado: 'EN RUTA', timestamp }

  const paradaEnCurso = (viaje.paradas || []).find((parada) => parada.estado === 'EN_CURSO')
  if (paradaEnCurso?.tipo === 'CARGA') return { estado: 'CARGANDO', timestamp }
  if (paradaEnCurso?.tipo === 'DESCARGA') return { estado: 'DESCARGANDO', timestamp }

  return { estado: 'EN RUTA', timestamp }
}

function buildOperationalData({ viajes, choferes, camiones, retornables = [], query }) {
  const q = normalize(query)
  const filteredViajes = viajes.filter((viaje) => {
    if (!q) return true
    return [
      viaje.codigo,
      viaje.empresa?.nombre,
      viaje.numeroGuia,
      viaje.chofer?.nombre,
      viaje.camion?.placa,
      viaje.camion?.placaFurgon,
      viaje.camion?.placaChuto,
      ...(viaje.unidades || []).flatMap((unidad) => [unidad.camion?.placa, unidad.camion?.tipoVehiculo, unidad.camion?.marcaModelo]),
      viaje.camion?.ubicacionActual,
      formatGpsLocation(viaje.camion?.posicionGps),
      formatRoute(viaje),
      ...(viaje.reportes || []).flatMap((reporte) => [reporte.mensajeOriginal, formatReportTitle(reporte), reporte.chofer?.nombre]),
    ]
      .some((value) => normalize(value).includes(q))
  })

  const activos = filteredViajes.filter(isOperationallyActive)
  const pendientesLiquidacion = filteredViajes.filter(isPendingSettlement)
  const completados = filteredViajes.filter((viaje) => ['COMPLETADO', 'CANCELADO'].includes(viaje.estadoLogistico) || isPendingSettlement(viaje))
  const liquidados = filteredViajes.filter((viaje) => viaje.estadoFinanciero === 'LIQUIDADO')
  const esperando = activos.filter((viaje) => viaje.reportes?.some((reporte) => reporte.tipoReporte === 'ESPERANDO_INSTRUCCIONES'))
  const activosGlobales = viajes.filter(isOperationallyActive)
  const estadosOperativos = buildOperationalStatusMaps(activosGlobales)
  const estadosChoferes = estadosOperativos.choferes
  const estadosCamiones = estadosOperativos.camiones

  const choferesOcupados = new Set(activos.map((viaje) => viaje.choferId))
  const camionesOcupados = new Set(activos.flatMap((viaje) => tripUnitIds(viaje)))

  const choferesRecursos = choferes.map((chofer) => ({
    ...chofer,
    estadoCalculado: estadosChoferes.get(chofer.id)?.estado || chofer.estado,
  })).filter((chofer) =>
    !q || [chofer.nombre, chofer.cedula, chofer.telefono, chofer.estado, chofer.ubicacionActual]
      .some((value) => normalize(value).includes(q))
  )

  const camionesConEstado = camiones.map((camion) => ({
    ...camion,
    estadoCalculado: estadosCamiones.get(camion.id)?.estado || camion.estado,
    // La posicion GPS en vivo y el estado operativo reportado (TSR1/TSR2/Cagua,
    // "Cargando: <lugar>", etc.) son cosas distintas. `ubicacionReportada` conserva
    // el estado reportado sin tocar, para comparaciones exactas (ej. el resumen de
    // flota); `ubicacionActual` sigue priorizando el GPS en vivo para mostrar la
    // posicion fisica de la unidad (ej. las tarjetas de Recursos).
    ubicacionReportada: camion.ubicacionActual,
    ubicacionActual:
      formatGpsLocation(camion.posicionGps) ||
      activos.find((viaje) => tripUnitIds(viaje).includes(camion.id))?.chofer?.ubicacionActual ||
      camion.ubicacionActual,
  }))
  const camionesRecursos = camionesConEstado.filter((camion) =>
    !q || [
      camion.placa,
      camion.placaFurgon,
      camion.placaChuto,
      camion.gpsImei,
      camion.tipoVehiculo,
      camion.marcaModelo,
      camion.estado,
      camion.ubicacionActual,
    ].some((value) => normalize(value).includes(q))
  )
  const choferesOperativos = choferesRecursos.filter((chofer) => chofer.activo)
  const camionesOperativos = camionesRecursos.filter((camion) => camion.activo)
  // Sin filtrar por el buscador global: el modal de asignar unidades a un chofer
  // no debe vaciarse solo porque el buscador tenga texto de otra entidad (ej. un nombre de chofer).
  const camionesActivosTodos = camionesConEstado.filter((camion) => camion.activo)

  const retornablesFiltrados = retornables.filter((item) => !q || [
    item.empresa,
    item.tipo,
    item.estado,
    item.observacion,
    item.viajeOrigen?.codigo,
    ...(item.movimientos || []).flatMap((movimiento) => [movimiento.ubicacion, movimiento.origen, movimiento.destino, movimiento.observacion, movimiento.chofer?.nombre, movimiento.camion?.placa]),
  ].some((value) => normalize(value).includes(q)))

  return {
    activos,
    pendientesLiquidacion,
    completados,
    liquidados,
    esperando,
    choferesRecursos,
    camionesRecursos,
    choferesOperativos,
    camionesOperativos,
    camionesActivosTodos,
    choferesDisponibles: choferes.filter((chofer) => chofer.estado === 'DISPONIBLE' && !choferesOcupados.has(chofer.id)),
    camionesDisponibles: camiones.filter((camion) => camion.estado === 'DISPONIBLE' && !camionesOcupados.has(camion.id)),
    camionesTaller: camiones.filter((camion) => camion.estado === 'EN_TALLER'),
    retornables: retornablesFiltrados,
    reportes: filteredViajes
      .flatMap((viaje) => (viaje.reportes || []).map((reporte) => ({ ...reporte, viaje })))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
  }
}

function companyName(viaje) {
  return viaje?.empresa?.nombre || 'Sin empresa'
}

function matchesCompanyFilter(viaje, empresaId) {
  if (!empresaId) return true
  if (empresaId === 'sin_empresa') return !viaje.empresaId
  return viaje.empresaId === empresaId
}

function companyFilterOptions(empresas = []) {
  return [
    { value: '', label: 'Todas las empresas' },
    ...empresas.map((empresa) => ({
      value: empresa.id,
      label: empresa.activo ? empresa.nombre : `${empresa.nombre} (inactiva)`,
    })),
    { value: 'sin_empresa', label: 'Sin empresa (historicos)' },
  ]
}

function matchesUnitFilter(viaje, camionId) {
  if (!camionId) return true
  return tripUnitIds(viaje).includes(camionId)
}

function unitFilterOptions(camiones = []) {
  return [
    { value: '', label: 'Todas las unidades' },
    ...camiones.map((camion) => ({
      value: camion.id,
      label: camion.activo === false ? `${vehicleLabel(camion)} (inactiva)` : vehicleLabel(camion),
    })),
  ]
}

function getCurrentLocationDetails(viaje) {
  const ultimoReporte = viaje.reportes?.[0] || null
  const ultimaPosicion = latestTripGpsPosition(viaje)
  return {
    gps: formatGpsLocation(ultimaPosicion) || coordsFromText(viaje.camion?.ubicacionActual),
    reporte: ultimoReporte ? formatLastReportLocation(ultimoReporte) : '',
    fallback: viaje.chofer?.ubicacionActual || viaje.camion?.ubicacionActual || 'Sin ubicacion',
  }
}

function tripGpsPositions(viaje) {
  const fromUnits = (viaje.unidades || [])
    .map((unidad) => ({
      ...(unidad.camion?.posicionGps || {}),
      truckId: unidad.camion?.id || unidad.camionId,
      label: unidad.camion ? vehicleLabel(unidad.camion) : 'Unidad',
    }))
    .filter((position) => position.truckId && position.latitude !== undefined && position.latitude !== null && position.longitude !== undefined && position.longitude !== null)

  const fallback = viaje.camion?.posicionGps
    ? [{
        ...viaje.camion.posicionGps,
        truckId: viaje.camion.id || viaje.camionId,
        label: vehicleLabel(viaje.camion),
      }]
    : []

  const byTruck = new Map([...fallback, ...fromUnits].map((position) => [position.truckId, position]))
  return [...byTruck.values()]
}

function latestTripGpsPosition(viaje) {
  return tripGpsPositions(viaje)
    .sort((a, b) => new Date(b.updatedAt || b.updated_at || 0) - new Date(a.updatedAt || a.updated_at || 0))[0] || null
}

const quickReportLabels = {
  '1': 'Cargando',
  '2': 'Lista la carga',
  '3': 'Descargando',
  '4': 'Lista la descarga',
  '5': 'En pernocta',
  '6': 'Esperando instrucciones',
  '7': 'Novedad',
}

function formatReportTitle(reporte) {
  const mensaje = String(reporte.mensajeOriginal || '').trim()
  if (quickReportLabels[mensaje]) return quickReportLabels[mensaje]
  if (mensaje) return mensaje
  return labelReporte(reporte.tipoReporte) || 'Reporte'
}

function formatLastReportLocation(reporte) {
  const ubicacion = reporte.ubicacion || ''
  const texto = formatReportTitle(reporte)
  if (ubicacion) return `${labelReporte(reporte.tipoReporte)}  -  ${ubicacion}`
  return `${labelReporte(reporte.tipoReporte)}  -  ${texto || 'Sin detalle'}`
}

function tripLastReportSummary(viaje) {
  const ultimoReporte = viaje.reportes?.[0]
  if (ultimoReporte) return formatLastReportLocation(ultimoReporte)
  const ubicacionTexto = viaje.chofer?.ubicacionActual || viaje.camion?.ubicacionActual || ''
  if (ubicacionTexto && !coordsFromText(ubicacionTexto)) return `Ubicacion: ${ubicacionTexto}`
  return 'Sin reportes aun'
}

function coordsFromText(value = '') {
  const match = String(value).match(/-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?/)
  return match ? match[0] : ''
}

function formatGpsLocation(position) {
  if (position?.latitude === undefined || position?.latitude === null || position?.longitude === undefined || position?.longitude === null) return ''
  return `${Number(position.latitude).toFixed(6)}, ${Number(position.longitude).toFixed(6)}`
}

function getProgress(viaje) {
  const total = viaje.paradas?.length || 0
  const completadas = viaje.paradas?.filter((parada) => parada.estado === 'COMPLETADA').length || 0
  return { total, completadas, percent: total ? Math.round((completadas / total) * 100) : 0 }
}

function filterTripPickerOptions(viajes = [], query = '', selectedId = '') {
  const q = normalizeText(query)
  const cutoff = Date.now() - 15 * 24 * 60 * 60 * 1000
  return [...viajes]
    .filter((viaje) => {
      if (viaje.id === selectedId) return true
      const searchable = normalizeText([viaje.codigo, viaje.chofer?.nombre, formatRoute(viaje), formatStatus(viaje.estadoLogistico), formatDate(viaje.fechaInicio || viaje.createdAt)].filter(Boolean).join(' '))
      if (q) return searchable.includes(q)
      const dateValue = new Date(viaje.fechaInicio || viaje.fechaCierre || viaje.createdAt || 0).getTime()
      return isOperationallyActive(viaje) || viaje.estadoFinanciero === 'PENDIENTE' || dateValue >= cutoff
    })
    .sort((a, b) => {
      const priority = (viaje) => (isOperationallyActive(viaje) ? 0 : viaje.estadoFinanciero === 'PENDIENTE' ? 1 : 2)
      const diff = priority(a) - priority(b)
      if (diff !== 0) return diff
      return new Date(b.fechaInicio || b.fechaCierre || b.createdAt || 0) - new Date(a.fechaInicio || a.fechaCierre || a.createdAt || 0)
    })
    .slice(0, q ? 30 : 15)
}

function tripPickerLabel(viaje) {
  return [viaje.codigo, viaje.chofer?.nombre || 'Sin chofer', formatRoute(viaje)].join(' - ')
}

function normalizeText(value = '') {
  return String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

function formatRoute(viaje) {
  const paradas = viaje.paradas || []
  if (paradas.length === 0) return 'Sin ruta'
  const first = paradas[0]?.ciudad || paradas[0]?.lugar
  const last = paradas[paradas.length - 1]?.ciudad || paradas[paradas.length - 1]?.lugar
  return `${first} -> ${last}`
}

function vehicleLabel(camion) {
  return `${formatStatus(camion.tipoVehiculo || 'NPR')} ${camion.placa || ''}`.trim()
}

function tripUnitIds(viaje) {
  const ids = (viaje.unidades || []).map((unidad) => unidad.camion?.id || unidad.camionId).filter(Boolean)
  return ids.length > 0 ? ids : [viaje.camionId].filter(Boolean)
}


function formatTripUnits(viaje) {
  const unidades = (viaje.unidades || []).map((unidad) => vehicleLabel(unidad.camion)).filter(Boolean)
  return unidades.length > 0 ? unidades.join(' + ') : vehicleLabel(viaje.camion || {})
}

function formatAssignedUnits(chofer) {
  const unidades = (chofer.unidadesAsignadas || []).map((asignacion) => vehicleLabel(asignacion.camion)).filter(Boolean)
  return unidades.length > 0 ? unidades.join(' / ') : 'Sin unidades asignadas'
}

function buildAssignedUnitsMap(choferes) {
  const map = new Map()
  choferes.forEach((chofer) => {
    ;(chofer.unidadesAsignadas || []).forEach((asignacion) => {
      if (asignacion.camion?.id) {
        map.set(asignacion.camion.id, { choferId: chofer.id, nombre: chofer.nombre })
      }
    })
  })
  return map
}

function formatUnitDrivers(camion) {
  const choferes = (camion.choferesAsignados || []).map((asignacion) => asignacion.chofer?.nombre).filter(Boolean)
  return choferes.length > 0 ? choferes.join(' / ') : 'Sin chofer asignado'
}

function groupByTramo(paradas) {
  const groups = paradas.reduce((acc, parada) => {
    const tramo = parada.tramo || 1
    if (!acc[tramo]) acc[tramo] = []
    acc[tramo].push(parada)
    return acc
  }, {})

  return Object.entries(groups).sort(([a], [b]) => Number(a) - Number(b))
}

function formatParadasRoute(paradas) {
  if (paradas.length === 0) return 'Sin ruta'
  return `${paradas[0].ciudad} -> ${paradas[paradas.length - 1].ciudad}`
}

function formatExpenseDetail(gasto) {
  const descripcion = gasto.descripcion || 'Gasto'
  if (gasto.moneda === 'USD') {
    return descripcion + ' - ' + usd(gasto.montoOriginal || gasto.monto) + ' a BCV ' + ves(gasto.tasaBcv || 0) + (gasto.tasaFuente ? ' - ' + gasto.tasaFuente : '')
  }
  return descripcion
}
function balance(viaje) {
  const depositado = Number(viaje.viaticosDepositados) || 0
  const gastado = (viaje.gastos || []).reduce((acc, gasto) => acc + Number(gasto.monto), 0)
  return depositado - gastado
}

function money(value) {
  return ves(value)
}

function ves(value) {
  return `Bs ${Number(value || 0).toFixed(2)}`
}

function usd(value) {
  return `USD ${Number(value || 0).toFixed(2)}`
}

function formatDate(value) {
  if (!value) return ''
  return new Date(value).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })
}

function toDateTimeLocal(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 16)
}

function formatStatus(value) {
  return value ? String(value).replace(/_/g, ' ') : ''
}

function resourceStatusClass(value) {
  const key = normalize(value).replace(/\s+/g, ' ')
  if (key === 'disponible') return 'bg-emerald-50 text-emerald-700'
  if (key === 'en taller') return 'bg-red-50 text-red-700'
  if (key === 'cargando') return 'bg-blue-50 text-blue-700'
  if (key === 'carga lista') return 'bg-cyan-50 text-cyan-700'
  if (key === 'descargando') return 'bg-amber-50 text-amber-700'
  if (key === 'descarga lista') return 'bg-lime-50 text-lime-700'
  if (key === 'esperando') return 'bg-orange-50 text-orange-700'
  if (key === 'pernocta') return 'bg-indigo-50 text-indigo-700'
  if (key === 'en ruta') return 'bg-neutral-100 text-neutral-700'
  return 'bg-neutral-100 text-neutral-700'
}

function labelReporte(tipo) {
  const labels = {
    LLEGADA: 'Llegada',
    ESPERANDO_INSTRUCCIONES: 'Esperando',
    EN_PERNOCTA: 'Pernocta',
    EN_RUTA: 'En ruta',
    NOVEDAD: 'Novedad',
  }
  return labels[tipo] || formatStatus(tipo)
}

function pageTitle(tab) {
  const titles = {
    monitor: 'Resumen',
    viajes: 'Viajes',
    archivo: 'Archivo',
    reportes: 'Reportes',
    despacho: 'Agendamiento',
    recursos: 'Recursos',
    empresas: 'Empresas',
    taller: 'Taller',
    usuarios: 'Usuarios',
    liquidaciones: 'Liquidaciones',
  }
  return titles[tab] || 'Panel'
}

function labelMantenimiento(tipo) {
  const labels = {
    REPARACION: 'Reparacion',
    CAMBIO_ACEITE: 'Cambio de aceite',
    CAUCHOS: 'Cauchos',
    FRENOS: 'Frenos',
    BATERIA: 'Bateria',
    REVISION: 'Revision',
    OTRO: 'Otro',
  }
  return labels[tipo] || tipo
}

function Pagination({ page, total, pageSize, onChange }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total === 0) return null
  const safePage = Math.min(Math.max(1, page), pages)
  const from = (safePage - 1) * pageSize + 1
  const to = Math.min(total, safePage * pageSize)

  return (
    <div className="flex flex-col gap-3 text-xs text-neutral-500 sm:flex-row sm:items-center sm:justify-between">
      <span>Mostrando {from}-{to} de {total} registros · Página {safePage} de {pages}</span>
      <div className="flex flex-wrap gap-2">
        <button disabled={safePage <= 1} onClick={() => onChange(1)} className="btn-secondary h-8 px-3">Primera</button>
        <button disabled={safePage <= 1} onClick={() => onChange(safePage - 1)} className="btn-secondary h-8 px-3">Anterior</button>
        <button disabled={safePage >= pages} onClick={() => onChange(safePage + 1)} className="btn-secondary h-8 px-3">Siguiente</button>
        <button disabled={safePage >= pages} onClick={() => onChange(pages)} className="btn-secondary h-8 px-3">Ultima</button>
      </div>
    </div>
  )
}

function useClampPage(page, total, pageSize, setPage) {
  useEffect(() => {
    const pages = Math.max(1, Math.ceil(total / pageSize))
    if (page > pages) setPage(pages)
    if (page < 1) setPage(1)
  }, [page, total, pageSize, setPage])
}

function paginate(items, page, pageSize) {
  const safePage = Math.min(page, Math.max(1, Math.ceil(items.length / pageSize)))
  return items.slice((safePage - 1) * pageSize, safePage * pageSize)
}

function periodStart(periodo) {
  const now = new Date()
  if (periodo === 'todo') return new Date(0)
  if (periodo === 'dia') return new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (periodo === 'semana') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
    return start
  }
  return new Date(now.getFullYear(), now.getMonth(), 1)
}

function periodLabel(periodo) {
  return {
    dia: 'Diario',
    semana: 'Semanal',
    mes: 'Mensual',
    todo: 'Historico',
  }[periodo] || periodo
}

async function imageToDataUrl(src) {
  const response = await fetch(src)
  const blob = await response.blob()
  return await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

function playAlertSound() {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext
    const context = new AudioContext()
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.frequency.value = 880
    gain.gain.setValueAtTime(0.12, context.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.onended = () => context.close()
    oscillator.start()
    oscillator.stop(context.currentTime + 0.35)
  } catch {
    return
  }
}

function normalize(value = '') {
  return (value ?? '')
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}
