const prisma = require('../../config/database')

const TIPOS_EVENTO = new Set(['RECARGA_TRANSPORTE', 'RECARGA_ESTACION', 'TRANSFERENCIA_SALIDA', 'TRANSFERENCIA_ENTRADA'])
const TIPOS_TRANSFERIBLES = new Set(['TRANSFERENCIA_SALIDA', 'TRANSFERENCIA_ENTRADA'])
const MONEDAS = new Set(['VES', 'USD'])

const tanqueConPuntosSelect = {
  id: true,
  numero: true,
  capacidadLitros: true,
  requiereVarilla: true,
  puntosCalibracion: { orderBy: { alturaCm: 'asc' }, select: { alturaCm: true, litros: true } }
}

const controlIncludeBasico = {
  camion: { select: { id: true, placa: true, tipoVehiculo: true, marcaModelo: true } },
  chofer: { select: { id: true, nombre: true } },
  viaje: { select: { id: true, codigo: true } },
  eventos: { orderBy: { createdAt: 'desc' } }
}

// --- Configuracion por unidad -------------------------------------------------

const obtenerConfiguracion = async (camionId) => {
  await prisma.camion.findUniqueOrThrow({ where: { id: camionId } })
  return prisma.configuracionCombustibleCamion.findUnique({
    where: { camionId },
    select: {
      id: true,
      camionId: true,
      umbralOptimoKmLitro: true,
      umbralDeficienteKmLitro: true,
      tanques: { orderBy: { numero: 'asc' }, select: tanqueConPuntosSelect }
    }
  })
}

const validarTanques = (tanques) => {
  if (!Array.isArray(tanques) || tanques.length < 1 || tanques.length > 2) {
    throw { status: 400, message: 'Debes configurar 1 o 2 tanques' }
  }
  const numeros = new Set()
  return tanques.map((tanque) => {
    const numero = Number(tanque.numero)
    if (![1, 2].includes(numero) || numeros.has(numero)) {
      throw { status: 400, message: 'Numero de tanque invalido o repetido' }
    }
    numeros.add(numero)

    const capacidadLitros = Number(tanque.capacidadLitros)
    if (!Number.isFinite(capacidadLitros) || capacidadLitros <= 0) {
      throw { status: 400, message: 'Capacidad de tanque invalida' }
    }

    // Unidades que no se miden con varilla: siempre se cargan full y el
    // consumo de la ruta es directamente lo que se equipa en estacion. No
    // necesitan tabla de calibracion.
    const requiereVarilla = tanque.requiereVarilla !== false
    if (!requiereVarilla) {
      return { numero, capacidadLitros, requiereVarilla: false, puntosCalibracion: [] }
    }

    const puntos = Array.isArray(tanque.puntosCalibracion) ? tanque.puntosCalibracion : []
    if (puntos.length < 2) {
      throw { status: 400, message: `El tanque ${numero} necesita al menos 2 puntos de calibracion` }
    }
    const alturasVistas = new Set()
    const puntosNormalizados = puntos.map((punto) => {
      const alturaCm = Number(punto.alturaCm)
      const litros = Number(punto.litros)
      if (!Number.isFinite(alturaCm) || alturaCm < 0 || !Number.isFinite(litros) || litros < 0) {
        throw { status: 400, message: `Punto de calibracion invalido en tanque ${numero}` }
      }
      if (alturasVistas.has(alturaCm)) {
        throw { status: 400, message: `Altura de calibracion repetida en tanque ${numero}` }
      }
      alturasVistas.add(alturaCm)
      return { alturaCm, litros }
    }).sort((a, b) => a.alturaCm - b.alturaCm)

    return { numero, capacidadLitros, requiereVarilla: true, puntosCalibracion: puntosNormalizados }
  })
}

const validarUmbrales = (umbralOptimoKmLitro, umbralDeficienteKmLitro) => {
  const optimo = Number(umbralOptimoKmLitro)
  const deficiente = Number(umbralDeficienteKmLitro)
  if (!Number.isFinite(optimo) || optimo <= 0 || !Number.isFinite(deficiente) || deficiente <= 0) {
    throw { status: 400, message: 'Umbrales de rendimiento invalidos' }
  }
  if (deficiente >= optimo) {
    throw { status: 400, message: 'El umbral deficiente debe ser menor al optimo' }
  }
  return { optimo, deficiente }
}

const guardarConfiguracion = async (camionId, datos) => {
  await prisma.camion.findUniqueOrThrow({ where: { id: camionId } })
  const tanques = validarTanques(datos.tanques)
  const { optimo, deficiente } = validarUmbrales(datos.umbralOptimoKmLitro, datos.umbralDeficienteKmLitro)

  return prisma.$transaction(async (tx) => {
    const configuracion = await tx.configuracionCombustibleCamion.upsert({
      where: { camionId },
      create: { camionId, umbralOptimoKmLitro: optimo, umbralDeficienteKmLitro: deficiente },
      update: { umbralOptimoKmLitro: optimo, umbralDeficienteKmLitro: deficiente }
    })

    // Reemplaza el set completo de tanques/puntos: mas simple y confiable que
    // intentar diffear filas sueltas, y la configuracion se edita con poca
    // frecuencia (no es un historial, es "la ficha vigente" de la unidad).
    await tx.tanqueCombustible.deleteMany({ where: { configuracionId: configuracion.id } })
    for (const tanque of tanques) {
      await tx.tanqueCombustible.create({
        data: {
          configuracionId: configuracion.id,
          numero: tanque.numero,
          capacidadLitros: tanque.capacidadLitros,
          requiereVarilla: tanque.requiereVarilla,
          puntosCalibracion: { create: tanque.puntosCalibracion }
        }
      })
    }

    return tx.configuracionCombustibleCamion.findUniqueOrThrow({
      where: { id: configuracion.id },
      select: {
        id: true,
        camionId: true,
        umbralOptimoKmLitro: true,
        umbralDeficienteKmLitro: true,
        tanques: { orderBy: { numero: 'asc' }, select: tanqueConPuntosSelect }
      }
    })
  })
}

