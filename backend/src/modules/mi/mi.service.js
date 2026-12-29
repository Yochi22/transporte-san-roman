const prisma = require('../../config/database')
const { aplicarReporteChofer } = require('../../services/reportes/aplicarReporte.service')
const combustibleService = require('../combustible/combustible.service')
const { guardarArchivo, eliminarArchivo } = require('../../utils/almacenamientoRelacionGastos')
const { retornoAbiertoWhere } = require('../../utils/retorno')

// Sedes de la empresa. Un "Disponible" en otro lugar es el chofer que no
// retorna y se queda en la ciudad donde descargo: el reporte lo dice claro.
const SEDES = ['TSR1', 'TSR2', 'Estacionamiento Cagua']
const textoDisponible = (ubicacion) => (
  SEDES.some((sede) => sede.toLowerCase() === ubicacion.toLowerCase())
    ? `Disponible: ${ubicacion}`
    : `Disponible en ${ubicacion} (se queda donde descargo, no retorna a la sede)`
)

const TIPOS_VALIDOS = new Set(['LLEGADA', 'CARGANDO', 'DESCARGADO', 'ESPERANDO_DOCUMENTOS', 'EN_RUTA', 'ESPERANDO_INSTRUCCIONES', 'EN_PERNOCTA', 'RETORNANDO', 'LIBRE', 'NOVEDAD', 'OTRO'])
// Pasos que solo marcan una hora en la parada, sin cambiar su estado.
const TIPOS_SOLO_HORA = new Set(['LLEGADA', 'ESPERANDO_DOCUMENTOS', 'EN_RUTA'])
const ESTADOS_PARADA_VALIDOS = new Set(['EN_CURSO', 'COMPLETADA'])
const TIPOS_CON_PARADA = new Set(['CARGANDO', 'DESCARGADO'])

const TEXTO_POR_DEFECTO = {
  LLEGADA: 'Llegue al sitio',
  ESPERANDO_DOCUMENTOS: 'Esperando documentos',
  EN_RUTA: 'En ruta hacia el destino',
  'CARGANDO:EN_CURSO': 'Estoy cargando',
  'CARGANDO:COMPLETADA': 'Lista la carga',
  'DESCARGADO:EN_CURSO': 'Estoy descargando',
  'DESCARGADO:COMPLETADA': 'Lista la descarga',
  ESPERANDO_INSTRUCCIONES: 'Esperando instrucciones',
}

const viajeChoferSelect = {
  id: true,
  codigo: true,
  camionId: true,
  choferId: true,
  estadoLogistico: true,
  createdAt: true,
  empresa: { select: { nombre: true } },
  camion: { select: { id: true, placa: true, tipoVehiculo: true } },
  unidades: { select: { camion: { select: { id: true, placa: true, tipoVehiculo: true } } } },
  paradas: {
    orderBy: { orden: 'asc' },
    select: {
      id: true,
      orden: true,
      tramo: true,
      tipo: true,
      lugar: true,
      ciudad: true,
      estado: true,
      fechaProgramada: true,
      cargarAlDescargar: true,
      llegadaAt: true,
      inicioAt: true,
      documentosAt: true,
      salidaAt: true,
      completadaAt: true,
    },
  },
  reportes: {
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: { id: true, tipoReporte: true, ubicacion: true, mensajeOriginal: true, origen: true, createdAt: true },
  },
  estadoFinanciero: true,
  relacionGastosSubidaAt: true,
  retornoInicioAt: true,
  retornoDestino: true,
  retornoFinAt: true,
  cerradoAt: true,
}

