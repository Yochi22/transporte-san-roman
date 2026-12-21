const REGLAS_OPERATIVAS = [
  {
    tipo: 'CARGANDO',
    frases: ['montando carga', 'metiendo carga', 'en el cargadero', 'me estan cargando', 'agarrando carga'],
  },
  {
    tipo: 'CARGANDO',
    estadoParada: 'COMPLETADA',
    frases: ['lista la carga', 'carga lista', 'ya cargue', 'quede cargado', 'listo cargado'],
  },
  {
    tipo: 'DESCARGADO',
    estadoParada: 'EN_CURSO',
    frases: ['bajando carga', 'sacando carga', 'me estan descargando', 'en descarga'],
  },
  {
    tipo: 'DESCARGADO',
    estadoParada: 'COMPLETADA',
    frases: ['quede vacio', 'quede vacío', 'ya quede vacio', 'termine descarga', 'solte la carga', 'lista la descarga', 'descarga lista', 'entrega lista'],
  },
  {
    tipo: 'EN_RUTA',
    frases: ['voy rodando', 'voy en camino', 'voy bajando', 'voy subiendo', 'ya arranque', 'ya coronamos'],
  },
  {
    tipo: 'ESPERANDO_INSTRUCCIONES',
    frases: ['quedo atento', 'a la orden', 'que hago ahora', 'sin novedad esperando', 'pendiente de instrucciones'],
  },
  {
    tipo: 'EN_PERNOCTA',
    frases: ['voy a dormir', 'me quede a dormir', 'pare por hoy', 'guarde el carro'],
  },
  {
    // Va otra vez a la base despues de la ultima descarga. Va antes de LIBRE:
    // "regresando a tsr" es un retorno, "llegue a tsr" es estar disponible.
    tipo: 'RETORNANDO',
    frases: ['de regreso', 'regresando', 'retornando', 'de retorno', 'de vuelta', 'devolviendome', 'devolviendonos', 'voy pa tsr', 'voy para tsr', 'vamos para tsr', 'rumbo a tsr'],
  },
  {
    tipo: 'LIBRE',
    ubicacion: 'Sede Barquisimeto',
    frases: ['en transporte san roman', 'llegando a transporte san roman', 'llegue a transporte san roman', 'en tsr', 'llegando a tsr', 'llegue a tsr'],
  },
]

const describirVocabulario = () =>
  REGLAS_OPERATIVAS.map(
    (regla) => `- ${regla.frases.join(', ')} => ${regla.tipo}${regla.estadoParada ? ` / ${regla.estadoParada}` : ''}`
  ).join('\n')

const normalizarTexto = (valor = '') => valor.toString().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const REGLA_RETORNO = REGLAS_OPERATIVAS.find((regla) => regla.tipo === 'RETORNANDO')
// Si en el mismo mensaje dice que termino la descarga, primero cuenta la
// descarga (el retorno lo marca despues): no se pierde la parada.
const terminaDescarga = (texto) => /descargu|descarga lista|lista la descarga|quede vacio|termine descarga|entrega lista/.test(normalizarTexto(texto))
const esRetorno = (texto) => {
  const t = normalizarTexto(texto)
  if (terminaDescarga(t)) return false
  return REGLA_RETORNO.frases.some((frase) => t.includes(frase))
}

// Sede a la que retorna, si la nombra. Mismos nombres que la app del chofer.
const destinoRetorno = (texto) => {
  const t = normalizarTexto(texto)
  if (/\bcagua\b/.test(t)) return 'Estacionamiento Cagua'
  if (/\btsr\s*2\b/.test(t)) return 'TSR2'
  if (/\btsr\s*1\b/.test(t) || /\btsr\b/.test(t) || t.includes('transporte san roman')) return 'TSR1'
  return null
}

module.exports = { REGLAS_OPERATIVAS, describirVocabulario, esRetorno, destinoRetorno, terminaDescarga }
