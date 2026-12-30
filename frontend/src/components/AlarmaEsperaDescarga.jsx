import { useEffect, useState } from 'react'
import { AlarmClock, BellOff, Volume2 } from 'lucide-react'
import { api } from '../lib/api'
import { notifyError } from '../lib/alerts'
import { useAhora } from '../lib/useAhora'
import { activarSonido, formatoEspera, marcarTituloAlarma, retrasoDescargaDelViaje, sonarAlarmaEspera, sonidoBloqueado } from '../lib/esperaDescarga'

// Aviso fijo en el panel con las descargas que llevan 2 o 4 horas sin
// empezar. Suena hasta que alguien apaga la alarma de ese viaje; al apagarla,
// el servidor avisa a los demas paneles abiertos.
export default function AlarmaEsperaDescarga({ viajes, onSelect, onDone }) {
  const [ahora, setAhora] = useState(() => Date.now())
  const [bloqueado, setBloqueado] = useState(() => sonidoBloqueado())
  const [apagando, setApagando] = useState('')

  useEffect(() => {
    const id = setInterval(() => setAhora(Date.now()), 30000)
    // El primer toque en cualquier parte de la pagina habilita el sonido.
    const habilitar = () => { activarSonido().then(() => setBloqueado(sonidoBloqueado())) }
    window.addEventListener('pointerdown', habilitar)
    window.addEventListener('keydown', habilitar)
    return () => {
      clearInterval(id)
      window.removeEventListener('pointerdown', habilitar)
      window.removeEventListener('keydown', habilitar)
    }
  }, [])

  const sonando = viajes
    .map((viaje) => ({ viaje, retraso: retrasoDescargaDelViaje(viaje, ahora) }))
    .filter((item) => item.retraso?.sonando)
    .sort((a, b) => b.retraso.minutos - a.retraso.minutos)
  const hayAlarma = sonando.length > 0
  const fuerte = sonando.some((item) => item.retraso.nivel >= 2)

  useEffect(() => {
    if (!hayAlarma) return undefined
    sonarAlarmaEspera(fuerte)
    const id = setInterval(() => sonarAlarmaEspera(fuerte), 4000)
    const restaurarTitulo = marcarTituloAlarma()
    return () => {
      clearInterval(id)
      restaurarTitulo()
    }
  }, [hayAlarma, fuerte])

  if (!hayAlarma) return null

  const apagar = async ({ viaje, retraso }) => {
    setApagando(retraso.parada.id)
    try {
      await api.post(`/viajes/${viaje.id}/paradas/${retraso.parada.id}/apagar-alarma`, {})
      onDone?.()
    } catch (err) {
      await notifyError(err.response?.data?.mensaje || 'No se pudo apagar la alarma.')
    } finally {
      setApagando('')
    }
  }

  return (
    <section className="border-b border-red-300 bg-red-50 px-4 py-3 sm:px-6 lg:px-8" role="alert">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-[13px] font-semibold text-red-800">
          <AlarmClock size={16} className="shrink-0 animate-pulse" />
          Retraso en descarga: llegaron al sitio y no han empezado a descargar
        </p>
        {bloqueado && (
          <button type="button" onClick={() => activarSonido().then(() => setBloqueado(sonidoBloqueado()))} className="flex items-center gap-1 self-start text-xs font-medium text-red-800 underline">
            <Volume2 size={14} />
            Toca aqui para activar el sonido
          </button>
        )}
      </div>
      <div className="mt-2 grid gap-2">
        {sonando.map((item) => (
          <div key={item.retraso.parada.id} className={`flex flex-col gap-2 rounded-md border bg-white px-3 py-2 text-[13px] sm:flex-row sm:items-center ${item.retraso.nivel >= 2 ? 'border-red-400' : 'border-amber-300'}`}>
            <button type="button" onClick={() => onSelect(item.viaje)} className="min-w-0 flex-1 text-left hover:underline">
              <span className="font-semibold">{item.viaje.codigo}</span>
              {' · '}{item.viaje.chofer?.nombre || 'Sin chofer'}
              {' · '}{item.retraso.parada.lugar}{item.retraso.parada.ciudad ? `, ${item.retraso.parada.ciudad}` : ''}
              <span className={`ml-1 font-semibold ${item.retraso.nivel >= 2 ? 'text-red-700' : 'text-amber-700'}`}>
                · {formatoEspera(item.retraso.minutos)} esperando{item.retraso.nivel >= 2 ? ' (limite de 4 h)' : ''}
              </span>
            </button>
            <button type="button" onClick={() => apagar(item)} disabled={Boolean(apagando)} className="btn-secondary shrink-0 self-start text-red-800 sm:self-auto">
              <BellOff size={16} />
              {apagando === item.retraso.parada.id ? 'Apagando...' : 'Apagar alarma'}
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

// Marca de retraso para tarjetas y filas de viaje: ambar a las 2 horas, roja
// a las 4. No aparece antes de las 2 horas.
export function RetrasoDescargaBadge({ viaje, className = '' }) {
  const ahora = useAhora()
  const retraso = retrasoDescargaDelViaje(viaje, ahora)
  if (!retraso) return null
  const rojo = retraso.nivel >= 2
  return (
    <span className={`inline-flex max-w-full items-center gap-1 rounded-md leading-tight px-2 py-0.5 text-xs font-semibold ${rojo ? 'bg-red-600 text-white' : 'bg-amber-100 text-amber-900'} ${className}`}>
      <AlarmClock size={12} className="shrink-0" />
      <span>Sin empezar descarga: {formatoEspera(retraso.minutos)}{retraso.sonando ? '' : ' · alarma apagada'}</span>
    </span>
  )
}

// Linea para el detalle de una parada de descarga en espera.
export function EsperaDescargaParada({ parada }) {
  const ahora = useAhora()
  const minutos = parada.tipo === 'DESCARGA' && parada.llegadaAt && !parada.inicioAt && parada.estado !== 'COMPLETADA'
    ? Math.floor((ahora - new Date(parada.llegadaAt).getTime()) / 60000)
    : null
  return (
    <>
      {minutos !== null && minutos >= 120 && (
        <p className={`mt-1 text-xs font-semibold ${minutos >= 240 ? 'text-red-700' : 'text-amber-700'}`}>
          Lleva {formatoEspera(minutos)} sin empezar a descargar
        </p>
      )}
      {parada.alarmaApagadaAt && (
        <p className="mt-1 text-xs text-neutral-500">
          Alarma de {parada.alarmaApagadaNivel >= 2 ? '4' : '2'} h apagada por {parada.alarmaApagadaPorNombre || 'un usuario'} ({new Date(parada.alarmaApagadaAt).toLocaleString('es-VE', { day: '2-digit', month: '2-digit', hour: 'numeric', minute: '2-digit' })})
        </p>
      )}
    </>
  )
}
