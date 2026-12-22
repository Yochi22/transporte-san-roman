import Swal from 'sweetalert2'
import { api } from './api'
import { alertOptions, confirmAction, notifyError, notifySuccess } from './alerts'
import { formatStatus } from './formato'

// Correccion y revision (check) de un control de combustible. Las usan
// Controles activos (apertura), el Historico y el Nivel actual por unidad. El servidor recalcula km,
// consumo, rendimiento y clasificacion, y guarda quien hizo cada cambio.

const escapar = (texto) => String(texto ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const numero = (valor, decimales = 1) => (Number.isFinite(Number(valor)) ? Number(valor).toFixed(decimales) : '-')

const describirTanque = (lectura) => {
  if (!lectura) return 'sin lectura'
  if (lectura.modo === 'FULL') return `${numero(lectura.litros)} L (lleno)`
  if (lectura.modo === 'MANUAL') return `${numero(lectura.litros)} L (litros escritos)`
  return `${numero(lectura.litros)} L (${numero(lectura.alturaCm)} cm)`
}

// Abre el formulario de correccion. Todo es opcional: se puede corregir solo
// el odometro, solo los litros o solo los cm de un tanque, al abrir o al
// cerrar. Con el control abierto solo se corrige la apertura (la lectura final
// se registra al cerrarlo). Devuelve el control corregido, o null si se
// cancelo o fallo.
export async function corregirControlCombustible(control) {
  const abierto = control.estado === 'ABIERTO'
  const iniciales = control.lecturasInicialesTanques || []
  const finales = abierto ? [] : (control.lecturasFinalesTanques || [])
  const numeros = [...new Set([...iniciales, ...finales].map((lectura) => Number(lectura.numero)))].sort((x, y) => x - y)
  const buscar = (lista, n) => lista.find((lectura) => Number(lectura.numero) === n)
  const campos = (prefijo, lectura, etiqueta) => `
      <p class="mt-2 text-xs"><span class="font-medium">${etiqueta}</span> <span class="text-neutral-500">- ahora: ${escapar(describirTanque(lectura))}</span></p>
      <div class="mt-1 grid grid-cols-2 gap-2">
        <input id="cc-${prefijo}-litros" class="swal2-input sanroman-alert-field" type="number" min="0" step="0.1" placeholder="Litros">
        <input id="cc-${prefijo}-cm" class="swal2-input sanroman-alert-field" type="number" min="0" step="0.1" placeholder="cm de varilla">
      </div>`
  const filasTanques = numeros.map((n) => `
    <div class="mt-3 rounded-md border border-neutral-200 p-2 text-left">
      <p class="text-xs font-semibold">Tanque ${escapar(n)}</p>
      ${buscar(iniciales, n) ? campos(`ini-${n}`, buscar(iniciales, n), 'Al abrir') : ''}
      ${!abierto && buscar(finales, n) ? campos(`fin-${n}`, buscar(finales, n), 'Al cerrar') : ''}
    </div>`).join('')

  const result = await Swal.fire({
    ...alertOptions,
    title: `${abierto ? 'Corregir apertura' : 'Corregir control'} - ${escapar(control.camion?.placa || '')}`,
    html: `
      <p class="text-xs text-neutral-500">Cambia solo lo que haga falta. En cada tanque escribe los litros o los cm de varilla (se convierten con la tabla de calibracion); si lo dejas vacio, queda como esta.</p>
      <div class="mt-3 grid ${abierto ? 'grid-cols-1' : 'grid-cols-2'} gap-2 text-left">
        <div>
          <label class="sanroman-alert-label">Odometro inicial (km)</label>
          <input id="cc-od-inicial" class="swal2-input sanroman-alert-field" type="number" min="0" value="${escapar(control.odometroInicial ?? '')}">
        </div>
        ${abierto ? '' : `<div>
          <label class="sanroman-alert-label">Odometro final (km)</label>
          <input id="cc-od-final" class="swal2-input sanroman-alert-field" type="number" min="0" value="${escapar(control.odometroFinal ?? '')}">
        </div>`}
      </div>
      ${filasTanques}
    `,
    showCancelButton: true,
    confirmButtonText: abierto ? 'Guardar' : 'Guardar y recalcular',
    cancelButtonText: 'Cancelar',
    reverseButtons: true,
    preConfirm: () => {
      const cambios = {}
      const leer = (id) => document.getElementById(id)?.value.trim() ?? ''
      const inicial = leer('cc-od-inicial')
      if (inicial === '') {
        Swal.showValidationMessage('El odometro inicial no puede quedar vacio')
        return false
      }
      if (Number(inicial) !== Number(control.odometroInicial)) cambios.odometroInicial = Number(inicial)
      if (!abierto) {
        const final = leer('cc-od-final')
        if (final === '') {
          Swal.showValidationMessage('El odometro final no puede quedar vacio')
          return false
        }
        if (Number(final) !== Number(control.odometroFinal)) cambios.odometroFinal = Number(final)
        if (Number(final) <= Number(inicial)) {
          Swal.showValidationMessage('El odometro final debe ser mayor que el inicial')
          return false
        }
      }
      const leerTanques = (lista, prefijo, etiqueta) => {
        const lecturas = []
        for (const lectura of lista) {
          const litros = leer(`cc-${prefijo}-${lectura.numero}-litros`)
          const cm = leer(`cc-${prefijo}-${lectura.numero}-cm`)
          if (litros !== '' && cm !== '') throw new Error(`Tanque ${lectura.numero} (${etiqueta}): escribe litros o cm, no ambos`)
          if (litros !== '') lecturas.push({ numero: lectura.numero, litros: Number(litros) })
          if (cm !== '') lecturas.push({ numero: lectura.numero, alturaCm: Number(cm) })
        }
        return lecturas
      }
      try {
        const ini = leerTanques(iniciales, 'ini', 'al abrir')
        const fin = leerTanques(finales, 'fin', 'al cerrar')
        if (ini.length > 0) cambios.lecturasIniciales = ini
        if (fin.length > 0) cambios.lecturasFinales = fin
      } catch (error) {
        Swal.showValidationMessage(error.message)
        return false
      }
      if (Object.keys(cambios).length === 0) {
        Swal.showValidationMessage('No cambiaste nada')
        return false
      }
      return cambios
    },
  })
  if (!result.isConfirmed) return null
  try {
    const { data: response } = await api.patch(`/combustible/controles/${control.id}`, result.value)
    const corregido = response?.data
    if (abierto) {
      await notifySuccess('Apertura corregida', `Odometro inicial: ${numero(corregido?.odometroInicial, 0)} km | Salio con ${numero(corregido?.litrosInicialesTotal)} L`)
    } else {
      await notifySuccess(
        'Control corregido',
        `Salio con ${numero(corregido?.litrosInicialesTotal)} L | Llego con ${numero(corregido?.litrosFinalesTotal)} L | Km: ${numero(corregido?.kmRecorridos)} | Rendimiento: ${numero(corregido?.rendimientoKmLitro, 2)} km/L (${formatStatus(corregido?.clasificacion || '')})`
      )
    }
    return corregido
  } catch (err) {
    await notifyError(err.response?.data?.mensaje || 'No se pudo corregir el control.')
    return null
  }
}

export async function revisarControlCombustible(control) {
  const confirmado = await confirmAction(
    'Marcar como revisado',
    `El control de ${control.camion?.placa || 'la unidad'} quedara con tu nombre como revisado y ya no se podra corregir.`,
    'Marcar revisado'
  )
  if (!confirmado.isConfirmed) return null
  try {
    const { data: response } = await api.post(`/combustible/controles/${control.id}/revisar`)
    await notifySuccess('Control revisado')
    return response?.data
  } catch (err) {
    await notifyError(err.response?.data?.mensaje || 'No se pudo marcar como revisado.')
    return null
  }
}

export async function quitarRevisionCombustible(control) {
  const confirmado = await confirmAction(
    'Quitar revision',
    `Se quitara el check de ${control.revisadoPorNombre || 'revision'} para permitir correcciones. Quedara registrado que lo quitaste.`,
    'Quitar revision'
  )
  if (!confirmado.isConfirmed) return null
  try {
    const { data: response } = await api.delete(`/combustible/controles/${control.id}/revisar`)
    await notifySuccess('Revision quitada')
    return response?.data
  } catch (err) {
    await notifyError(err.response?.data?.mensaje || 'No se pudo quitar la revision.')
    return null
  }
}
