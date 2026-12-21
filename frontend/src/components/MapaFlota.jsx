import { Component, Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { MapPin, Satellite } from 'lucide-react'

// El mapa (Leaflet) se descarga solo al abrir este apartado.
const MapaFlotaLeaflet = lazy(() => import('./MapaFlotaLeaflet.jsx'))

// Un GPS sin datos en este tiempo se dibuja gris: la unidad puede estar
// apagada o sin senal, y la posicion ya no es confiable.
const HORAS_GPS_VIGENTE = 6

// Las unidades sin GPS no van al mapa: se listan abajo. Las que estan en una
// sede propia se agrupan por sede; el resto, con su ultima ubicacion en texto.
const SEDES_LEYENDA = ['TSR1', 'TSR2', 'Estacionamiento Cagua']

// Sedes que ademas se marcan en el mapa como referencia, con la lista de sus
// unidades sin GPS en el tooltip. Coordenadas [latitud, longitud]; mientras
// una sede valga null, no se dibuja y sus unidades quedan solo en la leyenda.
// TSR1: Barrio Bolivar, calle 16 entre veredas 2 y 3, Barquisimeto.
const SEDES_EN_MAPA = { TSR1: [10.020636, -69.463222] }

class ErrorDeMapa extends Component {
  constructor(props) {
    super(props)
    this.state = { fallo: false }
  }

  static getDerivedStateFromError() {
    return { fallo: true }
  }

  render() {
    if (this.state.fallo) return <p className="p-4 text-sm text-neutral-500">No se pudo cargar el mapa. Recarga la pagina.</p>
    return this.props.children
  }
}

const normalizar = (texto) => String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()

const haceCuanto = (fecha, ahora) => {
  const minutos = Math.max(0, Math.round((ahora - new Date(fecha).getTime()) / 60000))
  if (minutos < 2) return 'hace un momento'
  if (minutos < 60) return `hace ${minutos} min`
  const horas = Math.round(minutos / 60)
  if (horas < 48) return `hace ${horas} h`
  return `hace ${Math.round(horas / 24)} dias`
}

// unidades: [{ id, etiqueta, chofer, estado, gps: { latitude, longitude, speed, updatedAt } | null, ubicacion }]
export default function MapaFlota({ unidades }) {
  // Hora de referencia para "hace X min"; se renueva al ritmo del refresco del panel.
  const [ahora, setAhora] = useState(() => Date.now())
  useEffect(() => {
    const reloj = setInterval(() => setAhora(Date.now()), 30000)
    return () => clearInterval(reloj)
  }, [])

  const { grupos, conGps, porSede, sinGps, sedes } = useMemo(() => {
    const conPosicion = []
    const enSede = new Map(SEDES_LEYENDA.map((sede) => [sede, []]))
    const resto = []
    for (const unidad of unidades) {
      const lat = Number(unidad.gps?.latitude)
      const lng = Number(unidad.gps?.longitude)
      if (unidad.gps && Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
        const actualizado = new Date(unidad.gps.updatedAt).getTime()
        conPosicion.push({
          ...unidad,
          latitude: lat,
          longitude: lng,
          velocidad: Number(unidad.gps.speed) || 0,
          hace: haceCuanto(actualizado, ahora),
          desactualizado: !Number.isFinite(actualizado) || ahora - actualizado > HORAS_GPS_VIGENTE * 3600 * 1000,
        })
        continue
      }
      const sede = SEDES_LEYENDA.find((nombre) => normalizar(nombre) === normalizar(unidad.ubicacion))
      if (sede) enSede.get(sede).push(unidad)
      else resto.push(unidad)
    }

    // Unidades estacionadas juntas (por ejemplo en el patio) comparten pin:
    // se agrupan las posiciones a menos de ~100 m.
    const porPunto = new Map()
    for (const unidad of conPosicion) {
      const clave = `${unidad.latitude.toFixed(3)},${unidad.longitude.toFixed(3)}`
      if (!porPunto.has(clave)) porPunto.set(clave, { clave, latitude: unidad.latitude, longitude: unidad.longitude, unidades: [] })
      porPunto.get(clave).unidades.push(unidad)
    }

    const porEtiqueta = (a, b) => a.etiqueta.localeCompare(b.etiqueta)
    return {
      grupos: [...porPunto.values()],
      conGps: conPosicion.length,
      porSede: [...enSede.entries()].map(([sede, lista]) => [sede, lista.sort(porEtiqueta)]),
      sedes: Object.entries(SEDES_EN_MAPA)
        .filter(([, coordenadas]) => Array.isArray(coordenadas))
        .map(([nombre, [latitude, longitude]]) => ({ nombre, latitude, longitude, unidades: (enSede.get(nombre) || []).sort(porEtiqueta) })),
      sinGps: resto.sort(porEtiqueta),
    }
  }, [unidades, ahora])

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-md border border-neutral-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 px-4 py-3">
          <p className="flex items-center gap-2 text-sm font-semibold"><Satellite size={16} aria-hidden="true" /> Unidades con GPS: {conGps}</p>
          <p className="flex items-center gap-3 text-xs text-neutral-500">
            <span className="flex items-center gap-1.5"><span className="mapa-leyenda-punto" /> GPS al dia</span>
            <span className="flex items-center gap-1.5"><span className="mapa-leyenda-punto mapa-leyenda-viejo" /> Sin datos hace mas de {HORAS_GPS_VIGENTE} h</span>
          </p>
        </div>
        <div className="h-[62vh] min-h-[360px]">
          <ErrorDeMapa>
            <Suspense fallback={<p className="p-4 text-sm text-neutral-500">Cargando mapa...</p>}>
              <MapaFlotaLeaflet grupos={grupos} sedes={sedes} />
            </Suspense>
          </ErrorDeMapa>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {porSede.map(([sede, lista]) => (
          <section key={sede} className="rounded-md border border-neutral-200 bg-white">
            <p className="flex items-center gap-2 border-b border-neutral-100 px-4 py-2.5 text-sm font-semibold">
              <MapPin size={15} aria-hidden="true" /> {sede} <span className="text-neutral-400">({lista.length})</span>
            </p>
            <ul className="divide-y divide-neutral-100">
              {lista.map((unidad) => (
                <li key={unidad.id} className="px-4 py-2 text-xs">
                  <p className="font-medium text-neutral-800">{unidad.etiqueta}</p>
                  <p className="text-neutral-500">{unidad.chofer}</p>
                </li>
              ))}
              {lista.length === 0 && <li className="px-4 py-2 text-xs text-neutral-400">Sin unidades sin GPS aqui.</li>}
            </ul>
          </section>
        ))}

        <section className="rounded-md border border-neutral-200 bg-white">
          <p className="flex items-center gap-2 border-b border-neutral-100 px-4 py-2.5 text-sm font-semibold">
            Unidades sin GPS <span className="text-neutral-400">({sinGps.length})</span>
          </p>
          <ul className="divide-y divide-neutral-100">
            {sinGps.map((unidad) => (
              <li key={unidad.id} className="px-4 py-2 text-xs">
                <p className="font-medium text-neutral-800">{unidad.etiqueta}</p>
                <p className="text-neutral-500">{unidad.chofer} · {unidad.estado}</p>
                <p className="text-neutral-700">{unidad.ubicacion || 'Sin ubicacion reportada'}</p>
              </li>
            ))}
            {sinGps.length === 0 && <li className="px-4 py-2 text-xs text-neutral-400">Todas las unidades fuera de sede tienen GPS.</li>}
          </ul>
        </section>
      </div>
    </div>
  )
}
