// Acceso a localStorage que nunca rompe la app: en modo privado, con el
// almacenamiento lleno o bloqueado, lectura y escritura fallan en silencio.
export const leerLocal = (clave, porDefecto = null) => {
  try {
    const valor = localStorage.getItem(clave)
    return valor ? JSON.parse(valor) : porDefecto
  } catch {
    return porDefecto
  }
}

export const guardarLocal = (clave, valor) => {
  try {
    localStorage.setItem(clave, JSON.stringify(valor))
    return true
  } catch {
    return false
  }
}

export const borrarLocal = (clave) => {
  try {
    localStorage.removeItem(clave)
  } catch {
    // sin almacenamiento disponible: nada que borrar
  }
}

// Ultimo usuario con sesion valida. Solo se usa para que la app del chofer
// abra sin senal; el servidor sigue validando la cookie en cada solicitud.
const CLAVE_USUARIO = 'tsr_usuario'

export const guardarUsuarioLocal = (usuario) => {
  if (!usuario?.id) return
  guardarLocal(CLAVE_USUARIO, { id: usuario.id, nombre: usuario.nombre, rol: usuario.rol, choferId: usuario.choferId || null })
}

export const leerUsuarioLocal = () => leerLocal(CLAVE_USUARIO)

export const borrarUsuarioLocal = () => borrarLocal(CLAVE_USUARIO)

// Sin respuesta del servidor (sin senal, tiempo agotado): distinto de un
// rechazo real como 401, 404 o 409.
export const esErrorDeRed = (err) => !err?.response
