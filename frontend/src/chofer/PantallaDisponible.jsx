import { useEffect, useMemo, useState } from 'react'
import { Camera, Check, ChevronLeft } from 'lucide-react'
import { UBICACIONES_DISPONIBLE } from '../lib/formato'

// "Llegamos / Disponible": dos pasos (foto de la relacion de gastos y
// ubicacion) y un boton para confirmar. Necesita senal porque sube la foto.
// Si el viaje ya se liquido mientras retornaba, la foto ya no hace falta.
// Ciudad de la ultima descarga ya hecha: el chofer puede quedar disponible
// alli (no siempre vuelve a una sede) y salir de ahi al proximo viaje.
const ciudadUltimaDescarga = (viaje) => {
  const descarga = (viaje.paradas || [])
    .filter((parada) => parada.tipo === 'DESCARGA' && parada.estado === 'COMPLETADA' && parada.ciudad?.trim())
    .sort((a, b) => a.orden - b.orden)
    .pop()
  const ciudad = descarga?.ciudad.trim()
  if (!ciudad || UBICACIONES_DISPONIBLE.some((sede) => sede.toLowerCase() === ciudad.toLowerCase())) return null
  return ciudad
}

const TEXTO_FASE = {
  preparando: 'Preparando la foto...',
  subiendo: 'Enviando la foto',
  confirmando: 'Confirmando disponible...',
}

