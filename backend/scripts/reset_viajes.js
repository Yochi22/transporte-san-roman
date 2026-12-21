// Limpieza de datos operativos para arrancar en produccion: borra los viajes
// y todo lo que cuelga de ellos, y deja choferes y unidades disponibles en
// una ubicacion de partida. ACCION DESTRUCTIVA E IRREVERSIBLE: hacer respaldo
// de la base antes (ver CLAUDE.md, seccion 19).
//
// Por defecto SOLO SIMULA: cuenta lo que borraria y no escribe nada.
//
//   node scripts/reset_viajes.js [opciones]
//   ALLOW_TRIPS_RESET=true node scripts/reset_viajes.js --aplicar [opciones]
//
// Siempre borra: viajes, paradas, unidades por viaje, reportes y novedades
// de choferes, gastos y fotos de relacion de gastos.
// Siempre conserva: choferes, unidades, asignaciones chofer-unidad, usuarios,
// empresas y sedes, retornables (pierden el vinculo al viaje), taller (salvo --taller),
// documentos de vencimiento, configuracion de tanques y ultima posicion GPS.
//
// Opciones:
//   --ubicacion=TSR1          ubicacion en que quedan choferes y unidades (por defecto TSR1)
//   --combustible             borra tambien los controles de combustible y sus eventos
//   --taller                  borra tambien todos los ingresos a taller (abiertos y completados)
//   --recursos-prueba         borra choferes con cedula o nombre "TEST-..." y unidades con placa "TEST..."
//   --desvincular-unidades    borra tambien las asignaciones chofer-unidad
require('dotenv').config()
const prisma = require('../src/config/database')
const { eliminarArchivo } = require('../src/utils/almacenamientoRelacionGastos')

const args = process.argv.slice(2)
const opcion = (nombre) => args.includes(`--${nombre}`)
const valor = (nombre, porDefecto) => {
  const arg = args.find((item) => item.startsWith(`--${nombre}=`))
  return arg ? arg.slice(nombre.length + 3).trim() : porDefecto
}

const aplicar = opcion('aplicar')
const ubicacion = valor('ubicacion', 'TSR1')
const conCombustible = opcion('combustible')
const conTaller = opcion('taller')
const conRecursosPrueba = opcion('recursos-prueba')
const desvincularUnidades = opcion('desvincular-unidades')

const OPCIONES_VALIDAS = new Set(['aplicar', 'combustible', 'taller', 'recursos-prueba', 'desvincular-unidades'])