// El chofer solo debe ver la etapa actual (y las ya completadas). Las etapas
// futuras (ej. el destino de descarga) se ocultan hasta que le toque: a veces
// el propio operador aun no conoce o no cargo ese dato, igual que hoy pasa por
// WhatsApp (el aviso de agendamiento tampoco revela paradas que no sean la
// vigente al momento de cada reporte).
const ocultarEtapasFuturas = (paradas) => {
  const indiceActual = paradas.findIndex((parada) => parada.estado !== 'COMPLETADA')
  return paradas.map((parada, indice) => {
    if (indiceActual === -1 || indice <= indiceActual) return parada
    return {
      id: parada.id,
      orden: parada.orden,
      tramo: parada.tramo,
      tipo: parada.tipo,
      estado: parada.estado,
      lugar: null,
      ciudad: null,
      fechaProgramada: null,
      cargarAlDescargar: false,
      oculta: true,
    }
  })
}

// Antes del 9 de diciembre de 2026 la hora programada de carga se guardaba
// 4 horas corrida (ver parsearFechaHoraCaracas). Para no confundir a los
// choferes, la app no muestra la hora de los viajes agendados antes de esa
// fecha; los agendados despues la muestran normalmente.
const HORA_PROGRAMADA_CONFIABLE_DESDE = new Date('2026-12-09T04:00:00Z')

const sinHoraErrada = (viaje) => (viaje.createdAt >= HORA_PROGRAMADA_CONFIABLE_DESDE
  ? viaje
  : { ...viaje, paradas: viaje.paradas.map((parada) => ({ ...parada, fechaProgramada: null })) })

const obtenerMiViaje = async (choferId) => {
  const chofer = await prisma.chofer.findUniqueOrThrow({
    where: { id: choferId },
    select: { id: true, nombre: true, telefono: true, ubicacionActual: true },
  })
  const viajes = await prisma.viaje.findMany({
    // Un viaje liquidado mientras el chofer aun retorna le sigue apareciendo
    // hasta que marque "Llegamos / Disponible".
    where: { choferId, OR: [{ estadoLogistico: 'EN_CURSO' }, { estadoLogistico: { not: 'CANCELADO' }, ...retornoAbiertoWhere }] },
    orderBy: { createdAt: 'asc' },
    select: viajeChoferSelect,
  })
  return {
    chofer,
    viajes: viajes.map(sinHoraErrada).map((viaje) => ({ ...viaje, paradas: ocultarEtapasFuturas(viaje.paradas) })),
  }
}

// Un reporte guardado sin senal en el telefono llega despues con la hora en
// que el chofer lo hizo. Se acepta hasta 72 horas atras y nunca en el futuro
// ni antes de agendado el viaje; fuera de eso se usa la hora del servidor.
const MAX_HORAS_REPORTE_DIFERIDO = 72
const resolverFechaReporte = (ocurridoAt, viaje) => {
  const ahora = new Date()
  if (typeof ocurridoAt !== 'string' || !ocurridoAt) return ahora
  const fecha = new Date(ocurridoAt)
  if (Number.isNaN(fecha.getTime())) return ahora
  if (fecha > ahora) return ahora
  if (ahora - fecha > MAX_HORAS_REPORTE_DIFERIDO * 60 * 60 * 1000) return ahora
  if (viaje?.createdAt && fecha < viaje.createdAt) return new Date(viaje.createdAt)
  return fecha
}