export default function PantallaDisponible({ viaje, archivo, onArchivo, fotoEnviada = false, bloqueado, progreso, onCancelar, onVolver, onConfirmar }) {
  const retornando = Boolean(viaje.retornoInicioAt && !viaje.retornoFinAt)
  const [ubicacion, setUbicacion] = useState(
    retornando && UBICACIONES_DISPONIBLE.includes(viaje.retornoDestino) ? viaje.retornoDestino : UBICACIONES_DISPONIBLE[0]
  )
  const ciudadDescarga = ciudadUltimaDescarga(viaje)
  const opciones = [
    ...UBICACIONES_DISPONIBLE.map((sede) => ({ valor: sede, texto: sede })),
    ...(ciudadDescarga ? [{
      valor: ciudadDescarga,
      texto: `Donde descargué: ${ciudadDescarga}`,
      ayuda: 'Elige esta opción si te quedas en la ciudad donde descargaste y de allí sales al próximo viaje.',
    }] : []),
  ]
  const sinFoto = viaje.estadoFinanciero === 'LIQUIDADO'
  const yaSubida = Boolean(viaje.relacionGastosSubidaAt) || sinFoto || fotoEnviada
  const vistaPrevia = useMemo(() => (archivo ? URL.createObjectURL(archivo) : null), [archivo])
  useEffect(() => () => { if (vistaPrevia) URL.revokeObjectURL(vistaPrevia) }, [vistaPrevia])
  const listo = yaSubida || Boolean(archivo)

  return (
    <div className="app-chofer min-h-screen bg-tsr-fondo text-stone-900">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b-4 border-tsr-red bg-tsr-navy px-4 py-3.5">
        <button type="button" onClick={onVolver} disabled={bloqueado} aria-label="Volver" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/30 text-white">
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <div className="min-w-0">
          <p className="truncate font-tsr text-lg font-bold text-white">{retornando ? 'Llegamos / Disponible' : 'Quedo disponible'}</p>
          <p className="truncate text-xs text-tsr-navy-line">{viaje.codigo} · {viaje.empresa?.nombre || 'Sin empresa'}</p>
        </div>
      </header>

      <main className="mx-auto max-w-lg">
        <div className="flex flex-col gap-3.5 px-4 py-4">
          {!sinFoto && <section className="flex flex-col gap-3 rounded-2xl border border-stone-200 bg-white p-4">
            <p className="flex items-center gap-2.5 font-tsr text-[17px] font-bold">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-tsr-navy text-[13px] text-white">1</span>
              Foto de la relación de gastos
            </p>
            {yaSubida && !archivo ? (
              <p className="flex items-center gap-2 rounded-xl border border-tsr-sky-line bg-tsr-sky-50 px-3 py-3 text-sm font-semibold text-tsr-navy-dark">
                <Check size={18} aria-hidden="true" /> Ya enviaste la foto de este viaje.
              </p>
            ) : archivo ? (
              <div className="flex items-center gap-3 rounded-xl border border-tsr-sky-line bg-tsr-sky-50 p-2.5">
                <img src={vistaPrevia} alt="Foto de la relación de gastos" className="h-[72px] w-14 shrink-0 rounded-lg object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-tsr-navy-dark">Foto lista</p>
                  <p className="text-xs text-tsr-navy">Se envía al confirmar</p>
                </div>
                <label className={`grid h-10 cursor-pointer place-items-center rounded-xl border border-stone-300 bg-white px-3.5 text-[13px] font-semibold text-stone-800 ${bloqueado ? 'pointer-events-none opacity-50' : ''}`}>
                  Cambiar
                  <input type="file" disabled={bloqueado} accept="image/*" capture="environment" className="sr-only" onChange={(event) => onArchivo(event.target.files?.[0] || null)} />
                </label>
              </div>
            ) : (
              <label className="flex h-[168px] cursor-pointer flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-tsr-sky-strong bg-tsr-sky-50 text-center">
                <span className="grid h-14 w-14 place-items-center rounded-full bg-tsr-sky-strong">
                  <Camera size={28} className="text-white" aria-hidden="true" />
                </span>
                <span className="font-tsr text-lg font-bold text-tsr-sky-strong">Tomar foto</span>
                <span className="text-xs text-tsr-navy">o elegir de la galería</span>
                <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(event) => onArchivo(event.target.files?.[0] || null)} />
              </label>
            )}
          </section>}

          <section className="flex flex-col gap-3 rounded-2xl border border-stone-200 bg-white p-4">
            <p className="flex items-center gap-2.5 font-tsr text-[17px] font-bold">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-tsr-navy text-[13px] text-white">{sinFoto ? 1 : 2}</span>
              ¿Dónde quedaste disponible?
            </p>
            <div className="flex flex-col gap-2" role="radiogroup">
              {opciones.map((opcion) => (
                <div key={opcion.valor} className="flex flex-col gap-1">
                  <label className={`flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl px-3.5 py-2 ${ubicacion === opcion.valor ? 'border-2 border-tsr-navy bg-tsr-navy-50' : 'border border-stone-200'}`}>
                    <input type="radio" name={`ubicacion-${viaje.id}`} checked={ubicacion === opcion.valor} onChange={() => setUbicacion(opcion.valor)} className="h-5 w-5 shrink-0 accent-tsr-navy" />
                    <span className={`min-w-0 text-[15px] ${ubicacion === opcion.valor ? 'font-semibold' : 'font-medium'}`}>{opcion.texto}</span>
                  </label>
                  {opcion.ayuda && <p className="px-1 text-xs leading-snug text-stone-500">{opcion.ayuda}</p>}
                </div>
              ))}
            </div>
          </section>

          {progreso ? (
            <div className="flex flex-col gap-2 rounded-xl border border-tsr-sky-line bg-tsr-sky-50 p-3" role="status" aria-live="polite">
              <div className="flex items-center justify-between gap-2 text-sm font-semibold text-tsr-navy-dark">
                <span>{TEXTO_FASE[progreso.fase]}</span>
                {progreso.fase === 'subiendo' && <span>{progreso.porcentaje}%</span>}
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-white">
                <div
                  className={`h-full rounded-full bg-tsr-navy transition-all ${progreso.fase === 'preparando' ? 'animate-pulse' : ''}`}
                  style={{ width: `${progreso.fase === 'preparando' ? 15 : progreso.porcentaje}%` }}
                />
              </div>
              {progreso.fase === 'subiendo' && (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-tsr-navy">Con poca señal puede tardar. No cierres la app.</p>
                  <button type="button" onClick={onCancelar} className="h-9 shrink-0 rounded-lg border border-stone-300 bg-white px-3 text-[13px] font-semibold text-stone-800">Cancelar</button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              disabled={bloqueado || !listo}
              onClick={() => onConfirmar(ubicacion)}
              className="flex h-[60px] items-center justify-center gap-2.5 rounded-xl bg-tsr-navy font-tsr text-lg font-bold text-white disabled:opacity-50"
            >
              <Check size={22} strokeWidth={2.5} aria-hidden="true" />
              {bloqueado ? 'Enviando...' : 'Confirmar: estoy disponible'}
            </button>
          )}
          {!progreso && <p className="-mt-1.5 text-center text-xs text-stone-500">
            {sinFoto ? 'Necesita señal.' : listo ? 'Necesita señal porque se envía la foto.' : 'Primero toma la foto de la relación de gastos.'}
          </p>}
        </div>
      </main>
    </div>
  )
}
