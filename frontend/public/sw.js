// Service worker de la app. Objetivo: que abra rapido y aun sin senal.
//  - La pagina (navegacion) se pide a la red, pero si no responde en pocos
//    segundos se usa la ultima copia guardada; asi la app abre en carretera.
//    Si el servidor responde con error (502 mientras reinicia, por ejemplo),
//    tambien se usa la copia guardada.
//  - Los archivos de /assets/ llevan un hash en el nombre y nunca cambian:
//    se sirven desde el telefono sin esperar a la red.
//  - La API (/api) y Socket.IO nunca se guardan: siempre van a la red.
const VERSION = 'v3'
const CACHE_PAGINA = `sanroman-pagina-${VERSION}`
const CACHE_ARCHIVOS = `sanroman-archivos-${VERSION}`
const CACHE_ESTATICOS = `sanroman-estaticos-${VERSION}`
const VIGENTES = [CACHE_PAGINA, CACHE_ARCHIVOS, CACHE_ESTATICOS]
const ESTATICOS = ['/manifest.webmanifest', '/favicon.png', '/icons/icon-192.png', '/icons/icon-512.png', '/arranque.js']
const ESPERA_PAGINA_MS = 4000
const MAX_ARCHIVOS = 80

self.addEventListener('install', (event) => {
  event.waitUntil(Promise.all([
    caches.open(CACHE_PAGINA).then((cache) => cache.add('/')).catch(() => {}),
    caches.open(CACHE_ESTATICOS).then((cache) => cache.addAll(ESTATICOS)).catch(() => {}),
  ]))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((clave) => !VIGENTES.includes(clave)).map((clave) => caches.delete(clave))))
      .then(() => self.clients.claim())
  )
})

// Cada despliegue genera archivos nuevos: se conservan solo los mas recientes.
const recortar = async (nombre, maximo) => {
  const cache = await caches.open(nombre)
  const claves = await cache.keys()
  for (const clave of claves.slice(0, Math.max(0, claves.length - maximo))) await cache.delete(clave)
}

const pagina = async (request) => {
  const cache = await caches.open(CACHE_PAGINA)
  const desdeRed = fetch(request).then((respuesta) => {
    if (respuesta.ok) cache.put('/', respuesta.clone()).catch(() => {})
    return respuesta
  })
  const guardada = await cache.match('/')
  if (!guardada) return desdeRed
  const tiempoAgotado = new Promise((resolver) => setTimeout(() => resolver(guardada), ESPERA_PAGINA_MS))
  const redOGuardada = desdeRed
    .then((respuesta) => (respuesta.status >= 500 ? guardada : respuesta))
    .catch(() => guardada)
  return Promise.race([redOGuardada, tiempoAgotado])
}

const archivo = async (request) => {
  const cache = await caches.open(CACHE_ARCHIVOS)
  const guardado = await cache.match(request)
  if (guardado) return guardado
  const respuesta = await fetch(request)
  if (respuesta.ok) {
    await cache.put(request, respuesta.clone())
    recortar(CACHE_ARCHIVOS, MAX_ARCHIVOS).catch(() => {})
  }
  return respuesta
}

const estatico = async (request) => {
  const cache = await caches.open(CACHE_ESTATICOS)
  const guardado = await cache.match(request)
  const desdeRed = fetch(request).then((respuesta) => {
    if (respuesta.ok) cache.put(request, respuesta.clone()).catch(() => {})
    return respuesta
  })
  if (guardado) {
    desdeRed.catch(() => {})
    return guardado
  }
  return desdeRed
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/') || url.pathname.startsWith('/whatsapp-qr') || url.pathname.startsWith('/tiles/')) return

  if (request.mode === 'navigate') {
    event.respondWith(pagina(request))
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(archivo(request))
  } else if (ESTATICOS.includes(url.pathname) || url.pathname === '/estilos-compat.css') {
    event.respondWith(estatico(request))
  }
})
