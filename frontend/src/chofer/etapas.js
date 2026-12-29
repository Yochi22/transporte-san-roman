import { UBICACIONES_DISPONIBLE } from '../lib/formato'

// Pasos que el chofer reporta en cada etapa del viaje, en orden. Cada paso
// sabe si ya se hizo (con su hora) y que reporte envia al tocarlo. La carga
// termina al salir hacia el destino; la espera de documentos es opcional.

const avanzoDespues = (paradas, indice) => paradas.slice(indice + 1).some((parada) => (
  parada.llegadaAt || parada.salidaAt || parada.estado !== 'PENDIENTE'
))

export const TEMA_ETAPA = {
  CARGA: { nombre: 'Carga', fondo: 'bg-tsr-navy', texto: 'text-tsr-navy', anillo: 'border-tsr-navy', tinte: 'bg-tsr-navy-50' },
  DESCARGA: { nombre: 'Descarga', fondo: 'bg-tsr-sky-strong', texto: 'text-tsr-sky-strong', anillo: 'border-tsr-sky-strong', tinte: 'bg-tsr-sky-50' },
  PERNOCTA: { nombre: 'Pernocta', fondo: 'bg-stone-600', texto: 'text-stone-700', anillo: 'border-stone-600', tinte: 'bg-stone-100' },
}

export const pasosDeParada = (parada, paradas, indice) => {
  const despues = avanzoDespues(paradas, indice)
  const empezo = parada.estado !== 'PENDIENTE'
  const termino = parada.estado === 'COMPLETADA'
  const llegada = {
    clave: 'llegada',
    etiqueta: parada.tipo === 'PERNOCTA' ? 'Llegué a la pernocta' : 'Llegué al sitio',
    hecho: Boolean(parada.llegadaAt) || empezo || despues,
    hora: parada.llegadaAt,
    opcional: true,
    payload: { tipoReporte: 'LLEGADA' },
  }

  if (parada.tipo === 'PERNOCTA') {
    return [llegada, {
      clave: 'salida',
      etiqueta: 'Salí de la pernocta',
      hecho: termino || Boolean(parada.salidaAt) || despues,
      hora: parada.salidaAt || parada.completadaAt,
      payload: { tipoReporte: 'EN_RUTA' },
    }]
  }

  const esCarga = parada.tipo === 'CARGA'
  const pasos = [
    llegada,
    {
      clave: 'inicio',
      etiqueta: esCarga ? 'Empieza la carga' : 'Empieza la descarga',
      hecho: empezo || despues,
      hora: parada.inicioAt,
      opcional: true,
      payload: { tipoReporte: esCarga ? 'CARGANDO' : 'DESCARGADO', estadoParada: 'EN_CURSO' },
    },
    {
      clave: 'fin',
      etiqueta: esCarga ? 'Carga terminada' : 'Descarga terminada',
      hecho: termino || despues,
      hora: parada.completadaAt,
      payload: { tipoReporte: esCarga ? 'CARGANDO' : 'DESCARGADO', estadoParada: 'COMPLETADA' },
    },
  ]
  if (!esCarga) return pasos
  return [
    ...pasos,
    {
      clave: 'documentos',
      etiqueta: 'Esperando documentos',
      hecho: Boolean(parada.documentosAt || parada.salidaAt) || despues,
      hora: parada.documentosAt,
      opcional: true,
      payload: { tipoReporte: 'ESPERANDO_DOCUMENTOS' },
    },
    {
      clave: 'salida',
      etiqueta: 'En ruta hacia el destino',
      hecho: Boolean(parada.salidaAt) || despues,
      hora: parada.salidaAt,
      payload: { tipoReporte: 'EN_RUTA' },
    },
  ]
}

// Etapas del viaje con su estado: 'hecha', 'actual' o 'pendiente'. La etapa
// actual es la primera con algun paso sin hacer.
export const etapasDelViaje = (viaje) => {
  const paradas = viaje.paradas || []
  let actualEncontrada = false
  return paradas.map((parada, indice) => {
    const pasos = pasosDeParada(parada, paradas, indice)
    const completa = pasos.every((paso) => paso.hecho)
    let estado = 'pendiente'
    if (completa && !actualEncontrada) estado = 'hecha'
    else if (!actualEncontrada) {
      estado = 'actual'
      actualEncontrada = true
    }
    const siguiente = pasos.find((paso) => !paso.hecho) || null
    // Un paso opcional se puede saltar: se ofrece tambien el que le sigue.
    const alternativo = siguiente?.opcional ? pasos[pasos.indexOf(siguiente) + 1] || null : null
    return { parada, indice, pasos, estado, siguiente, alternativo }
  })
}

// Ciudad de la ultima descarga ya hecha: el chofer puede quedar disponible
// alli (no siempre vuelve a una sede) y salir de ahi al proximo viaje.
export const ciudadUltimaDescarga = (viaje) => {
  const descarga = (viaje.paradas || [])
    .filter((parada) => parada.tipo === 'DESCARGA' && parada.estado === 'COMPLETADA' && parada.ciudad?.trim())
    .sort((a, b) => a.orden - b.orden)
    .pop()
  const ciudad = descarga?.ciudad.trim()
  if (!ciudad || UBICACIONES_DISPONIBLE.some((sede) => sede.toLowerCase() === ciudad.toLowerCase())) return null
  return ciudad
}
