import { useState } from 'react'
import { ClipboardList, Eye, EyeOff } from 'lucide-react'
import logo from '../assets/logo.png'
import { api } from '../lib/api'
import { notifyError, notifySuccess } from '../lib/alerts'
import { Field } from './Ui.jsx'

const LockIcon = () => <ClipboardList size={16} />

export default function Login({ onLogin }) {
  const [email, setEmail] = useState('admin@sanroman.com')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (event) => {
    event.preventDefault()
    setLoading(true)
    setError('')
    try {
      const res = await api.post('/auth/login', { email, password })
      const usuario = res.data?.data?.usuario
      if (!usuario) throw new Error('Usuario no recibido')
      await notifySuccess('Bienvenido', 'Sesion iniciada correctamente.')
      onLogin(usuario)
    } catch {
      setError('Credenciales invalidas.')
      await notifyError('Correo o clave incorrectos.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-stone-50 px-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-md border border-neutral-200 bg-white p-6 shadow-sm sm:p-7">
        <div className="mb-6 flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-md bg-neutral-950 text-white">
            <img src={logo} alt="Transporte San Román" className="h-11 w-16 rounded-md object-cover" />
          </div>
          <div>
            <h1 className="text-base font-semibold">San Román</h1>
            <p className="text-xs text-neutral-500">Panel operativo</p>
          </div>
        </div>
        <div className="space-y-3">
          <Field label="Correo o cedula">
            <input value={email} onChange={(event) => setEmail(event.target.value)} className="input" autoComplete="username" />
          </Field>
          <Field label="Clave">
            <div className="relative">
              <input value={password} onChange={(event) => setPassword(event.target.value)} className="input pr-11" type={showPassword ? 'text' : 'password'} autoComplete="current-password" />
              <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-neutral-500 hover:bg-neutral-100">
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </Field>
          {error && <p className="text-[13px] text-red-600">{error}</p>}
          <button disabled={loading} className="btn-primary w-full">
            <LockIcon />
            {loading ? 'Entrando' : 'Entrar'}
          </button>
        </div>
      </form>
    </div>
  )
}

