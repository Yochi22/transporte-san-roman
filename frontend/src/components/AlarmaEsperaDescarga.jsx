import { useEffect, useState } from 'react'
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
  const [verTodas, setVerTodas] = useState(false)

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

  // Maximo 3 filas a la vista para que no empuje el contenido del panel.
  const MAX_FILAS = 3
  const visibles = verTodas ? sonando : sonando.slice(0, MAX_FILAS)
  const ocultas = sonando.length - visibles.length

  return (
    <section className="border-b border-neutral-200 bg-white px-4 sm:px-6 lg:px-8" role="alert">
      <div className="flex items-center gap-2 py-2 text-[13px]">
        <span className="h-2 w-2 shrink-0 rounded-full bg-red-600" />
        <span className="font-semibold text-neutral-900">Descarga sin empezar</span>
        <span className="text-neutral-500">{sonando.length === 1 ? '1 viaje' : `${sonando.length} viajes`} llegaron al sitio y no han empezado</span>
        {bloqueado && (
          <button type="button" onClick={() => activarSonido().then(() => setBloqueado(sonidoBloqueado()))} className="ml-auto text-xs font-medium text-red-700 underline">
            Activar sonido
          </button>
        )}
      </div>
      <ul className="divide-y divide-neutral-100 border-t border-neutral-100">
        {visibles.map((item) => {
          const limite = item.retraso.nivel >= 2
          return (
            <li key={item.retraso.parada.id} className="flex items-center gap-3 py-1.5 text-[13px]">
              <button type="button" onClick={() => onSelect(item.viaje)} className="grid min-w-0 flex-1 gap-x-4 text-left sm:grid-cols-[130px_minmax(0,1fr)_minmax(0,1.3fr)_110px] sm:items-center">
                <span className="font-medium text-neutral-900 hover:underline">{item.viaje.codigo}</span>
                <span className="truncate text-neutral-600">{item.viaje.chofer?.nombre || 'Sin chofer'}</span>
                <span className="truncate text-neutral-500">{item.retraso.parada.lugar}{item.retraso.parada.ciudad ? `, ${item.retraso.parada.ciudad}` : ''}</span>
                <span className={`font-semibold tabular-nums ${limite ? 'text-red-700' : 'text-amber-700'}`}>{formatoEspera(item.retraso.minutos)}</span>
              </button>
              <button type="button" onClick={() => apagar(item)} disabled={Boolean(apagando)} className="h-7 shrink-0 rounded border border-neutral-300 px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50">
                {apagando === item.retraso.parada.id ? 'Apagando...' : 'Apagar alarma'}
              </button>
            </li>
          )
        })}
      </ul>
      {(ocultas > 0 || verTodas) && sonando.length > MAX_FILAS && (
        <button type="button" onClick={() => setVerTodas((valor) => !valor)} className="mb-1.5 text-xs font-medium text-neutral-600 underline">
          {verTodas ? 'Ver menos' : `Ver ${ocultas} mas`}
        </button>
      )}
    </section>
  )
}

// Linea de retraso para tarjetas y filas de viaje: ambar a las 2 horas, roja
// a las 4. No aparece antes de las 2 horas ni despues de empezar la descarga.
export function RetrasoDescargaBadge({ viaje, className = '' }) {
  const ahora = useAhora()
  const retraso = retrasoDescargaDelViaje(viaje, ahora)
  if (!retraso) return null
  const limite = retraso.nivel >= 2
  return (
    <p className={`text-xs font-medium ${limite ? 'text-red-700' : 'text-amber-700'} ${className}`}>
      <span className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle ${limite ? 'bg-red-600' : 'bg-amber-500'}`} />
      <span className="whitespace-nowrap tabular-nums">{formatoEspera(retraso.minutos)}</span> sin empezar la descarga
    </p>
  )
}

// Linea en el detalle de una parada: solo mientras espera. Al empezar la
// descarga desaparece, junto con quien apago la alarma.
export function EsperaDescargaParada({ parada }) {
  const ahora = useAhora()
  const enEspera = parada.tipo === 'DESCARGA' && parada.llegadaAt && !parada.inicioAt && parada.estado !== 'COMPLETADA'
  if (!enEspera) return null
  const minutos = Math.floor((ahora - new Date(parada.llegadaAt).getTime()) / 60000)
  if (minutos < 120) return null
  return (
    <p className={`mt-1 text-xs font-medium ${minutos >= 240 ? 'text-red-700' : 'text-amber-700'}`}>
      {formatoEspera(minutos)} sin empezar a descargar
      {parada.alarmaApagadaAt && <span className="font-normal text-neutral-500"> · alarma apagada por {parada.alarmaApagadaPorNombre || 'un usuario'}</span>}
    </p>
  )
}
