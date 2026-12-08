// Venezuela usa UTC-4 todo el ano (sin horario de verano). El servidor corre
// en UTC, asi que "hoy" y los rangos por dia se calculan aqui de forma
// explicita para que no se corran cuatro horas.
const DESFASE_CARACAS_MS = 4 * 60 * 60 * 1000
const MS_POR_DIA = 24 * 60 * 60 * 1000
const FORMATO_FECHA = /^\d{4}-\d{2}-\d{2}$/

// Convierte 'AAAA-MM-DD' en un Date a medianoche UTC (como guarda Postgres un DATE).
const parsearFecha = (valor) => {
  if (typeof valor !== 'string' || !FORMATO_FECHA.test(valor)) return null
  const fecha = new Date(`${valor}T00:00:00.000Z`)
  if (Number.isNaN(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== valor) return null
  return fecha
}

const formatearFecha = (fecha) => (fecha ? fecha.toISOString().slice(0, 10) : null)

// Fecha de hoy en Caracas, representada a medianoche UTC para compararla con columnas DATE.
const hoyCaracas = () => parsearFecha(new Date(Date.now() - DESFASE_CARACAS_MS).toISOString().slice(0, 10))

const sumarDias = (fecha, dias) => new Date(fecha.getTime() + dias * MS_POR_DIA)

const diasEntre = (desde, hasta) => Math.round((hasta.getTime() - desde.getTime()) / MS_POR_DIA)

// Instantes reales que delimitan un rango de dias de Caracas, para filtrar columnas con hora.
const inicioDiaCaracas = (fecha) => new Date(fecha.getTime() + DESFASE_CARACAS_MS)
const finDiaCaracas = (fecha) => new Date(fecha.getTime() + DESFASE_CARACAS_MS + MS_POR_DIA - 1)

// Fecha y hora escritas por un operador. El campo datetime-local del panel
// envia la hora sin zona ('2026-12-08T10:00'); el servidor corre en UTC y,
// sin esto, guardaba las 10:00 UTC (las 06:00 en Venezuela). Una hora sin
// zona se interpreta siempre como hora de Venezuela; si trae zona (Z o
// +/-hh:mm) se respeta tal cual.
const SIN_ZONA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/
const parsearFechaHoraCaracas = (valor) => {
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor
  if (typeof valor !== 'string' || !valor.trim()) return null
  const texto = valor.trim()
  const fecha = new Date(SIN_ZONA.test(texto) ? `${texto}-04:00` : texto)
  return Number.isNaN(fecha.getTime()) ? null : fecha
}

module.exports = { parsearFecha, formatearFecha, hoyCaracas, sumarDias, diasEntre, inicioDiaCaracas, finDiaCaracas, parsearFechaHoraCaracas }
