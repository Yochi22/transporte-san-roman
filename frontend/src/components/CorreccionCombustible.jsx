import { CheckCircle2, Fingerprint } from 'lucide-react'
import { formatDate } from '../lib/formato'

// Marca de revision (check) y huella de un control de combustible.

export function MarcaRevision({ control }) {
  if (!control?.revisadoAt) return <span className="text-xs text-neutral-400">Sin revisar</span>
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700" title={`Revisado ${formatDate(control.revisadoAt)}`}>
      <CheckCircle2 size={14} aria-hidden="true" /> {control.revisadoPorNombre || 'Revisado'}
    </span>
  )
}

const ACCION_LABEL = { CORRECCION: 'Correccion', REVISION: 'Marco revisado', REVISION_ANULADA: 'Quito la revision' }

// Huella del control: quien corrigio, reviso o quito la revision, y cuando.
export function HuellasControl({ control }) {
  const huellas = control?.huellas || []
  if (huellas.length === 0) return <p className="text-xs text-neutral-400">Sin correcciones ni revision.</p>
  return (
    <ul className="space-y-1.5">
      {huellas.map((huella) => (
        <li key={huella.id} className="text-xs text-neutral-600">
          <p className="flex flex-wrap items-center gap-1">
            <Fingerprint size={13} className="text-neutral-400" aria-hidden="true" />
            <span className="font-medium text-neutral-800">{huella.usuarioNombre}</span>
            <span>- {ACCION_LABEL[huella.accion] || huella.accion}</span>
            <span className="text-neutral-400">- {formatDate(huella.createdAt)}</span>
          </p>
          {(huella.cambios || []).map((cambio, indice) => (
            <p key={indice} className="pl-5 text-neutral-500">{cambio.campo}: {cambio.antes} &rarr; {cambio.despues}</p>
          ))}
        </li>
      ))}
    </ul>
  )
}