// --- Conversion cm -> litros ---------------------------------------------------

// Metodo real de la oficina: se busca el punto de la tabla mas cercano
// "hacia arriba" (el primer cm de la tabla que sea >= a la lectura, nunca
// uno menor) y se hace una regla de 3 directa contra ese punto:
// litros = lectura_cm * punto.litros / punto.alturaCm. No se interpola
// entre dos puntos. Ejemplo real: con 18 cm y la tabla trae 16,50->80 y
// 20,50->100, se usa 20,50 (18 <= 20,50) => 18*100/20,50 = 87,8 L.
const interpolarLitros = (tanque, alturaCm) => {
  const puntos = tanque.puntosCalibracion
  const altura = Number(alturaCm)
  if (!Number.isFinite(altura) || altura < 0) {
    throw { status: 400, message: `Lectura de varilla invalida en tanque ${tanque.numero}` }
  }
  if (altura === 0) return { litros: 0, fueraDeRango: false }

  const puntoSuperior = puntos.find((punto) => punto.alturaCm >= altura)
  if (puntoSuperior) {
    return { litros: (altura / puntoSuperior.alturaCm) * puntoSuperior.litros, fueraDeRango: false }
  }

  // La lectura supera el punto mas alto calibrado (no deberia pasar en un
  // tanque real): se extiende la misma regla de 3 con el ultimo punto.
  const ultimo = puntos[puntos.length - 1]
  return { litros: (altura / ultimo.alturaCm) * ultimo.litros, fueraDeRango: true }
}

// Recorre los tanques CONFIGURADOS (no las lecturas recibidas): asi un
// tanque sin varilla queda cubierto aunque el cliente no mande nada para
// el, y un tanque con varilla faltante da error claro en vez de perderse
// en silencio.
const calcularLecturas = (tanques, lecturas = []) => {
  const lecturasPorNumero = new Map((lecturas || []).map((lectura) => [Number(lectura.numero), lectura]))
  let litrosTotal = 0
  const detalle = tanques.map((tanque) => {
    if (tanque.requiereVarilla === false) {
      litrosTotal += tanque.capacidadLitros
      return { numero: tanque.numero, alturaCm: null, litros: tanque.capacidadLitros, fueraDeRango: false, modo: 'FULL' }
    }
    const lectura = lecturasPorNumero.get(tanque.numero)
    if (!lectura) throw { status: 400, message: `Falta la lectura de varilla del tanque ${tanque.numero}` }
    const { litros, fueraDeRango } = interpolarLitros(tanque, lectura.alturaCm)
    litrosTotal += litros
    return { numero: tanque.numero, alturaCm: Number(lectura.alturaCm), litros, fueraDeRango }
  })
  return { detalle, litrosTotal }
}

// --- Controles ------------------------------------------------------------------

const requerirConfiguracionConTanques = async (camionId) => {
  const configuracion = await prisma.configuracionCombustibleCamion.findUnique({
    where: { camionId },
    select: {
      umbralOptimoKmLitro: true,
      umbralDeficienteKmLitro: true,
      tanques: { orderBy: { numero: 'asc' }, select: tanqueConPuntosSelect }
    }
  })
  if (!configuracion || configuracion.tanques.length === 0) {
    throw { status: 409, message: 'Esta unidad no tiene configurado el combustible (tanques/calibracion). Pide a un administrador que la configure primero.' }
  }
  return configuracion
}

// Compara el nivel con el que cerro el control anterior de la misma unidad.
// Bidireccional: una diferencia negativa (falta) sugiere fuga o combustible
// no registrado; una positiva (excedente) sugiere una recarga real que nadie
// cargo en la app, o una lectura de varilla equivocada. A diferencia del
// aviso original, esto queda GUARDADO en el control (diferenciaNivelApertura/
// notaNivelApertura) para poder auditar la unidad despues, no solo mostrarse
// una vez en pantalla.
const calcularAdvertenciaNivel = async (camionId, tanques, litrosNuevoInicio) => {
  const ultimoCerrado = await prisma.controlCombustible.findFirst({
    where: { camionId, estado: 'CERRADO', litrosFinalesTotal: { not: null } },
    orderBy: { cerradoAt: 'desc' },
    select: { litrosFinalesTotal: true, cerradoAt: true }
  })
  if (!ultimoCerrado) return null

  const capacidadTotal = tanques.reduce((total, tanque) => total + tanque.capacidadLitros, 0)
  const tolerancia = Math.max(5, capacidadTotal * 0.03)
  const diferencia = litrosNuevoInicio - ultimoCerrado.litrosFinalesTotal
  if (Math.abs(diferencia) <= tolerancia) return null

  const tipo = diferencia < 0 ? 'faltante' : 'excedente'
  return {
    litrosUltimoCierre: ultimoCerrado.litrosFinalesTotal,
    litrosAhora: litrosNuevoInicio,
    diferencia,
    mensaje: `El ultimo cierre de esta unidad termino con ${ultimoCerrado.litrosFinalesTotal.toFixed(1)} L y ahora abre con ${litrosNuevoInicio.toFixed(1)} L: ${tipo} de ${Math.abs(diferencia).toFixed(1)} L sin un evento que lo explique. Verifica la lectura o si falta/sobra combustible.`
  }
}

