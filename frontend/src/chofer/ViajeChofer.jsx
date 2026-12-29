import { useState } from 'react'
import { AlertTriangle, Camera, Check, Lock, MessageSquare, Moon, Navigation, Undo2 } from 'lucide-react'
import { UBICACIONES_DISPONIBLE, formatDate, labelReporte } from '../lib/formato'
import { TEMA_ETAPA, ciudadUltimaDescarga, etapasDelViaje } from './etapas'

const hoyTexto = () => new Date().toDateString()

// Hora corta ("7:42 a. m."); si no es de hoy, con la fecha delante.
const horaCorta = (valor) => {
  if (!valor) return ''
  const fecha = new Date(valor)
  const hora = fecha.toLocaleTimeString('es-VE', { hour: 'numeric', minute: '2-digit' })
  return fecha.toDateString() === hoyTexto() ? hora : `${fecha.toLocaleDateString('es-VE', { day: 'numeric', month: 'numeric' })} ${hora}`
}

const lugarDe = (parada) => (parada.oculta || !parada.lugar ? null : parada.lugar)
const ubicacionDe = (parada) => (parada.oculta || !parada.lugar ? undefined : `${parada.lugar}, ${parada.ciudad}`)

function ListaPasos({ pasos, siguiente, tema }) {
  return (
    <ol className="flex flex-col">
      {pasos.map((paso) => {
        const esSiguiente = paso === siguiente
        return (
          <li key={paso.clave} className="flex items-center gap-3 py-2">
            {paso.hecho ? (
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-tsr-navy">
                <Check size={14} strokeWidth={3} className="text-white" aria-hidden="true" />
              </span>
            ) : (
              <span className={`h-6 w-6 shrink-0 rounded-full border-[3px] ${esSiguiente ? `${tema.anillo} ${tema.tinte}` : 'border-stone-300'}`} />
            )}
            <span className={`min-w-0 flex-1 text-sm ${esSiguiente ? `font-bold ${tema.texto}` : paso.hecho ? 'text-stone-800' : 'text-stone-500'}`}>
              {paso.etiqueta}
              {paso.opcional && !paso.hecho && !esSiguiente && <span className="ml-1 text-xs font-normal text-stone-400">(si aplica)</span>}
            </span>
            {paso.hecho && paso.hora && <span className="shrink-0 text-[13px] font-semibold text-tsr-navy">{horaCorta(paso.hora)}</span>}
            {esSiguiente && <span className={`shrink-0 text-xs font-bold ${tema.texto}`}>AHORA</span>}
          </li>
        )
      })}
    </ol>
  )
}

