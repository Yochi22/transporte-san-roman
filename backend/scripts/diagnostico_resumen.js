// Diagnostico de SOLO LECTURA: reproduce las tarjetas del Resumen ("Viajes en
// curso" y "Disponibilidad de la flota") y lista los casos que hacen que los
// numeros no cuadren. No escribe nada en la base.
//
//   node scripts/diagnostico_resumen.js
//
// Misma logica que el panel (App.jsx, buildOperationalData y Resumen):
// - Viaje en curso: estadoLogistico EN_CURSO con alguna parada sin completar.
// - Retornando: retorno abierto (retornoInicioAt sin retornoFinAt), no cancelado.
// - Las tarjetas de flota cuentan solo unidades activas con motor
//   (CHUTO, TORONTO, NPR); en viaje gana sobre retornando, y ambas sobre la sede.
require('dotenv').config()
const prisma = require('../src/config/database')

const CON_MOTOR = new Set(['CHUTO', 'TORONTO', 'NPR'])
const SEDES = ['TSR1', 'TSR2', 'Estacionamiento Cagua']
const DIA = 24 * 60 * 60 * 1000

const normalizar = (texto) => String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
const dias = (fecha) => (fecha ? Math.floor((Date.now() - new Date(fecha).getTime()) / DIA) : null)
const unidadesDe = (viaje) => {
  const ids = viaje.unidades.map((u) => u.camionId)
  return ids.length > 0 ? ids : viaje.camionId ? [viaje.camionId] : []
}