const abrirControl = async ({ viajeId = null, camionId, choferId = null, odometroInicial, lecturas, creadoPorId = null }) => {
  const camion = await prisma.camion.findUniqueOrThrow({ where: { id: camionId } })
  const configuracion = await requerirConfiguracionConTanques(camionId)

  const abierto = await prisma.controlCombustible.findFirst({ where: { camionId, estado: 'ABIERTO' } })
  if (abierto) throw { status: 409, message: `La unidad ${camion.placa} ya tiene un control de combustible abierto` }

  const odometro = Number(odometroInicial)
  if (!Number.isFinite(odometro) || odometro < 0) {
    throw { status: 400, message: 'Odometro inicial invalido' }
  }

  const { detalle, litrosTotal } = calcularLecturas(configuracion.tanques, lecturas)
  const advertenciaNivel = await calcularAdvertenciaNivel(camionId, configuracion.tanques, litrosTotal)

  const control = await prisma.controlCombustible.create({
    data: {
      viajeId,
      camionId,
      choferId,
      odometroInicial: odometro,
      lecturasInicialesTanques: detalle,
      litrosInicialesTotal: litrosTotal,
      diferenciaNivelApertura: advertenciaNivel?.diferencia ?? null,
      notaNivelApertura: advertenciaNivel?.mensaje ?? null,
      creadoPorId
    },
    include: controlIncludeBasico
  })

  return { ...control, advertenciaNivel }
}

const normalizarCosto = (costo, moneda) => {
  if (costo === undefined || costo === null || costo === '') return { costo: null, moneda: null }
  const monto = Number(costo)
  if (!Number.isFinite(monto) || monto < 0) throw { status: 400, message: 'Costo invalido' }
  const monedaNormalizada = String(moneda || 'VES').trim().toUpperCase()
  if (!MONEDAS.has(monedaNormalizada)) throw { status: 400, message: 'Moneda invalida' }
  return { costo: monto, moneda: monedaNormalizada }
}

const registrarEvento = async (controlId, datos, registradoPorId = null) => {
  const tipo = datos.tipo
  if (!TIPOS_EVENTO.has(tipo)) throw { status: 400, message: 'Tipo de evento invalido' }

  const litros = Number(datos.litros)
  if (!Number.isFinite(litros) || litros <= 0) throw { status: 400, message: 'Litros invalidos' }

  const { costo, moneda } = normalizarCosto(datos.costo, datos.moneda)
  const ubicacion = datos.ubicacion?.trim() || null
  const observacion = datos.observacion?.trim() || null

  const control = await prisma.controlCombustible.findUniqueOrThrow({ where: { id: controlId } })
  if (control.estado !== 'ABIERTO') throw { status: 409, message: 'Este control de combustible ya esta cerrado' }

  if (tipo !== 'TRANSFERENCIA_SALIDA') {
    return prisma.eventoCombustible.create({
      data: { controlCombustibleId: controlId, tipo, litros, costo, moneda, ubicacion, observacion, registradoPorId },
      include: { controlCombustible: { select: { camionId: true } } }
    })
  }

  // Transferencia hacia otra unidad: exige que el destino tenga su propio
  // control abierto y crea el evento espejo (ENTRADA) alla, para que el
  // historico de ambas unidades quede completo.
  const camionDestinoId = datos.camionDestinoId
  if (!camionDestinoId) throw { status: 400, message: 'Indica la unidad destino de la transferencia' }
  if (camionDestinoId === control.camionId) throw { status: 400, message: 'La unidad destino no puede ser la misma que origina la transferencia' }

  const controlDestino = await prisma.controlCombustible.findFirst({ where: { camionId: camionDestinoId, estado: 'ABIERTO' } })
  if (!controlDestino) throw { status: 409, message: 'La unidad destino no tiene un control de combustible abierto' }

  return prisma.$transaction(async (tx) => {
    const salida = await tx.eventoCombustible.create({
      data: { controlCombustibleId: controlId, tipo: 'TRANSFERENCIA_SALIDA', litros, costo, moneda, ubicacion, observacion, registradoPorId }
    })
    const entrada = await tx.eventoCombustible.create({
      data: {
        controlCombustibleId: controlDestino.id,
        tipo: 'TRANSFERENCIA_ENTRADA',
        litros,
        ubicacion,
        observacion: observacion || `Transferencia recibida desde otra unidad`,
        registradoPorId,
        eventoVinculadoId: salida.id
      }
    })
    const salidaEnlazada = await tx.eventoCombustible.update({
      where: { id: salida.id },
      data: { eventoVinculadoId: entrada.id },
      include: { controlCombustible: { select: { camionId: true } } }
    })
    return salidaEnlazada
  })
}

