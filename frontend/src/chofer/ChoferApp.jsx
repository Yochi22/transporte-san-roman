import { useCallback, useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { AlertTriangle, CloudOff, Fuel, LogOut, RefreshCw } from 'lucide-react'
// Tipografia de la marca, servida desde el propio dominio (la CSP no permite fuentes externas).
import '@fontsource/barlow-semi-condensed/700.css'
import '@fontsource/barlow-semi-condensed/800-italic.css'
import ViajeChofer from './ViajeChofer.jsx'
import PantallaDisponible from './PantallaDisponible.jsx'
import { api } from '../lib/api'
import { confirmAction, notifyError, notifySuccess, notifyWarning } from '../lib/alerts'
import { esErrorDeRed } from '../lib/almacenLocal'
import { aplicarPendiente, borrarDatosChofer, borrarFotoLocal, crearPendiente, guardarCacheViaje, guardarCola, guardarFotoLocal, leerCacheViaje, leerCola, leerFotosLocales } from './sinConexion'
import { comprimirImagen } from '../lib/imagenes'
import { CLASIFICACION_STYLES, formatDate, formatStatus, labelReporte } from '../lib/formato'
import { Banner } from '../components/Ui.jsx'

// Con mala senal una solicitud puede quedarse colgada: pasado este tiempo se
// considera sin conexion y el reporte se guarda en el telefono.
const ESPERA_MS = 15000
const SIN_SENAL = 'Sin senal. Esta accion necesita conexion; intentalo cuando tengas cobertura.'
const mensajeError = (err, porDefecto) => (esErrorDeRed(err) ? SIN_SENAL : err.response?.data?.mensaje || porDefecto)
const VACIO = { chofer: null, viajes: [] }
// La foto se sigue enviando mientras avance; se corta solo si pasa este
// tiempo sin subir nada (o, como tope, a los 5 minutos).
const FOTO_SIN_AVANCE_MS = 30000
const FOTO_TOPE_MS = 5 * 60000
const SIN_COMBUSTIBLE = { controlesAbiertos: [], unidadesDisponibles: [] }

export default function ChoferApp({ usuario, onSesionCerrada }) {
  const choferId = usuario?.choferId
  // Abre al instante con lo ultimo guardado en el telefono y luego actualiza.
  const [cache] = useState(() => leerCacheViaje(choferId))
  const [data, setData] = useState(() => {
    const base = cache?.data || VACIO
    return { ...base, viajes: leerCola(choferId).reduce(aplicarPendiente, base.viajes || []) }
  })
  const [combustible, setCombustible] = useState(() => cache?.combustible || SIN_COMBUSTIBLE)
  const [historicoCombustible, setHistoricoCombustible] = useState(() => cache?.historicoCombustible || [])
  const [guardadoAt, setGuardadoAt] = useState(() => cache?.guardadoAt || null)
  const [sinConexion, setSinConexion] = useState(false)
  const [cola, setCola] = useState(() => leerCola(choferId))
  const [rechazados, setRechazados] = useState([])
  const enviandoColaRef = useRef(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState('')
  const [disponibleAbierto, setDisponibleAbierto] = useState(null)
  // Ciudad de descarga si el chofer eligio "No retorno"; null = elige sede.
  const [ciudadDisponible, setCiudadDisponible] = useState(null)
  // Fotos elegidas y aun no enviadas: sobreviven a una recarga de la pagina.
  const [fotosGastos, setFotosGastos] = useState(() => leerFotosLocales(choferId))
  // Viaje terminado al que el chofer le sube solo la foto, sin marcarse disponible.
  const [soloFotoAbierta, setSoloFotoAbierta] = useState(null)
  // Fotos que ya llegaron al servidor en esta sesion: si falla el reporte
  // "disponible" despues, el reintento no vuelve a subirla.
  const [fotosEnviadas, setFotosEnviadas] = useState({})
  const [progresoFoto, setProgresoFoto] = useState(null)
  const cancelarFotoRef = useRef(null)
  const [filtroViajes, setFiltroViajes] = useState('EN_CURSO')
  const [cargadoAt, setCargadoAt] = useState(0)

  const actualizarCola = useCallback((siguiente) => {
    guardarCola(choferId, siguiente)
    setCola(siguiente)
  }, [choferId])

  // Envia en orden los reportes guardados sin senal. Se detiene al primer
  // problema de conexion (los demas esperan su turno); un rechazo real del
  // servidor (por ejemplo, el viaje ya fue cerrado) se descarta y se avisa.
  const enviarPendientes = useCallback(async () => {
    if (enviandoColaRef.current) return
    let pendientes = leerCola(choferId)
    if (pendientes.length === 0) return
    enviandoColaRef.current = true
    try {
      while (pendientes.length > 0) {
        const pendiente = pendientes[0]
        try {
          await api.post('/mi/reportes', { viajeId: pendiente.viajeId, ...pendiente.payload, ocurridoAt: pendiente.ocurridoAt }, { timeout: ESPERA_MS })
        } catch (err) {
          const status = err.response?.status
          if (esErrorDeRed(err) || status === 429 || status >= 500) {
            if (esErrorDeRed(err)) setSinConexion(true)
            return
          }
          if (status === 401) {
            onSesionCerrada()
            return
          }
          setRechazados((prev) => [...prev, {
            id: pendiente.id,
            tipo: pendiente.payload.tipoReporte,
            mensaje: err.response?.data?.mensaje || 'El servidor no acepto el reporte.',
          }])
        }
        pendientes = pendientes.slice(1)
        actualizarCola(pendientes)
      }
    } finally {
      enviandoColaRef.current = false
    }
  }, [actualizarCola, choferId, onSesionCerrada])

  const cargar = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      await enviarPendientes()
      const opciones = { timeout: ESPERA_MS }
      const [viajeResponse, combustibleResponse, historicoResponse] = await Promise.allSettled([
        api.get('/mi/viaje', opciones),
        api.get('/mi/combustible', opciones),
        api.get('/mi/combustible/historico', { ...opciones, params: { pageSize: 10 } }),
      ])
      if (viajeResponse.status === 'fulfilled') {
        const fresco = viajeResponse.value.data?.data || VACIO
        const nuevoCombustible = combustibleResponse.status === 'fulfilled'
          ? combustibleResponse.value.data?.data || SIN_COMBUSTIBLE
          : null
        const nuevoHistorico = historicoResponse.status === 'fulfilled'
          ? historicoResponse.value.data?.data?.items || []
          : null
        // Si algo quedo en cola (el servidor fallo al enviarlo), se sigue mostrando.
        setData({ ...fresco, viajes: leerCola(choferId).reduce(aplicarPendiente, fresco.viajes || []) })
        if (nuevoCombustible) setCombustible(nuevoCombustible)
        if (nuevoHistorico) setHistoricoCombustible(nuevoHistorico)
        setSinConexion(false)
        setGuardadoAt(new Date().toISOString())
        guardarCacheViaje(choferId, {
          data: fresco,
          combustible: nuevoCombustible || cache?.combustible || SIN_COMBUSTIBLE,
          historicoCombustible: nuevoHistorico || cache?.historicoCombustible || [],
        })
      } else if (viajeResponse.reason?.response?.status === 401) {
        onSesionCerrada()
      } else if (esErrorDeRed(viajeResponse.reason)) {
        setSinConexion(true)
      } else {
        setError(viajeResponse.reason?.response?.data?.mensaje || 'No se pudo cargar tu viaje.')
      }
    } finally {
      setCargadoAt(Date.now())
      setLoading(false)
    }
  }, [cache, choferId, enviarPendientes, onSesionCerrada])

  useEffect(() => {
    const inicial = setTimeout(() => cargar(), 0)
    const alVolverSenal = () => cargar()
    window.addEventListener('online', alVolverSenal)
    // Mientras haya reportes guardados, reintenta enviarlos cada 30 segundos.
    const reintento = setInterval(() => {
      if (leerCola(choferId).length > 0) cargar()
    }, 30000)
    return () => {
      clearTimeout(inicial)
      clearInterval(reintento)
      window.removeEventListener('online', alVolverSenal)
    }
  }, [cargar, choferId])

  const cerrarFormularios = () => {
    setDisponibleAbierto(null)
  }

  const guardarSinSenal = async (viajeId, payload) => {
    const pendiente = crearPendiente(viajeId, payload)
    actualizarCola([...leerCola(choferId), pendiente])
    const siguiente = { ...data, viajes: aplicarPendiente(data.viajes, pendiente) }
    setData(siguiente)
    setSinConexion(true)
    cerrarFormularios()
    await notifyWarning('Guardado sin senal', 'Tu reporte quedo guardado en el telefono con la hora de ahora. Se enviara solo cuando vuelva la senal; no tienes que repetirlo.')
  }

  const enviarReporte = async (viajeId, payload) => {
    // Si ya hay reportes esperando, este va detras para respetar el orden.
    if (leerCola(choferId).length > 0 || navigator.onLine === false) {
      await guardarSinSenal(viajeId, payload)
      return true
    }
    const clave = viajeId + payload.tipoReporte
    setEnviando(clave)
    try {
      await api.post('/mi/reportes', { viajeId, ...payload, ocurridoAt: new Date().toISOString() }, { timeout: ESPERA_MS })
      cerrarFormularios()
      await notifySuccess('Reporte enviado', 'Operaciones ya puede verlo en el panel.')
      await cargar()
      return true
    } catch (err) {
      if (esErrorDeRed(err)) {
        await guardarSinSenal(viajeId, payload)
        return true
      }
      if (err.response?.status === 401) onSesionCerrada()
      else await notifyError(err.response?.data?.mensaje || 'No se pudo enviar el reporte.')
      return false
    } finally {
      setEnviando('')
    }
  }

  const salir = async () => {
    const pendientes = leerCola(choferId).length
    const result = await confirmAction(
      'Cerrar sesion',
      pendientes > 0
        ? `Tienes ${pendientes} reporte(s) guardados sin enviar. Si sales ahora se perderan. Espera a tener senal para que se envien.`
        : 'Tendras que ingresar nuevamente con tu cedula y clave.',
      'Salir'
    )
    if (!result.isConfirmed) return
    try {
      await api.post('/auth/logout', {}, { timeout: ESPERA_MS })
    } catch {
      // sin senal: igual se borran los datos del telefono
    }
    borrarDatosChofer(choferId)
    onSesionCerrada()
  }

  // Al volver disponible, exige la foto de la relacion de gastos (si todavia
  // no se subio para este viaje): se comprime en el telefono antes de
  // enviarla, el chofer no tiene que hacer nada por su cuenta.
  const marcarDisponible = async (viaje, ubicacion) => {
    const clave = viaje.id + 'LIBRE'
    if (navigator.onLine === false) {
      await notifyError('Sin senal. Para marcarte disponible necesitas conexion, porque se envia la foto de la relacion de gastos.')
      return
    }
    // Los reportes guardados sin senal van primero, para no desordenar el viaje.
    await enviarPendientes()
    if (leerCola(choferId).length > 0) {
      await notifyError('Aun hay reportes guardados sin enviar. Espera a tener mejor senal e intentalo de nuevo.')
      return
    }
    // Un viaje liquidado mientras el chofer retornaba ya no recibe la foto.
    const yaSubida = Boolean(viaje.relacionGastosSubidaAt) || viaje.estadoFinanciero === 'LIQUIDADO' || Boolean(fotosEnviadas[viaje.id])
    const archivo = fotosGastos[viaje.id]
    if (!yaSubida && !archivo) {
      await notifyError('Adjunta la foto de la relacion de gastos antes de marcarte disponible.')
      return
    }
    setEnviando(clave)
    try {
      if (!yaSubida) await enviarFotoDeViaje(viaje.id, archivo)
      setProgresoFoto({ fase: 'confirmando', porcentaje: 100 })
      await api.post('/mi/reportes', { viajeId: viaje.id, tipoReporte: 'LIBRE', ubicacion }, { timeout: ESPERA_MS })
      await notifySuccess('Reporte enviado', 'Operaciones ya puede verlo en el panel.')
      setDisponibleAbierto(null)
      await cargar()
    } catch (err) {
      await avisarErrorFoto(err, 'No se pudo enviar el reporte.')
    } finally {
      cancelarFotoRef.current = null
      setProgresoFoto(null)
      setEnviando('')
    }
  }

  const avisarErrorFoto = async (err, porDefecto) => {
    if (axios.isCancel(err) && err.message === 'CANCELADO') {
      await notifyWarning('Envio cancelado', 'La foto sigue guardada en el telefono. Puedes enviarla cuando tengas mejor senal.')
      return
    }
    const mensaje = axios.isCancel(err)
      ? 'La senal no alcanzo para enviar la foto. La foto sigue guardada: busca mejor cobertura e intenta de nuevo.'
      : err.response?.status === 413
        ? 'La foto supera el limite permitido. Intenta tomarla nuevamente con menor resolucion.'
        : err instanceof Error && !err.isAxiosError && err.message
          ? err.message
          : mensajeError(err, porDefecto)
    await notifyError(mensaje)
  }

  // Comprime (si hace falta), sube y olvida la foto guardada en el telefono.
  const enviarFotoDeViaje = async (viajeId, archivo) => {
    setProgresoFoto({ fase: 'preparando', porcentaje: 0 })
    // Deja pintar "Preparando foto" antes de que el telefono se ponga a comprimir.
    await new Promise((resolve) => setTimeout(resolve, 60))
    const comprimida = await comprimirImagen(archivo)
    await subirFoto(viajeId, comprimida)
    setFotosEnviadas((prev) => ({ ...prev, [viajeId]: true }))
    setFotosGastos((prev) => { const siguiente = { ...prev }; delete siguiente[viajeId]; return siguiente })
    borrarFotoLocal(choferId, viajeId)
  }

  // Al elegir la foto se comprime enseguida y se guarda en el telefono, asi no
  // se pierde si la pagina se recarga antes de enviarla.
  const elegirFoto = async (viajeId, archivo) => {
    if (!archivo) return
    setEnviando('foto')
    setProgresoFoto({ fase: 'preparando', porcentaje: 0 })
    try {
      await new Promise((resolve) => setTimeout(resolve, 60))
      const comprimida = await comprimirImagen(archivo)
      setFotosGastos((prev) => ({ ...prev, [viajeId]: comprimida }))
      await guardarFotoLocal(choferId, viajeId, comprimida)
    } catch (err) {
      await notifyError(err?.message || 'No se pudo leer la foto. Intenta tomarla de nuevo.')
    } finally {
      setProgresoFoto(null)
      setEnviando('')
    }
  }

  // "Subir foto de gastos": solo la foto, sin reporte de disponible. Sirve para
  // viajes viejos cuando el chofer ya va en otro viaje.
  const enviarSoloFoto = async (viaje) => {
    if (navigator.onLine === false) {
      await notifyError('Sin senal. Para enviar la foto necesitas conexion. La foto queda guardada en el telefono.')
      return
    }
    const archivo = fotosGastos[viaje.id]
    if (!archivo) return
    setEnviando(viaje.id + 'FOTO')
    try {
      await enviarFotoDeViaje(viaje.id, archivo)
      await notifySuccess('Foto enviada', 'La oficina ya puede liquidar este viaje.')
      setSoloFotoAbierta(null)
      await cargar()
    } catch (err) {
      await avisarErrorFoto(err, 'No se pudo enviar la foto.')
    } finally {
      cancelarFotoRef.current = null
      setProgresoFoto(null)
      setEnviando('')
    }
  }

  // Sube la foto mostrando el avance. No usa un tiempo fijo: con mala senal
  // sigue mientras haya progreso y se corta si se queda quieta.
  const subirFoto = (viajeId, imagen) => new Promise((resolve, reject) => {
    const fuente = axios.CancelToken.source()
    let quieta = null
    const vigilar = () => {
      clearTimeout(quieta)
      quieta = setTimeout(() => fuente.cancel('SIN_AVANCE'), FOTO_SIN_AVANCE_MS)
    }
    cancelarFotoRef.current = () => fuente.cancel('CANCELADO')
    const formData = new FormData()
    formData.append('imagen', imagen, 'relacion-gastos.jpg')
    setProgresoFoto({ fase: 'subiendo', porcentaje: 0 })
    // El corte por quietud se arma con el primer avance: un navegador que no
    // informa el avance no debe cortar una subida que si esta ocurriendo.
    api.post(`/mi/viaje/${viajeId}/relacion-gastos`, formData, {
      timeout: FOTO_TOPE_MS,
      cancelToken: fuente.token,
      onUploadProgress: (evento) => {
        const total = evento.total || imagen.size
        // Al 100% el telefono ya entrego todo: con mala senal la respuesta puede
        // tardar mas de 30 s sin nuevos avances, asi que ya no se corta por
        // quietud; queda solo el tope de 5 minutos.
        if (total && evento.loaded >= total) {
          clearTimeout(quieta)
          setProgresoFoto({ fase: 'esperando', porcentaje: 100 })
          return
        }
        vigilar()
        if (total) setProgresoFoto({ fase: 'subiendo', porcentaje: Math.min(100, Math.round((evento.loaded / total) * 100)) })
      },
    })
      .then(resolve, reject)
      .finally(() => { clearTimeout(quieta) })
  })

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

  const viajeDisponible = disponibleAbierto ? data.viajes.find((viaje) => viaje.id === disponibleAbierto) : null
  const viajeSoloFoto = soloFotoAbierta ? data.viajes.find((viaje) => viaje.id === soloFotoAbierta) : null

  if (loading && !data.chofer && !sinConexion) {
    return (
      <div className="grid min-h-screen place-items-center bg-tsr-fondo">
        <RefreshCw className="animate-spin text-tsr-navy" size={24} />
      </div>
    )
  }

  if (viajeSoloFoto) {
    return (
      <PantallaDisponible
        viaje={viajeSoloFoto}
        soloFoto
        archivo={fotosGastos[viajeSoloFoto.id] || null}
        onArchivo={(archivo) => elegirFoto(viajeSoloFoto.id, archivo)}
        fotoEnviada={Boolean(fotosEnviadas[viajeSoloFoto.id])}
        bloqueado={Boolean(enviando)}
        progreso={progresoFoto}
        onCancelar={() => cancelarFotoRef.current?.()}
        onVolver={() => setSoloFotoAbierta(null)}
        onConfirmar={() => enviarSoloFoto(viajeSoloFoto)}
      />
    )
  }

  if (viajeDisponible) {
    return (
      <PantallaDisponible
        viaje={viajeDisponible}
        ciudad={ciudadDisponible}
        archivo={fotosGastos[viajeDisponible.id] || null}
        onArchivo={(archivo) => elegirFoto(viajeDisponible.id, archivo)}
        fotoEnviada={Boolean(fotosEnviadas[viajeDisponible.id])}
        bloqueado={Boolean(enviando)}
        progreso={progresoFoto}
        onCancelar={() => cancelarFotoRef.current?.()}
        onVolver={() => setDisponibleAbierto(null)}
        onConfirmar={(ubicacion) => marcarDisponible(viajeDisponible, ubicacion)}
      />
    )
  }

  return (
    <div className="app-chofer min-h-screen bg-tsr-fondo text-stone-900">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b-4 border-tsr-red bg-tsr-navy px-4 py-3.5">
        <span aria-label="Transporte San Román" className="font-tsr text-[26px] font-extrabold italic leading-none tracking-tight text-white">
          TS<span className="text-tsr-sky">R</span>
        </span>
        <span className="h-7 w-px bg-white/25" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-tsr text-[17px] font-bold text-white">{data.chofer?.nombre || 'Chofer'}</p>
          <p className="truncate text-xs text-tsr-navy-line">{data.chofer?.ubicacionActual || 'Sin ubicación'}</p>
        </div>
        <button type="button" onClick={cargar} aria-label="Actualizar" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/30 text-white">
          <RefreshCw size={18} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
        </button>
        <button type="button" onClick={salir} aria-label="Cerrar sesión" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/30 text-red-300">
          <LogOut size={18} aria-hidden="true" />
        </button>
      </header>

      {(sinConexion || cola.length > 0) && (
        <div className="flex items-center gap-2.5 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-[13px] text-amber-900">
          <CloudOff size={18} className="shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            {sinConexion && <b>Sin señal. </b>}
            {cola.length > 0
              ? `${cola.length} reporte(s) guardados, se envían solos.`
              : `Mostrando lo último guardado${guardadoAt ? ` (${formatDate(guardadoAt)})` : ''}.`}
          </p>
          {cola.length > 0 && (
            <button type="button" onClick={cargar} disabled={loading} className="h-9 shrink-0 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900">
              {loading ? 'Intentando...' : 'Reintentar'}
            </button>
          )}
        </div>
      )}

      <main className="mx-auto max-w-lg">
        <div className="flex flex-col gap-3.5 px-4 py-4">
          {error && <Banner tone="danger" icon={AlertTriangle} text={error} />}

          {rechazados.length > 0 && (
            <div className="space-y-2 rounded-xl border border-tsr-red-line bg-tsr-red-50 px-3.5 py-3 text-[13px] text-tsr-red-strong">
              <p className="font-semibold">Algunos reportes guardados no se pudieron registrar:</p>
              <ul className="list-disc space-y-1 pl-5">
                {rechazados.map((item) => <li key={item.id}>{labelReporte(item.tipo)}: {item.mensaje}</li>)}
              </ul>
              <p className="text-xs">Si todavía aplica, avisa a operaciones o repórtalo de nuevo.</p>
              <button type="button" onClick={() => setRechazados([])} className="h-9 rounded-lg border border-tsr-red-line bg-white px-3 text-xs font-semibold">Entendido</button>
            </div>
          )}

          {data.viajes.length > 0 && (
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-stone-200 bg-white p-1">
              {[
                ['EN_CURSO', 'En curso'],
                ['POR_LIQUIDAR', 'Por liquidar'],
              ].map(([valor, etiqueta]) => (
                <button
                  key={valor}
                  type="button"
                  onClick={() => setFiltroViajes(valor)}
                  className={`h-11 rounded-lg font-tsr text-[15px] ${filtroViajes === valor ? 'bg-tsr-navy font-bold text-white' : 'font-semibold text-stone-600'}`}
                >
                  {etiqueta} · {viajesPorGrupo[valor].length}
                </button>
              ))}
            </div>
          )}

          {!loading && data.viajes.length === 0 && (
            <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-500">
              No tienes un viaje asignado por ahora.
            </div>
          )}

          {!loading && data.viajes.length > 0 && viajesVisibles.length === 0 && (
            <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center text-sm text-stone-500">
              {filtroViajes === 'EN_CURSO' ? 'No tienes viajes en curso por ahora.' : 'No tienes viajes pendientes por liquidar.'}
            </div>
          )}

          {viajesVisibles.map((viaje) => (
            <ViajeChofer
              key={viaje.id}
              viaje={viaje}
              bloqueado={Boolean(enviando)}
              yaDisponible={viaje.reportes?.[0]?.tipoReporte === 'LIBRE'}
              onReporte={(payload) => enviarReporte(viaje.id, payload)}
              onDisponible={(ciudad = null) => { setCiudadDisponible(ciudad); setDisponibleAbierto(viaje.id) }}
              fotoPendiente={!viaje.relacionGastosSubidaAt && !fotosEnviadas[viaje.id] && viaje.estadoFinanciero !== 'LIQUIDADO'}
              onSubirFoto={() => setSoloFotoAbierta(viaje.id)}
              otroViajeEnCurso={data.viajes.some((otro) => otro.id !== viaje.id && (otro.paradas || []).some((parada) => parada.estado !== 'COMPLETADA'))}
            >
              <div className="px-4 pb-4 empty:hidden">
                <ChoferCombustibleSection
                  viaje={viaje}
                  unidadesDisponibles={combustible.unidadesDisponibles.filter((unidad) => unidad.viajeId === viaje.id)}
                  controlesAbiertos={combustible.controlesAbiertos.filter((control) => control.viaje?.id === viaje.id || combustible.unidadesDisponibles.some((u) => u.viajeId === viaje.id && u.id === control.camion?.id))}
                  onDone={cargar}
                />
              </div>
            </ViajeChofer>
          ))}

          {historicoCombustible.length > 0 && (
            <section className="rounded-2xl border border-stone-200 bg-white p-4">
              <p className="flex items-center gap-1.5 font-tsr text-[15px] font-bold text-stone-700"><Fuel size={16} aria-hidden="true" /> Tu rendimiento de combustible</p>
              <div className="mt-2 divide-y divide-stone-100">
                {historicoCombustible.map((control) => (
                  <div key={control.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{control.camion?.placa}</p>
                      <p className="truncate text-xs text-stone-500">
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
        </div>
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
  // Mientras retorna a la base el viaje sigue en curso: el chofer aun va en la via.
  if (viaje.retornoInicioAt && !viaje.retornoFinAt) return 'EN_CURSO'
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
      await notifyError(mensajeError(err, 'No se pudo abrir el control de combustible.'))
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
      await notifyError(mensajeError(err, 'No se pudo registrar el evento.'))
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
      await notifyError(mensajeError(err, 'No se pudo cerrar el control de combustible.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
      <p className="flex items-center gap-1.5 font-tsr text-base font-bold text-amber-900"><Fuel size={18} aria-hidden="true" /> Combustible</p>

      {unidadesDisponibles.map((unidad) => {
        const control = controlesAbiertos.find((c) => c.camion?.id === unidad.id)

        if (!control) {
          return (
            <div key={unidad.id} className="space-y-2">
              {unidadAbierta !== unidad.id ? (
                <button type="button" onClick={() => setUnidadAbierta(unidad.id)} className="flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 font-tsr text-[17px] font-bold text-white">
                  <Fuel size={18} aria-hidden="true" />
                  Registrar combustible · {unidad.placa}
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
            <p className="text-sm font-semibold text-amber-900">{unidad.placa} · control abierto ({control.eventos?.length || 0} eventos)</p>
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

