import Swal from 'sweetalert2'
import { api } from './api'
import { alertOptions, confirmAction, notifyError, notifySuccess } from './alerts'
import { formatStatus } from './formato'

// Correccion y revision (check) de un control de combustible cerrado. Las
// usan el Historico y el Nivel actual por unidad. El servidor recalcula km,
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
// el odometro, solo los litros o solo los cm de un tanque. Devuelve el
// control corregido, o null si se cancelo o fallo.
export async function corregirControlCombustible(control) {
  const tanques = control.lecturasFinalesTanques || []
  const filasTanques = tanques.map((lectura) => `
    <div class="mt-3 rounded-md border border-neutral-200 p-2 text-left">
      <p class="text-xs font-semibold">Tanque ${escapar(lectura.numero)} <span class="font-normal text-neutral-500">- ahora: ${escapar(describirTanque(lectura))}</span></p>
      <div class="mt-1 grid grid-cols-2 gap-2">
        <input id="cc-litros-${escapar(lectura.numero)}" class="swal2-input sanroman-alert-field" type="number" min="0" step="0.1" placeholder="Litros">
        <input id="cc-cm-${escapar(lectura.numero)}" class="swal2-input sanroman-alert-field" type="number" min="0" step="0.1" placeholder="cm de varilla">
      </div>
    </div>`).join('')

  const result = await Swal.fire({
    ...alertOptions,
    title: `Corregir cierre - ${escapar(control.camion?.placa || '')}`,
    html: `
      <p class="text-xs text-neutral-500">Cambia solo lo que haga falta. En cada tanque escribe los litros o los cm de varilla (se convierten con la tabla de calibracion); si lo dejas vacio, queda como esta.</p>
      <div class="mt-3 grid grid-cols-2 gap-2 text-left">
        <div>
          <label class="sanroman-alert-label">Odometro inicial (km)</label>
          <input id="cc-od-inicial" class="swal2-input sanroman-alert-field" type="number" min="0" value="${escapar(control.odometroInicial ?? '')}">
        </div>
        <div>
          <label class="sanroman-alert-label">Odometro final (km)</label>
          <input id="cc-od-final" class="swal2-input sanroman-alert-field" type="number" min="0" value="${escapar(control.odometroFinal ?? '')}">
        </div>
      </div>
      ${filasTanques}
    `,
    showCancelButton: true,
    confirmButtonText: 'Guardar y recalcular',
    cancelButtonText: 'Cancelar',
    reverseButtons: true,
    preConfirm: () => {
      const cambios = {}
      const leer = (id) => document.getElementById(id).value.trim()
      const inicial = leer('cc-od-inicial')
      const final = leer('cc-od-final')
      if (inicial === '' || final === '') {
        Swal.showValidationMessage('Los odometros no pueden quedar vacios')
        return false
      }
      if (Number(inicial) !== Number(control.odometroInicial)) cambios.odometroInicial = Number(inicial)
      if (Number(final) !== Number(control.odometroFinal)) cambios.odometroFinal = Number(final)
      if (Number(final) <= Number(inicial)) {
        Swal.showValidationMessage('El odometro final debe ser mayor que el inicial')
        return false
      }
      const lecturas = []
      for (const lectura of tanques) {
        const litros = leer(`cc-litros-${lectura.numero}`)
        const cm = leer(`cc-cm-${lectura.numero}`)
        if (litros !== '' && cm !== '') {
          Swal.showValidationMessage(`Tanque ${lectura.numero}: escribe litros o cm, no ambos`)
          return false
        }
        if (litros !== '') lecturas.push({ numero: lectura.numero, litros: Number(litros) })
        if (cm !== '') lecturas.push({ numero: lectura.numero, alturaCm: Number(cm) })
      }
      if (lecturas.length > 0) cambios.lecturasFinales = lecturas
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
    await notifySuccess(
      'Control corregido',
      `Llego con ${numero(corregido?.litrosFinalesTotal)} L | Km: ${numero(corregido?.kmRecorridos)} | Rendimiento: ${numero(corregido?.rendimientoKmLitro, 2)} km/L (${formatStatus(corregido?.clasificacion || '')})`
    )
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