const registrarReporte = async ({ choferId, viajeId, paradaId, tipoReporte, estadoParada, ubicacion, mensaje, ocurridoAt }, socketIO) => {
  if (!TIPOS_VALIDOS.has(tipoReporte)) {
    throw { status: 400, message: 'Tipo de reporte invalido' }
  }
  if (typeof viajeId !== 'string' || !viajeId.trim()) {
    throw { status: 400, message: 'Viaje requerido' }
  }
  if (mensaje !== undefined && mensaje !== null && (typeof mensaje !== 'string' || mensaje.length > 2000)) {
    throw { status: 400, message: 'El reporte es demasiado largo' }
  }
  if (ubicacion !== undefined && ubicacion !== null && (typeof ubicacion !== 'string' || ubicacion.length > 200)) {
    throw { status: 400, message: 'Ubicacion invalida' }
  }
  if ((tipoReporte === 'NOVEDAD' || tipoReporte === 'OTRO') && !mensaje?.trim()) {
    throw { status: 400, message: 'Escribe el reporte' }
  }
  if (tipoReporte === 'LIBRE' && !ubicacion?.trim()) {
    throw { status: 400, message: 'Escribe donde quedaron disponibles' }
  }
  if (tipoReporte === 'EN_PERNOCTA' && !ubicacion?.trim()) {
    throw { status: 400, message: 'Escribe donde vas a pernoctar' }
  }
  if (tipoReporte === 'RETORNANDO' && !ubicacion?.trim()) {
    throw { status: 400, message: 'Elige a que sede retornas' }
  }
  if (estadoParada && !ESTADOS_PARADA_VALIDOS.has(estadoParada)) {
    throw { status: 400, message: 'Estado de parada invalido' }
  }

  const chofer = await prisma.chofer.findUniqueOrThrow({ where: { id: choferId } })
  const viaje = await prisma.viaje.findFirst({
    where: { id: viajeId, choferId, OR: [{ estadoLogistico: 'EN_CURSO' }, { estadoLogistico: { not: 'CANCELADO' }, ...retornoAbiertoWhere }] },
    include: { paradas: { orderBy: { orden: 'asc' } }, unidades: true },
  })
  if (!viaje) {
    throw { status: 404, message: 'El viaje no existe o ya no esta en curso' }
  }
  if (tipoReporte === 'RETORNANDO' && viaje.paradas.some((parada) => parada.estado !== 'COMPLETADA')) {
    throw { status: 409, message: 'Termina la descarga antes de iniciar el retorno' }
  }

  let paradaIdFinal = null
  let estadoParadaFinal = null
  if (TIPOS_CON_PARADA.has(tipoReporte) && paradaId) {
    const parada = viaje.paradas.find((p) => p.id === paradaId)
    if (!parada) throw { status: 400, message: 'La parada no pertenece a este viaje' }
    paradaIdFinal = parada.id
    estadoParadaFinal = estadoParada || 'EN_CURSO'
  } else if (TIPOS_SOLO_HORA.has(tipoReporte) && paradaId) {
    const parada = viaje.paradas.find((p) => p.id === paradaId)
    if (!parada) throw { status: 400, message: 'La parada no pertenece a este viaje' }
    paradaIdFinal = parada.id
    // Salir de una pernocta la da por terminada; el chofer no tiene otro paso para ella.
    if (tipoReporte === 'EN_RUTA' && parada.tipo === 'PERNOCTA') estadoParadaFinal = 'COMPLETADA'
    // estadoParadaFinal queda null a proposito: llegar al sitio no cambia el
    // estado de la parada (sigue pendiente hasta Cargando/Descargando).
  }

  const mensajeOriginal = mensaje?.trim()
    || TEXTO_POR_DEFECTO[`${tipoReporte}:${estadoParadaFinal}`]
    || TEXTO_POR_DEFECTO[tipoReporte]
    || (tipoReporte === 'LIBRE' ? textoDisponible(ubicacion.trim()) : null)
    || (tipoReporte === 'EN_PERNOCTA' ? `Pernocta en ${ubicacion.trim()}` : null)
    || (tipoReporte === 'RETORNANDO' ? `Retornando a ${ubicacion.trim()}` : 'Reporte enviado desde la app')

  return aplicarReporteChofer({
    fecha: resolverFechaReporte(ocurridoAt, viaje),
    chofer,
    viaje,
    paradaId: paradaIdFinal,
    estadoParada: estadoParadaFinal,
    tipoReporte,
    ubicacion: ubicacion?.trim() || null,
    mensajeOriginal,
    procesadoPorIa: null,
    origen: 'APP',
    socketIO,
  })
}

