// Alarma de espera en la descarga: el chofer marco "Llegue al sitio" en una
// DESCARGA y no ha empezado a descargar. Nivel 1 a las 2 horas, nivel 2 a las
// 4 (el limite). El backend recalcula el nivel al apagarla.
export const HORAS_ALARMA_ESPERA = [2, 4]

export function minutosEsperaDescarga(parada, ahora = Date.now()) {
  if (parada?.tipo !== 'DESCARGA' || !parada.llegadaAt || parada.inicioAt || parada.estado === 'COMPLETADA') return null
  return Math.max(0, Math.floor((ahora - new Date(parada.llegadaAt).getTime()) / 60000))
}

export function nivelEsperaDescarga(parada, ahora = Date.now()) {
  const minutos = minutosEsperaDescarga(parada, ahora)
  if (minutos === null) return 0
  return HORAS_ALARMA_ESPERA.filter((horas) => minutos >= horas * 60).length
}

export function formatoEspera(minutos) {
  const horas = Math.floor(minutos / 60)
  const resto = minutos % 60
  if (horas === 0) return `${resto} min`
  return resto === 0 ? `${horas} h` : `${horas} h ${resto} min`
}

// Parada con mas retraso de cada viaje: { parada, minutos, nivel, sonando }.
export function retrasoDescargaDelViaje(viaje, ahora = Date.now()) {
  if (viaje?.estadoLogistico === 'CANCELADO') return null
  let peor = null
  for (const parada of viaje?.paradas || []) {
    const nivel = nivelEsperaDescarga(parada, ahora)
    if (nivel === 0) continue
    const minutos = minutosEsperaDescarga(parada, ahora)
    if (!peor || minutos > peor.minutos) {
      peor = { parada, minutos, nivel, sonando: nivel > (parada.alarmaApagadaNivel || 0) }
    }
  }
  return peor
}

// Alarma fuerte: tres pitidos alternados que se repiten mientras siga activa.
// El navegador solo deja sonar despues de un toque en la pagina; si no hay
// permiso, el contexto queda "suspended" y el aviso pide tocar para activarlo.
let contexto = null

export function contextoAudio() {
  if (contexto) return contexto
  const Audio = window.AudioContext || window.webkitAudioContext
  if (!Audio) return null
  contexto = new Audio()
  return contexto
}

export function activarSonido() {
  const ctx = contextoAudio()
  if (ctx && ctx.state === 'suspended') return ctx.resume().catch(() => {})
  return Promise.resolve()
}

export function sonidoBloqueado() {
  const ctx = contextoAudio()
  return !ctx || ctx.state !== 'running'
}

export function sonarAlarmaEspera(fuerte = false) {
  const ctx = contextoAudio()
  if (!ctx || ctx.state !== 'running') return
  const inicio = ctx.currentTime + 0.02
  const pitidos = fuerte ? 6 : 3
  for (let i = 0; i < pitidos; i += 1) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'square'
    osc.frequency.value = i % 2 === 0 ? 988 : 740
    const t = inicio + i * 0.32
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.5, t + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(t)
    osc.stop(t + 0.28)
  }
}

// Pone "(!)" en la pestana mientras suena; devuelve como restaurar el titulo.
export function marcarTituloAlarma() {
  const original = document.title
  document.title = '(!) Retraso en descarga'
  return () => { document.title = original }
}