const eliminarEvento = async (controlId, eventoId) => {
  const evento = await prisma.eventoCombustible.findUniqueOrThrow({ where: { id: eventoId } })
  if (evento.controlCombustibleId !== controlId) throw { status: 404, message: 'El evento no pertenece a este control' }
  const controlActual = await prisma.controlCombustible.findUniqueOrThrow({ where: { id: controlId } })
  if (controlActual.revisadoAt) throw errorRevisado(controlActual)

  await prisma.$transaction(async (tx) => {
    if (evento.eventoVinculadoId) await tx.eventoCombustible.delete({ where: { id: evento.eventoVinculadoId } }).catch(() => {})
    await tx.eventoCombustible.delete({ where: { id: eventoId } })
  })

  const control = await prisma.controlCombustible.findUnique({ where: { id: controlId } })
  if (control && control.estado === 'CERRADO') await recalcularCierre(controlId)
}

const sumarEventos = (eventos) => eventos.reduce((totales, evento) => {
  if (evento.tipo === 'RECARGA_TRANSPORTE' || evento.tipo === 'RECARGA_ESTACION') totales.recargas += evento.litros
  if (evento.tipo === 'TRANSFERENCIA_ENTRADA') totales.transferenciasEntrada += evento.litros
  if (evento.tipo === 'TRANSFERENCIA_SALIDA') totales.transferenciasSalida += evento.litros
  return totales
}, { recargas: 0, transferenciasEntrada: 0, transferenciasSalida: 0 })

// Un rendimiento varias veces mejor que el optimo casi nunca es un logro
// real: normalmente significa que faltan recargas por registrar durante el
// tramo (el consumo real quedo incompleto). Igual que un consumo neto <= 0
// (matematicamente imposible: mas combustible del que entro), se marca para
// revisar en vez de mostrarse como el mejor desempeno de la flota.
const MULTIPLO_RENDIMIENTO_SOSPECHOSO = 3

const clasificarRendimiento = (rendimiento, consumoNetoLitros, configuracion) => {
  if (consumoNetoLitros <= 0) return 'REVISAR'
  if (rendimiento === null) return null
  if (rendimiento >= configuracion.umbralOptimoKmLitro * MULTIPLO_RENDIMIENTO_SOSPECHOSO) return 'REVISAR'
  if (rendimiento >= configuracion.umbralOptimoKmLitro) return 'OPTIMO'
  if (rendimiento >= configuracion.umbralDeficienteKmLitro) return 'DEFICIENTE'
  return 'CRITICO'
}

const calcularCierre = (control, tanques, configuracion, lecturas, odometroFinalInput) => {
  const odometroFinal = Number(odometroFinalInput)
  if (!Number.isFinite(odometroFinal)) throw { status: 400, message: 'Odometro final invalido' }
  if (odometroFinal <= control.odometroInicial) {
    throw { status: 400, message: 'El odometro final debe ser mayor al inicial' }
  }

  const { detalle, litrosTotal } = calcularLecturas(tanques, lecturas)
  const kmRecorridos = odometroFinal - control.odometroInicial
  const totales = sumarEventos(control.eventos)
  const consumoNetoLitros = control.litrosInicialesTotal + totales.recargas + totales.transferenciasEntrada - totales.transferenciasSalida - litrosTotal
  const rendimientoKmLitro = consumoNetoLitros > 0 ? kmRecorridos / consumoNetoLitros : null
  const clasificacion = clasificarRendimiento(rendimientoKmLitro, consumoNetoLitros, configuracion)

  return { odometroFinal, lecturasFinalesTanques: detalle, litrosFinalesTotal: litrosTotal, kmRecorridos, consumoNetoLitros, rendimientoKmLitro, clasificacion }
}

const cerrarControl = async (controlId, { odometroFinal, lecturas }, cerradoPorId = null) => {
  const control = await prisma.controlCombustible.findUniqueOrThrow({
    where: { id: controlId },
    include: { eventos: true }
  })
  if (control.estado !== 'ABIERTO') throw { status: 409, message: 'Este control de combustible ya esta cerrado' }

  const configuracion = await requerirConfiguracionConTanques(control.camionId)
  const calculo = calcularCierre(control, configuracion.tanques, configuracion, lecturas, odometroFinal)

  return prisma.controlCombustible.update({
    where: { id: controlId },
    data: { ...calculo, estado: 'CERRADO', cerradoPorId, cerradoAt: new Date() },
    include: controlIncludeBasico
  })
}

// Recalcula un control ya cerrado (ej. tras editar lecturas o borrar un evento con error).
const recalcularCierre = async (controlId) => {
  const control = await prisma.controlCombustible.findUniqueOrThrow({ where: { id: controlId }, include: { eventos: true } })
  if (control.estado !== 'CERRADO' || !control.lecturasFinalesTanques) return control
  const config = await prisma.configuracionCombustibleCamion.findUniqueOrThrow({ where: { camionId: control.camionId } })

  const kmRecorridos = control.odometroFinal - control.odometroInicial
  const totales = sumarEventos(control.eventos)
  const consumoNetoLitros = control.litrosInicialesTotal + totales.recargas + totales.transferenciasEntrada - totales.transferenciasSalida - control.litrosFinalesTotal
  const rendimientoKmLitro = consumoNetoLitros > 0 ? kmRecorridos / consumoNetoLitros : null
  const clasificacion = clasificarRendimiento(rendimientoKmLitro, consumoNetoLitros, config)

  return prisma.controlCombustible.update({
    where: { id: controlId },
    data: { kmRecorridos, consumoNetoLitros, rendimientoKmLitro, clasificacion },
    include: controlIncludeBasico
  })
}

