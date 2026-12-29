// Retorno a la base: despues de la ultima descarga el chofer marca
// "Retornando" y elige la sede (TSR1, TSR2, Cagua). Mientras el retorno siga
// abierto, chofer y unidades siguen EN_RUTA aunque el viaje ya no tenga
// paradas pendientes (y aunque ya se haya liquidado). Se cierra al marcar
// "Llegamos / Disponible" o al agendarles otro viaje.

const retornoAbiertoWhere = { retornoInicioAt: { not: null }, retornoFinAt: null }

// Viajes con trabajo pendiente o con un retorno abierto: lo que mantiene a un
// chofer o una unidad EN_RUTA.
const ocupaRecursosWhere = {
  OR: [
    { estadoLogistico: 'EN_CURSO', paradas: { some: { estado: { not: 'COMPLETADA' } } } },
    { estadoLogistico: { not: 'CANCELADO' }, ...retornoAbiertoWhere },
  ],
}

const deUnidadWhere = (camionId) => ({ OR: [{ camionId }, { unidades: { some: { camionId } } }] })

// Cierra los retornos abiertos del chofer y/o de las unidades indicadas.
// motivo: LLEGADA (marco disponible) o NUEVO_VIAJE (le agendaron otro viaje).
const cerrarRetornos = async (tx, { choferId = null, unidadIds = [], viajeIds = [], motivo, fecha = new Date(), ubicacion = null }) => {
  const condiciones = []
  if (choferId) condiciones.push({ choferId })
  if (unidadIds.length > 0) {
    condiciones.push({ camionId: { in: unidadIds } }, { unidades: { some: { camionId: { in: unidadIds } } } })
  }
  if (viajeIds.length > 0) condiciones.push({ id: { in: viajeIds } })
  if (condiciones.length === 0) return 0
  const abiertos = await tx.viaje.findMany({
    where: { ...retornoAbiertoWhere, OR: condiciones },
    select: { id: true, choferId: true, camionId: true, unidades: { select: { camionId: true } } },
  })
  if (abiertos.length === 0) return 0
  await tx.viaje.updateMany({
    where: { id: { in: abiertos.map((v) => v.id) } },
    data: { retornoFinAt: fecha, retornoCierre: motivo, ...(ubicacion ? { retornoDestino: ubicacion } : {}) },
  })
  if (motivo === 'NUEVO_VIAJE') {
    // Ya no va a la sede: "Retornando a TSR1" dejaria una ubicacion falsa.
    const choferIds = [...new Set(abiertos.map((v) => v.choferId))]
    const camionIds = [...new Set(abiertos.flatMap((v) => [v.camionId, ...v.unidades.map((u) => u.camionId)]))]
    const viejaUbicacion = { ubicacionActual: { startsWith: 'Retornando' } }
    await tx.chofer.updateMany({ where: { id: { in: choferIds }, ...viejaUbicacion }, data: { ubicacionActual: 'En ruta' } })
    await tx.camion.updateMany({ where: { id: { in: camionIds }, ...viejaUbicacion }, data: { ubicacionActual: 'En ruta' } })
  }
  return abiertos.length
}

// Viaje terminado y listo para liquidar (ver Viaje.cerradoAt). "Por cerrar":
// paradas completas, sin liquidar y sin cerradoAt.
const terminadoWhere = { estadoLogistico: { not: 'CANCELADO' }, paradas: { every: { estado: 'COMPLETADA' } } }
const porLiquidarWhere = { ...terminadoWhere, estadoFinanciero: 'PENDIENTE', cerradoAt: { not: null } }
const porCerrarWhere = { ...terminadoWhere, estadoFinanciero: 'PENDIENTE', cerradoAt: null }
const SIN_CIERRE = { cerradoAt: null, cerradoMotivo: null, cerradoPorNombre: null }

// Marca como cerrados los viajes ya terminados del chofer y/o de las unidades
// (o los indicados), salvo los que siguen retornando. motivo: DISPONIBLE,
// NUEVO_VIAJE, OFICINA o LIQUIDADO.
const cerrarViajesTerminados = async (tx, { choferId = null, unidadIds = [], viajeIds = [], excluirIds = [], motivo, fecha = new Date(), porNombre = null }) => {
  const condiciones = []
  if (choferId) condiciones.push({ choferId })
  if (unidadIds.length > 0) {
    condiciones.push({ camionId: { in: unidadIds } }, { unidades: { some: { camionId: { in: unidadIds } } } })
  }
  if (viajeIds.length > 0) condiciones.push({ id: { in: viajeIds } })
  if (condiciones.length === 0) return 0
  const resultado = await tx.viaje.updateMany({
    where: {
      AND: [
        porCerrarWhere,
        { OR: condiciones },
        { NOT: retornoAbiertoWhere },
        ...(excluirIds.length > 0 ? [{ id: { notIn: excluirIds } }] : []),
      ],
    },
    data: { cerradoAt: fecha, cerradoMotivo: motivo, cerradoPorNombre: porNombre },
  })
  return resultado.count
}

module.exports = { retornoAbiertoWhere, ocupaRecursosWhere, deUnidadWhere, cerrarRetornos, terminadoWhere, porLiquidarWhere, porCerrarWhere, SIN_CIERRE, cerrarViajesTerminados }
