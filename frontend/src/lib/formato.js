// Constantes y formatos compartidos entre el panel y la app del chofer.

export const UBICACIONES_DISPONIBLE = ['TSR1', 'TSR2', 'Estacionamiento Cagua']

export const paradaStyles = {
  PENDIENTE: 'border-neutral-200 bg-white text-neutral-500',
  EN_CURSO: 'border-blue-300 bg-blue-50 text-blue-700',
  COMPLETADA: 'border-emerald-300 bg-emerald-50 text-emerald-700',
}

export const CLASIFICACION_STYLES = {
  OPTIMO: 'bg-emerald-50 text-emerald-700',
  DEFICIENTE: 'bg-amber-50 text-amber-700',
  CRITICO: 'bg-red-50 text-red-700',
  REVISAR: 'bg-purple-50 text-purple-700',
}

export function formatDate(value) {
  if (!value) return ''
  return new Date(value).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })
}

export function formatStatus(value) {
  return value ? String(value).replace(/_/g, ' ') : ''
}

export function labelReporte(tipo) {
  const labels = {
    LLEGADA: 'Llegada',
    ESPERANDO_DOCUMENTOS: 'Esperando documentos',
    ESPERANDO_INSTRUCCIONES: 'Esperando',
    EN_PERNOCTA: 'Pernocta',
    EN_RUTA: 'En ruta',
    RETORNANDO: 'Retornando',
    NOVEDAD: 'Novedad',
  }
  return labels[tipo] || formatStatus(tipo)
}