// Huellas (correcciones y revision) solo para el panel: la app del chofer usa
// controlIncludeBasico y no recibe nombres del personal.
const controlIncludePanel = {
  ...controlIncludeBasico,
  huellas: { orderBy: { createdAt: 'desc' }, take: 50 }
}

const fmtNumero = (valor, decimales = 1) => (valor === null || valor === undefined || !Number.isFinite(Number(valor)) ? '-' : Number(valor).toFixed(decimales))
const describirLectura = (lectura) => {
  if (!lectura) return '-'
  if (lectura.modo === 'FULL') return `${fmtNumero(lectura.litros)} L (lleno)`
  if (lectura.modo === 'MANUAL') return `${fmtNumero(lectura.litros)} L (litros escritos)`
  return `${fmtNumero(lectura.litros)} L (${fmtNumero(lectura.alturaCm)} cm)`
}

// Lecturas corregidas desde el panel. Por tanque se acepta `litros` (se
// guarda tal cual) o `alturaCm` (se convierte con la tabla de calibracion).
// Un tanque que no viene en la correccion conserva su lectura anterior: asi
// se puede corregir solo un tanque, o solo el odometro.
const calcularLecturasCorregidas = (tanques, lecturas = [], previas = []) => {
  const nuevas = new Map((lecturas || []).map((lectura) => [Number(lectura.numero), lectura]))
  const anteriores = new Map((previas || []).map((lectura) => [Number(lectura.numero), lectura]))
  let litrosTotal = 0
  const detalle = tanques.map((tanque) => {
    const lectura = nuevas.get(tanque.numero)
    const tieneLitros = lectura && lectura.litros !== undefined && lectura.litros !== null && lectura.litros !== ''
    const tieneCm = lectura && lectura.alturaCm !== undefined && lectura.alturaCm !== null && lectura.alturaCm !== ''
    let resultado
    if (tieneLitros) {
      const litros = Number(lectura.litros)
      if (!Number.isFinite(litros) || litros < 0 || litros > tanque.capacidadLitros) {
        throw { status: 400, message: `Litros invalidos en el tanque ${tanque.numero}: deben estar entre 0 y ${tanque.capacidadLitros}` }
      }
      resultado = { numero: tanque.numero, alturaCm: null, litros, fueraDeRango: false, modo: 'MANUAL' }
    } else if (tieneCm) {
      if (tanque.requiereVarilla === false) throw { status: 400, message: `El tanque ${tanque.numero} no usa varilla: corrige sus litros` }
      const { litros, fueraDeRango } = interpolarLitros(tanque, lectura.alturaCm)
      resultado = { numero: tanque.numero, alturaCm: Number(lectura.alturaCm), litros, fueraDeRango }
    } else if (anteriores.has(tanque.numero)) {
      resultado = anteriores.get(tanque.numero)
    } else if (tanque.requiereVarilla === false) {
      resultado = { numero: tanque.numero, alturaCm: null, litros: tanque.capacidadLitros, fueraDeRango: false, modo: 'FULL' }
    } else {
      throw { status: 400, message: `Falta la lectura del tanque ${tanque.numero}` }
    }
    litrosTotal += Number(resultado.litros) || 0
    return resultado
  })
  return { detalle, litrosTotal }
}

const cambiosDeLecturas = (etiqueta, antes = [], despues = []) => {
  const previas = new Map((antes || []).map((lectura) => [Number(lectura.numero), lectura]))
  return despues
    .filter((lectura) => {
      const previa = previas.get(Number(lectura.numero))
      return !previa || previa.litros !== lectura.litros || previa.alturaCm !== lectura.alturaCm || previa.modo !== lectura.modo
    })
    .map((lectura) => ({ campo: `${etiqueta} tanque ${lectura.numero}`, antes: describirLectura(previas.get(Number(lectura.numero))), despues: describirLectura(lectura) }))
}

const usuarioHuella = (usuario) => ({ usuarioId: usuario?.id || null, usuarioNombre: String(usuario?.nombre || usuario?.email || 'Usuario').slice(0, 120) })

const errorRevisado = (control) => ({
  status: 409,
  message: `Este control ya fue revisado por ${control.revisadoPorNombre || 'otro usuario'}: no admite correcciones. Solo un administrador puede quitar la revision.`
})

