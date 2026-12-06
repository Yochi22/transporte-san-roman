import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import postcss from 'postcss'

// Muchos choferes usan telefonos viejos (Android cuyo Chrome ya no se
// actualiza, iPhone con iOS 12). Por defecto Vite genera codigo solo para
// navegadores muy recientes y en esos telefonos la app quedaba en blanco.
// Estos objetivos bajan la sintaxis y agregan colores de respaldo; las APIs
// faltantes se cubren en public/arranque.js.
const NAVEGADORES = ['chrome70', 'edge79', 'firefox78', 'safari12']

// Tailwind 4 agrupa sus estilos en @layer, que Chrome < 99 y Safari < 15.4
// ignoran por completo (la app se veria sin estilos). Se genera una copia
// sin capas que public/arranque.js carga solo en esos navegadores.
const estilosCompatibles = () => ({
  name: 'estilos-sin-capas',
  apply: 'build',
  generateBundle(_, bundle) {
    const principal = Object.values(bundle).find((archivo) => archivo.type === 'asset' && /^assets\/index-.*\.css$/.test(archivo.fileName))
    if (!principal) return
    const raiz = postcss.parse(String(principal.source))
    const salida = postcss.root()
    const extraer = (nodo) => {
      nodo.each((hijo) => {
        if (hijo.type === 'atrule' && hijo.name === 'layer') {
          if (hijo.nodes) extraer(hijo)
          return
        }
        if (nodo.type === 'atrule' && nodo.name === 'layer') salida.append(hijo.clone())
      })
    }
    extraer(raiz)
    this.emitFile({ type: 'asset', fileName: 'estilos-compat.css', source: salida.toString() })
  },
})

export default defineConfig({
  plugins: [react(), estilosCompatibles()],
  build: {
    target: ['es2018', ...NAVEGADORES],
    cssTarget: NAVEGADORES,
  },
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
      '/socket.io': {
        target: 'http://localhost:3000',
        ws: true,
      },
    },
  },
})
