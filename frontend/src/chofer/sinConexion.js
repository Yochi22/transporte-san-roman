import { borrarLocal, guardarLocal, leerLocal } from '../lib/almacenLocal'

// Datos de la app del chofer guardados en el telefono, para que abra al
// instante y funcione sin senal en carretera. Todo va por chofer.
const claveCache = (choferId) => `tsr_mi_viaje_${choferId}`
const claveCola = (choferId) => `tsr_cola_reportes_${choferId}`
const claveFotos = (choferId) => `tsr_fotos_gastos_${choferId}`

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
  borrarLocal(claveFotos(choferId))
}

// Foto de la relacion de gastos ya comprimida (~350 KB), guardada en el
// telefono apenas el chofer la elige: si la pagina se recarga (telefono con
// poca memoria al volver de la camara, o se cerro la app) no la pierde. Se
// borra cuando llega al servidor o al cerrar sesion.
const blobADataUrl = (blob) => new Promise((resolve, reject) => {
  const lector = new FileReader()
  lector.onload = () => resolve(lector.result)
  lector.onerror = () => reject(lector.error)
  lector.readAsDataURL(blob)
})

const dataUrlABlob = (dataUrl) => {
  const [cabecera, datos] = String(dataUrl).split(',')
  const tipo = /data:([^;]+)/.exec(cabecera)?.[1] || 'image/jpeg'
  const binario = atob(datos || '')
  const bytes = new Uint8Array(binario.length)
  for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i)
  return new Blob([bytes], { type: tipo })
}

export const leerFotosLocales = (choferId) => {
  const guardadas = choferId ? leerLocal(claveFotos(choferId), {}) : {}
  const fotos = {}
  for (const [viajeId, dataUrl] of Object.entries(guardadas || {})) {
    try {
      fotos[viajeId] = dataUrlABlob(dataUrl)
    } catch {
      // foto danada: se ignora y el chofer la toma de nuevo
    }
  }
  return fotos
}

export const guardarFotoLocal = async (choferId, viajeId, blob) => {
  if (!choferId || !viajeId || !blob) return false
  try {
    const dataUrl = await blobADataUrl(blob)
    return guardarLocal(claveFotos(choferId), { ...leerLocal(claveFotos(choferId), {}), [viajeId]: dataUrl })
  } catch {
    return false
  }
}

export const borrarFotoLocal = (choferId, viajeId) => {
  if (!choferId) return
  const guardadas = { ...leerLocal(claveFotos(choferId), {}) }
  delete guardadas[viajeId]
  if (Object.keys(guardadas).length === 0) borrarLocal(claveFotos(choferId))
  else guardarLocal(claveFotos(choferId), guardadas)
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
