const net = require('net')

const listenPort = Number(process.env.LISTEN_PORT || 5002)
const primaryHost = process.env.PRIMARY_HOST || 'traccar'
const primaryPort = Number(process.env.PRIMARY_PORT || 5002)
const mirrorHost = process.env.MIRROR_HOST || 'tracker.baanooliot.com'
const mirrorPort = Number(process.env.MIRROR_PORT || 8090)
const responseSource = process.env.RESPONSE_SOURCE || 'mirror'
const debugHex = String(process.env.DEBUG_HEX || '').toLowerCase() === 'true'
const debugBytes = Math.max(8, Math.min(Number(process.env.DEBUG_BYTES || 48), 160))

let connectionId = 0

// Cinco lineas por cada paquete de cada equipo, las 24 horas, llenaron el
// disco del VPS (1 GB en semanas). El detalle por paquete solo se escribe
// con DEBUG_HEX=true; conexiones, cierres y errores siempre se registran.
const logPaquete = (mensaje) => {
  if (debugHex) console.log(mensaje)
}

const label = (id, message) => `[${id}] ${message}`

const previewAscii = (chunk) => chunk
  .subarray(0, debugBytes)
  .toString('latin1')
  .replace(/[\x00-\x1f\x7f-\x9f]/g, '.')

const previewHex = (chunk) => chunk
  .subarray(0, debugBytes)
  .toString('hex')
  .replace(/(.{2})/g, '$1 ')
  .trim()

const logPreview = (id, source, chunk) => {
  if (!debugHex) return
  console.log(label(id, `${source} ascii[${Math.min(chunk.length, debugBytes)}]: ${previewAscii(chunk)}`))
  console.log(label(id, `${source} hex[${Math.min(chunk.length, debugBytes)}]: ${previewHex(chunk)}`))
}

const server = net.createServer((client) => {
  const id = ++connectionId
  const remote = `${client.remoteAddress || 'unknown'}:${client.remotePort || ''}`
  let closed = false

  console.log(label(id, `GPS conectado desde ${remote}`))

  const primary = net.createConnection({ host: primaryHost, port: primaryPort }, () => {
    console.log(label(id, `conectado a Traccar ${primaryHost}:${primaryPort}`))
  })
  const mirror = net.createConnection({ host: mirrorHost, port: mirrorPort }, () => {
    console.log(label(id, `conectado a espejo ${mirrorHost}:${mirrorPort}`))
  })

  const closeAll = () => {
    if (closed) return
    closed = true
    client.destroy()
    primary.destroy()
    mirror.destroy()
    console.log(label(id, 'conexion cerrada'))
  }

  client.on('data', (chunk) => {
    logPaquete(label(id, `GPS -> ${chunk.length} bytes`))
    logPreview(id, 'GPS', chunk)
    if (!primary.destroyed) {
      primary.write(chunk)
      logPaquete(label(id, `enviado a Traccar ${chunk.length} bytes`))
    }
    if (!mirror.destroyed) {
      mirror.write(chunk)
      logPaquete(label(id, `enviado a espejo ${chunk.length} bytes`))
    }
  })

  primary.on('data', (chunk) => {
    logPaquete(label(id, `Traccar -> ${chunk.length} bytes`))
    logPreview(id, 'Traccar', chunk)
    if (responseSource === 'primary' && !client.destroyed) client.write(chunk)
  })

  mirror.on('data', (chunk) => {
    logPaquete(label(id, `espejo -> ${chunk.length} bytes`))
    logPreview(id, 'espejo', chunk)
    if (responseSource === 'mirror' && !client.destroyed) client.write(chunk)
  })

  primary.on('error', (err) => {
    console.warn(label(id, `error Traccar ${primaryHost}:${primaryPort}: ${err.code || err.message}`))
    closeAll()
  })
  mirror.on('error', (err) => {
    console.warn(label(id, `error espejo ${mirrorHost}:${mirrorPort}: ${err.code || err.message}`))
    mirror.destroy()
  })
  client.on('error', (err) => {
    console.warn(label(id, `error GPS: ${err.code || err.message}`))
    closeAll()
  })
  client.on('close', closeAll)
  // Si se pierde Traccar (ej. reinicio del contenedor), cerramos tambien al
  // equipo GPS para forzar su reconexion propia: de lo contrario el socket al
  // GPS queda abierto pero "primary" ya esta destruido, y el equipo sigue
  // enviando datos solo al espejo de forma silenciosa hasta que el reinicie
  // por su cuenta (puede tardar horas). El espejo puede seguir fallando sin
  // cortar la sesion: no es critico para el panel.
  primary.on('close', closeAll)
  mirror.on('close', () => mirror.destroy())
})

server.on('error', (err) => {
  console.error(`TCP tee error en puerto ${listenPort}: ${err.code || err.message}`)
  process.exitCode = 1
})

server.listen(listenPort, '0.0.0.0', () => {
  console.log(`TCP tee escuchando ${listenPort}. Primario ${primaryHost}:${primaryPort}. Espejo ${mirrorHost}:${mirrorPort}. Respuesta: ${responseSource}. Debug HEX: ${debugHex ? `on/${debugBytes}` : 'off'}`)
})
