// Correccion unica: antes, liquidar un viaje devolvia al chofer y sus
// unidades a la ciudad de la ultima descarga, aunque el chofer ya hubiera
// marcado "Disponible" en TSR1/TSR2/Cagua. Este script los regresa a la
// ubicacion de su ultimo "Disponible".
//
// Por defecto SOLO SIMULA. Para escribir:
//   node scripts/corregir_ubicacion_tras_liquidar.js
//   node scripts/corregir_ubicacion_tras_liquidar.js --aplicar
//
// Solo toca choferes sin viajes con paradas pendientes cuyo ultimo reporte
// es un Disponible (LIBRE) con ubicacion, y las unidades de ese viaje que no
// esten en otro viaje con paradas pendientes ni en taller.
require('dotenv').config()
const prisma = require('../src/config/database')

const aplicar = process.argv.includes('--aplicar')
const pendiente = { estadoLogistico: 'EN_CURSO', paradas: { some: { estado: { not: 'COMPLETADA' } } } }

const main = async () => {
  const choferes = await prisma.chofer.findMany({
    where: { activo: true },
    select: { id: true, nombre: true, ubicacionActual: true },
    orderBy: { nombre: 'asc' },
  })

  const cambios = []
  for (const chofer of choferes) {
    const enViaje = await prisma.viaje.count({ where: { choferId: chofer.id, ...pendiente } })
    if (enViaje > 0) continue
    const ultimo = await prisma.reporteChofer.findFirst({
      where: { choferId: chofer.id },
      orderBy: { createdAt: 'desc' },
      select: {
        tipoReporte: true,
        ubicacion: true,
        viaje: { select: { camionId: true, unidades: { select: { camionId: true } } } },
      },
    })
    const ubicacion = ultimo?.tipoReporte === 'LIBRE' ? ultimo.ubicacion?.trim() : null
    if (!ubicacion) continue

    const unidadIds = [...new Set([ultimo.viaje?.camionId, ...(ultimo.viaje?.unidades || []).map((u) => u.camionId)].filter(Boolean))]
    const camiones = await prisma.camion.findMany({
      where: { id: { in: unidadIds }, estado: { not: 'EN_TALLER' } },
      select: { id: true, placa: true, ubicacionActual: true },
    })
    const camionesACorregir = []
    for (const camion of camiones) {
      if (camion.ubicacionActual === ubicacion) continue
      const ocupado = await prisma.viaje.count({ where: { ...pendiente, OR: [{ camionId: camion.id }, { unidades: { some: { camionId: camion.id } } }] } })
      if (ocupado === 0) camionesACorregir.push(camion)
    }

    if (chofer.ubicacionActual === ubicacion && camionesACorregir.length === 0) continue
    cambios.push({ chofer, ubicacion, camiones: camionesACorregir })
  }

  console.log(aplicar ? 'APLICANDO correccion:' : 'SIMULACION (no se cambia nada):')
  if (cambios.length === 0) console.log('  Nada que corregir.')
  for (const { chofer, ubicacion, camiones } of cambios) {
    const unidades = camiones.map((c) => `${c.placa} ("${c.ubicacionActual ?? ''}")`).join(', ') || 'ninguna'
    console.log(`  ${chofer.nombre}: "${chofer.ubicacionActual ?? ''}" -> "${ubicacion}". Unidades: ${unidades}`)
  }
  if (!aplicar) {
    if (cambios.length > 0) console.log('\nNada fue modificado. Revisa la lista y repite con --aplicar.')
    return
  }

  await prisma.$transaction(async (tx) => {
    for (const { chofer, ubicacion, camiones } of cambios) {
      await tx.chofer.update({ where: { id: chofer.id }, data: { ubicacionActual: ubicacion } })
      if (camiones.length > 0) {
        await tx.camion.updateMany({ where: { id: { in: camiones.map((c) => c.id) } }, data: { ubicacionActual: ubicacion } })
      }
    }
  })
  console.log(`\nCORRECCION APLICADA a ${cambios.length} chofer(es).`)
}

main()
  .catch((err) => {
    console.error('No se pudo completar:', err.message)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
