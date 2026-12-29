const prisma = require('../../config/database')

const { retornoAbiertoWhere, ocupaRecursosWhere, deUnidadWhere, cerrarRetornos, cerrarViajesTerminados } = require('../../utils/retorno')

/**
 * Aplica un reporte operativo de un chofer (WhatsApp o app) de forma identica:
 * marca la parada correspondiente, registra el ReporteChofer, cierra paradas/viajes
 * cuando el tipo es LIBRE o ESPERANDO_INSTRUCCIONES sin pendientes, y recalcula el
 * estado de chofer/camion. Es la unica fuente de verdad para esta maquina de estados;
 * tanto mensajes.handler.js (WhatsApp) como el modulo /api/mi (app) llaman aqui.
 */
const aplicarReporteChofer = async ({
  chofer,
  viaje,
  paradaId = null,
  estadoParada = null,
  tipoReporte,
  ubicacion = null,
  mensajeOriginal,
  procesadoPorIa = null,
  origen = 'WHATSAPP',
  socketIO = null,
  // Momento real del reporte. La app del chofer lo envia cuando el reporte se
  // guardo sin senal y se manda despues; WhatsApp siempre usa la hora actual.
  fecha = new Date(),
}) => {
  const paradaValida = paradaId ? viaje.paradas.find((p) => p.id === paradaId) : null
  const paradaIdFinal = paradaValida ? paradaValida.id : null
  const estadoParadaFinal = paradaIdFinal ? estadoParada : null

  const { reporte, viajesCompletados, viajesPendientesLiquidacion, retornoAbierto } = await prisma.$transaction(async (tx) => {
    if (paradaIdFinal && estadoParadaFinal) {
      await tx.parada.update({
        where: { id: paradaIdFinal },
        data: {
          estado: estadoParadaFinal,
          completadaAt: estadoParadaFinal === 'COMPLETADA' ? fecha : undefined,
        },
      })
    }

    // LLEGADA no cambia el estado de la parada (sigue PENDIENTE hasta que
    // reporte Cargando/Descargando): solo marca la hora de llegada al sitio,
    // para poder auditar cuanto tiempo paso desde que llego hasta que empezo
    // a cargar/descargar y hasta que termino. Se marca una sola vez: el
    // "where: llegadaAt: null" lo hace atomico, sin depender de si la copia
    // de `viaje` recibida por el llamador estaba fresca.
    if (tipoReporte === 'LLEGADA' && paradaIdFinal) {
      await tx.parada.updateMany({
        where: { id: paradaIdFinal, llegadaAt: null },
        data: { llegadaAt: fecha },
      })
    }

    // Igual que la llegada, cada paso se marca una sola vez y no cambia el
    // estado de la parada: el inicio de la carga/descarga, la espera de
    // documentos y la salida hacia el destino (estos dos, al terminar la carga).
    if (paradaIdFinal && estadoParadaFinal) {
      await tx.parada.updateMany({ where: { id: paradaIdFinal, inicioAt: null }, data: { inicioAt: fecha } })
    }
    if (tipoReporte === 'ESPERANDO_DOCUMENTOS' && paradaIdFinal) {
      await tx.parada.updateMany({ where: { id: paradaIdFinal, documentosAt: null }, data: { documentosAt: fecha } })
    }
    if (tipoReporte === 'EN_RUTA' && paradaIdFinal) {
      await tx.parada.updateMany({ where: { id: paradaIdFinal, salidaAt: null }, data: { salidaAt: fecha } })
    }

    const reporte = await tx.reporteChofer.create({
      data: {
        createdAt: fecha,
        viajeId: viaje.id,
        choferId: chofer.id,
        paradaId: paradaIdFinal,
        mensajeOriginal,
        tipoReporte,
        ubicacion,
        procesadoPorIa,
        origen,
      },
    })

    // RETORNANDO: abre el retorno hacia la sede elegida, solo si el viaje ya
    // no tiene paradas pendientes (por WhatsApp puede llegar antes de tiempo:
    // en ese caso queda como un reporte mas). Repetirlo cambia el destino.
    let retornoAbierto = false
    if (tipoReporte === 'RETORNANDO') {
      const pendientes = await tx.parada.count({ where: { viajeId: viaje.id, estado: { not: 'COMPLETADA' } } })
      if (pendientes === 0) {
        const yaAbierto = await tx.viaje.count({ where: { id: viaje.id, ...retornoAbiertoWhere } })
        await tx.viaje.update({
          where: { id: viaje.id },
          data: yaAbierto
            ? { retornoDestino: ubicacion || undefined }
            : { retornoInicioAt: fecha, retornoDestino: ubicacion, retornoFinAt: null, retornoCierre: null },
        })
        retornoAbierto = true
      }
    }

    let viajesCompletados = []
    if (tipoReporte === 'ESPERANDO_INSTRUCCIONES') {
      const paradasPendientes = await tx.parada.count({
        where: { viajeId: viaje.id, estado: { not: 'COMPLETADA' } },
      })
      if (paradasPendientes === 0) {
        await tx.viaje.update({
          where: { id: viaje.id },
          data: { estadoLogistico: 'EN_CURSO', fechaCierre: fecha },
        })
        viajesCompletados = [viaje.id]
      }
    }

    // Unidades de los viajes que este reporte deja terminados. Un LIBRE cierra
    // todos los viajes abiertos del chofer, no solo el de la tarjeta donde
    // marco "Disponible": sus unidades tambien quedan en la ubicacion reportada.
    let unidadesCerradasPorLibre = []
    if (tipoReporte === 'LIBRE') {
      const abiertos = await tx.viaje.findMany({
        where: { choferId: chofer.id, estadoLogistico: 'EN_CURSO', paradas: { some: { estado: { not: 'COMPLETADA' } } } },
        select: { camionId: true, unidades: { select: { camionId: true } } },
      })
      // Tambien las unidades de los viajes que venian retornando: llegan con el chofer.
      const retornando = await tx.viaje.findMany({
        where: { choferId: chofer.id, ...retornoAbiertoWhere },
        select: { camionId: true, unidades: { select: { camionId: true } } },
      })
      unidadesCerradasPorLibre = [...abiertos, ...retornando].flatMap((v) => [v.camionId, ...v.unidades.map((u) => u.camionId)])
      await cerrarRetornos(tx, { choferId: chofer.id, motivo: 'LLEGADA', fecha, ubicacion })
      const viajesChofer = await tx.viaje.findMany({
        where: { choferId: chofer.id, estadoLogistico: 'EN_CURSO' },
        select: { id: true },
      })
      const ids = viajesChofer.map((v) => v.id)
      await tx.parada.updateMany({
        where: { viajeId: { in: ids }, estado: { not: 'COMPLETADA' } },
        data: { estado: 'COMPLETADA', completadaAt: fecha },
      })
      await tx.viaje.updateMany({
        where: { id: { in: ids } },
        data: { estadoLogistico: 'EN_CURSO', fechaCierre: fecha },
      })
      viajesCompletados = ids
      // "Disponible" deja listos para liquidar todos sus viajes terminados.
      await cerrarViajesTerminados(tx, { choferId: chofer.id, motivo: 'DISPONIBLE', fecha })
    }

    const viajesActualizados = await tx.viaje.findMany({
      where: { choferId: chofer.id, estadoLogistico: 'EN_CURSO' },
      include: { paradas: true },
    })

    if (viajesActualizados.length > 0 && viajesActualizados.every((v) => v.paradas.every((p) => p.estado === 'COMPLETADA'))) {
      await tx.viaje.updateMany({
        where: { id: { in: viajesActualizados.map((v) => v.id) } },
        data: { estadoLogistico: 'EN_CURSO', fechaCierre: fecha },
      })
      viajesCompletados = [...new Set([...viajesCompletados, ...viajesActualizados.map((v) => v.id)])]
    }

    // En RETORNANDO la ubicacion es la sede de destino, no donde esta.
    const ubicacionReal = tipoReporte === 'RETORNANDO' ? null : ubicacion
    const dataChofer = {
      ubicacionActual: ubicacionReal || chofer.ubicacionActual,
      ultimoReporteAt: fecha,
    }
    // Un retorno abierto cuenta como trabajo: el chofer sigue en la via.
    const [viajesChoferRestantes, viajesCamionRestantes, retornosChofer] = await Promise.all([
      tx.viaje.count({ where: { choferId: chofer.id, ...ocupaRecursosWhere } }),
      tx.viaje.count({ where: { AND: [ocupaRecursosWhere, deUnidadWhere(viaje.camionId)] } }),
      tx.viaje.count({ where: { choferId: chofer.id, ...retornoAbiertoWhere } }),
    ])
    const esperaSinRetorno = tipoReporte === 'ESPERANDO_INSTRUCCIONES' && retornosChofer === 0

    if (retornoAbierto) {
      // La sede elegida es el destino, no donde esta: no se marca como si ya hubiera llegado.
      dataChofer.estado = 'EN_RUTA'
      dataChofer.ubicacionActual = ubicacion ? `Retornando a ${ubicacion}` : 'Retornando'
    } else if (tipoReporte === 'LIBRE' || esperaSinRetorno || viajesChoferRestantes === 0) {
      dataChofer.estado = 'DISPONIBLE'
      if (tipoReporte === 'LIBRE') dataChofer.ubicacionActual = ubicacion || 'Sede Barquisimeto'
    }

    await tx.chofer.update({
      where: { id: chofer.id },
      data: dataChofer,
    })

    const unidadIds = [...new Set([viaje.camionId, ...(viaje.unidades || []).map((unidad) => unidad.camionId), ...unidadesCerradasPorLibre].filter(Boolean))]
    await tx.camion.updateMany({
      where: { id: { in: unidadIds }, estado: { not: 'EN_TALLER' } },
      data: {
        ubicacionActual: retornoAbierto ? dataChofer.ubicacionActual : (ubicacionReal || chofer.ubicacionActual),
        estado: retornoAbierto
          ? 'EN_RUTA'
          : tipoReporte === 'LIBRE' || esperaSinRetorno || viajesCamionRestantes === 0
            ? 'DISPONIBLE'
            : undefined,
      },
    })

    const viajesPendientesLiquidacion =
      tipoReporte === 'LIBRE'
        ? await tx.viaje.count({
            where: {
              choferId: chofer.id,
              estadoFinanciero: 'PENDIENTE',
              paradas: { every: { estado: 'COMPLETADA' } },
            },
          })
        : 0

    return { reporte, viajesCompletados, viajesPendientesLiquidacion, retornoAbierto }
  })

  if (socketIO) {
    socketIO.emit('reporte:nuevo', {
      reporte,
      chofer: { id: chofer.id, nombre: chofer.nombre, telefono: chofer.telefono },
      viaje: { codigo: viaje.codigo, id: viaje.id },
      parada: paradaIdFinal ? { id: paradaIdFinal, estado: estadoParadaFinal } : null,
      mensaje: `${chofer.nombre}: ${procesadoPorIa || mensajeOriginal}`,
    })

    if (tipoReporte === 'ESPERANDO_INSTRUCCIONES') {
      socketIO.emit('operaciones:alerta', {
        tipo: viajesCompletados.length > 0 ? 'VIAJES_COMPLETADOS' : 'CHOFER_ESPERA_INSTRUCCIONES',
        chofer: { id: chofer.id, nombre: chofer.nombre },
        ubicacion,
        viajesCompletados,
      })
    }

    if (tipoReporte === 'NOVEDAD') {
      socketIO.emit('operaciones:alerta', {
        tipo: 'NOVEDAD_VIAJE',
        mensaje: `Novedad de ${chofer.nombre} en ${viaje.codigo}: ${mensajeOriginal}`,
        chofer: { id: chofer.id, nombre: chofer.nombre },
        viaje: { id: viaje.id, codigo: viaje.codigo },
        ubicacion,
      })
    }

    if (retornoAbierto) {
      socketIO.emit('operaciones:alerta', {
        tipo: 'CHOFER_RETORNANDO',
        mensaje: `${chofer.nombre} va retornando${ubicacion ? ` a ${ubicacion}` : ''} (${viaje.codigo})`,
        chofer: { id: chofer.id, nombre: chofer.nombre },
        viaje: { id: viaje.id, codigo: viaje.codigo },
        ubicacion,
      })
    }

    if (tipoReporte === 'LIBRE') {
      socketIO.emit('operaciones:alerta', {
        tipo: 'CHOFER_LIBRE',
        mensaje: `Chofer ${chofer.nombre} llego a sede. Viajes pendientes de liquidacion: ${viajesPendientesLiquidacion}`,
        chofer: { id: chofer.id, nombre: chofer.nombre },
        ubicacion: ubicacion || 'Barquisimeto',
        viajesPendientesLiquidacion,
      })
    }
  }

  return { reporte, viajesCompletados, viajesPendientesLiquidacion, paradaIdFinal, estadoParadaFinal, retornoAbierto }
}

module.exports = { aplicarReporteChofer }