const main = async () => {
  const [viajes, camiones] = await Promise.all([
    prisma.viaje.findMany({
      where: {
        estadoLogistico: { not: 'CANCELADO' },
        OR: [
          { estadoLogistico: 'EN_CURSO', paradas: { some: { estado: { not: 'COMPLETADA' } } } },
          { retornoInicioAt: { not: null }, retornoFinAt: null },
        ],
      },
      select: {
        id: true, codigo: true, camionId: true, createdAt: true, estadoLogistico: true, estadoFinanciero: true,
        retornoInicioAt: true, retornoFinAt: true, retornoDestino: true,
        chofer: { select: { nombre: true } },
        unidades: { select: { camionId: true } },
        paradas: { select: { estado: true } },
        reportes: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true, tipoReporte: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.camion.findMany({ select: { id: true, placa: true, tipoVehiculo: true, estado: true, activo: true, ubicacionActual: true } }),
  ])
  const camionPorId = new Map(camiones.map((c) => [c.id, c]))
  const placa = (id) => {
    const c = camionPorId.get(id)
    return c ? `${c.placa} (${c.tipoVehiculo || 'NPR'}${c.activo ? '' : ', inactiva'})` : id
  }

  const enCurso = viajes.filter((v) => v.estadoLogistico === 'EN_CURSO' && v.paradas.some((p) => p.estado !== 'COMPLETADA'))
  const retornando = viajes.filter((v) => v.retornoInicioAt && !v.retornoFinAt)

  const viajesPorUnidad = new Map()
  enCurso.forEach((v) => unidadesDe(v).forEach((id) => {
    if (!viajesPorUnidad.has(id)) viajesPorUnidad.set(id, [])
    viajesPorUnidad.get(id).push(v)
  }))
  const enViajeIds = new Set(viajesPorUnidad.keys())
  const retornoIds = new Set()
  retornando.forEach((v) => unidadesDe(v).forEach((id) => { if (!enViajeIds.has(id)) retornoIds.add(id) }))

  const flota = camiones.filter((c) => c.activo && CON_MOTOR.has(c.tipoVehiculo || 'NPR'))
  const enViaje = flota.filter((c) => enViajeIds.has(c.id))
  const enRetorno = flota.filter((c) => retornoIds.has(c.id) && c.estado !== 'EN_TALLER')
  const taller = flota.filter((c) => c.estado === 'EN_TALLER')
  const disponibles = flota.filter((c) => !enViajeIds.has(c.id) && !retornoIds.has(c.id) && c.estado !== 'EN_TALLER')
  const enSede = (nombre) => disponibles.filter((c) => normalizar(c.ubicacionActual) === normalizar(nombre))
  const otra = disponibles.filter((c) => !SEDES.some((s) => normalizar(c.ubicacionActual) === normalizar(s)))

  console.log('\n== Tarjetas del Resumen ==')
  console.log(`Viajes en curso (viajes, no unidades): ${enCurso.length}`)
  console.log(`Unidades con motor activas: ${flota.length}`)
  console.log(`  En viaje: ${enViaje.length}`)
  console.log(`  Retornando: ${enRetorno.length}`)
  SEDES.forEach((s) => console.log(`  ${s}: ${enSede(s).length}`))
  console.log(`  Otra ubicacion: ${otra.length}`)
  console.log(`  En taller (con motor): ${taller.length}`)

  console.log('\n== Viajes en curso sin unidad con motor activa (suman al 1er numero, no a "en viaje") ==')
  const sinMotor = enCurso.filter((v) => !unidadesDe(v).some((id) => flota.some((c) => c.id === id)))
  if (sinMotor.length === 0) console.log('  Ninguno')
  sinMotor.forEach((v) => console.log(`  ${v.codigo} - ${v.chofer?.nombre || '-'} - unidades: ${unidadesDe(v).map(placa).join(', ') || 'ninguna'}`))

  console.log('\n== Unidades con motor en mas de un viaje en curso (un viaje viejo sin cerrar) ==')
  const repetidas = [...viajesPorUnidad.entries()].filter(([id, lista]) => lista.length > 1 && flota.some((c) => c.id === id))
  if (repetidas.length === 0) console.log('  Ninguna')
  repetidas.forEach(([id, lista]) => {
    console.log(`  ${placa(id)}:`)
    lista.forEach((v) => console.log(`    ${v.codigo} - ${v.chofer?.nombre || '-'} - agendado hace ${dias(v.createdAt)} dias - ultimo reporte hace ${v.reportes[0] ? dias(v.reportes[0].createdAt) : '-'} dias`))
  })

  console.log('\n== Viajes en curso sin reportes hace 3 dias o mas (posibles viajes olvidados) ==')
  const viejos = enCurso.filter((v) => dias(v.reportes[0]?.createdAt || v.createdAt) >= 3)
  if (viejos.length === 0) console.log('  Ninguno')
  viejos.forEach((v) => {
    const pendientes = v.paradas.filter((p) => p.estado !== 'COMPLETADA').length
    console.log(`  ${v.codigo} - ${v.chofer?.nombre || '-'} - agendado hace ${dias(v.createdAt)} dias - ultimo reporte hace ${v.reportes[0] ? dias(v.reportes[0].createdAt) : '-'} dias - paradas pendientes ${pendientes}/${v.paradas.length}`)
  })

  console.log('\n== Retornos abiertos (el chofer no marco "Llegamos / Disponible") ==')
  if (retornando.length === 0) console.log('  Ninguno')
  retornando.forEach((v) => {
    const unidades = unidadesDe(v)
    const tambienEnViaje = unidades.some((id) => enViajeIds.has(id))
    console.log(`  ${v.codigo} - ${v.chofer?.nombre || '-'} - a ${v.retornoDestino || '-'} - abierto hace ${dias(v.retornoInicioAt)} dias - ${v.estadoFinanciero}${tambienEnViaje ? ' - (su unidad ya esta en otro viaje: no cuenta como retornando)' : ''}`)
  })

  console.log('\n== Unidades en "Otra ubicacion" ==')
  if (otra.length === 0) console.log('  Ninguna')
  otra.forEach((c) => console.log(`  ${c.placa} - estado ${c.estado} - ubicacion guardada "${c.ubicacionActual ?? ''}"`))

  console.log('\n== Unidades EN_RUTA en la base que el Resumen cuenta como disponibles ==')
  const desfase = disponibles.filter((c) => c.estado === 'EN_RUTA')
  if (desfase.length === 0) console.log('  Ninguna')
  desfase.forEach((c) => console.log(`  ${c.placa} - ubicacion "${c.ubicacionActual ?? ''}"`))
}

main()
  .catch((err) => {
    console.error('Fallo el diagnostico:', err.message)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
