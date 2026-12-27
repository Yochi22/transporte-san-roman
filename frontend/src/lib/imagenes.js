// Comprime una foto en el navegador antes de subirla, sin que el chofer
// tenga que hacer nada: la redimensiona y la reexporta como JPEG bajando la
// calidad hasta que quede por debajo del tope, o lanza un error claro si ni
// asi entra (foto absurdamente grande/compleja).
//
// Pensado para mala senal y telefonos modestos: una relacion de gastos se lee
// bien a 1400 px y ~350 KB, que sube en menos de la mitad del tiempo que una
// foto de 800 KB. La memoria de la imagen y del lienzo se libera apenas se
// usa, porque una foto de 12-48 MP abierta entera puede trabar o cerrar la
// pagina en un telefono viejo.
const DIMENSION_MAXIMA = 1400
const CALIDADES = [0.62, 0.5, 0.38, 0.28, 0.2]
const ESPERA_CARGA_MS = 20000

const cargarImagen = (archivo) => new Promise((resolve, reject) => {
  const img = new Image()
  const url = URL.createObjectURL(archivo)
  const limpiar = () => { clearTimeout(espera); URL.revokeObjectURL(url) }
  // Si el telefono no logra abrir la foto, mejor un error que esperar para siempre.
  const espera = setTimeout(() => { limpiar(); img.src = ''; reject(new Error('El telefono no pudo abrir la foto. Intenta tomarla de nuevo.')) }, ESPERA_CARGA_MS)
  img.onload = () => { limpiar(); resolve(img) }
  img.onerror = () => { limpiar(); reject(new Error('No se pudo leer la imagen. Intenta tomarla de nuevo.')) }
  img.src = url
})

const canvasABlob = (canvas, calidad) => new Promise((resolve) => {
  canvas.toBlob((blob) => resolve(blob), 'image/jpeg', calidad)
})

export const comprimirImagen = async (archivo, { maxBytes = 350 * 1024 } = {}) => {
  const img = await cargarImagen(archivo)
  const ancho = img.naturalWidth || img.width
  const alto = img.naturalHeight || img.height
  // Una foto JPEG ya liviana y chica se envia tal cual.
  if (archivo.type === 'image/jpeg' && archivo.size <= maxBytes && Math.max(ancho, alto) <= DIMENSION_MAXIMA) {
    img.src = ''
    return archivo
  }

  const escala = Math.min(1, DIMENSION_MAXIMA / Math.max(ancho, alto))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(ancho * escala))
  canvas.height = Math.max(1, Math.round(alto * escala))
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  // Suelta la foto original: ya solo hace falta el lienzo reducido.
  img.src = ''

  let resultado = null
  try {
    for (const calidad of CALIDADES) {
      const blob = await canvasABlob(canvas, calidad)
      if (!blob) continue
      resultado = blob
      if (blob.size <= maxBytes) break
    }
  } finally {
    canvas.width = 0
    canvas.height = 0
  }

  if (!resultado) throw new Error('No se pudo procesar la foto')
  // El servidor acepta hasta 1.2 MB: si la mas baja calidad no baja del
  // objetivo, se envia igual mientras quepa.
  if (resultado.size > 1100 * 1024) {
    throw new Error('La foto es demasiado pesada incluso comprimida. Intenta con otra toma.')
  }
  return resultado
}
