import { Component, Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { Satellite } from 'lucide-react'

// El mapa (Leaflet) se descarga solo al abrir este apartado.
const MapaFlotaLeaflet = lazy(() => import('./MapaFlotaLeaflet.jsx'))

// Un GPS sin datos en este tiempo se dibuja gris: la unidad puede estar
// apagada o sin senal, y la posicion ya no es confiable.
const HORAS_GPS_VIGENTE = 6

// Sedes marcadas en el mapa como referencia. Coordenadas [latitud, longitud].
// TSR1: Barrio Bolivar, calle 16 entre veredas 2 y 3, Barquisimeto.
const SEDES_EN_MAPA = [{ nombre: 'TSR1', latitude: 10.020636, longitude: -69.463222 }]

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

const haceCuanto = (fecha, ahora) => {
  const minutos = Math.max(0, Math.round((ahora - new Date(fecha).getTime()) / 60000))
  if (minutos < 2) return 'hace un momento'
  if (minutos < 60) return `hace ${minutos} min`
  const horas = Math.round(minutos / 60)
  if (horas < 48) return `hace ${horas} h`
  return `hace ${Math.round(horas / 24)} dias`
}

// unidades: solo las que tienen GPS.
// [{ id, etiqueta, chofer, estado, gps: { latitude, longitude, speed, updatedAt }, acompanan: [texto], acompananTitulo }]
export default function MapaFlota({ unidades }) {
  // Hora de referencia para "hace X min"; se renueva al ritmo del refresco del panel.
  const [ahora, setAhora] = useState(() => Date.now())
  useEffect(() => {
    const reloj = setInterval(() => setAhora(Date.now()), 30000)
    return () => clearInterval(reloj)
  }, [])

  const { grupos, conGps } = useMemo(() => {
    const conPosicion = []
    for (const unidad of unidades) {
      const lat = Number(unidad.gps?.latitude)
      const lng = Number(unidad.gps?.longitude)
      if (!unidad.gps || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue
      const actualizado = new Date(unidad.gps.updatedAt).getTime()
      conPosicion.push({
        ...unidad,
        latitude: lat,
        longitude: lng,
        velocidad: Number(unidad.gps.speed) || 0,
        hace: haceCuanto(actualizado, ahora),
        desactualizado: !Number.isFinite(actualizado) || ahora - actualizado > HORAS_GPS_VIGENTE * 3600 * 1000,
      })
    }

    // Unidades estacionadas juntas (por ejemplo en el patio) comparten pin:
    // se agrupan las posiciones a menos de ~100 m.
    const porPunto = new Map()
    for (const unidad of conPosicion) {
      const clave = `${unidad.latitude.toFixed(3)},${unidad.longitude.toFixed(3)}`
      if (!porPunto.has(clave)) porPunto.set(clave, { clave, latitude: unidad.latitude, longitude: unidad.longitude, unidades: [] })
      porPunto.get(clave).unidades.push(unidad)
    }
    return { grupos: [...porPunto.values()], conGps: conPosicion.length }
  }, [unidades, ahora])

  return (
    <div className="overflow-hidden rounded-md border border-neutral-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 px-4 py-3">
        <p className="flex items-center gap-2 text-sm font-semibold"><Satellite size={16} aria-hidden="true" /> Unidades con GPS: {conGps}</p>
        <p className="flex items-center gap-3 text-xs text-neutral-500">
          <span className="flex items-center gap-1.5"><span className="mapa-leyenda-punto" /> GPS al dia</span>
          <span className="flex items-center gap-1.5"><span className="mapa-leyenda-punto mapa-leyenda-viejo" /> Sin datos hace mas de {HORAS_GPS_VIGENTE} h</span>
        </p>
      </div>
      <div className="h-[50vh] min-h-[320px] sm:h-[62vh] sm:min-h-[360px]">
        <ErrorDeMapa>
          <Suspense fallback={<p className="p-4 text-sm text-neutral-500">Cargando mapa...</p>}>
            <MapaFlotaLeaflet grupos={grupos} sedes={SEDES_EN_MAPA} />
          </Suspense>
        </ErrorDeMapa>
      </div>
    </div>
  )
}
