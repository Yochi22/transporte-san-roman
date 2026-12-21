import { useEffect, useRef } from 'react'
import { MapContainer, Marker, TileLayer, Tooltip, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

// Centro aproximado de Venezuela: vista inicial si aun no hay posiciones.
const CENTRO_VENEZUELA = [7.6, -66.4]

const icono = (cantidad, desactualizado) => L.divIcon({
  className: '',
  html: `<div class="mapa-pin${desactualizado ? ' mapa-pin-viejo' : ''}">${cantidad > 1 ? `<span>${cantidad}</span>` : '<i></i>'}</div>`,
  iconSize: [30, 30],
  iconAnchor: [15, 15],
})

// Encuadra el mapa en las unidades solo la primera vez: el refresco del panel
// cada 30 s no debe mover el mapa mientras el operador lo esta mirando.
function EncuadreInicial({ grupos }) {
  const map = useMap()
  const hecho = useRef(false)
  useEffect(() => {
    if (hecho.current || grupos.length === 0) return
    hecho.current = true
    if (grupos.length === 1) {
      map.setView([grupos[0].latitude, grupos[0].longitude], 12)
      return
    }
    map.fitBounds(L.latLngBounds(grupos.map((g) => [g.latitude, g.longitude])).pad(0.2), { maxZoom: 12 })
  }, [map, grupos])
  return null
}

function AjustarTamano() {
  const map = useMap()
  useEffect(() => {
    const invalidar = () => map.invalidateSize()
    const timers = [120, 400].map((ms) => setTimeout(invalidar, ms))
    window.addEventListener('resize', invalidar)
    return () => {
      timers.forEach(clearTimeout)
      window.removeEventListener('resize', invalidar)
    }
  }, [map])
  return null
}

export default function MapaFlotaLeaflet({ grupos }) {
  return (
    <MapContainer center={CENTRO_VENEZUELA} zoom={6} scrollWheelZoom className="h-full w-full">
      <AjustarTamano />
      <EncuadreInicial grupos={grupos} />
      <TileLayer
        attribution='Tiles &copy; Esri &mdash; Esri, HERE, Garmin, FAO, NOAA, USGS, &copy; OpenStreetMap contributors'
        url="/tiles/{z}/{y}/{x}"
      />
      {grupos.map((grupo) => (
        <Marker key={grupo.clave} position={[grupo.latitude, grupo.longitude]} icon={icono(grupo.unidades.length, grupo.unidades.every((u) => u.desactualizado))}>
          <Tooltip direction="top" offset={[0, -14]}>
            <div className="mapa-tooltip">
              {grupo.unidades.map((u) => (
                <div key={u.id} className="mapa-tooltip-item">
                  <strong>{u.etiqueta}</strong>
                  <div>{u.chofer}</div>
                  <div>{u.estado}</div>
                  <div className={u.desactualizado ? 'mapa-tooltip-viejo' : 'mapa-tooltip-gps'}>
                    GPS {u.hace}{u.velocidad > 1 ? ` · ${Math.round(u.velocidad)} km/h` : ''}
                  </div>
                </div>
              ))}
            </div>
          </Tooltip>
        </Marker>
      ))}
    </MapContainer>
  )
}