// --- Combustible: el chofer carga sus propias lecturas y eventos, pero el
// modulo (combustible.service.js) es el mismo que usa el panel admin para
// supervisar/corregir - una sola fuente de verdad, igual que aplicarReporteChofer.

const camionConTanquesSelect = {
  id: true,
  placa: true,
  tipoVehiculo: true,
  configuracionCombustible: { select: { tanques: { select: { numero: true, capacidadLitros: true, requiereVarilla: true }, orderBy: { numero: 'asc' } } } },
}

// Solo expone unidades que ya tienen tanques configurados: si una unidad no
// tiene combustible configurado, abrir un control fallaria igual, mejor no
// ofrecerla en la app del chofer.
// Un viaje descargado sigue EN_CURSO hasta liquidarse, asi que la misma
// unidad puede estar en varios viajes del chofer: se asigna al mas reciente,
// que es el que el chofer ve en "En curso". Antes quedaba en el mas viejo y
// el combustible se mostraba en la pestana "Por liquidar".
const unidadesDeViajesActivos = async (choferId) => {
  const viajes = await prisma.viaje.findMany({
    where: { choferId, estadoLogistico: 'EN_CURSO' },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      camionId: true,
      camion: { select: camionConTanquesSelect },
      unidades: { select: { camion: { select: camionConTanquesSelect } } },
    },
  })
  const camionesPorId = new Map()
  for (const viaje of viajes) {
    const candidatos = viaje.unidades.length > 0 ? viaje.unidades.map((u) => u.camion) : [viaje.camion]
    for (const camion of candidatos.filter((c) => c?.configuracionCombustible?.tanques?.length > 0)) {
      if (!camionesPorId.has(camion.id)) {
        camionesPorId.set(camion.id, {
          id: camion.id,
          placa: camion.placa,
          tipoVehiculo: camion.tipoVehiculo,
          tanques: camion.configuracionCombustible.tanques,
          viajeId: viaje.id,
        })
      }
    }
  }
  return [...camionesPorId.values()]
}

const obtenerMiCombustible = async (choferId) => {
  const unidades = await unidadesDeViajesActivos(choferId)
  // Cualquier control abierto de una unidad de su propio viaje activo cuenta
  // como "abierto" para el chofer, aunque lo haya abierto operaciones/admin
  // como respaldo sin asignarle chofer todavia (ver requerirControlPropio).
  const controlesAbiertos = await combustibleService.obtenerControlesAbiertosPorCamiones(unidades.map((u) => u.id))
  return { controlesAbiertos, unidadesDisponibles: unidades }
}

const abrirMiControlCombustible = async (choferId, datos, actorUsuarioId) => {
  const unidades = await unidadesDeViajesActivos(choferId)
  const unidad = unidades.find((u) => u.id === datos.camionId)
  if (!unidad) throw { status: 403, message: 'Esa unidad no corresponde a tu viaje activo' }

  return combustibleService.abrirControl({
    viajeId: unidad.viajeId,
    camionId: unidad.id,
    choferId,
    odometroInicial: datos.odometroInicial,
    lecturas: datos.lecturas,
    creadoPorId: actorUsuarioId || null,
  })
}

const requerirControlPropio = async (choferId, controlId) => {
  const control = await combustibleService.obtenerControl(controlId)
  if (control.chofer?.id === choferId) return control
  if (control.chofer) throw { status: 403, message: 'Ese control de combustible no te pertenece' }

  // Sin chofer asignado todavia (lo abrio operaciones/admin como respaldo): si
  // la unidad es de un viaje activo de este chofer, puede operarlo y queda
  // asignado a el desde este momento (igual que si lo hubiera abierto el).
  const unidades = await unidadesDeViajesActivos(choferId)
  if (!unidades.some((unidad) => unidad.id === control.camion.id)) {
    throw { status: 403, message: 'Ese control de combustible no te pertenece' }
  }
  await prisma.controlCombustible.update({ where: { id: controlId }, data: { choferId } })
  return control
}