const main = async () => {
  const desconocidas = args.filter((arg) => !arg.startsWith('--ubicacion=') && !OPCIONES_VALIDAS.has(arg.replace(/^--/, '')))
  if (desconocidas.length > 0) throw new Error(`Opcion desconocida: ${desconocidas.join(', ')}`)
  if (!ubicacion || ubicacion.length > 60) throw new Error('Ubicacion invalida')
  if (aplicar && process.env.ALLOW_TRIPS_RESET !== 'true') {
    throw new Error('Para aplicar define ALLOW_TRIPS_RESET=true. Revisa antes la simulacion.')
  }

  // Las consultas van una por una: el pooler de Supabase admite pocas
  // conexiones y el backend en marcha ya ocupa parte de ellas.
  const choferesPrueba = conRecursosPrueba
    ? await prisma.chofer.findMany({
      where: { OR: [{ cedula: { startsWith: 'TEST-' } }, { nombre: { startsWith: 'TEST-' } }] },
      select: { id: true, nombre: true, cedula: true },
    })
    : []
  const camionesPrueba = conRecursosPrueba
    ? await prisma.camion.findMany({ where: { placa: { startsWith: 'TEST' } }, select: { id: true, placa: true } })
    : []
  const choferPruebaIds = choferesPrueba.map((chofer) => chofer.id)
  const camionPruebaIds = camionesPrueba.map((camion) => camion.id)
  const controlesWhere = conCombustible
    ? {}
    : { OR: [{ camionId: { in: camionPruebaIds } }, { choferId: { in: choferPruebaIds } }] }

  const viajes = await prisma.viaje.count()
  const paradas = await prisma.parada.count()
  const viajeUnidades = await prisma.viajeUnidad.count()
  const reportes = await prisma.reporteChofer.count()
  const gastos = await prisma.gasto.count()
  const controles = await prisma.controlCombustible.count({ where: controlesWhere })
  const asignaciones = await prisma.choferUnidad.count(desvincularUnidades ? {} : { where: { OR: [{ camionId: { in: camionPruebaIds } }, { choferId: { in: choferPruebaIds } }] } })
  const fotos = await prisma.viaje.findMany({ where: { relacionGastosArchivo: { not: null } }, select: { relacionGastosArchivo: true } })
  const choferes = await prisma.chofer.count({ where: { id: { notIn: choferPruebaIds } } })
  const camiones = await prisma.camion.count({ where: { id: { notIn: camionPruebaIds } } })
  const ingresosTaller = conTaller ? await prisma.mantenimientoVehiculo.count() : 0
  const enTaller = conTaller ? [] : await prisma.mantenimientoVehiculo.findMany({ where: { estado: 'EN_PROCESO' }, select: { camionId: true }, distinct: ['camionId'] })
  const camionesEnTaller = enTaller.map((item) => item.camionId).filter((id) => !camionPruebaIds.includes(id))

  console.log(aplicar ? 'APLICANDO limpieza:' : 'SIMULACION (no se borra nada):')
  console.log(`  Viajes: ${viajes}`)
  console.log(`  Paradas: ${paradas}`)
  console.log(`  Unidades por viaje: ${viajeUnidades}`)
  console.log(`  Reportes y novedades de choferes: ${reportes}`)
  console.log(`  Gastos: ${gastos}`)
  console.log(`  Fotos de relacion de gastos: ${fotos.length}`)
  console.log(`  Controles de combustible: ${conCombustible ? controles : `${controles} (solo los de recursos de prueba)`}`)
  if (conTaller) console.log(`  Ingresos a taller: ${ingresosTaller}`)
  console.log(`  Asignaciones chofer-unidad: ${asignaciones}${desvincularUnidades ? '' : ' (solo las de recursos de prueba; las demas se conservan)'}`)
  if (conRecursosPrueba) {
    console.log(`  Choferes de prueba (${choferesPrueba.length}): ${choferesPrueba.map((chofer) => `${chofer.nombre} [${chofer.cedula}]`).join(', ') || 'ninguno'}`)
    console.log(`  Unidades de prueba (${camionesPrueba.length}): ${camionesPrueba.map((camion) => camion.placa).join(', ') || 'ninguna'}`)
  }
  console.log(`Quedarian en "${ubicacion}": ${choferes} choferes DISPONIBLE y ${camiones} unidades (${camionesEnTaller.length} siguen EN_TALLER por tener un trabajo de taller abierto).`)

  if (!aplicar) {
    console.log('\nNada fue modificado. Revisa las cifras y repite con ALLOW_TRIPS_RESET=true y --aplicar.')
    return
  }

  await prisma.$transaction(async (tx) => {
    const controlIds = (await tx.controlCombustible.findMany({ where: controlesWhere, select: { id: true } })).map((control) => control.id)
    await tx.eventoCombustible.deleteMany({ where: { controlCombustibleId: { in: controlIds } } })
    await tx.controlCombustible.deleteMany({ where: { id: { in: controlIds } } })

    if (conTaller) await tx.mantenimientoVehiculo.deleteMany()

    await tx.gasto.deleteMany()
    await tx.reporteChofer.deleteMany()
    await tx.parada.deleteMany()
    await tx.viajeUnidad.deleteMany()
    // Retornables y sus movimientos se conservan: su vinculo al viaje queda en null (ON DELETE SET NULL).
    await tx.viaje.deleteMany()

    if (desvincularUnidades) await tx.choferUnidad.deleteMany()

    if (choferPruebaIds.length > 0) {
      await tx.choferUnidad.deleteMany({ where: { choferId: { in: choferPruebaIds } } })
      await tx.usuario.deleteMany({ where: { choferId: { in: choferPruebaIds } } })
      await tx.documentoVencimiento.deleteMany({ where: { choferId: { in: choferPruebaIds } } })
      await tx.chofer.deleteMany({ where: { id: { in: choferPruebaIds } } })
    }
    if (camionPruebaIds.length > 0) {
      await tx.choferUnidad.deleteMany({ where: { camionId: { in: camionPruebaIds } } })
      await tx.truckPosition.deleteMany({ where: { truckId: { in: camionPruebaIds } } })
      await tx.mantenimientoVehiculo.deleteMany({ where: { camionId: { in: camionPruebaIds } } })
      await tx.configuracionCombustibleCamion.deleteMany({ where: { camionId: { in: camionPruebaIds } } })
      await tx.documentoVencimiento.deleteMany({ where: { camionId: { in: camionPruebaIds } } })
      await tx.camion.deleteMany({ where: { id: { in: camionPruebaIds } } })
    }

    await tx.chofer.updateMany({ data: { estado: 'DISPONIBLE', ubicacionActual: ubicacion, ultimoReporteAt: null } })
    await tx.camion.updateMany({ data: { ubicacionActual: ubicacion } })
    await tx.camion.updateMany({ where: { id: { notIn: camionesEnTaller } }, data: { estado: 'DISPONIBLE' } })
    await tx.camion.updateMany({ where: { id: { in: camionesEnTaller } }, data: { estado: 'EN_TALLER' } })
  }, { timeout: 120000 })

  // Las fotos se borran del disco solo despues de confirmada la base.
  let fotosBorradas = 0
  for (const { relacionGastosArchivo } of fotos) {
    try {
      await eliminarArchivo(relacionGastosArchivo)
      fotosBorradas += 1
    } catch (error) {
      console.warn(`No se pudo borrar una foto de relacion de gastos: ${error.code || error.message}`)
    }
  }

  console.log(`\nLIMPIEZA APLICADA. Fotos borradas del disco: ${fotosBorradas} de ${fotos.length}.`)
}

main()
  .catch((error) => {
    console.error('No se pudo completar:', error.message)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
