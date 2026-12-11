// Diagnostico de SOLO LECTURA: explica por que a un chofer no le aparece el
// control de combustible en su app. No escribe nada en la base.
//
//   node scripts/diagnostico_combustible_chofer.js            (todos los choferes con viaje en curso)
//   node scripts/diagnostico_combustible_chofer.js "triana"    (filtra por nombre o cedula)
//
// La app solo ofrece combustible para unidades de un viaje EN_CURSO del
// chofer que tengan tanques configurados (Combustible > Configuracion de
// unidades). Este script muestra cual de esas condiciones falla.
require('dotenv').config()
const prisma = require('../src/config/database')
const miService = require('../src/modules/mi/mi.service')

const filtro = (process.argv[2] || '').trim()

const main = async () => {
  const configuradas = await prisma.camion.findMany({
    where: { configuracionCombustible: { tanques: { some: {} } } },
    select: { placa: true, activo: true },
    orderBy: { placa: 'asc' },
  })
  console.log(`Unidades con tanques configurados: ${configuradas.length}`)
  if (configuradas.length > 0) console.log(`  ${configuradas.map((c) => c.placa + (c.activo ? '' : ' (inactiva)')).join(', ')}`)

  const choferes = await prisma.chofer.findMany({
    where: filtro
      ? { OR: [{ nombre: { contains: filtro, mode: 'insensitive' } }, { cedula: { contains: filtro } }] }
      : { viajes: { some: { estadoLogistico: 'EN_CURSO' } } },
    select: {
      id: true,
      nombre: true,
      usuario: { select: { activo: true } },
      viajes: {
        where: { estadoLogistico: { in: ['EN_CURSO', 'COMPLETADO'] }, estadoFinanciero: 'PENDIENTE' },
        select: {
          codigo: true,
          estadoLogistico: true,
          camion: { select: { placa: true, configuracionCombustible: { select: { tanques: { select: { id: true } } } } } },
          unidades: { select: { camion: { select: { placa: true, configuracionCombustible: { select: { tanques: { select: { id: true } } } } } } } },
        },
      },
    },
    orderBy: { nombre: 'asc' },
  })

  if (choferes.length === 0) console.log(filtro ? `\nNingun chofer coincide con "${filtro}".` : '\nNingun chofer tiene viajes en curso.')

  for (const chofer of choferes) {
    console.log(`\n${chofer.nombre}${chofer.usuario ? (chofer.usuario.activo ? '' : ' (acceso a la app revocado)') : ' (sin acceso a la app)'}`)
    if (chofer.viajes.length === 0) console.log('  Sin viajes en curso ni por liquidar.')
    for (const viaje of chofer.viajes) {
      const camiones = viaje.unidades.length > 0 ? viaje.unidades.map((u) => u.camion) : [viaje.camion].filter(Boolean)
      const detalle = camiones.map((c) => `${c.placa} ${c.configuracionCombustible?.tanques?.length ? 'con tanques' : 'SIN TANQUES CONFIGURADOS'}`).join(', ') || 'sin unidad'
      const nota = viaje.estadoLogistico === 'EN_CURSO' ? '' : ' -> ya completado: la app no ofrece combustible'
      console.log(`  ${viaje.codigo} [${viaje.estadoLogistico}] ${detalle}${nota}`)
    }
    try {
      const resultado = await miService.obtenerMiCombustible(chofer.id)
      console.log(`  La app recibe: ${resultado.unidadesDisponibles.length} unidad(es) para combustible, ${resultado.controlesAbiertos.length} control(es) abierto(s)`)
    } catch (err) {
      console.log(`  ERROR al calcular lo que recibe la app: ${err.message}`)
    }
  }
}

main()
  .catch((err) => {
    console.error('Fallo el diagnostico:', err.message)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
