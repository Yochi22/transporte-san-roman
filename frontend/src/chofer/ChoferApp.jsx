import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CloudOff, Fuel, LogOut, RefreshCw, Send } from 'lucide-react'
import { api } from '../lib/api'
import { confirmAction, notifyError, notifySuccess, notifyWarning } from '../lib/alerts'
import { esErrorDeRed } from '../lib/almacenLocal'
import { aplicarPendiente, borrarDatosChofer, crearPendiente, guardarCacheViaje, guardarCola, leerCacheViaje, leerCola } from './sinConexion'
import { comprimirImagen } from '../lib/imagenes'
import { CLASIFICACION_STYLES, UBICACIONES_DISPONIBLE, formatDate, formatStatus, labelReporte, paradaStyles } from '../lib/formato'
import { Banner, StatusDot } from '../components/Ui.jsx'

// Con mala senal una solicitud puede quedarse colgada: pasado este tiempo se
// considera sin conexion y el reporte se guarda en el telefono.
const ESPERA_MS = 15000
const SIN_SENAL = 'Sin senal. Esta accion necesita conexion; intentalo cuando tengas cobertura.'
const mensajeError = (err, porDefecto) => (esErrorDeRed(err) ? SIN_SENAL : err.response?.data?.mensaje || porDefecto)
const ubicacionParada = (parada) => (parada?.oculta || !parada?.lugar ? undefined : `${parada.lugar}, ${parada.ciudad}`)
const VACIO = { chofer: null, viajes: [] }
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
  const [novedadAbierta, setNovedadAbierta] = useState(null)
  const [novedadTexto, setNovedadTexto] = useState('')
  const [reporteAbierto, setReporteAbierto] = useState(null)
  const [reporteTexto, setReporteTexto] = useState('')
  const [disponibleAbierto, setDisponibleAbierto] = useState(null)
  const [fotosGastos, setFotosGastos] = useState({})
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
    setNovedadAbierta(null)
    setNovedadTexto('')
    setReporteAbierto(null)
    setReporteTexto('')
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
      return
    }
    const clave = viajeId + payload.tipoReporte
    setEnviando(clave)
    try {
      await api.post('/mi/reportes', { viajeId, ...payload, ocurridoAt: new Date().toISOString() }, { timeout: ESPERA_MS })
      cerrarFormularios()
      await notifySuccess('Reporte enviado', 'Operaciones ya puede verlo en el panel.')
      await cargar()
    } catch (err) {
      if (esErrorDeRed(err)) {
        await guardarSinSenal(viajeId, payload)
      } else if (err.response?.status === 401) {
        onSesionCerrada()
      } else {
        await notifyError(err.response?.data?.mensaje || 'No se pudo enviar el reporte.')
      }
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
        await api.post(`/mi/viaje/${viaje.id}/relacion-gastos`, formData, { timeout: 60000 })
      }
      await api.post('/mi/reportes', { viajeId: viaje.id, tipoReporte: 'LIBRE', ubicacion }, { timeout: ESPERA_MS })
      await notifySuccess('Reporte enviado', 'Operaciones ya puede verlo en el panel.')
      setDisponibleAbierto(null)
      setFotosGastos((prev) => { const siguiente = { ...prev }; delete siguiente[viaje.id]; return siguiente })
      await cargar()
    } catch (err) {
      const mensaje = err.response?.status === 413
        ? 'La foto supera el limite permitido. Intenta tomarla nuevamente con menor resolucion.'
        : mensajeError(err, 'No se pudo enviar el reporte.')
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

  if (loading && !data.chofer && !sinConexion) {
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
            <button type="button" onClick={cargar} title="Actualizar" className="grid h-10 w-10 place-items-center rounded-md border border-neutral-200 text-neutral-600">
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
            <button type="button" onClick={salir} title="Cerrar sesion" className="grid h-10 w-10 place-items-center rounded-md border border-neutral-200 text-red-600">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-lg space-y-4 px-4 py-4">
        {error && <Banner tone="danger" icon={AlertTriangle} text={error} />}

        {(sinConexion || cola.length > 0) && (
          <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
            <p className="flex items-start gap-2">
              <CloudOff size={16} className="mt-0.5 shrink-0" />
              <span>
                {sinConexion ? 'Sin senal. ' : ''}
                {cola.length > 0
                  ? `${cola.length} reporte(s) guardados en el telefono. Se enviaran solos cuando vuelva la senal.`
                  : `Mostrando lo ultimo guardado${guardadoAt ? ` (${formatDate(guardadoAt)})` : ''}. Puedes seguir reportando.`}
              </span>
            </p>
            {cola.length > 0 && (
              <button type="button" onClick={cargar} disabled={loading} className="h-8 rounded-md border border-amber-300 bg-white px-3 text-xs font-medium text-amber-800">
                {loading ? 'Intentando...' : 'Reintentar ahora'}
              </button>
            )}
          </div>
        )}

        {rechazados.length > 0 && (
          <div className="space-y-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">
            <p className="font-medium">Algunos reportes guardados no se pudieron registrar:</p>
            <ul className="list-disc space-y-1 pl-5">
              {rechazados.map((item) => <li key={item.id}>{labelReporte(item.tipo)}: {item.mensaje}</li>)}
            </ul>
            <p className="text-xs">Si todavia aplica, avisa a operaciones o reportalo de nuevo.</p>
            <button type="button" onClick={() => setRechazados([])} className="h-8 rounded-md border border-red-300 bg-white px-3 text-xs font-medium">Entendido</button>
          </div>
        )}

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
                  {paradaActual && !paradaActual.llegadaAt && (
                    <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'LLEGADA', paradaId: paradaActual.id, ubicacion: ubicacionParada(paradaActual) })} className="btn-primary">Llegue al sitio</button>
                  )}
                  {paradaActual?.tipo === 'CARGA' && (
                    <>
                      <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'CARGANDO', paradaId: paradaActual.id, estadoParada: 'EN_CURSO', ubicacion: ubicacionParada(paradaActual) })} className="btn-secondary">Cargando</button>
                      <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'CARGANDO', paradaId: paradaActual.id, estadoParada: 'COMPLETADA', ubicacion: ubicacionParada(paradaActual) })} className="btn-primary">Carga lista</button>
                    </>
                  )}
                  {paradaActual?.tipo === 'DESCARGA' && (
                    <>
                      <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'DESCARGADO', paradaId: paradaActual.id, estadoParada: 'EN_CURSO', ubicacion: ubicacionParada(paradaActual) })} className="btn-secondary">Descargando</button>
                      <button type="button" disabled={bloqueado} onClick={() => enviarReporte(viaje.id, { tipoReporte: 'DESCARGADO', paradaId: paradaActual.id, estadoParada: 'COMPLETADA', ubicacion: ubicacionParada(paradaActual) })} className="btn-primary">Descarga lista</button>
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
                        <span className="truncate">{labelReporte(reporte.tipoReporte)}{reporte.ubicacion ? ` - ${reporte.ubicacion}` : ''}{reporte.pendiente ? ' (por enviar)' : ''}</span>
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

