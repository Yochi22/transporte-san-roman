const service = require('./viajes.service')
const prisma = require('../../config/database')
const { ok, error } = require('../../utils/respuesta')
const { enviarMensaje } = require('../../services/messaging/whatsapp')
const { rutaCompleta, contentTypeDeArchivo } = require('../../utils/almacenamientoRelacionGastos')

const filtrarFinanzas = (valor, rol) => {
  if (rol === 'ADMIN' || !valor) return valor
  if (Array.isArray(valor)) return valor.map((item) => filtrarFinanzas(item, rol))
  if (valor.items) return { ...valor, items: filtrarFinanzas(valor.items, rol) }

  const {
    viaticosDepositados,
    viaticosGastados,
    fechaLiquidacion,
    numeroGuia,
    gastos,
    ...viaje
  } = valor
  return viaje
}

const listar = async (req, res) => {
  const viajes = await service.listar(req.query)
  return ok(res, filtrarFinanzas(viajes, req.usuario.rol))
}

const obtener = async (req, res) => {
  const viaje = await service.obtener(req.params.id)
  return ok(res, filtrarFinanzas(viaje, req.usuario.rol))
}

const crear = async (req, res) => {
  const viaje = await service.crear(req.body, req.usuario.id)
  await notificarAgendamiento(viaje)
  return ok(res, filtrarFinanzas(viaje, req.usuario.rol), 'Viaje creado', 201)
}

const listarArchivo = async (req, res) => {
  const archivo = await service.listarArchivo(req.query)
  return ok(res, filtrarFinanzas(archivo, req.usuario.rol))
}

const notificarAgendamiento = async (viaje) => {
  const chofer = await prisma.chofer.findUnique({
    where: { id: viaje.choferId },
    select: { whatsappChatId: true }
  })
  if (!chofer?.whatsappChatId) return
  const numeroTramo = viaje.tramoAgregado || 1
  const esNuevoTramo = Boolean(viaje.tramoAgregado)
  const paradasDelAviso = viaje.paradas.filter((parada) => (parada.tramo || 1) === numeroTramo)
  const paradas = paradasDelAviso.map((parada, index) => {
    const hora = parada.fechaProgramada
      ? ` - ${new Date(parada.fechaProgramada).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Caracas' })}`
      : parada.cargarAlDescargar
        ? ' - AL DESCARGAR el viaje anterior'
        : ''
    const tipo = parada.tipo === 'CARGA' ? 'Carga' : parada.tipo === 'DESCARGA' ? 'Descarga' : 'Pernocta'
    return `${index + 1}. ${tipo}: ${parada.lugar}, ${parada.ciudad}${hora}`
  })
  if (paradas.length === 0) paradas.push('Ruta por confirmar')

  const unidades = (viaje.unidades || [])
    .map((unidad) => `${unidad.camion?.placa || ''}${unidad.camion?.tipoVehiculo ? ` (${unidad.camion.tipoVehiculo})` : ''}`.trim())
    .filter(Boolean)
  if (unidades.length === 0 && viaje.camion?.placa) unidades.push(viaje.camion.placa)

  const mensaje = [
    esNuevoTramo ? 'NUEVO TRAMO ASIGNADO' : 'NUEVO VIAJE ASIGNADO',
    '--------------------',
    `Viaje: ${viaje.codigo}`,
    `Empresa: ${viaje.empresa?.nombre || 'Por confirmar'}`,
    `Tramo: ${numeroTramo}`,
    `Unidades: ${unidades.length > 0 ? unidades.join(' + ') : 'Por confirmar'}`,
    '',
    esNuevoTramo ? 'Ruta del nuevo tramo:' : 'Ruta del viaje:',
    ...paradas,
    '',
    '--------------------',
    'Opciones de reporte:',
    '1 - Cargando',
    '2 - Lista la carga',
    '3 - Descargando',
    '4 - Lista la descarga',
    '5 - En pernocta',
    '6 - Esperando instrucciones',
    '7 - Reportar novedad',
    '',
    'Tambien puedes escribir, enviar una nota de voz o una foto con descripcion.'
  ].join('\n')

  try {
    await enviarMensaje(chofer.whatsappChatId, mensaje)
  } catch (error) {
    console.error('No se pudo notificar el agendamiento por WhatsApp:', error.message)
  }
}

