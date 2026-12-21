// Diagnostico de SOLO LECTURA: explica que ubicacion tiene una unidad y por
// que el Resumen la cuenta en TSR1/TSR2/Cagua u "Otra ubicacion". No escribe
// nada en la base.
//
//   node scripts/diagnostico_ubicacion_unidad.js A40AN7J
require('dotenv').config()
const prisma = require('../src/config/database')

const placa = (process.argv[2] || '').trim().toUpperCase()

const main = async () => {
  if (!placa) throw new Error('Indica la placa, por ejemplo: node scripts/diagnostico_ubicacion_unidad.js A40AN7J')
  const camiones = await prisma.camion.findMany({
    where: { OR: [{ placa: { contains: placa } }, { placaChuto: { contains: placa } }, { placaFurgon: { contains: placa } }] },
    select: { id: true, placa: true, placaChuto: true, placaFurgon: true, estado: true, activo: true, ubicacionActual: true },
  })
  if (camiones.length === 0) {
    console.log(`Ninguna unidad coincide con "${placa}".`)
    return
  }

  for (const camion of camiones) {
    console.log(`\nUnidad ${camion.placa} (chuto ${camion.placaChuto || '-'}, furgon ${camion.placaFurgon || '-'})`)
    console.log(`  Estado: ${camion.estado}${camion.activo ? '' : ' (inactiva)'}`)
    console.log(`  Ubicacion guardada: "${camion.ubicacionActual ?? ''}"`)

    const viajes = await prisma.viaje.findMany({
      where: { OR: [{ camionId: camion.id }, { unidades: { some: { camionId: camion.id } } }] },
      orderBy: { createdAt: 'desc' },
      take: 3,
      select: {
        id: true,
        codigo: true,
        estadoLogistico: true,
        estadoFinanciero: true,
        createdAt: true,
        chofer: { select: { nombre: true, ubicacionActual: true } },
        paradas: { select: { estado: true } },
      },
    })
    for (const viaje of viajes) {
      const pendientes = viaje.paradas.filter((parada) => parada.estado !== 'COMPLETADA').length
      console.log(`  Viaje ${viaje.codigo} [${viaje.estadoLogistico}/${viaje.estadoFinanciero}] chofer ${viaje.chofer?.nombre || '-'} (ubicacion del chofer: "${viaje.chofer?.ubicacionActual ?? ''}"), paradas pendientes: ${pendientes}`)
      const reportes = await prisma.reporteChofer.findMany({
        where: { viajeId: viaje.id },
        orderBy: { createdAt: 'desc' },
        take: 4,
        select: { tipoReporte: true, ubicacion: true, origen: true, createdAt: true },
      })
      for (const reporte of reportes) {
        console.log(`    ${reporte.createdAt.toISOString()} ${reporte.tipoReporte} ${reporte.origen} ubicacion: "${reporte.ubicacion ?? ''}"`)
      }
    }
  }
}

main()
  .catch((err) => {
    console.error('Fallo el diagnostico:', err.message)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
