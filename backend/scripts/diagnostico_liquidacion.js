// Diagnostico de SOLO LECTURA: por que hay viajes pendientes por liquidar sin
// la foto de la relacion de gastos. No escribe nada en la base y no muestra
// telefonos, cedulas ni archivos.
//
//   node scripts/diagnostico_liquidacion.js
//
// Pendiente por liquidar = no cancelado, estadoFinanciero PENDIENTE y todas
// sus paradas completas (mismo criterio del panel). Para cada uno clasifica el
// caso mas probable:
//   CON_FOTO           ya tiene foto: solo falta que el admin liquide.
//   SIN_ACCESO_APP     el chofer no tiene acceso activo a la app: no puede subirla.
//   SOLO_WHATSAPP      el viaje solo tiene reportes por WhatsApp: el chofer no usa la app.
//   VIAJE_NUEVO        el chofer ya tenia otro viaje despues: la app no ofrece subir
//                      la foto del viaje anterior sin marcarse disponible.
//   SIN_CIERRE         ni foto ni retorno ni disponible: el chofer no cerro el viaje.
//   OTRO               no encaja en lo anterior.
// Ojo: los reportes se depuran a los DIAS_RETENCION_REPORTES (5 por defecto),
// asi que en viajes viejos "sin reportes" no significa que nunca reporto.
require('dotenv').config()
const prisma = require('../src/config/database')

const DIA = 24 * 60 * 60 * 1000
const dias = (fecha) => (fecha ? Math.floor((Date.now() - new Date(fecha).getTime()) / DIA) : null)
const fecha = (f) => (f ? new Date(f).toISOString().slice(0, 10) : '-')

const main = async () => {
  const viajes = await prisma.viaje.findMany({
    where: {
      estadoLogistico: { not: 'CANCELADO' },
      estadoFinanciero: 'PENDIENTE',
      paradas: { every: { estado: 'COMPLETADA' } },
    },
    select: {
      id: true, codigo: true, choferId: true, createdAt: true,
      relacionGastosSubidaAt: true, retornoInicioAt: true, retornoFinAt: true, retornoCierre: true, retornoDestino: true,
      chofer: { select: { nombre: true } },
      paradas: { select: { completadaAt: true } },
      reportes: { select: { tipoReporte: true, origen: true, createdAt: true } },
    },
    orderBy: { createdAt: 'asc' },
  })
  const viajesConParadas = viajes.filter((v) => v.paradas.length > 0)

  const choferIds = [...new Set(viajesConParadas.map((v) => v.choferId))]
  const [accesos, otrosViajes] = await Promise.all([
    prisma.usuario.findMany({ where: { choferId: { in: choferIds } }, select: { choferId: true, activo: true } }),
    prisma.viaje.findMany({
      where: { choferId: { in: choferIds }, estadoLogistico: { not: 'CANCELADO' } },
      select: { id: true, choferId: true, createdAt: true },
    }),
  ])
  const accesoDe = new Map(accesos.map((a) => [a.choferId, a.activo]))

  const filas = viajesConParadas.map((v) => {
    const terminadoAt = new Date(Math.max(...v.paradas.map((p) => new Date(p.completadaAt || v.createdAt).getTime())))
    const posterior = otrosViajes.some((o) => o.choferId === v.choferId && o.id !== v.id && o.createdAt > v.createdAt)
    const origenes = new Set(v.reportes.map((r) => r.origen))
    const marcoLibre = v.reportes.some((r) => r.tipoReporte === 'LIBRE')
    const retorno = v.retornoInicioAt ? (v.retornoFinAt ? `cerrado (${v.retornoCierre || '-'})` : 'abierto') : 'no'
    let caso = 'OTRO'
    if (v.relacionGastosSubidaAt) caso = 'CON_FOTO'
    else if (!accesoDe.get(v.choferId)) caso = 'SIN_ACCESO_APP'
    else if (origenes.size > 0 && !origenes.has('APP')) caso = 'SOLO_WHATSAPP'
    else if (posterior) caso = 'VIAJE_NUEVO'
    else if (!marcoLibre && !v.retornoInicioAt) caso = 'SIN_CIERRE'
    return {
      codigo: v.codigo, chofer: v.chofer?.nombre || '-', terminado: fecha(terminadoAt), dias: dias(terminadoAt),
      foto: v.relacionGastosSubidaAt ? fecha(v.relacionGastosSubidaAt) : 'NO', retorno, libre: marcoLibre ? 'si' : 'no',
      reportes: `${v.reportes.filter((r) => r.origen === 'APP').length} app / ${v.reportes.filter((r) => r.origen === 'WHATSAPP').length} wa`,
      acceso: accesoDe.has(v.choferId) ? (accesoDe.get(v.choferId) ? 'activo' : 'revocado') : 'sin acceso', posterior: posterior ? 'si' : 'no', caso,
    }
  })

  console.log(`\nViajes pendientes por liquidar: ${filas.length}`)
  const conteo = filas.reduce((acc, f) => ({ ...acc, [f.caso]: (acc[f.caso] || 0) + 1 }), {})
  for (const [caso, n] of Object.entries(conteo).sort((a, b) => b[1] - a[1])) console.log(`  ${caso.padEnd(16)} ${n}`)

  console.log('\nDetalle (terminado = ultima parada completada; reportes solo de los ultimos dias de retencion):')
  console.table(filas)

  const sinFotoPorChofer = filas.filter((f) => f.foto === 'NO').reduce((acc, f) => ({ ...acc, [f.chofer]: (acc[f.chofer] || 0) + 1 }), {})
  console.log('\nViajes sin foto por chofer:')
  console.table(Object.entries(sinFotoPorChofer).sort((a, b) => b[1] - a[1]).map(([chofer, viajesSinFoto]) => ({ chofer, viajesSinFoto })))
}

main()
  .catch((err) => { console.error('Fallo el diagnostico:', err.message); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
