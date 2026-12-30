import { useEffect, useState } from 'react'

// Hora actual que se renueva cada cadaMs (para contadores de espera).
export function useAhora(cadaMs = 30000) {
  const [ahora, setAhora] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setAhora(Date.now()), cadaMs)
    return () => clearInterval(id)
  }, [cadaMs])
  return ahora
}