const actualizarParada = async (req, res) => {
  const parada = await service.actualizarParada(req.params.id, req.params.paradaId, req.body.estado)
  return ok(res, parada, 'Estado de parada actualizado')
}

const apagarAlarmaEspera = async (req, res) => {
  const parada = await service.apagarAlarmaEspera(req.params.id, req.params.paradaId, req.usuario.nombre || null)
  // Asi la alarma deja de sonar tambien en los demas paneles abiertos.
  req.app.get('io')?.emit('viaje_actualizado', { viajeId: req.params.id })
  return ok(res, parada, 'Alarma apagada')
}

const marcarLlegadaParada = async (req, res) => {
  const parada = await service.marcarLlegadaParada(req.params.id, req.params.paradaId)
  return ok(res, parada, 'Llegada registrada')
}

const actualizarRuta = async (req, res) => {
  const viaje = await service.actualizarRuta(req.params.id, req.body.paradas)
  return ok(res, filtrarFinanzas(viaje, req.usuario.rol), 'Ruta actualizada')
}

const cancelar = async (req, res) => {
  const viaje = await service.cancelar(req.params.id)
  return ok(res, filtrarFinanzas(viaje, req.usuario.rol), 'Viaje cancelado')
}

const recargarViaticos = async (req, res) => {
  const { monto } = req.body
  const viaje = await service.recargarViaticos(req.params.id, monto)
  return ok(res, viaje, 'Viaticos en Bs recargados')
}

const confirmarDocumentacion = async (req, res) => {
  const viaje = await service.confirmarDocumentacion(req.params.id)
  return ok(res, viaje, 'Documentacion confirmada')
}

const cerrar = async (req, res) => {
  const { numeroGuia } = req.body
  const soloLogistica = req.body.soloLogistica === true
  if (!soloLogistica && req.usuario.rol !== 'ADMIN') {
    return error(res, 'Solo un administrador puede liquidar viajes', 403)
  }
  const viaje = await service.cerrar(req.params.id, soloLogistica, numeroGuia, req.usuario.nombre || null)
  const mensaje = soloLogistica ? 'Viaje completado logisticamente' : 'Viaje cerrado y liquidado completamente'
  return ok(res, filtrarFinanzas(viaje, req.usuario.rol), mensaje)
}

const enviarALiquidar = async (req, res) => {
  const viaje = await service.enviarALiquidar(req.params.id, req.usuario.nombre || null)
  return ok(res, filtrarFinanzas(viaje, req.usuario.rol), 'Viaje cerrado y enviado a liquidar')
}

const listarPendientesLiquidacion = async (req, res) => {
  const pendientes = await service.listarPendientesLiquidacion(req.query)
  return ok(res, pendientes)
}

const obtenerRelacionGastos = async (req, res) => {
  const nombreArchivo = await service.obtenerArchivoRelacionGastos(req.params.id)
  res.set('Content-Type', contentTypeDeArchivo(nombreArchivo))
  res.set('Cache-Control', 'private, max-age=3600')
  res.sendFile(rutaCompleta(nombreArchivo), (err) => {
    if (err && !res.headersSent) error(res, 'No se pudo leer la imagen', 404)
  })
}

module.exports = {
  listar,
  listarArchivo,
  obtener,
  crear,
  actualizarRuta,
  cancelar,
  actualizarParada,
  marcarLlegadaParada,
  cerrar,
  enviarALiquidar,
  apagarAlarmaEspera,
  listarPendientesLiquidacion,
  recargarViaticos,
  confirmarDocumentacion,
  obtenerRelacionGastos
}