// Desde la app el chofer solo registra recargas. Las transferencias entre
// unidades tocan el control de otra unidad (evento espejo) y son cosa de
// operaciones. El tope de litros es la capacidad total de la unidad.
const TIPOS_EVENTO_CHOFER = new Set(['RECARGA_TRANSPORTE', 'RECARGA_ESTACION'])

const registrarMiEventoCombustible = async (choferId, controlId, datos, actorUsuarioId) => {
  const control = await requerirControlPropio(choferId, controlId)
  if (!TIPOS_EVENTO_CHOFER.has(datos?.tipo)) {
    throw { status: 400, message: 'Desde la app solo puedes registrar recargas. Las transferencias las registra operaciones.' }
  }
  const configuracion = await prisma.configuracionCombustibleCamion.findUnique({
    where: { camionId: control.camion.id },
    select: { tanques: { select: { capacidadLitros: true } } }
  })
  const capacidadTotal = (configuracion?.tanques || []).reduce((total, tanque) => total + tanque.capacidadLitros, 0)
  const litros = Number(datos.litros)
  if (capacidadTotal > 0 && litros > capacidadTotal) {
    throw { status: 400, message: `La recarga no puede superar la capacidad total de la unidad (${capacidadTotal} L)` }
  }
  return combustibleService.registrarEvento(controlId, { tipo: datos.tipo, litros, ubicacion: datos.ubicacion, observacion: datos.observacion }, actorUsuarioId || null)
}

const cerrarMiControlCombustible = async (choferId, controlId, datos, actorUsuarioId) => {
  await requerirControlPropio(choferId, controlId)
  return combustibleService.cerrarControl(controlId, datos, actorUsuarioId || null)
}

// Historico de sus propios controles cerrados, para que el chofer vea si su
// desempeno viene saliendo optimo/deficiente/critico en sus ultimos viajes.
const obtenerMiHistoricoCombustible = async (choferId, { page, pageSize } = {}) => {
  return combustibleService.listarControles({ choferId, estado: 'CERRADO', page, pageSize })
}

// Foto de la relacion de gastos, normalmente subida al marcar "disponible"
// al volver. Se puede resubir mientras el viaje no este liquidado (el admin
// aun podria pedir una foto mas clara); una vez liquidado queda fijo, igual
// que el resto de los datos financieros del viaje.
const subirMiRelacionGastos = async (choferId, viajeId, archivo) => {
  if (!archivo) throw { status: 400, message: 'Falta la imagen' }
  const viaje = await prisma.viaje.findFirst({
    where: { id: viajeId, choferId },
    select: { id: true, estadoFinanciero: true, relacionGastosArchivo: true }
  })
  if (!viaje) throw { status: 404, message: 'Ese viaje no te pertenece' }
  if (viaje.estadoFinanciero === 'LIQUIDADO') {
    throw { status: 409, message: 'Este viaje ya fue liquidado, no se puede cambiar la relacion de gastos' }
  }

  const nombreArchivo = await guardarArchivo(archivo.buffer, archivo.mimetype)
  const anterior = viaje.relacionGastosArchivo

  const actualizado = await prisma.viaje.update({
    where: { id: viajeId },
    data: { relacionGastosArchivo: nombreArchivo, relacionGastosSubidaAt: new Date() },
    select: { relacionGastosSubidaAt: true }
  })

  // Si estaba resubiendo (ej. foto borrosa), elimina la anterior del disco
  // despues de que la nueva ya quedo guardada, para no dejar huerfanos.
  if (anterior) await eliminarArchivo(anterior)

  return actualizado
}

module.exports = {
  obtenerMiViaje,
  registrarReporte,
  obtenerMiCombustible,
  abrirMiControlCombustible,
  registrarMiEventoCombustible,
  cerrarMiControlCombustible,
  obtenerMiHistoricoCombustible,
  subirMiRelacionGastos,
}
