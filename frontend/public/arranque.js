/*
 * Arranque de la aplicacion. Se carga antes que todo lo demas y esta escrito
 * en JavaScript antiguo a proposito, para que corra incluso en telefonos
 * viejos. Hace tres cosas:
 *  1. Agrega funciones que les faltan a navegadores viejos (iOS 12, Chrome < 90).
 *  2. Si el navegador no entiende las capas CSS (@layer), carga una copia de
 *     los estilos sin capas para que la app no se vea sin formato.
 *  3. Si la app no logra abrir, muestra un aviso con que hacer en lugar de
 *     dejar la pantalla en blanco.
 */
(function () {
  'use strict'

  // --- 1. Funciones faltantes en navegadores viejos -------------------------
  if (typeof window.globalThis === 'undefined') window.globalThis = window
  if (typeof window.queueMicrotask !== 'function') {
    window.queueMicrotask = function (fn) { Promise.resolve().then(fn) }
  }
  if (typeof Promise.allSettled !== 'function') {
    Promise.allSettled = function (lista) {
      return Promise.all(Array.prototype.map.call(lista, function (item) {
        return Promise.resolve(item).then(
          function (value) { return { status: 'fulfilled', value: value } },
          function (reason) { return { status: 'rejected', reason: reason } }
        )
      }))
    }
  }
  if (typeof Object.hasOwn !== 'function') {
    Object.hasOwn = function (objeto, clave) { return Object.prototype.hasOwnProperty.call(objeto, clave) }
  }
  if (typeof Array.prototype.at !== 'function') {
    Object.defineProperty(Array.prototype, 'at', {
      value: function (indice) {
        var n = Math.trunc(indice) || 0
        if (n < 0) n += this.length
        return n < 0 || n >= this.length ? undefined : this[n]
      },
      writable: true,
      configurable: true
    })
  }
  if (typeof String.prototype.replaceAll !== 'function') {
    Object.defineProperty(String.prototype, 'replaceAll', {
      value: function (buscar, reemplazo) {
        if (buscar instanceof RegExp) return this.replace(buscar, reemplazo)
        return this.split(String(buscar)).join(reemplazo)
      },
      writable: true,
      configurable: true
    })
  }

  // --- 2. Estilos para navegadores sin @layer -------------------------------
  try {
    var prueba = document.createElement('style')
    prueba.textContent = '@layer prueba { #tsr-prueba-capas { width: 7px; } }'
    document.head.appendChild(prueba)
    var elemento = document.createElement('div')
    elemento.id = 'tsr-prueba-capas'
    elemento.style.position = 'absolute'
    document.documentElement.appendChild(elemento)
    var soportaCapas = elemento.offsetWidth === 7
    elemento.parentNode.removeChild(elemento)
    prueba.parentNode.removeChild(prueba)
    if (!soportaCapas) {
      var enlace = document.createElement('link')
      enlace.rel = 'stylesheet'
      enlace.href = '/estilos-compat.css'
      // Antes de la hoja principal: sus reglas propias siguen teniendo prioridad.
      var primera = document.querySelector('link[rel="stylesheet"]')
      if (primera) primera.parentNode.insertBefore(enlace, primera)
      else document.head.appendChild(enlace)
    }
  } catch (errorDeteccion) { // eslint-disable-line no-unused-vars
    // si la deteccion falla, se sigue con los estilos normales
  }

  // --- 3. Aviso si la app no abre --------------------------------------------
  var errores = []
  var avisoMostrado = false

  function appAbierta() {
    var raiz = document.getElementById('root')
    return !!raiz && raiz.children.length > 0 && !raiz.querySelector('[data-arranque]')
  }

  function borrarCacheYRecargar() {
    var tareas = []
    if ('serviceWorker' in navigator && navigator.serviceWorker.getRegistrations) {
      tareas.push(navigator.serviceWorker.getRegistrations().then(function (registros) {
        return Promise.all(registros.map(function (registro) { return registro.unregister() }))
      }))
    }
    if (window.caches && caches.keys) {
      tareas.push(caches.keys().then(function (claves) {
        return Promise.all(claves.map(function (clave) { return caches.delete(clave) }))
      }))
    }
    // Los reportes guardados sin senal viven en localStorage y no se borran aqui.
    Promise.all(tareas).then(recargar, recargar)
  }

  function recargar() { window.location.reload() }

  function boton(texto, primario, accion) {
    var b = document.createElement('button')
    b.type = 'button'
    b.textContent = texto
    b.style.cssText = 'display:block;width:100%;margin-top:10px;padding:12px;border-radius:7px;font-size:15px;font-weight:600;' +
      (primario ? 'background:#0a0a0a;color:#fff;border:0;' : 'background:#fff;color:#111;border:1px solid #d6d3d1;')
    b.onclick = accion
    return b
  }

  function mostrarAviso(motivo) {
    if (avisoMostrado || appAbierta()) return
    avisoMostrado = true
    var caja = document.createElement('div')
    caja.setAttribute('data-arranque-aviso', '')
    caja.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:99999;overflow:auto;background:#f7f7f5;color:#111;' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:32px 20px;'
    var contenido = document.createElement('div')
    contenido.style.cssText = 'max-width:380px;margin:0 auto;'
    var titulo = document.createElement('p')
    titulo.textContent = 'La aplicacion no pudo abrir'
    titulo.style.cssText = 'font-size:18px;font-weight:700;margin:0 0 10px;'
    var texto = document.createElement('p')
    texto.textContent = motivo
    texto.style.cssText = 'font-size:15px;line-height:1.45;margin:0 0 8px;color:#44403c;'
    var detalle = document.createElement('p')
    detalle.textContent = 'Si sigue sin abrir, envia una captura de esta pantalla a la oficina. ' +
      'Navegador: ' + navigator.userAgent + (errores.length ? ' | Error: ' + errores[0] : '')
    detalle.style.cssText = 'font-size:11px;line-height:1.4;margin:16px 0 0;color:#78716c;word-break:break-word;'
    contenido.appendChild(titulo)
    contenido.appendChild(texto)
    contenido.appendChild(boton('Reintentar', true, recargar))
    contenido.appendChild(boton('Borrar datos guardados y reintentar', false, borrarCacheYRecargar))
    contenido.appendChild(detalle)
    caja.appendChild(contenido)
    document.body.appendChild(caja)
  }

  var MOTIVO_NAVEGADOR = 'Este navegador es muy antiguo para la aplicacion. Actualiza Google Chrome (Android) o el sistema del telefono (iPhone) e intenta de nuevo. Tambien puedes probar con otro navegador actualizado.'
  var MOTIVO_RED = 'No se pudo descargar la aplicacion. Revisa tu senal o conexion a internet e intenta de nuevo.'
  var MOTIVO_LENTO = 'La aplicacion esta tardando demasiado en abrir. Puede ser la senal; espera un poco mas o intenta de nuevo.'

  window.addEventListener('error', function (evento) {
    var objetivo = evento.target
    // Un archivo de la app que no se pudo descargar (sin senal o version vieja).
    if (objetivo && objetivo !== window && (objetivo.tagName === 'SCRIPT' || objetivo.tagName === 'LINK')) {
      errores.push('No cargo ' + (objetivo.src || objetivo.href || objetivo.tagName))
      if (objetivo.tagName === 'SCRIPT') setTimeout(function () { mostrarAviso(MOTIVO_RED) }, 1500)
      return
    }
    errores.push(String(evento.message || evento.error || 'error'))
    if (/SyntaxError|Unexpected token|is not a function|is not defined/i.test(String(evento.message))) {
      setTimeout(function () { mostrarAviso(MOTIVO_NAVEGADOR) }, 1500)
    }
  }, true)

  window.addEventListener('unhandledrejection', function (evento) {
    errores.push(String((evento.reason && evento.reason.message) || evento.reason || 'promesa rechazada'))
  })

  var soportaModulos = 'noModule' in document.createElement('script')
  if (!soportaModulos) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { mostrarAviso(MOTIVO_NAVEGADOR) })
    } else {
      mostrarAviso(MOTIVO_NAVEGADOR)
    }
    return
  }

  setTimeout(function () {
    if (!appAbierta()) mostrarAviso(navigator.onLine === false ? MOTIVO_RED : MOTIVO_LENTO)
  }, 25000)
})()
