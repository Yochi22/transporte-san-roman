// Corrige las horas programadas guardadas antes del arreglo de zona horaria:
// el panel enviaba la hora sin zona y el servidor (en UTC) la guardaba 4
// horas antes de lo indicado. Este script suma 4 horas a la hora programada
// de las paradas y a la fecha de inicio de los viajes creados ANTES de
// --antes (el momento en que se desplego el arreglo).
//
// Correrlo UNA SOLA VEZ, justo despues de desplegar y antes de que alguien
// edite esas rutas: una ruta editada con el arreglo ya guarda la hora bien y
// no debe volver a corregirse. Por defecto solo simula.
//
//   node scripts/corregir_horas_programadas.js --antes=2026-12-08T18:30:00Z
//   node scripts/corregir_horas_programadas.js --antes=2026-12-08T18:30:00Z --aplicar
require('dotenv').config()
const prisma = require('../src/config/database')

const CUATRO_HORAS_MS = 4 * 60 * 60 * 1000
const args = process.argv.slice(2)
const aplicar = args.includes('--aplicar')
const antesArg = (args.find((arg) => arg.startsWith('--antes=')) || '').slice('--antes='.length)

const enCaracas = (fecha) => fecha.toLocaleString('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' })

const main = async () => {
  const antes = new Date(antesArg)
  if (!antesArg || Number.isNaN(antes.getTime()) || !/(Z|[+-]\d{2}:\d{2})$/.test(antesArg)) {
    throw new Error('Indica --antes=<fecha y hora con zona>, por ejemplo --antes=2026-12-08T18:30:00Z (momento del despliegue del arreglo)')
  }
  if (antes > new Date()) throw new Error('--antes no puede estar en el futuro')

  const paradas = await prisma.parada.findMany({
    where: { fechaProgramada: { not: null }, viaje: { createdAt: { lt: antes } } },
    select: { id: true, fechaProgramada: true, lugar: true, ciudad: true, viaje: { select: { codigo: true } } },
    orderBy: { fechaProgramada: 'asc' },
  })
  const viajes = await prisma.viaje.findMany({
    where: { fechaInicio: { not: null }, createdAt: { lt: antes } },
    select: { id: true, fechaInicio: true },
  })

  console.log(`${aplicar ? 'APLICANDO' : 'SIMULACION (no se modifica nada)'}: viajes agendados antes de ${enCaracas(antes)} (hora de Venezuela)`)
  for (const parada of paradas) {
    const corregida = new Date(parada.fechaProgramada.getTime() + CUATRO_HORAS_MS)
    console.log(`  ${parada.viaje.codigo}  ${parada.lugar}, ${parada.ciudad}:  se ve ${enCaracas(parada.fechaProgramada)}  ->  quedaria ${enCaracas(corregida)}`)
  }
  console.log(`Paradas con hora programada: ${paradas.length}. Viajes con fecha de inicio: ${viajes.length}.`)

  if (!aplicar) {
    console.log('\nRevisa que "quedaria" sea la hora que agendaste y repite con --aplicar. Correr una sola vez.')
    return
  }

  await prisma.$transaction(async (tx) => {
    for (const parada of paradas) {
      await tx.parada.update({ where: { id: parada.id }, data: { fechaProgramada: new Date(parada.fechaProgramada.getTime() + CUATRO_HORAS_MS) } })
    }
    for (const viaje of viajes) {
      await tx.viaje.update({ where: { id: viaje.id }, data: { fechaInicio: new Date(viaje.fechaInicio.getTime() + CUATRO_HORAS_MS) } })
    }
  }, { timeout: 120000 })
  console.log(`\nCORRECCION APLICADA: ${paradas.length} paradas y ${viajes.length} viajes. No vuelvas a correr este script.`)
}

main()
  .catch((error) => {
    console.error('No se pudo completar:', error.message)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
