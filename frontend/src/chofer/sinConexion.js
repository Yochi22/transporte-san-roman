import { borrarLocal, guardarLocal, leerLocal } from '../lib/almacenLocal'

// Datos de la app del chofer guardados en el telefono, para que abra al
// instante y funcione sin senal en carretera. Todo va por chofer.
const claveCache = (choferId) => `tsr_mi_viaje_${choferId}`
const claveCola = (choferId) => `tsr_cola_reportes_${choferId}`

export const leerCacheViaje = (choferId) => (choferId ? leerLocal(claveCache(choferId)) : null)
export const guardarCacheViaje = (choferId, contenido) => {
  if (choferId) guardarLocal(claveCache(choferId), { ...contenido, guardadoAt: new Date().toISOString() })
}

export const leerCola = (choferId) => (choferId ? leerLocal(claveCola(choferId), []) : [])
export const guardarCola = (choferId, cola) => {
  if (!choferId) return
  if (cola.length === 0) borrarLocal(claveCola(choferId))
  else guardarLocal(claveCola(choferId), cola)
}

export const borrarDatosChofer = (choferId) => {
  if (!choferId) return
  borrarLocal(claveCache(choferId))
  borrarLocal(claveCola(choferId))
}

const nuevoId = () => (globalThis.crypto?.randomUUID
  ? globalThis.crypto.randomUUID()
  : `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)

export const crearPendiente = (viajeId, payload) => ({
  id: nuevoId(),
  viajeId,
  payload,
  ocurridoAt: new Date().toISOString(),
})

// Refleja en pantalla un reporte guardado sin senal, igual que lo haria el
// servidor, para que el chofer pueda seguir con la siguiente etapa. Al
// volver la senal se envia y se recargan los datos reales.
export const aplicarPendiente = (viajes, pendiente) => viajes.map((viaje) => {
  if (viaje.id !== pendiente.viajeId) return viaje
  const { tipoReporte, paradaId, estadoParada, ubicacion, mensaje } = pendiente.payload
  const paradas = (viaje.paradas || []).map((parada) => {
    if (parada.id !== paradaId) return parada
    const hora = pendiente.ocurridoAt
    if (tipoReporte === 'LLEGADA') return parada.llegadaAt ? parada : { ...parada, llegadaAt: hora }
    if (tipoReporte === 'ESPERANDO_DOCUMENTOS') return parada.documentosAt ? parada : { ...parada, documentosAt: hora }
    if (tipoReporte === 'EN_RUTA') {
      const salida = parada.salidaAt ? parada : { ...parada, salidaAt: hora }
      return parada.tipo === 'PERNOCTA' ? { ...salida, estado: 'COMPLETADA', completadaAt: parada.completadaAt || hora } : salida
    }
    if (estadoParada) {
      return {
        ...parada,
        estado: estadoParada,
        inicioAt: parada.inicioAt || hora,
        completadaAt: estadoParada === 'COMPLETADA' ? hora : parada.completadaAt,
      }
    }
    return parada
  })
  const reporte = {
    id: pendiente.id,
    tipoReporte,
    ubicacion: ubicacion || null,
    mensajeOriginal: mensaje || null,
    origen: 'APP',
    createdAt: pendiente.ocurridoAt,
    pendiente: true,
  }
  const retorno = tipoReporte === 'RETORNANDO'
    ? { retornoInicioAt: viaje.retornoInicioAt && !viaje.retornoFinAt ? viaje.retornoInicioAt : pendiente.ocurridoAt, retornoDestino: ubicacion || null, retornoFinAt: null }
    : {}
  return { ...viaje, ...retorno, paradas, reportes: [reporte, ...(viaje.reportes || [])] }
})
