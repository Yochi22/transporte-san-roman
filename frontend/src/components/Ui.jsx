// Componentes basicos compartidos entre el panel y la app del chofer.

export function Field({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-neutral-500">{label}</span>
      {children}
    </label>
  )
}

export function Banner({ icon: Icon, text, tone }) {
  const className = tone === 'danger'
    ? 'border-red-200 bg-red-50 text-red-700'
    : 'border-neutral-200 bg-white text-neutral-600'

  return (
    <div className={`mb-4 flex items-center gap-2 rounded-md border px-3 py-2 text-[13px] ${className}`}>
      <Icon size={16} />
      {text}
    </div>
  )
}

export function StatusDot({ estado }) {
  const color = estado === 'COMPLETADO' ? 'bg-emerald-500' : estado === 'EN_CURSO' ? 'bg-blue-500' : 'bg-neutral-400'
  return <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${color}`} />
}