// Correccion desde el panel (ADMIN, OPERACIONES y COMBUSTIBLE_TALLER; el
// chofer no tiene esta ruta). Cada campo es opcional: odometros, lecturas
// iniciales y lecturas finales (por tanque en litros o cm de varilla). Queda
// una huella con quien corrigio, cuando y que valor habia antes. Un control
// revisado (check) no admite correcciones.
const editarControl = async (controlId, datos, usuario) => {
  const control = await prisma.controlCombustible.findUniqueOrThrow({ where: { id: controlId } })
  if (control.revisadoAt) throw errorRevisado(control)
  const cerrado = control.estado === 'CERRADO'
  if (!cerrado && (datos.odometroFinal !== undefined || datos.lecturasFinales !== undefined)) {
    throw { status: 409, message: 'El control sigue abierto: la lectura final se registra al cerrarlo' }
  }
  const configuracion = await requerirConfiguracionConTanques(control.camionId)

  const data = {}
  const cambios = []
  const leerOdometro = (valor, nombre) => {
    const numero = Number(valor)
    if (valor === '' || valor === null || !Number.isFinite(numero) || numero < 0) throw { status: 400, message: `${nombre} invalido` }
    return numero
  }
  if (datos.odometroInicial !== undefined) {
    const valor = leerOdometro(datos.odometroInicial, 'Odometro inicial')
    if (valor !== control.odometroInicial) {
      data.odometroInicial = valor
      cambios.push({ campo: 'Odometro inicial', antes: `${fmtNumero(control.odometroInicial, 0)} km`, despues: `${fmtNumero(valor, 0)} km` })
    }
  }
  if (datos.odometroFinal !== undefined) {
    const valor = leerOdometro(datos.odometroFinal, 'Odometro final')
    if (valor !== control.odometroFinal) {
      data.odometroFinal = valor
      cambios.push({ campo: 'Odometro final', antes: `${fmtNumero(control.odometroFinal, 0)} km`, despues: `${fmtNumero(valor, 0)} km` })
    }
  }
  if (datos.lecturasIniciales !== undefined) {
    const { detalle, litrosTotal } = calcularLecturasCorregidas(configuracion.tanques, datos.lecturasIniciales, control.lecturasInicialesTanques)
    const cambiosTanques = cambiosDeLecturas('Inicial', control.lecturasInicialesTanques, detalle)
    if (cambiosTanques.length > 0) {
      data.lecturasInicialesTanques = detalle
      data.litrosInicialesTotal = litrosTotal
      cambios.push(...cambiosTanques)
    }
  }
  if (datos.lecturasFinales !== undefined) {
    const { detalle, litrosTotal } = calcularLecturasCorregidas(configuracion.tanques, datos.lecturasFinales, control.lecturasFinalesTanques)
    const cambiosTanques = cambiosDeLecturas('Final', control.lecturasFinalesTanques, detalle)
    if (cambiosTanques.length > 0) {
      data.lecturasFinalesTanques = detalle
      data.litrosFinalesTotal = litrosTotal
      cambios.push(...cambiosTanques)
    }
  }

  if (cambios.length === 0) throw { status: 400, message: 'No hay cambios para guardar' }
  const inicial = data.odometroInicial ?? control.odometroInicial
  const final = data.odometroFinal ?? control.odometroFinal
  if (final !== null && final !== undefined && final <= inicial) {
    throw { status: 400, message: 'El odometro final debe ser mayor que el inicial' }
  }

  // updateMany con revisadoAt null: si otro usuario marco el check mientras
  // tanto, la correccion no se aplica.
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.controlCombustible.updateMany({ where: { id: controlId, revisadoAt: null }, data })
    if (count === 0) throw errorRevisado(await tx.controlCombustible.findUnique({ where: { id: controlId } }) || control)
    await tx.huellaControlCombustible.create({ data: { controlCombustibleId: controlId, accion: 'CORRECCION', ...usuarioHuella(usuario), cambios } })
  })
  await recalcularCierre(controlId)
  return prisma.controlCombustible.findUniqueOrThrow({ where: { id: controlId }, include: controlIncludePanel })
}

// Check de revision: el control cerrado queda conforme y bloqueado.
const revisarControl = async (controlId, usuario) => {
  const control = await prisma.controlCombustible.findUniqueOrThrow({ where: { id: controlId } })
  if (control.estado !== 'CERRADO') throw { status: 409, message: 'Solo se puede revisar un control cerrado' }
  if (control.revisadoAt) throw { status: 409, message: `Este control ya fue revisado por ${control.revisadoPorNombre || 'otro usuario'}` }
  const huella = usuarioHuella(usuario)
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.controlCombustible.updateMany({
      where: { id: controlId, revisadoAt: null },
      data: { revisadoAt: new Date(), revisadoPorId: huella.usuarioId, revisadoPorNombre: huella.usuarioNombre }
    })
    if (count === 0) throw { status: 409, message: 'Este control ya fue revisado' }
    await tx.huellaControlCombustible.create({ data: { controlCombustibleId: controlId, accion: 'REVISION', ...huella } })
  })
  return prisma.controlCombustible.findUniqueOrThrow({ where: { id: controlId }, include: controlIncludePanel })
}

// Solo ADMIN: quita el check para permitir una correccion. Queda huella de
// quien lo quito y de quien lo habia marcado.
const anularRevision = async (controlId, usuario) => {
  const control = await prisma.controlCombustible.findUniqueOrThrow({ where: { id: controlId } })
  if (!control.revisadoAt) throw { status: 409, message: 'Este control no esta revisado' }
  await prisma.$transaction(async (tx) => {
    await tx.controlCombustible.update({ where: { id: controlId }, data: { revisadoAt: null, revisadoPorId: null, revisadoPorNombre: null } })
    await tx.huellaControlCombustible.create({
      data: {
        controlCombustibleId: controlId,
        accion: 'REVISION_ANULADA',
        ...usuarioHuella(usuario),
        cambios: [{ campo: 'Revision', antes: `Revisado por ${control.revisadoPorNombre || '-'}`, despues: 'Sin revisar' }]
      }
    })
  })
  return prisma.controlCombustible.findUniqueOrThrow({ where: { id: controlId }, include: controlIncludePanel })
}

// --- Consultas --------------------------------------------------------------