function EtapaActual({ etapa, numero, bloqueado, onReporte }) {
  const { parada, pasos, siguiente, alternativo } = etapa
  const tema = TEMA_ETAPA[parada.tipo] || TEMA_ETAPA.PERNOCTA
  const enviar = (paso) => onReporte({ ...paso.payload, paradaId: parada.id, ubicacion: ubicacionDe(parada) })
  return (
    <div className="flex flex-col gap-3.5 p-4">
      <div className="flex items-center gap-2.5">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-sm font-bold text-white ${tema.fondo}`}>{numero}</span>
        <div className="min-w-0">
          <p className={`text-xs font-bold tracking-wider ${tema.texto}`}>{tema.nombre.toUpperCase()} · EN CURSO</p>
          <p className="truncate font-tsr text-[17px] font-bold text-stone-900">{lugarDe(parada) || 'Siguiente etapa'}</p>
          <p className="text-[13px] text-stone-600">
            {parada.oculta ? 'Operaciones mostrará el lugar al avanzar' : parada.ciudad}
            {parada.tipo === 'CARGA' && parada.fechaProgramada && ` · programada ${horaCorta(parada.fechaProgramada)}`}
          </p>
        </div>
      </div>

      <ListaPasos pasos={pasos} siguiente={siguiente} tema={tema} />

      {siguiente && (
        <>
          <button
            type="button"
            disabled={bloqueado}
            onClick={() => enviar(siguiente)}
            className={`flex h-[60px] items-center justify-center gap-2.5 rounded-xl font-tsr text-lg font-bold text-white disabled:opacity-60 ${tema.fondo}`}
          >
            {siguiente.clave === 'salida' ? <Navigation size={20} aria-hidden="true" /> : <Check size={22} strokeWidth={2.5} aria-hidden="true" />}
            {siguiente.etiqueta}
          </button>
          {alternativo && (
            <button
              type="button"
              disabled={bloqueado}
              onClick={() => enviar(alternativo)}
              className="h-11 rounded-xl border border-stone-300 bg-white text-sm font-semibold text-stone-700 disabled:opacity-60"
            >
              Saltar y marcar: {alternativo.etiqueta}
            </button>
          )}
          <p className="-mt-1 text-center text-xs text-stone-500">Se registra la hora en que lo tocas, aunque no tengas señal.</p>
        </>
      )}
    </div>
  )
}

function EtapaHecha({ etapa }) {
  const { parada, pasos } = etapa
  const tema = TEMA_ETAPA[parada.tipo] || TEMA_ETAPA.PERNOCTA
  const final = parada.salidaAt || parada.completadaAt
  return (
    <details className="mx-4 mt-3.5 rounded-xl border border-tsr-navy-line bg-tsr-navy-50">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 px-3.5 py-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-tsr-navy">
          <Check size={16} strokeWidth={3} className="text-white" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-bold tracking-wider text-tsr-navy">{tema.nombre.toUpperCase()} COMPLETA</span>
          <span className="block truncate text-[13px] text-tsr-navy-dark">
            {lugarDe(parada) || parada.ciudad}{final ? ` · ${parada.tipo === 'CARGA' ? 'salió' : 'terminó'} ${horaCorta(final)}` : ''}
          </span>
        </span>
        <span className="shrink-0 text-xs font-semibold text-tsr-navy">Ver horas</span>
      </summary>
      <div className="border-t border-tsr-navy-line px-3.5 pb-2">
        <ListaPasos pasos={pasos} siguiente={null} tema={tema} />
      </div>
    </details>
  )
}

function EtapaPendiente({ etapa, numero }) {
  const { parada } = etapa
  const tema = TEMA_ETAPA[parada.tipo] || TEMA_ETAPA.PERNOCTA
  return (
    <div className="mx-4 flex items-center gap-2.5 rounded-xl border border-dashed border-stone-300 bg-stone-50 p-3.5">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-stone-200 text-sm font-bold text-stone-600">{numero}</span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold tracking-wider text-stone-500">{tema.nombre.toUpperCase()}</p>
        <p className="truncate text-[13px] text-stone-600">
          {lugarDe(parada) ? `${parada.lugar}, ${parada.ciudad}` : parada.tipo === 'DESCARGA' ? 'Se muestra al salir hacia el destino' : 'Se muestra al terminar la etapa anterior'}
        </p>
      </div>
      <Lock size={16} className="shrink-0 text-stone-400" aria-hidden="true" />
    </div>
  )
}

// Tarjeta de un viaje en la app del chofer: etapas en orden (las hechas
// resumidas, la actual con sus pasos y un solo boton grande, las siguientes
// bloqueadas) y las acciones que valen en cualquier momento.
export default function ViajeChofer({ viaje, bloqueado, yaDisponible, onReporte, onDisponible, fotoPendiente = false, onSubirFoto, otroViajeEnCurso = false, children }) {
  const [formulario, setFormulario] = useState(null)
  const [texto, setTexto] = useState('')
  const [eligiendoRetorno, setEligiendoRetorno] = useState(false)
  const [destinoRetorno, setDestinoRetorno] = useState(UBICACIONES_DISPONIBLE[0])
  const etapas = etapasDelViaje(viaje)
  const ciudadDescarga = ciudadUltimaDescarga(viaje)
  const todasCompletas = etapas.length > 0 && etapas.every((etapa) => etapa.estado === 'hecha')
  const retornando = Boolean(viaje.retornoInicioAt && !viaje.retornoFinAt)
  // Viaje ya cerrado para el chofer: marco disponible, su retorno se cerro
  // (llego o le agendaron otro viaje) o ya va en otro viaje. No se le ofrece
  // retorno ni disponible: "Disponible" terminaria tambien el viaje en curso.
  const cerrado = !retornando && (yaDisponible || Boolean(viaje.cerradoAt || viaje.retornoFinAt) || otroViajeEnCurso)
  // La pernocta la decide el chofer en el camino: esta pernoctando si su ultimo
  // reporte de pernocta no fue seguido por una salida (EN_RUTA) ni otro avance.
  const ultimoReporte = (viaje.reportes || []).find((reporte) => reporte.tipoReporte !== 'OTRO' && reporte.tipoReporte !== 'NOVEDAD')
  const pernocta = ultimoReporte?.tipoReporte === 'EN_PERNOCTA' ? ultimoReporte : null
  const [lugarPernocta, setLugarPernocta] = useState('')

  const iniciarRetorno = async () => {
    const enviado = await onReporte({ tipoReporte: 'RETORNANDO', ubicacion: destinoRetorno })
    if (enviado) setEligiendoRetorno(false)
  }
  const unidades = (viaje.unidades || []).map((unidad) => unidad.camion?.placa).filter(Boolean).join(' + ') || viaje.camion?.placa || 'Sin unidad'

  const enviarPernocta = async () => {
    const enviado = await onReporte({ tipoReporte: 'EN_PERNOCTA', ubicacion: lugarPernocta.trim() })
    if (enviado) {
      setFormulario(null)
      setLugarPernocta('')
    }
  }

  const enviarTexto = async () => {
    const enviado = await onReporte({ tipoReporte: formulario === 'novedad' ? 'NOVEDAD' : 'OTRO', mensaje: texto })
    if (enviado) {
      setFormulario(null)
      setTexto('')
    }
  }

  const abrir = (tipo) => {
    setFormulario(formulario === tipo ? null : tipo)
    setTexto('')
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white">
      <div className="border-b border-stone-100 px-4 py-3.5">
        <p className="text-xs font-semibold tracking-wide text-stone-500">{viaje.codigo}</p>
        <p className="mt-1 font-tsr text-[19px] font-bold text-stone-900">{viaje.empresa?.nombre || 'Sin empresa'}</p>
        <p className="text-xs text-stone-600">Unidad: {unidades}</p>
      </div>

      <div className="flex flex-col gap-3.5 pb-1">
        {etapas.map((etapa, indice) => {
          if (etapa.estado === 'hecha') return <EtapaHecha key={etapa.parada.id} etapa={etapa} />
          if (etapa.estado === 'actual') return <EtapaActual key={etapa.parada.id} etapa={etapa} numero={indice + 1} bloqueado={bloqueado} onReporte={onReporte} />
          return <EtapaPendiente key={etapa.parada.id} etapa={etapa} numero={indice + 1} />
        })}
      </div>

      {yaDisponible ? (
        <p className="mx-4 my-4 rounded-xl bg-tsr-navy-50 px-3.5 py-3 text-sm font-medium text-tsr-navy">Marcaste disponible para este viaje. Gracias.</p>
      ) : retornando ? (
        <div className="mx-4 my-4 flex flex-col gap-3 rounded-xl border border-tsr-sky-line bg-tsr-sky-50 p-4">
          <div>
            <p className="flex items-center gap-2 font-tsr text-base font-bold text-tsr-navy-dark">
              <Undo2 size={18} aria-hidden="true" />
              Retornando{viaje.retornoDestino ? ` a ${viaje.retornoDestino}` : ''}
            </p>
            <p className="text-[13px] text-tsr-navy">Desde las {horaCorta(viaje.retornoInicioAt)}</p>
            <p className="text-[13px] text-tsr-navy">Puedes seguir reportando novedades en el camino. Al llegar, confírmalo aquí.</p>
          </div>
          <button type="button" disabled={bloqueado} onClick={() => onDisponible()} className="h-14 rounded-xl bg-tsr-navy font-tsr text-lg font-bold text-white disabled:opacity-60">
            Llegamos / Disponible
          </button>
          {ciudadDescarga && (
            <div className="flex flex-col items-center">
              <button type="button" disabled={bloqueado} onClick={() => onDisponible(ciudadDescarga)} className="min-h-10 py-1.5 text-[13px] font-semibold text-tsr-navy underline underline-offset-2 disabled:opacity-60">
                Al final no retorno: quedo disponible en {ciudadDescarga}
              </button>
              <p className="text-center text-xs leading-snug text-tsr-navy">Úsalo si te quedas donde descargaste y de aquí sales al próximo viaje.</p>
            </div>
          )}
        </div>
      ) : todasCompletas && cerrado ? (
        <p className="mx-4 my-4 rounded-xl bg-tsr-navy-50 px-3.5 py-3 text-sm font-medium text-tsr-navy">
          {otroViajeEnCurso ? 'Este viaje ya terminó y estás en otro viaje.' : 'Este viaje ya terminó.'}
        </p>
      ) : todasCompletas && (
        <div className="mx-4 my-4 flex flex-col gap-3 rounded-xl border border-tsr-navy-line bg-tsr-navy-50 p-4">
          <div>
            <p className="font-tsr text-base font-bold text-tsr-navy-dark">Carga y descarga completas</p>
            <p className="text-[13px] text-tsr-navy">Cuando salgas de regreso a la base, márcalo aquí.</p>
          </div>
          {eligiendoRetorno ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-semibold text-stone-800">¿A dónde retornas?</p>
              <div className="flex flex-col gap-2" role="radiogroup">
                {UBICACIONES_DISPONIBLE.map((opcion) => (
                  <label key={opcion} className={`flex h-[52px] cursor-pointer items-center gap-3 rounded-xl bg-white px-3.5 ${destinoRetorno === opcion ? 'border-2 border-tsr-navy' : 'border border-stone-200'}`}>
                    <input type="radio" name={`retorno-${viaje.id}`} checked={destinoRetorno === opcion} onChange={() => setDestinoRetorno(opcion)} className="h-5 w-5 accent-tsr-navy" />
                    <span className={`text-[15px] ${destinoRetorno === opcion ? 'font-semibold' : 'font-medium'}`}>{opcion}</span>
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setEligiendoRetorno(false)} className="h-12 rounded-xl border border-stone-300 bg-white font-tsr text-[15px] font-semibold text-stone-700">Cancelar</button>
                <button type="button" disabled={bloqueado} onClick={iniciarRetorno} className="h-12 rounded-xl bg-tsr-navy font-tsr text-[15px] font-bold text-white disabled:opacity-60">Confirmar</button>
              </div>
            </div>
          ) : (
            <button type="button" disabled={bloqueado} onClick={() => setEligiendoRetorno(true)} className="flex h-14 items-center justify-center gap-2 rounded-xl bg-tsr-navy font-tsr text-lg font-bold text-white disabled:opacity-60">
              <Undo2 size={20} aria-hidden="true" />
              Inicio el retorno
            </button>
          )}
          {!eligiendoRetorno && (
            ciudadDescarga ? (
              <div className="flex flex-col items-center">
                <button type="button" disabled={bloqueado} onClick={() => onDisponible(ciudadDescarga)} className="h-10 text-[13px] font-semibold text-tsr-navy underline underline-offset-2 disabled:opacity-60">
                  No retorno: quedo disponible en {ciudadDescarga}
                </button>
                <p className="text-center text-xs leading-snug text-stone-500">Úsalo si no regresas a una sede y de aquí sales al próximo viaje.</p>
              </div>
            ) : (
              <button type="button" disabled={bloqueado} onClick={() => onDisponible()} className="h-10 text-[13px] font-semibold text-tsr-navy underline underline-offset-2 disabled:opacity-60">
                Ya estoy en la sede / Disponible
              </button>
            )
          )}
        </div>
      )}

      {todasCompletas && fotoPendiente && cerrado && (
        <div className="mx-4 mt-4 flex flex-col gap-2 rounded-xl border border-tsr-sky-line bg-tsr-sky-50 p-3.5">
          <p className="flex items-center gap-2 font-tsr text-[15px] font-bold text-tsr-navy-dark">
            <Camera size={18} className="shrink-0 text-tsr-sky-strong" aria-hidden="true" />
            Falta la foto de la relación de gastos
          </p>
          <button type="button" disabled={bloqueado} onClick={onSubirFoto} className="flex h-12 items-center justify-center gap-2 rounded-xl border border-tsr-sky-strong bg-white font-tsr text-[15px] font-bold text-tsr-sky-strong disabled:opacity-60">
            Subir foto de gastos
          </button>
          <p className="text-xs leading-snug text-stone-600">Solo envía la foto para liquidar este viaje. No te marca disponible ni cambia tu viaje en curso.</p>
        </div>
      )}

      {children}

      {!cerrado && pernocta && (
        <div className="mx-4 mt-4 flex flex-col gap-2.5 rounded-xl border border-tsr-navy-line bg-tsr-navy-50 p-3.5">
          <div className="flex items-start gap-2.5">
            <Moon size={20} className="mt-0.5 shrink-0 text-tsr-navy" aria-hidden="true" />
            <div>
              <p className="font-tsr text-[16px] font-bold text-tsr-navy">Estás pernoctando</p>
              <p className="text-[13px] text-stone-600">{pernocta.ubicacion || 'Sin lugar'} · desde {formatDate(pernocta.createdAt)}</p>
            </div>
          </div>
          <button type="button" disabled={bloqueado} onClick={() => onReporte({ tipoReporte: 'EN_RUTA', mensaje: 'Salió de la pernocta y sigue el viaje' })} className="flex h-[52px] items-center justify-center gap-2 rounded-xl bg-tsr-navy font-tsr text-[16px] font-bold text-white disabled:opacity-60">
            <Navigation size={18} aria-hidden="true" />
            Salí de la pernocta / sigo el viaje
          </button>
        </div>
      )}

      {!cerrado && (
        <div className="grid grid-cols-2 gap-2 p-4">
          <button type="button" disabled={bloqueado} onClick={() => abrir('novedad')} className="flex h-[52px] items-center justify-center gap-2 rounded-xl border border-tsr-red-line bg-tsr-red-50 font-tsr text-[15px] font-bold text-tsr-red-strong disabled:opacity-60">
            <AlertTriangle size={18} aria-hidden="true" />
            Novedad
          </button>
          <button type="button" disabled={bloqueado} onClick={() => abrir('mensaje')} className="flex h-[52px] items-center justify-center gap-2 rounded-xl border border-stone-200 bg-white font-tsr text-[15px] font-bold text-stone-800 disabled:opacity-60">
            <MessageSquare size={18} aria-hidden="true" />
            Escribir mensaje
          </button>
          <button type="button" disabled={bloqueado} onClick={() => onReporte({ tipoReporte: 'ESPERANDO_INSTRUCCIONES' })} className="col-span-2 h-12 rounded-xl border border-stone-200 bg-white font-tsr text-[15px] font-semibold text-stone-700 disabled:opacity-60">
            Esperando instrucciones
          </button>
          {!pernocta && (
            <button type="button" disabled={bloqueado} onClick={() => abrir('pernocta')} className="col-span-2 flex h-12 items-center justify-center gap-2 rounded-xl border border-stone-200 bg-white font-tsr text-[15px] font-semibold text-stone-700 disabled:opacity-60">
              <Moon size={17} aria-hidden="true" />
              Voy a pernoctar
            </button>
          )}
          {formulario === 'pernocta' && (
            <div className="col-span-2 flex flex-col gap-2 rounded-xl border border-stone-200 bg-stone-50 p-3">
              <label className="text-sm font-semibold text-stone-800" htmlFor={`pernocta-${viaje.id}`}>¿Dónde vas a pernoctar?</label>
              <input id={`pernocta-${viaje.id}`} value={lugarPernocta} onChange={(event) => setLugarPernocta(event.target.value)} className="input" maxLength={200} placeholder="Ej: Tinaquillo, bomba de la entrada" />
              <p className="text-xs leading-snug text-stone-500">Úsalo si se te hizo tarde y paras a dormir en el camino. Al salir, toca “Salí de la pernocta”.</p>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setFormulario(null)} className="btn-secondary">Cancelar</button>
                <button type="button" disabled={!lugarPernocta.trim() || bloqueado} onClick={enviarPernocta} className="btn-primary bg-tsr-navy">Enviar</button>
              </div>
            </div>
          )}
          {!todasCompletas && (
            <button type="button" disabled={bloqueado} onClick={() => onDisponible()} className="col-span-2 h-10 text-[13px] font-semibold text-tsr-navy underline underline-offset-2 disabled:opacity-60">
              Regresamos / Disponible
            </button>
          )}

          {(formulario === 'novedad' || formulario === 'mensaje') && (
            <div className={`col-span-2 flex flex-col gap-2 rounded-xl border p-3 ${formulario === 'novedad' ? 'border-tsr-red-line bg-tsr-red-50' : 'border-stone-200 bg-stone-50'}`}>
              <label className="text-sm font-semibold text-stone-800" htmlFor={`texto-${viaje.id}`}>
                {formulario === 'novedad' ? 'Describe la novedad' : 'Escribe tu mensaje para operaciones'}
              </label>
              <textarea id={`texto-${viaje.id}`} value={texto} onChange={(event) => setTexto(event.target.value)} className="input min-h-24 py-2" maxLength={2000} />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setFormulario(null)} className="btn-secondary">Cancelar</button>
                <button type="button" disabled={!texto.trim() || bloqueado} onClick={enviarTexto} className="btn-primary bg-tsr-navy">
                  Enviar
                </button>
              </div>
            </div>
          )}
        </div>
      )}


      {viaje.reportes?.length > 0 && (
        <details className="border-t border-stone-100 px-4 py-3 text-xs text-stone-500">
          <summary className="cursor-pointer select-none font-semibold text-stone-600">Tus últimos reportes</summary>
          <ul className="mt-2 space-y-1">
            {viaje.reportes.map((reporte) => (
              <li key={reporte.id} className="flex items-center justify-between gap-2 border-b border-stone-100 py-1 last:border-b-0">
                <span className="truncate">{labelReporte(reporte.tipoReporte)}{reporte.ubicacion ? ` - ${reporte.ubicacion}` : ''}{reporte.pendiente ? ' (por enviar)' : ''}</span>
                <span className="shrink-0 text-stone-400">{formatDate(reporte.createdAt)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