const listarControles = async ({ camionId, choferId, viajeId, estado, clasificacion, page = 1, pageSize = 20 } = {}, { conHuellas = false } = {}) => {
  const where = {}
  if (camionId) where.camionId = camionId
  if (choferId) where.choferId = choferId
  if (viajeId) where.viajeId = viajeId
  if (estado) where.estado = estado
  if (clasificacion) where.clasificacion = clasificacion

  const take = Math.min(Math.max(Number(pageSize) || 20, 1), 100)
  const skip = (Math.max(Number(page) || 1, 1) - 1) * take

  const [items, total] = await Promise.all([
    prisma.controlCombustible.findMany({
      where,
      include: conHuellas ? controlIncludePanel : controlIncludeBasico,
      orderBy: { createdAt: 'desc' },
      take,
      skip
    }),
    prisma.controlCombustible.count({ where })
  ])

  return { items, total, page: Math.max(Number(page) || 1, 1), pageSize: take }
}

const obtenerControl = async (id, { conHuellas = false } = {}) => {
  return prisma.controlCombustible.findUniqueOrThrow({ where: { id }, include: conHuellas ? controlIncludePanel : controlIncludeBasico })
}

const obtenerMisControlesAbiertos = async (choferId) => {
  return prisma.controlCombustible.findMany({
    where: { choferId, estado: 'ABIERTO' },
    include: controlIncludeBasico,
    orderBy: { createdAt: 'desc' }
  })
}

// Controles abiertos de unas unidades puntuales, sin filtrar por chofer: la
// app del chofer la usa para reconocer tambien un control que abrio
// operaciones/admin como respaldo (sin chofer asignado todavia) en una unidad
// de su propio viaje activo, en vez de ofrecerle abrir uno nuevo y chocar con
// el que ya existe.
const obtenerControlesAbiertosPorCamiones = async (camionIds) => {
  if (!camionIds || camionIds.length === 0) return []
  return prisma.controlCombustible.findMany({
    where: { camionId: { in: camionIds }, estado: 'ABIERTO' },
    include: controlIncludeBasico,
    orderBy: { createdAt: 'desc' }
  })
}

const obtenerResumen = async ({ camionId, choferId } = {}) => {
  // Los marcados REVISAR no son datos de desempeno validos (faltan recargas
  // por registrar o el consumo es matematicamente imposible): no deben
  // inflar ni distorsionar el promedio de la unidad/chofer.
  const where = { estado: 'CERRADO', rendimientoKmLitro: { not: null }, clasificacion: { not: 'REVISAR' } }
  if (camionId) where.camionId = camionId
  if (choferId) where.choferId = choferId

  const cerrados = await prisma.controlCombustible.findMany({
    where,
    select: { camionId: true, choferId: true, rendimientoKmLitro: true, litrosInicialesTotal: true, litrosFinalesTotal: true, clasificacion: true, camion: { select: { placa: true } }, chofer: { select: { nombre: true } } }
  })

  const agrupar = (clave, etiqueta) => {
    const mapa = new Map()
    for (const control of cerrados) {
      const key = control[clave]
      if (!key) continue
      if (!mapa.has(key)) mapa.set(key, { id: key, etiqueta: control[etiqueta]?.placa || control[etiqueta]?.nombre || key, controles: 0, sumaRendimiento: 0, criticos: 0 })
      const entrada = mapa.get(key)
      entrada.controles += 1
      entrada.sumaRendimiento += control.rendimientoKmLitro
      if (control.clasificacion === 'CRITICO') entrada.criticos += 1
    }
    return [...mapa.values()].map((entrada) => ({
      ...entrada,
      rendimientoPromedio: entrada.controles > 0 ? entrada.sumaRendimiento / entrada.controles : null
    }))
  }

  return {
    porCamion: agrupar('camionId', 'camion'),
    porChofer: agrupar('choferId', 'chofer')
  }
}

// Cuanto combustible deberia tener la unidad AHORA, sin abrir nada: si tiene
// un control abierto, el nivel inicial mas los eventos registrados hasta el
// momento; si no, el nivel con el que cerro su ultimo control. Es una
// lectura directa sobre lo que ya existe (sin tabla ni calculo nuevo que
// guardar), para resolver "cuanto deberia tener la unidad X" sin esperar a
// que alguien la vuelva a medir con varilla.
const obtenerNivelActual = async (camionId) => {
  const camion = await prisma.camion.findUniqueOrThrow({ where: { id: camionId }, select: { placa: true } })
  const configuracion = await prisma.configuracionCombustibleCamion.findUnique({
    where: { camionId },
    select: { tanques: { select: { capacidadLitros: true } } }
  })
  const capacidadTotal = (configuracion?.tanques || []).reduce((total, tanque) => total + tanque.capacidadLitros, 0)

  const abierto = await prisma.controlCombustible.findFirst({
    where: { camionId, estado: 'ABIERTO' },
    include: { eventos: true }
  })
  if (abierto) {
    const totales = sumarEventos(abierto.eventos)
    const nivelEstimado = abierto.litrosInicialesTotal + totales.recargas + totales.transferenciasEntrada - totales.transferenciasSalida
    return {
      placa: camion.placa,
      capacidadTotal,
      nivelEstimado,
      fuente: 'CONTROL_ABIERTO',
      actualizadoAt: abierto.eventos[0]?.createdAt || abierto.createdAt,
      controlId: abierto.id
    }
  }

  const ultimoCerrado = await prisma.controlCombustible.findFirst({
    where: { camionId, estado: 'CERRADO', litrosFinalesTotal: { not: null } },
    orderBy: { cerradoAt: 'desc' },
    select: { id: true, litrosFinalesTotal: true, cerradoAt: true, revisadoAt: true, revisadoPorNombre: true }
  })
  if (ultimoCerrado) {
    return {
      placa: camion.placa,
      capacidadTotal,
      nivelEstimado: ultimoCerrado.litrosFinalesTotal,
      fuente: 'ULTIMO_CIERRE',
      actualizadoAt: ultimoCerrado.cerradoAt,
      controlId: ultimoCerrado.id,
      revisadoAt: ultimoCerrado.revisadoAt,
      revisadoPorNombre: ultimoCerrado.revisadoPorNombre
    }
  }

  return { placa: camion.placa, capacidadTotal, nivelEstimado: null, fuente: 'SIN_DATOS', actualizadoAt: null, controlId: null }
}

// Lista paginada del nivel de cada unidad activa que tenga datos: si tiene un
// control abierto, lectura inicial + eventos; si no, lo que marco su ultimo
// cierre. Mismo criterio que obtenerNivelActual. La flota es chica, asi que se
// arma completa en memoria y se pagina al final (orden por placa).
const listarNiveles = async ({ camionId, page = 1, pageSize = 20 } = {}) => {
  const take = Math.min(Math.max(Number(pageSize) || 20, 1), 100)
  const pagina = Math.max(Number(page) || 1, 1)
  const filtroCamion = { activo: true, ...(camionId ? { id: String(camionId) } : {}) }
  const camionSelect = { select: { id: true, placa: true, tipoVehiculo: true } }
  const choferSelect = { select: { id: true, nombre: true } }

  const [abiertos, cerrados] = await Promise.all([
    prisma.controlCombustible.findMany({
      where: { estado: 'ABIERTO', camion: filtroCamion },
      select: { id: true, camionId: true, litrosInicialesTotal: true, createdAt: true, camion: camionSelect, chofer: choferSelect, eventos: { select: { tipo: true, litros: true, createdAt: true } } }
    }),
    prisma.controlCombustible.findMany({
      where: { estado: 'CERRADO', litrosFinalesTotal: { not: null }, camion: filtroCamion },
      distinct: ['camionId'],
      orderBy: [{ camionId: 'asc' }, { cerradoAt: 'desc' }],
      select: { id: true, camionId: true, litrosFinalesTotal: true, cerradoAt: true, revisadoAt: true, revisadoPorNombre: true, camion: camionSelect, chofer: choferSelect }
    })
  ])

  const porCamion = new Map()
  for (const control of cerrados) {
    porCamion.set(control.camionId, {
      camionId: control.camionId,
      placa: control.camion.placa,
      tipoVehiculo: control.camion.tipoVehiculo,
      chofer: control.chofer?.nombre || null,
      nivelEstimado: control.litrosFinalesTotal,
      fuente: 'ULTIMO_CIERRE',
      actualizadoAt: control.cerradoAt,
      controlId: control.id,
      revisadoAt: control.revisadoAt,
      revisadoPorNombre: control.revisadoPorNombre
    })
  }
  // Un control abierto manda sobre el ultimo cierre de la misma unidad.
  for (const control of abiertos) {
    const totales = sumarEventos(control.eventos)
    const ultimoEvento = control.eventos.reduce((ultima, evento) => (!ultima || evento.createdAt > ultima ? evento.createdAt : ultima), null)
    porCamion.set(control.camionId, {
      camionId: control.camionId,
      placa: control.camion.placa,
      tipoVehiculo: control.camion.tipoVehiculo,
      chofer: control.chofer?.nombre || null,
      nivelEstimado: control.litrosInicialesTotal + totales.recargas + totales.transferenciasEntrada - totales.transferenciasSalida,
      fuente: 'CONTROL_ABIERTO',
      actualizadoAt: ultimoEvento || control.createdAt,
      controlId: control.id,
      revisadoAt: null,
      revisadoPorNombre: null
    })
  }

  const filas = [...porCamion.values()].sort((a, b) => a.placa.localeCompare(b.placa, 'es'))
  const configuraciones = await prisma.configuracionCombustibleCamion.findMany({
    where: { camionId: { in: filas.map((fila) => fila.camionId) } },
    select: { camionId: true, tanques: { select: { capacidadLitros: true } } }
  })
  const capacidades = new Map(configuraciones.map((config) => [config.camionId, config.tanques.reduce((total, tanque) => total + tanque.capacidadLitros, 0)]))

  const items = filas.slice((pagina - 1) * take, pagina * take).map((fila) => ({ ...fila, capacidadTotal: capacidades.get(fila.camionId) || 0 }))
  return { items, total: filas.length, page: pagina, pageSize: take }
}

module.exports = {
  obtenerConfiguracion,
  guardarConfiguracion,
  abrirControl,
  registrarEvento,
  eliminarEvento,
  cerrarControl,
  editarControl,
  revisarControl,
  anularRevision,
  listarControles,
  obtenerControl,
  obtenerMisControlesAbiertos,
  obtenerControlesAbiertosPorCamiones,
  obtenerResumen,
  obtenerNivelActual,
  listarNiveles
}
