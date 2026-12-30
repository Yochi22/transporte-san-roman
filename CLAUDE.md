# CLAUDE.md - Transporte San Roman

Guia operativa principal para Claude Code. Describe el sistema vigente, sus reglas, integraciones, riesgos y despliegue. Trabaja siempre en espanol y trata este repositorio como un sistema real para una empresa venezolana de transporte, no como una demo visual.

## 1. Mandato de trabajo

Antes de modificar codigo:

1. Ejecuta `git status --short` y preserva cambios que no hayas creado.
2. Lee los archivos relacionados con la tarea.
3. Confirma el comportamiento en codigo; no asumas que los documentos historicos siguen vigentes.
4. Evalua efectos sobre permisos, estados logisticos, finanzas, WhatsApp, GPS y migraciones.
5. Haz cambios pequenos, compatibles con los patrones existentes y verificables.
6. No borres datos, credenciales, volumenes ni historial sin autorizacion explicita.
7. Al terminar, ejecuta verificaciones proporcionales al riesgo y explica el despliegue.

Reglas no negociables:

- Nunca guardes secretos, sesiones de WhatsApp, llaves privadas ni `.env` en Git.
- Nunca expongas `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, `GPS_WEBHOOK_TOKEN`, credenciales de Traccar o claves de proveedores en frontend.
- No edites migraciones ya aplicadas. Crea una nueva.
- No cambies contratos frontend/backend sin actualizar ambos lados.
- No uses eliminaciones destructivas como solucion por defecto.
- Conserva una interfaz sobria, densa y orientada a operaciones.
- Corrige mojibake (`Ã`, `Â`) cuando toques una zona afectada, sin reescrituras masivas.

## 2. Fuentes de verdad

En caso de contradiccion, usa este orden:

1. Codigo ejecutable y `backend/prisma/schema.prisma`.
2. Migraciones de `backend/prisma/migrations/`.
3. Compose, Dockerfiles y configuraciones montadas.
4. Este `CLAUDE.md`.
5. `DEPLOYMENT.md`, `GPS_TRACCAR.md`, `VPS_TRACCAR_SETUP.md`, `SEGURIDAD_PRODUCCION.md` y `PROMPT_PROYECTO_SAN_ROMAN.md`.

Los documentos del punto 5 contienen contexto valioso, pero tambien referencias historicas a Render, una IP anterior, Supabase Realtime y comandos que no siempre coinciden con la arquitectura actual. Nunca copies IP, dominio, token, correo, puerto espejo o contrasena sin verificar el entorno vigente.

## 3. Producto

Transporte San Roman centraliza:

- Choferes, unidades y asignaciones.
- Empresas clientes y sus sedes o puntos de carga.
- Viajes con una o varias unidades y paradas ordenadas.
- Seguimiento por estados y reportes de WhatsApp o de la app del chofer (rol `CHOFER`, mismo panel).
- Viajes completados logisticamente y pendientes de liquidacion.
- Gastos, viaticos, tasa BCV, documentacion y liquidaciones.
- Retornables y sus movimientos.
- Foto de la relacion de gastos del chofer (para liquidar sus honorarios), subida desde su app al volver disponible; el archivo vive en disco, nunca en la base, y se depura automaticamente tiempo despues de liquidado el viaje.
- Taller e historial de mantenimiento.
- Control de combustible por unidad: configuracion de tanques (tabla de calibracion cm->litros) y umbrales de rendimiento, controles abiertos/cerrados con lecturas de odometro y varilla, eventos de recarga/transferencia, e historico de rendimiento. Independiente del cierre/liquidacion del viaje.
- Ultima posicion GPS por unidad mediante Traccar.
- Apartado Mapa (menu lateral, ADMIN y OPERACIONES): mapa de Venezuela con un pin por unidad con GPS (`frontend/src/components/MapaFlota.jsx` y `MapaFlotaLeaflet.jsx`, que se descarga aparte). Las unidades a menos de ~100 m comparten pin con su numero; el tooltip muestra unidad, chofer, estado y antiguedad del GPS (gris si pasan 6 h sin datos). Las unidades sin GPS (remolques: furgon, batea, cortinero) no van al mapa ni se listan aparte: aparecen en el tooltip del chuto con GPS con el que viajan (demas unidades del mismo viaje, incluida una prestada) o, sin viaje, junto a las otras unidades asignadas al mismo chofer (`unidadesParaMapa` en `App.jsx`). TSR1 tiene una marca roja fija de referencia (`SEDES_EN_MAPA` en `MapaFlota.jsx`). Usa los datos del refresco general; no llama endpoints nuevos.
- Vencimientos de documentos de choferes (cedula, licencia, certificados, RIF) y de unidades (RCV, trimestre, permiso sanitario, ROTC, fumigacion, CGT, IAC, publicidad), con alertas en el panel.
- Exportacion a Excel por rango de fechas de viajes, liquidaciones, gastos, combustible, taller y vencimientos.
- Usuarios `ADMIN`, `OPERACIONES`, `CHOFER` y `COMBUSTIBLE_TALLER` (acceso reducido a Combustible, Taller y consulta de unidades/choferes).

Es un MVP operativo avanzado. Prioriza integridad de estados, trazabilidad, disponibilidad, seguridad y claridad para operadores.

## 4. Arquitectura vigente

### Backend

- Node.js 20, CommonJS, Express 4.
- Prisma 5.22 con PostgreSQL/Supabase.
- Socket.IO para avisos operativos.
- JWT HS256 en cookie HttpOnly.
- Baileys para WhatsApp Web.
- Gemini para interpretar texto y transcribir audio.
- Traccar por webhook HTTP y, opcionalmente, polling API.

Entrada: `backend/src/server.js`. Al arrancar valida el entorno, crea HTTP/Socket.IO, autentica sockets, prepara el admin inicial, depura datos antiguos, inicia Traccar y luego WhatsApp.

### Frontend

- React 19, Vite 8 y Tailwind CSS.
- Lucide, SweetAlert2, Leaflet y jsPDF.
- Entrada en `frontend/src/Root.jsx`: verifica la sesion, muestra el login y descarga por separado (`React.lazy`) el panel de staff (`frontend/src/App.jsx`) o la app del chofer (`frontend/src/chofer/ChoferApp.jsx`). Un chofer nunca descarga el panel ni Socket.IO. No vuelvas a importar `App.jsx` desde `Root.jsx`, `Login.jsx` ni `chofer/`: lo compartido va en `lib/formato.js` y `components/Ui.jsx`.
- Axios en `frontend/src/lib/api.js`.
- Compatibilidad con telefonos viejos (`frontend/vite.config.js`): sintaxis ES2018 para Chrome 70+ y Safari 12+ (iPhone con iOS 12), colores con respaldo hex, y una copia de los estilos sin `@layer` (`dist/estilos-compat.css`, la genera el plugin `estilos-sin-capas`) que solo cargan Chrome < 99 y Safari < 15.4. No subas esos objetivos sin confirmar que la flota de telefonos lo soporta.
- `frontend/public/arranque.js` se carga antes que la app, en JavaScript antiguo a proposito: agrega APIs faltantes (`Promise.allSettled`, `Object.hasOwn`, `Array.prototype.at`, etc.), detecta navegadores sin `@layer` y, si la app no abre (archivo que no descarga, error de sintaxis o mas de 25 s), muestra un aviso con "Reintentar" y "Borrar datos guardados y reintentar" en vez de una pantalla en blanco. Debe seguir siendo un archivo externo: la CSP no permite scripts en linea.
- `frontend/public/sw.js` (service worker): la pagina va a la red pero usa la copia guardada si no responde en 4 s o si el servidor responde 5xx; `/assets/` (con hash) se sirve desde el telefono; `/api`, `/socket.io`, `/whatsapp-qr` y `/tiles` nunca se guardan. Al cambiar su logica, sube `VERSION` para que el telefono descarte las caches viejas.

Usa `/api` y el mismo origen para Socket.IO. No usa actualmente el SDK de Supabase ni Supabase Realtime. Refresca por carga API, eventos Socket.IO y polling del panel cada 30 segundos.

### Base de datos

- PostgreSQL, normalmente en Supabase.
- Prisma es el acceso de aplicacion.
- RLS y revocacion de grants protegen las tablas frente a `anon`, `authenticated` y `PUBLIC`.
- El navegador no accede directamente a las tablas.

### Docker

- `docker-compose.yml`: modo vigente, backend y frontend separados. Nginx publica `8080` y hace proxy al backend.
- `Dockerfile` raiz: imagen unificada alternativa; el Compose actual no la usa.
- `docker-compose.traccar.yml`: Traccar, dos proxies TCP tee y Nginx de Traccar.

No mezcles procedimientos del modo unificado con el Compose separado sin adaptar rutas, volumenes y puertos.

## 5. Mapa del repositorio

```text
/
|-- CLAUDE.md                       Esta guia
|-- docker-compose.yml              Aplicacion
|-- docker-compose.traccar.yml      Traccar y proxies GPS
|-- Dockerfile                      Imagen unificada alternativa
|-- DEPLOYMENT.md                   Notas historicas
|-- GPS_TRACCAR.md                  Contexto GPS
|-- VPS_TRACCAR_SETUP.md            Procedimientos historicos VPS
|-- SEGURIDAD_PRODUCCION.md         Evaluacion de seguridad
|-- PROMPT_PROYECTO_SAN_ROMAN.md    Contexto funcional
|-- backend/
|   |-- prisma/schema.prisma        Modelo canonico
|   |-- prisma/migrations/          Historial inmutable
|   |-- scripts/                    Chequeos y tareas controladas
|   `-- src/
|       |-- app.js                  HTTP, seguridad y rutas
|       |-- server.js               Arranque y Socket.IO
|       |-- config/                 Entorno, JWT, cookie y Prisma
|       |-- middlewares/            Auth, CSRF, rate limit y GPS
|       |-- modules/empresas/       Empresas, sedes y estadisticas
|       |-- modules/viajes/         Agendamiento, operacion y liquidacion
|       |-- modules/documentos/     Vencimientos de documentos
|       |-- modules/exportar/       Datos para exportar a Excel
|       |-- modules/                Demas dominios
|       `-- services/messaging/     WhatsApp y Gemini
|-- frontend/
|   |-- nginx.conf                  SPA y reverse proxy
|   `-- src/App.jsx                 Panel
`-- traccar/
    |-- conf/traccar.xml            Protocolos, H2 y webhook
    |-- nginx/default.conf          Proxy web
    `-- tcp-tee-proxy.js            Duplicacion TCP
```

## 6. Datos y relaciones

- `Usuario`: rol, activo y `sessionVersion` para invalidar sesiones. `email` (staff) y `username` (choferes, guarda la cedula) son nullable y unicos; una cuenta `CHOFER` esta ligada 1:1 a `Chofer` via `choferId` (`onDelete: Cascade`, se borra sola si se elimina el chofer).
- `Chofer`: telefono, JID WhatsApp, estado, ubicacion y unidades.
- `Camion`: placa, tipo, IMEI unico, estado, taller y posicion.
- `ChoferUnidad`: asignacion vigente; `camionId` unico impide doble chofer.
- `Empresa`: cliente al que se presta el viaje; el nombre es unico.
- `EmpresaSede`: sede o punto de carga de una empresa, con nombre, ciudad y direccion opcional.
- `Viaje`: cabecera logistica y financiera; `empresaId` identifica al cliente.
- `ViajeUnidad`: una o varias unidades por viaje.
- `Parada`: secuencia por `orden`, agrupada por `tramo`; una parada `CARGA` o `DESCARGA` puede referenciar `empresaSedeId` (una `PERNOCTA` no, solo texto libre). Horas de los pasos del chofer: `llegadaAt`, `inicioAt` (empieza la carga/descarga), `completadaAt`, `documentosAt` (esperando documentos, solo cargas) y `salidaAt` (en ruta hacia el destino, o salida de una pernocta). Cada una se marca una sola vez y, salvo `completadaAt`, no cambia el estado de la parada.
- `ReporteChofer`: viaje/chofer obligatorios, parada opcional.
- `Gasto`: monto VES, moneda/monto originales, tasa y fuente.
- `TruckPosition`: una fila por camion; no es historial.
- `MantenimientoVehiculo`: entradas de taller.
- `Retornable` y `RetornableMovimiento`: saldo y trazabilidad.
- `Viaje.retornoInicioAt`/`retornoDestino`/`retornoFinAt`/`retornoCierre`: retorno a la base despues de la ultima descarga. Abierto mientras `retornoInicioAt` tiene valor y `retornoFinAt` es nulo (`utils/retorno.js`, `retornoAbiertoWhere`). `retornoCierre` vale `LLEGADA` o `NUEVO_VIAJE`.
- `Viaje.relacionGastosArchivo`/`relacionGastosSubidaAt`: nombre del archivo (no la imagen) y fecha de subida de la foto de relacion de gastos. El archivo real vive en `RELACION_GASTOS_PATH` (volumen Docker `relacion_gastos`), nunca en una columna de la base.
- `ConfiguracionCombustibleCamion`, `TanqueCombustible` y `PuntoCalibracionTanque`: ficha de combustible por unidad (1 o 2 tanques, tabla de calibracion cm->litros, umbrales de rendimiento optimo/deficiente; debajo del deficiente es critico). Solo `ADMIN` la edita.
- `ControlCombustible` y `EventoCombustible`: un control por unidad entre lectura inicial y final (odometro + varilla por tanque, convertida a litros via interpolacion lineal sobre la tabla de calibracion), con eventos de recarga/transferencia durante el viaje. Una transferencia a otra unidad crea automaticamente el evento espejo en el control de la unidad destino (exige que ese control este `ABIERTO`). Al cerrar se calculan `kmRecorridos`, `consumoNetoLitros`, `rendimientoKmLitro` y `clasificacion`. Independiente de `estadoLogistico`/`estadoFinanciero` del viaje: no bloquea ni depende del cierre/liquidacion.
- Revision y huella de combustible: `ControlCombustible.revisadoAt/revisadoPorId/revisadoPorNombre` es el check de revision tras el cierre (bloquea correcciones y borrado de eventos; solo `ADMIN` lo quita). `HuellaControlCombustible` guarda cada correccion, revision y revision anulada con el nombre del usuario como fotografia y la lista `{ campo, antes, despues }`; solo se agregan filas. La app del chofer no recibe huellas (`controlIncludeBasico` vs `controlIncludePanel`).
- `DocumentoVencimiento`: documento con fecha de vencimiento que pertenece a exactamente un `Chofer` o un `Camion` (restriccion `CHECK` en la base; `onDelete: Cascade`). Hay un solo registro por tipo y dueno (`@@unique`): al renovar se actualiza la fecha, no se acumula historial. `tipo` es texto validado contra `backend/src/modules/documentos/documentos.catalogo.js` (no es enum, para agregar tipos sin migracion). `fechaVencimiento` es `DATE` y nulo significa "no vence".

Estados principales:

```text
Rol: ADMIN | OPERACIONES | CHOFER | COMBUSTIBLE_TALLER
Camion: DISPONIBLE | EN_RUTA | EN_TALLER
Chofer: DISPONIBLE | EN_RUTA | DESCANSO
Viaje logistico: PENDIENTE | EN_CURSO | COMPLETADO | CANCELADO
Viaje financiero: PENDIENTE | LIQUIDADO
Parada: PENDIENTE | EN_CURSO | COMPLETADA
Reporte: LLEGADA | CARGANDO | EN_RUTA | EN_PERNOCTA | DESCARGADO |
         ESPERANDO_DOCUMENTOS | ESPERANDO_INSTRUCCIONES | RETORNANDO | LIBRE |
         NOVEDAD | OTRO
Motor: ENCENDIDO | APAGADO
Retornable: PENDIENTE | PARCIAL | DEVUELTO | AJUSTADO
Documento (calculado, no se guarda): VENCIDO | POR_VENCER | PROXIMO | VIGENTE | NO_VENCE
```

Compatibilidad historica: `Viaje.camionId` conserva la unidad principal; `ViajeUnidad` representa el conjunto real. Usa primero `viaje.unidades` y `camionId` solo como fallback, como hace `tripUnitIds`.

Compatibilidad de empresas: `Viaje.empresaId` y `Parada.empresaSedeId` son nullable para conservar viajes creados antes de esta funcionalidad. No conviertas esos campos a obligatorios sin una migracion de datos validada. Los textos `Parada.lugar` y `Parada.ciudad` son la fotografia historica; la relacion con `EmpresaSede` permite busqueda y estadistica, pero renombrar una sede no debe reescribir viajes anteriores.

## 7. Reglas de negocio

### Recursos

- Una unidad solo puede pertenecer a un chofer.
- Inactivar preserva historial.
- El borrado permanente valida dependencias: una unidad o un chofer con historial (viajes, reportes, gastos, taller, retornables o combustible) devuelve 409 y debe inactivarse; nunca se borra en cascada su historial.
- Un viaje `CANCELADO` es terminal: no admite mover paradas, marcar llegada, editar ruta, cerrar/liquidar, recargar viaticos ni registrar gastos. Un viaje `LIQUIDADO` tampoco admite eliminar gastos.
- Un camion `EN_TALLER` no puede despacharse.
- La "Disponibilidad de la flota" del Resumen (en viaje, retornando, TSR1, TSR2, Cagua, otra ubicacion; una unidad que retorna no cuenta como disponible) cuenta solo unidades con motor: `CHUTO`, `TORONTO` y `NPR` (`tieneMotor` en `App.jsx`). Furgon, batea y cortinero son remolques: no suman en esas tarjetas, pero siguen en sus viajes, en Recursos y en la tarjeta En taller.
- Al completar el ultimo mantenimiento, queda `EN_RUTA` si conserva viaje activo; si no, `DISPONIBLE`.

### Empresas y sedes

- Una empresa representa al cliente contractual, no una ubicacion. Ejemplo: `Pepsico` es una empresa; `Mixing Maracay`, `CD Caracas` y `Planta Santa Cruz` son sedes de esa empresa.
- El nombre de empresa es unico y el servicio tambien evita duplicados que solo cambien mayusculas/minusculas.
- Cada sede pertenece a una sola empresa. La combinacion nombre/ciudad debe ser unica dentro de esa empresa.
- `ADMIN` crea, edita, inactiva, reactiva y elimina empresas/sedes. `OPERACIONES` puede consultarlas y usarlas al agendar.
- Inactivar preserva historial. Una empresa inactiva no aparece como opcion de un viaje o tramo nuevo; una sede inactiva no puede asignarse a una carga nueva.
- La eliminacion fisica solo se permite si no hay viajes o paradas vinculados. Si existe uso historico, se debe inactivar.
- No borres ni reasignes relaciones historicas al editar nombres. `lugar` y `ciudad` de cada parada siguen siendo el dato mostrado para ese viaje.
- Las sedes son opcionales: si una empresa aun no tiene sedes, la parada (carga o descarga) puede capturarse manualmente. Si se elige sede, el frontend completa `lugar` y `ciudad`, y el backend comprueba que sea activa y pertenezca a la empresa seleccionada. Una `PERNOCTA` siempre es texto libre, sin sede.
- `GET /api/empresas` entrega cada empresa con sedes y estadisticas. `total` excluye cancelados; `activos` cuenta viajes con alguna parada incompleta; `finalizados` cuenta viajes no cancelados con todas sus paradas completas e incluye los ya liquidados; `liquidados` usa `estadoFinanciero=LIQUIDADO`.

### Viajes

- Los viajes nuevos requieren una empresa activa. Los viajes historicos sin empresa siguen siendo consultables y pueden filtrarse con `empresaId=sin_empresa`.
- Requieren entre 2 y 50 paradas; cada una necesita tipo, lugar y ciudad validos.
- La hora programada de una carga llega del panel sin zona horaria (`datetime-local`) y el backend la interpreta como hora de Venezuela (`parsearFechaHoraCaracas` en `backend/src/utils/fechasCaracas.js`). No uses `new Date(texto)` directo con horas escritas por operadores: el servidor corre en UTC y las corre 4 horas. Los viajes agendados antes de este arreglo se corrigen una sola vez con `backend/scripts/corregir_horas_programadas.js`.
- Se despachan unidades activas y libres (sin otro viaje `EN_CURSO`, sin estar `EN_TALLER`). Por defecto son las asignadas al chofer en `ChoferUnidad`, pero el agendamiento permite agregar una unidad "prestada" que no es la asignacion regular de ese chofer (por ejemplo, la unidad de otro chofer que ese dia no viaja). Prestar una unidad no modifica `ChoferUnidad`; solo queda registrada en `ViajeUnidad` para ese viaje.
- Un viaje nuevo, su chofer y sus unidades pasan a `EN_CURSO`/`EN_RUTA`.
- Continuar un viaje agrega un tramo solo si sigue pendiente de liquidacion, todas las paradas estan completas y conserva exactamente las mismas unidades y empresa. Un viaje historico sin empresa debe adoptar una empresa activa al continuarse.
- Al completar todas las paradas se liberan recursos, pero el viaje sigue financieramente `PENDIENTE`.
- Retorno a la base: con todas las paradas completas, el chofer marca "Inicio el retorno" y elige TSR1, TSR2 o Cagua (reporte `RETORNANDO` con esa sede en `ubicacion`; por WhatsApp "vamos de regreso", "regresando a TSR2", etc.). Abre el retorno del viaje y deja chofer y unidades `EN_RUTA` con ubicacion "Retornando a <sede>", aunque el viaje ya no tenga paradas pendientes o el admin lo liquide en el camino. Durante el retorno el chofer sigue reportando (novedad, mensaje, esperando instrucciones) sin quedar disponible. El retorno se cierra con "Llegamos / Disponible" (`LIBRE`, deja la sede real) o al agendarle un viaje nuevo o un tramo a ese chofer o unidades (`cerrarRetornos`, motivo `NUEVO_VIAJE`, la ubicacion pasa a "En ruta"). Un `RETORNANDO` con paradas pendientes se rechaza en la app (409) y por WhatsApp queda solo como reporte. Contar el retorno como trabajo vive en `ocupaRecursosWhere` (`aplicarReporte.service.js` y `recalcularEstadoRecursos`).
- La ubicacion de chofer y unidades la fija el ultimo reporte ("Disponible: TSR1" la deja en la sede elegida, para las unidades de todos los viajes que cierra). Liquidar un viaje ya terminado no la cambia; solo un cierre que fuerza paradas pendientes usa la ciudad de la ultima descarga. `backend/scripts/corregir_ubicacion_tras_liquidar.js` corrige una sola vez los casos anteriores a este arreglo.
- Un viaje con todas las paradas completas y sin liquidar esta "por cerrar" hasta que queda cerrado (`Viaje.cerradoAt`, `cerradoMotivo`, `cerradoPorNombre`); solo entonces esta "por liquidar". Se cierra cuando el chofer marca disponible (`LIBRE`, motivo `DISPONIBLE`, cierra todos sus viajes terminados que no esten retornando), cuando se le agenda otro viaje o tramo a ese chofer o unidades (`NUEVO_VIAJE`), cuando la oficina usa "Cerrar y enviar a liquidar" (`POST /api/viajes/:id/enviar-a-liquidar`, A/O, `OFICINA`; si seguia retornando, el retorno se cierra con `retornoCierre=OFICINA` y chofer/unidades quedan en la sede elegida) o "Completar tramo" (`OFICINA`), o al liquidar (`LIQUIDADO`). Agregar un tramo o reabrir una parada lo deja sin cierre. La logica vive en `utils/retorno.js` (`porLiquidarWhere`, `porCerrarWhere`, `cerrarViajesTerminados`). El admin puede liquidar un viaje por cerrar o sin foto. El panel muestra "Por cerrar" en Resumen y en Viajes (con el boton), y "Pendientes de liquidacion" solo lista los cerrados. Continuar un viaje acepta ambos.
- Alarma de espera en la descarga (solo panel, ADMIN y OPERACIONES; el chofer no la ve): si el chofer marco "Llegue al sitio" en una `DESCARGA` (`llegadaAt`) y no empezo a descargar (`inicioAt` nulo, parada sin completar), a las 2 horas suena una alarma en el panel y a las 4 (el limite) suena otra, mas fuerte. Franja bajo la cabecera, aparte de las "Alertas recientes" de reportes y novedades, con una fila por viaje (maximo 3 a la vista, "Ver N mas") y su boton "Apagar alarma" (`POST /api/viajes/:id/paradas/:paradaId/apagar-alarma`, A/O): guarda el nivel apagado en `Parada.alarmaApagadaNivel` (1 = 2 h, 2 = 4 h) con fecha y nombre, y emite `viaje_actualizado` para que callen los demas paneles. El nivel lo recalcula el servidor; apagar la de 2 h no apaga la de 4 h. Tarjetas y filas de viaje muestran "X sin empezar la descarga" (ambar desde 2 h, rojo desde 4 h, borde de color en el Resumen) y el detalle de la parada dice quien apago la alarma; todo eso desaparece al empezar la descarga (el dato queda guardado en la parada, pero no se muestra). El calculo vive en `frontend/src/lib/esperaDescarga.js` y la vista en `components/AlarmaEsperaDescarga.jsx`. El navegador solo deja sonar despues de un toque en la pagina: si esta bloqueado, el aviso ofrece "Toca aqui para activar el sonido". Si el chofer salta la llegada, no hay alarma.
- Solo se cancela antes de cualquier avance y sin reportes, gastos ni retornables vinculados.
- Un viaje liquidado no permite editar ruta, paradas, gastos o viaticos.
- Operaciones puede cerrar logistica; las acciones financieras restringidas son de `ADMIN`.
- `numeroGuia` es opcional y unico cuando existe.

### Reportes

- Retencion por `DIAS_RETENCION_REPORTES`, 5 dias por defecto.
- Cada viaje devuelve hasta 100 reportes recientes y 200 gastos.
- La depuracion corre al arrancar y cada 24 horas.
- No guardar multimedia indefinidamente sin politica aprobada.

### Gastos

- Solo `ADMIN` crea/elimina gastos en la API actual.
- Monedas: `VES` y `USD`.
- USD exige tasa BCV; `monto` queda en VES y `montoOriginal` conserva USD.
- Eliminar decrementa `viaticosGastados`.
- No cambies redondeo sin revisar PDF, totales e historicos.

### Vencimientos de documentos

- El estado se calcula al consultar, contra la fecha de hoy en Venezuela (`backend/src/utils/fechasCaracas.js`, UTC-4 fijo): `VENCIDO` si ya paso, `POR_VENCER` a 30 dias o menos, `PROXIMO` entre 31 y 60, `VIGENTE` a mas de 60. Es el mismo criterio de colores de la hoja de control de la oficina (rojo/amarillo/verde); los umbrales viven en `documentos.catalogo.js`.
- `ADMIN` crea, renueva (edita fecha, numero o nota) y elimina. `OPERACIONES` y `COMBUSTIBLE_TALLER` solo consultan.
- El tipo y el dueno de un documento no se editan: se elimina y se crea otro.
- Las alertas (contador del menu, aviso en Resumen, marcas en Recursos) solo consideran choferes y unidades activos. Los documentos de un recurso inactivo se conservan y siguen visibles en su ficha.
- El contador rojo cuenta vencidos + por vencer (30 dias o menos). Los `PROXIMO` solo generan marca ambar.
- La carga inicial desde la hoja de la oficina se hace con `backend/scripts/importar_vencimientos.js` (ver seccion 13.5). El archivo de datos contiene informacion personal y nunca se guarda en Git.

### Exportacion a Excel

- `GET /api/exportar` devuelve filas en JSON; el archivo `.xlsx` se arma en el navegador (`frontend/src/components/ExportarExcel.jsx`, libreria `write-excel-file/universal`, sin Web Workers para no chocar con la CSP).
- El servidor decide que puede exportar cada rol, igual que en el panel: `gastos` y `liquidaciones` solo `ADMIN`; en `viajes`, `OPERACIONES` no recibe guia ni montos; `COMBUSTIBLE_TALLER` solo `combustible`, `taller` y `vencimientos`. Al agregar columnas financieras conserva ese filtrado.
- El rango es obligatorio, se interpreta en dias de Venezuela y no puede superar 366 dias. Cada hoja se limita a 5000 filas y avisa si quedo truncada.
- Criterio de fecha por hoja: viajes por fecha de agendamiento, liquidaciones por fecha de liquidacion, gastos por fecha de registro, combustible por fecha de cierre del control (y recargas por fecha del evento), taller por fecha de ingreso. Vencimientos no usa el rango: es la foto actual.

### App del chofer: etapas y pasos

- La app muestra cada parada como una etapa: las hechas resumidas, la actual con su lista de pasos y un solo boton grande con el paso que sigue, y las siguientes bloqueadas. La logica vive en `frontend/src/chofer/etapas.js` (`pasosDeParada`, `etapasDelViaje`).
- Carga: Llegue al sitio, Empieza la carga, Carga terminada, Esperando documentos, En ruta hacia el destino. La parada queda `COMPLETADA` en "Carga terminada" (igual que "carga lista" por WhatsApp); los dos ultimos pasos solo marcan `documentosAt` y `salidaAt` (reportes `ESPERANDO_DOCUMENTOS` y `EN_RUTA` con `paradaId`). La etapa de carga se da por terminada en la app al salir hacia el destino.
- Descarga: Llegue al sitio, Empieza la descarga, Descarga terminada. Pernocta: Llegue a la pernocta, Sali de la pernocta (`EN_RUTA` sobre una `PERNOCTA` la completa).
- Pernocta decidida por el chofer: la oficina no la agenda, porque depende de donde lo agarre la noche. En cualquier momento del viaje el chofer toca "Voy a pernoctar" y escribe el lugar (reporte `EN_PERNOCTA` con `ubicacion`, obligatoria; texto "Pernocta en <lugar>"). La tarjeta muestra "Estas pernoctando" mientras su ultimo reporte (sin contar mensajes ni novedades) sea `EN_PERNOCTA`, con el boton "Sali de la pernocta / sigo el viaje" (`EN_RUTA` sin `paradaId`). Ninguno de los dos toca paradas ni el avance del viaje; el panel ve el estado PERNOCTA igual que con el reporte por WhatsApp. Ambos se encolan sin senal. Una parada `PERNOCTA` agendada sigue funcionando como antes.
- Con todas las etapas hechas, la tarjeta ofrece "Inicio el retorno" (elige sede) y, mientras retorna, "Llegamos / Disponible" con la sede elegida preseleccionada. Para quien no retorna, la tarjeta ofrece "No retorno: quedo disponible en <ciudad>" (ciudad de la ultima descarga completada, `ciudadUltimaDescarga` en `etapas.js`, con una nota en letra pequena): la pantalla de disponible ya no muestra sedes, solo esa ciudad y la foto; en el Resumen cuenta en "Otra ubicacion". "Llegamos / Disponible" (retorno) y "Regresamos / Disponible" (con paradas pendientes) siguen ofreciendo solo TSR1, TSR2 y Cagua. Mientras retorna, la tarjeta tambien ofrece "Al final no retorno: quedo disponible en <ciudad>" para quien marco el retorno y se queda: el `LIBRE` con la ciudad cierra el retorno igual que una llegada. El reporte queda como "Disponible en <ciudad> (se queda donde descargo, no retorna a la sede)" (`textoDisponible` en `mi.service.js`), el detalle del viaje dice "Al final no retorno: quedo disponible en <ciudad>" y la lista de "Otra ubicacion" del Resumen muestra el lugar de cada unidad a la derecha. Si la ciudad de descarga coincide con una sede, se ofrece "Ya estoy en la sede / Disponible" con las sedes. El backend acepta cualquier texto como ubicacion del `LIBRE`. Un viaje en retorno queda en "En curso" y la app lo sigue mostrando aunque ya este liquidado; en ese caso no pide la foto de la relacion de gastos. `RETORNANDO` se guarda en la cola sin senal como los demas botones.
- Llegada, inicio y espera de documentos son opcionales: junto al boton principal se ofrece "Saltar y marcar" el paso siguiente. Si una etapa posterior ya avanzo, los pasos de la anterior se dan por hechos (viajes cerrados desde el panel o por WhatsApp).
- La hora programada de carga se muestra solo en viajes agendados desde el 9 de diciembre de 2026 (`HORA_PROGRAMADA_CONFIABLE_DESDE` en `mi.service.js`); antes se guardaba corrida 4 horas.
- Identidad visual TSR (solo la app del chofer): colores del logo como tokens `tsr-*` en el `@theme` de `frontend/src/index.css` (azul marino para carga y acciones principales, celeste para descarga, rojo para novedad y la linea de la cabecera) y tipografia Barlow Semi Condensed servida desde el propio dominio (`@fontsource`, la CSP no permite fuentes externas). Sus botones llevan `.app-chofer button { font: revert-layer }` porque la regla global `button { font: inherit }` pisaria las clases.

### App del chofer sin senal

- La app abre al instante con lo ultimo guardado en el telefono (`localStorage`, `frontend/src/chofer/sinConexion.js`) y despues actualiza. Un chofer que ya inicio sesion entra aunque no haya senal; el servidor sigue validando la cookie y un 401 lo devuelve al login.
- Si no hay senal o una solicitud no responde en 15 s, los reportes de botones (llegada, cargando, carga/descarga lista, esperando instrucciones, novedad, reporte escrito) se guardan en una cola en el telefono con su hora real, se reflejan en pantalla y se envian solos, en orden, al volver la senal (evento `online`, cada 30 s o con "Reintentar ahora"). Si hay cola, los reportes nuevos van detras para no desordenar el viaje.
- Un reporte de la cola que el servidor rechaza (4xx, por ejemplo viaje ya cerrado) se descarta y se le muestra al chofer; uno que falla por red, 429 o 5xx se reintenta.
- Necesitan senal y no se encolan: "Llegamos / Disponible" o "Regresamos / Disponible" (sube la foto de la relacion de gastos), "Subir foto de gastos" y las acciones de combustible.
- La foto de la relacion de gastos muestra el avance en porcentaje y se puede cancelar. No tiene un tiempo fijo: el corte por quietud (30 s sin avance) se arma con el primer avance y se apaga al llegar al 100% (con mala senal la respuesta puede tardar); queda el tope de 5 min. Si la foto llego pero fallo el reporte "disponible", el reintento no la vuelve a subir.
- La foto se elige con camara o galeria (el input no lleva `capture`), se comprime apenas se elige y se guarda en el telefono (`tsr_fotos_gastos_<choferId>`, `sinConexion.js`) hasta que llega al servidor, asi una recarga de la pagina (telefono con poca memoria al volver de la camara) no la pierde. Se borra al enviarse o al cerrar sesion.
- Viaje cerrado para el chofer (marco disponible, su retorno se cerro por llegada o por un viaje nuevo, o ya tiene otro viaje con paradas pendientes): la tarjeta ya no ofrece retorno, disponible, novedad, mensaje, esperando instrucciones ni pernocta (los reportes irian al viaje viejo y un `LIBRE` termina todos sus viajes, incluido el que esta haciendo). Si le falta la foto, muestra "Subir foto de gastos", que solo llama a `POST /api/mi/viaje/:id/relacion-gastos` sin ningun reporte. Es la salida para los viajes cuyo retorno cerro la oficina al agendar el siguiente (caso mas comun de viajes por liquidar sin foto; `backend/scripts/diagnostico_liquidacion.js` los clasifica).
- Al cerrar sesion se borran los datos del chofer en el telefono, avisando si quedan reportes sin enviar.
- Riesgo conocido: si un reporte llego al servidor pero la respuesta se perdio, el reintento lo duplica (no hay identificador de idempotencia). Para estados de parada es inocuo; un reporte de novedad podria verse dos veces.

### Retornables

- No pertenecen permanentemente a chofer o unidad.
- Crear produce un movimiento `REGISTRO`.
- La API actual admite devolucion parcial o total.
- Nunca se devuelve mas que el saldo.
- Los devueltos se depuran tras `DIAS_RETENCION_RETORNABLES`, 30 dias por defecto.

## 8. API, permisos y seguridad

Respuesta normal: `{ ok: true, mensaje: ..., data: {} }`. Error: `{ ok: false, mensaje: ..., detalle: null }`.

Rutas publicas/especiales:

- `GET /health`.
- `POST /api/auth/login`, limitada a 10 fallos por 15 minutos.
- `POST /api/gps/positions`, protegida por token GPS.
- `/whatsapp-qr` y su estado: admin salvo demo publica explicita.

Rutas autenticadas: auth perfil/logout, choferes, camiones, viajes, retornables, taller, tasas y consulta GPS. Son solo admin: usuarios; mutaciones de choferes/camiones; gastos; recarga/documentacion; pendientes de liquidacion; administracion de WhatsApp; acceso de choferes a la app. `/api/mi/*` es exclusivo de `CHOFER` y solo ve su propio viaje.

El rol `COMBUSTIBLE_TALLER` (middleware `rolesPermitidos`, `backend/src/middlewares/auth.middleware.js`) es un acceso reducido: puede usar `/api/combustible/*` y `/api/taller/*` igual que `OPERACIONES` (incluyendo editar configuracion/umbrales de combustible, algo que a `OPERACIONES` le esta vedado), y puede consultar (`GET`) `/api/choferes` y `/api/camiones` para ubicar la unidad correcta, pero no accede a `/api/viajes`, `/api/empresas`, `/api/retornables`, `/api/gastos` ni mutaciones de choferes/camiones (siguen `soloAdmin`). El frontend oculta esas secciones para este rol y evita llamarlas en el refresco general (`fetchData` en `App.jsx`) para no generar errores 403 ruidosos.

### Inventario de endpoints

`A/O` significa ambos roles autenticados (ADMIN u OPERACIONES); `ADMIN` significa administrador; `CHOFER` significa rol chofer, restringido a `/api/mi/*` y a su propio `choferId` (middleware `soloChofer`).

| Metodo y ruta | Permiso | Funcion |
|---|---|---|
| `POST /api/auth/login` | Publica | Inicia sesion y crea cookie |
| `GET /api/auth/perfil` | A/O | Devuelve usuario actual |
| `POST /api/auth/logout` | A/O | Invalida sesiones por version |
| `GET /api/usuarios` | ADMIN | Lista usuarios |
| `POST /api/usuarios` | ADMIN | Crea usuario |
| `PUT /api/usuarios/:id` | ADMIN | Edita usuario/rol/clave |
| `PATCH /api/usuarios/:id/reactivar` | ADMIN | Reactiva usuario |
| `DELETE /api/usuarios/:id` | ADMIN | Desactiva usuario |
| `GET /api/choferes` | A/O | Lista y filtra choferes |
| `GET /api/choferes/:id` | A/O | Detalle de chofer |
| `POST /api/choferes` | ADMIN | Crea chofer |
| `PUT /api/choferes/:id` | ADMIN | Edita y asigna unidades |
| `PATCH /api/choferes/:id/inactivar` | ADMIN | Inactiva chofer |
| `DELETE /api/choferes/:id` | ADMIN | Eliminacion permanente validada |
| `POST /api/choferes/:id/acceso` | ADMIN | Crea acceso de app (rol CHOFER), clave visible una vez |
| `PATCH /api/choferes/:id/acceso/resetear` | ADMIN | Genera clave nueva, visible una vez |
| `PATCH /api/choferes/:id/acceso/revocar` | ADMIN | Desactiva acceso e invalida sesion |
| `PATCH /api/choferes/:id/acceso/reactivar` | ADMIN | Reactiva acceso existente |
| `GET /api/camiones` | A/O | Lista y filtra unidades |
| `GET /api/camiones/:id` | A/O | Detalle de unidad |
| `POST /api/camiones` | ADMIN | Crea unidad |
| `PUT /api/camiones/:id` | ADMIN | Edita unidad/IMEI |
| `PATCH /api/camiones/:id/inactivar` | ADMIN | Inactiva unidad |
| `DELETE /api/camiones/:id` | ADMIN | Eliminacion permanente validada |
| `GET /api/empresas` | A/O | Lista empresas, sedes, busqueda y estadisticas |
| `GET /api/empresas/:id` | A/O | Detalle de empresa y sedes |
| `POST /api/empresas` | ADMIN | Crea empresa con sedes opcionales |
| `PUT /api/empresas/:id` | ADMIN | Edita empresa |
| `PATCH /api/empresas/:id/inactivar` | ADMIN | Inactiva empresa |
| `PATCH /api/empresas/:id/reactivar` | ADMIN | Reactiva empresa |
| `DELETE /api/empresas/:id` | ADMIN | Elimina solo si no tiene historial |
| `POST /api/empresas/:id/sedes` | ADMIN | Crea sede o punto de carga |
| `PUT /api/empresas/:id/sedes/:sedeId` | ADMIN | Edita sede |
| `PATCH /api/empresas/:id/sedes/:sedeId/inactivar` | ADMIN | Inactiva sede |
| `PATCH /api/empresas/:id/sedes/:sedeId/reactivar` | ADMIN | Reactiva sede |
| `DELETE /api/empresas/:id/sedes/:sedeId` | ADMIN | Elimina sede sin uso historico |
| `GET /api/viajes` | A/O | Hasta 500 viajes con relaciones |
| `GET /api/viajes/:id` | A/O | Detalle de viaje |
| `GET /api/viajes/:id/relacion-gastos` | A/O | Imagen de la relacion de gastos (404 si no hay) |
| `GET /api/viajes/archivo/listado` | A/O | Archivo paginado/por periodo |
| `GET /api/viajes/pendientes-liquidacion/listado` | ADMIN | Pendientes paginados |
| `POST /api/viajes` | A/O | Crea viaje o agrega tramo |
| `PATCH /api/viajes/:id/ruta` | A/O | Edita ruta con restricciones |
| `POST /api/viajes/:id/cancelar` | A/O | Cancela antes de iniciar |
| `PATCH /api/viajes/:id/paradas/:paradaId` | A/O | Cambia estado de parada |
| `POST /api/viajes/:id/paradas/:paradaId/apagar-alarma` | A/O | Apaga la alarma de espera en la descarga (nivel actual, con nombre) |
| `POST /api/viajes/:id/enviar-a-liquidar` | A/O | Cierra un viaje por cerrar y lo deja pendiente de liquidacion |
| `PATCH /api/viajes/:id/recarga` | ADMIN | Suma viaticos |
| `PATCH /api/viajes/:id/confirmar-documentacion` | ADMIN | Marca documentos recibidos |
| `POST /api/viajes/:id/cerrar` | A/O condicionado | Cierre logistico; finanzas valida rol |
| `POST /api/gastos` | ADMIN | Registra gasto |
| `DELETE /api/gastos/:id` | ADMIN | Elimina gasto y ajusta total |
| `GET /api/tasas/bcv` | A/O | Obtiene tasa/fallback |
| `GET /api/retornables` | A/O | Lista paginada |
| `GET /api/retornables/viajes/:viajeId` | A/O | Retornables relacionados |
| `POST /api/retornables` | A/O | Registra retornable y movimiento |
| `POST /api/retornables/:id/movimientos` | A/O | Registra devolucion |
| `GET /api/taller` | A/O | Lista mantenimientos |
| `POST /api/taller` | A/O | Ingresa unidad a taller |
| `PATCH /api/taller/:id/completar` | A/O | Completa mantenimiento |
| `POST /api/gps/positions` | Token GPS | Upsert de ultima posicion |
| `GET /api/gps/trucks/:truckId/position` | A/O | Consulta posicion |
| `GET /api/whatsapp/status` | ADMIN | Estado del bot |
| `POST /api/whatsapp/reiniciar` | ADMIN | Borra sesion y genera QR nuevo |
| `GET /api/mi/viaje` | CHOFER | Viaje(s) propios en curso, con paradas y reportes recientes |
| `POST /api/mi/reportes` | CHOFER | Registra un reporte estructurado desde la app |
| `POST /api/mi/viaje/:id/relacion-gastos` | CHOFER | Sube la foto de relacion de gastos de un viaje propio (multipart, 1 imagen, tope 1.2 MB; bloqueado si el viaje ya esta liquidado) |
| `GET /api/combustible/configuracion/:camionId` | A/O | Tanques, calibracion y umbrales de una unidad |
| `PUT /api/combustible/configuracion/:camionId` | ADMIN | Crea/edita tanques, calibracion y umbrales |
| `GET /api/combustible/controles` | A/O | Lista controles, filtra por camion/chofer/estado/clasificacion |
| `GET /api/combustible/controles/resumen` | A/O | Promedios de rendimiento por camion y por chofer |
| `GET /api/combustible/nivel` | A/O y COMBUSTIBLE_TALLER | Lista paginada del nivel estimado de cada unidad activa con controles (control abierto: inicial + eventos; si no, ultimo cierre), orden por placa; filtra por `camionId` |
| `GET /api/combustible/nivel/:camionId` | A/O y COMBUSTIBLE_TALLER | Nivel estimado de una unidad |
| `GET /api/combustible/controles/:id` | A/O | Detalle de un control con sus eventos |
| `POST /api/combustible/controles` | A/O | Abre un control (fallback manual; normalmente lo abre el chofer) |
| `PATCH /api/combustible/controles/:id` | A/O y COMBUSTIBLE_TALLER | Corrige odometros y lecturas, tambien de un control cerrado, cada campo opcional; por tanque acepta `litros` o `alturaCm` y un tanque omitido conserva su lectura. Recalcula km, consumo, rendimiento y clasificacion y deja huella. 409 si el control esta revisado. El chofer no corrige |
| `POST /api/combustible/controles/:id/revisar` | A/O y COMBUSTIBLE_TALLER | Marca el check de revision de un control cerrado, con huella |
| `DELETE /api/combustible/controles/:id/revisar` | ADMIN | Quita el check para permitir correcciones, con huella |
| `POST /api/combustible/controles/:id/eventos` | A/O | Registra recarga/transferencia (fallback manual) |
| `DELETE /api/combustible/controles/:id/eventos/:eventoId` | ADMIN | Elimina un evento erroneo, recalcula si el control ya esta cerrado |
| `POST /api/combustible/controles/:id/cerrar` | A/O | Cierra con lectura final (fallback manual) |
| `GET /api/documentos` | A/O y COMBUSTIBLE_TALLER | Lista documentos con estado calculado; filtra por estado, rango de fechas, entidad, chofer/unidad, tipo y texto |
| `GET /api/documentos/resumen` | A/O y COMBUSTIBLE_TALLER | Conteos y peor estado por chofer/unidad; va en el refresco general |
| `GET /api/documentos/catalogo` | A/O y COMBUSTIBLE_TALLER | Tipos de documento por entidad y umbrales de dias |
| `POST /api/documentos` | ADMIN | Registra un documento de un chofer o una unidad |
| `PUT /api/documentos/:id` | ADMIN | Renueva o corrige fecha, numero o nota |
| `DELETE /api/documentos/:id` | ADMIN | Elimina un documento |
| `GET /api/exportar` | Segun conjunto | Filas para el Excel por rango de fechas (`desde`, `hasta`, `conjuntos`) |
| `GET /api/exportar/conjuntos` | A/O y COMBUSTIBLE_TALLER | Conjuntos que el rol puede exportar |
| `GET /api/mi/combustible` | CHOFER | Controles propios abiertos y unidades disponibles (con tanques configurados) de su viaje activo |
| `POST /api/mi/combustible/controles` | CHOFER | Abre un control propio |
| `POST /api/mi/combustible/controles/:id/eventos` | CHOFER | Registra una recarga en un control propio abierto (solo `RECARGA_*`, tope = capacidad total de la unidad; las transferencias son de operaciones) |
| `GET /api/mi/combustible/historico` | CHOFER | Sus controles cerrados con rendimiento y clasificacion |
| `POST /api/mi/combustible/controles/:id/cerrar` | CHOFER | Cierra un control propio con lectura final |

No existe endpoint independiente de reportes para ADMIN/OPERACIONES: se cargan dentro de viajes y se crean desde WhatsApp o desde la app del chofer. Los controladores de viaje filtran informacion financiera para `OPERACIONES`; conserva ese filtrado al agregar campos. `ReporteChofer.origen` distingue `WHATSAPP` de `APP`.

El combustible sigue el mismo principio de doble canal: `backend/src/modules/combustible/combustible.service.js` es la unica fuente de verdad para abrir/registrar eventos/cerrar un control, y tanto `/api/combustible/*` (operador, con capacidad de correccion) como `/api/mi/combustible/*` (chofer, auto-servicio sobre su propio viaje/unidad) llaman a las mismas funciones. El chofer normalmente carga sus propias lecturas y eventos; operaciones/admin pueden ver, abrir/cerrar/registrar como respaldo manual, `ADMIN`, `OPERACIONES` y `COMBUSTIBLE_TALLER` pueden corregir la apertura de un control abierto (odometro inicial y litros o cm iniciales por tanque) desde Controles activos ("Corregir apertura"), y el control cerrado (odometros, lecturas iniciales y finales por tanque, cada una por separado) desde Historico o Nivel actual por unidad ("Corregir cierre"), y marcar el control como revisado ("Marcar revisado"). Cada accion deja huella con el nombre del usuario, visible en el detalle del historico y en el Excel (correcciones y revisado por). Un control revisado no admite correcciones ni borrado de eventos; solo `ADMIN` quita la revision ("Quitar revision"), tambien con huella. Corregir el cierre cambia el nivel actual de la unidad, pero no recalcula la diferencia de apertura ya guardada en el control siguiente. Solo `ADMIN` borra un evento. El chofer nunca corrige lecturas.

Autoservicio del chofer (`/api/mi`, rol `CHOFER`, requiere `autenticar` + `soloChofer`):

| Metodo y ruta | Funcion |
|---|---|
| `GET /api/mi/viaje` | Viaje(s) `EN_CURSO` del chofer autenticado (incluye los ya completados y no liquidados, y los liquidados con el retorno abierto), con paradas y sus reportes recientes. La app los separa en "En curso" (por defecto) y "Por liquidar" con `grupoViajeChofer` en `ChoferApp.jsx`: un viaje completo va a "Por liquidar" en cuanto queda cerrado (`cerradoAt`, retorno terminado, foto subida o el chofer ya esta en otro viaje); sigue en curso mientras retorna, tenga un control de combustible abierto de ese viaje o aun no lo haya cerrado. La pestana "Por liquidar" se pone roja con "N fotos pendientes" si a algun viaje cerrado le falta la foto |
| `POST /api/mi/reportes` | Registra un reporte estructurado (botones, sin IA) para un viaje propio. Acepta `ocurridoAt` (ISO) para reportes guardados sin senal: se usa como hora del reporte, de la llegada y de la parada si esta entre las ultimas 72 horas, no es futura y no es anterior al viaje; si no, se usa la hora del servidor |
| `POST /api/mi/viaje/:id/relacion-gastos` | Sube/resube la foto de relacion de gastos de un viaje propio, mientras no este liquidado |
| `GET /api/mi/combustible` | Controles de combustible propios abiertos y unidades disponibles |
| `POST /api/mi/combustible/controles` | Abre un control de combustible para una unidad de su viaje activo |
| `POST /api/mi/combustible/controles/:id/eventos` | Registra una recarga en un control propio |
| `POST /api/mi/combustible/controles/:id/cerrar` | Cierra un control propio con la lectura final |

Gestion de acceso del chofer (dentro de `/api/choferes`, todas `ADMIN`, paso manual separado de crear el chofer):

| Metodo y ruta | Funcion |
|---|---|
| `POST /api/choferes/:id/acceso` | Crea el `Usuario` rol `CHOFER` (username = cedula). Body opcional `{ clave }` (8-128 caracteres, sin espacios) para fijar la clave; si falta, se genera una aleatoria. Se devuelve una sola vez |
| `PATCH /api/choferes/:id/acceso/resetear` | Asigna clave nueva (body opcional `{ clave }`, igual que al crear) y la devuelve una sola vez; invalida sesiones previas. Solo se guarda el hash: la clave vigente nunca puede consultarse, solo reasignarse |
| `PATCH /api/choferes/:id/acceso/revocar` | Desactiva el acceso e invalida la sesion activa de inmediato |
| `PATCH /api/choferes/:id/acceso/reactivar` | Reactiva el acceso (misma cedula, sin revelar clave) |

La sesion de un `Usuario` rol `CHOFER` dura 30 dias (vs. 8 horas por defecto de staff) salvo cierre de sesion manual o revocacion admin.

Los listados `GET /api/viajes`, `GET /api/viajes/archivo/listado` y `GET /api/viajes/pendientes-liquidacion/listado` aceptan `empresaId`. Un UUID filtra por empresa; `sin_empresa` recupera registros historicos con `empresaId IS NULL`. El frontend expone este filtro en viajes activos, finalizados y liquidaciones.

Solicitudes mutables bajo `/api` deben enviar JSON y `X-Requested-With: XMLHttpRequest`. Axios ya lo hace. No retires esa cabecera sin sustituir la proteccion CSRF.

- JWT HS256, issuer `transporte-san-roman`, audience `panel-operativo`, 8 horas por defecto.
- Cookie produccion `__Host-tsr_session`: HttpOnly, Secure, SameSite Strict, Path `/`.
- Logout incrementa `sessionVersion` e invalida sesiones anteriores.
- Socket.IO verifica cookie, origen, usuario activo y version de sesion.
- CORS produccion acepta solo origenes HTTPS exactos de `FRONTEND_URL`.
- Helmet/CSP activos, JSON maximo 100 KB. Limite de API (`security.middleware.js`): 3000 solicitudes/15 min por usuario con cookie de sesion valida (clave `usuario:<id>`, asi varios operadores en la misma IP no se bloquean entre si), 300/15 min por IP para trafico sin sesion, 10 fallos/15 min por IP en login, y el webhook GPS aparte con 20000/15 min. El panel reintenta `GET /api/auth/perfil` ante 429/5xx antes de dar la sesion por perdida, y agrupa los refrescos disparados por socket en uno cada 1,5 s.
- Errores de produccion no devuelven detalle interno.

No debilites cookie, CORS, CSP, CSRF o rate limits para resolver desarrollo. Corrige proxy, origen o cliente. `DEMO_PUBLIC_WHATSAPP_QR=true` esta prohibido en produccion.

## 9. WhatsApp y Gemini

Flujo tecnico:

1. `server.js` inicia Baileys.
2. Credenciales quedan en `WHATSAPP_AUTH_PATH/session`.
3. El QR solo vive en memoria como data URL y se muestra por ruta protegida.
4. Los mensajes entrantes se filtran; no se procesan mensajes propios.
5. Texto, caption de foto o transcripcion pasan a `mensajes.handler.js`.
6. Se identifica al chofer por telefono normalizado y `whatsappChatId`.
7. Reglas deterministas y Gemini infieren viaje, tipo, ubicacion y parada.
8. Si hay varios viajes ambiguos, se solicita seleccion numerica.
9. El reporte actualiza entidades relacionadas cuando corresponde.
10. Socket.IO emite alertas al panel.

El paso 9 (marcar parada, cerrar viaje/paradas si aplica, recalcular estado de chofer/camion, crear `ReporteChofer`, emitir sockets) vive en `backend/src/services/reportes/aplicarReporte.service.js` (`aplicarReporteChofer`). Es la unica fuente de verdad: tanto `mensajes.handler.js` (WhatsApp, tras el parseo NLP) como `modules/mi` (app del chofer, con botones ya resueltos) llaman a esa misma funcion para garantizar el mismo resultado sin importar el canal.

Eventos relevantes:

```text
whatsapp:qr-disponible
whatsapp:conectado
whatsapp:reiniciado
reporte:nuevo
gasto:nuevo
viaje_actualizado
operaciones:alerta
```

Reglas funcionales:

- El numero debe corresponder a un chofer activo.
- `TSR` y `Transporte San Roman` representan la sede en Barquisimeto.
- Se reconocen cargando, carga lista, descargando, descarga lista, pernocta, esperando instrucciones, retornando y novedad. "Regresando/de regreso a TSR" es `RETORNANDO` (`esRetorno`, `destinoRetorno` en `vocabulario.operativo.js`), no `LIBRE`; "llegue a TSR" sigue siendo `LIBRE`. Si el mismo mensaje dice que termino la descarga, cuenta la descarga.
- El flujo del chofer no registra gastos; los administra el panel.
- Si Gemini falla/no esta configurado, existen reglas locales de respaldo.
- Nunca registres mensajes completos, telefonos completos, QR, audio, fotos, tokens o credenciales.
- Revisa `vocabulario.operativo.js`, `ia.parser.js` y `mensajes.handler.js` juntos al cambiar vocabulario.

Baileys no es la API oficial y puede desconectarse o ser bloqueado. WhatsApp Cloud API es la direccion recomendada para operacion critica, pero no es un refactor incidental: cambia webhooks, autenticacion, plantillas, persistencia y operacion.

## 10. GPS y Traccar

### Flujo

```text
Equipo GPS
  -> proxy TCP publico
       -> Traccar (primario)
       -> plataforma original (espejo)

Traccar
  -> webhook JSON del backend
       -> busca Camion por gpsImei
       -> upsert de TruckPosition
       -> actualiza ubicacion del camion
       -> actualiza choferes con viaje activo

Panel
  -> obtiene posiciones en consultas de viajes/camiones
  -> refresca y muestra Leaflet/OpenStreetMap
```

Solo se conserva la ultima posicion. `TruckPosition.truckId` es unico. No conviertas la tabla en historial sin decidir retencion, volumen, indices y costos.

### Puertos

| Uso | Publico | Destino interno |
|---|---:|---|
| GPS103 directo Traccar | `5001/tcp` | `traccar:5001` |
| Proxy Baanool | `5002/tcp` | GPS103 `5001` + `tracker.baanooliot.com:8090` |
| Traccar h02 SinoTrack | no publicado | `traccar:5013` |
| Proxy SinoTrack | `5014/tcp` | h02 `5013` + espejo configurable |
| Web Traccar directo | `8082/tcp` | `traccar:8082` |
| Web Traccar via Nginx | `8088/tcp` | `traccar:8082` |

No asumas que todos los SinoTrack usan `h02`. Valida una unidad, observa paquetes con debug temporal y confirma el protocolo antes de migrar la flota.

### Proxy TCP tee

`traccar/tcp-tee-proxy.js` abre dos conexiones por equipo:

- `PRIMARY_HOST:PRIMARY_PORT`: Traccar.
- `MIRROR_HOST:MIRROR_PORT`: plataforma original.

Copia cada paquete a ambos. Solo una respuesta vuelve al GPS, segun `RESPONSE_SOURCE`; normalmente debe ser `mirror` para conservar comandos de la plataforma original. `DEBUG_HEX=true` puede revelar identificadores y payloads: usalo temporalmente y vuelve a `false`.

### Webhook y polling

Metodo preferido con Traccar propio:

```text
POST https://PANEL_DOMINIO/api/gps/positions?token=GPS_WEBHOOK_TOKEN
```

El backend valida IMEI numerico de 10-20 digitos, latitud, longitud y velocidad 0-300. Alternativamente, `TRACCAR_SYNC_ENABLED=true` consulta `/api/devices` y `/api/positions` con Basic Auth, como minimo cada 15 segundos. Evita webhook y polling simultaneos salvo necesidad conocida.

El webhook no emite hoy un evento Socket.IO GPS dedicado. El marcador llega en el refresco del panel, normalmente dentro de 30 segundos.

Traccar usa actualmente H2 en `traccar_data`. Sirve para piloto; una flota productiva debe evaluar PostgreSQL dedicado, backup consistente y restauracion probada. Esa base es independiente de PostgreSQL operacional.

## 11. Variables de entorno

El backend usa `backend/.env`, con permisos `600` en servidor.

### Obligatorias

| Variable | Uso |
|---|---|
| `DATABASE_URL` | Conexion Prisma/pooling |
| `DIRECT_URL` | Conexion directa para migraciones |
| `JWT_SECRET` | Minimo tecnico 32; recomendado 64+ aleatorios |
| `FRONTEND_URL` | Origen HTTPS exacto, sin ruta/barra final |
| `GPS_WEBHOOK_TOKEN` | Token largo para webhook en produccion |

### Aplicacion

| Variable | Nota |
|---|---|
| `NODE_ENV` | `production` en VPS |
| `PORT` | `3000` interno |
| `TRUST_PROXY` | Saltos de proxy confiables. En el VPS vale `2` (Caddy -> Nginx -> backend). Si falta, en produccion se confia en toda red privada (`loopback, linklocal, uniquelocal`). Con `1` todos los usuarios compartirian la IP de Caddy y el limite de intentos de login seria global |
| `JWT_EXPIRES_IN` | `8h` por defecto |
| `AUTH_COOKIE_MAX_AGE_MS` | 15 minutos a 24 horas |
| `ADMIN_EMAIL`, `ADMIN_NAME` | Admin inicial |
| `ADMIN_PASSWORD` | Solo bootstrap/rotacion, minimo 12 caracteres |
| `ADMIN_RESET_PASSWORD` | `true` solo durante una rotacion |
| `DIAS_RETENCION_REPORTES` | 5 por defecto |
| `DIAS_RETENCION_RETORNABLES` | 30 por defecto |
| `RELACION_GASTOS_PATH` | Carpeta en disco de las fotos de relacion de gastos. En Compose: `/app/.relacion-gastos` |
| `DIAS_RETENCION_RELACION_GASTOS` | 30 por defecto; cuenta desde `fechaLiquidacion`, no desde la subida |

Tras crear/rotar el admin, elimina `ADMIN_PASSWORD` y `ADMIN_RESET_PASSWORD` y recrea backend.

### Integraciones

| Variable | Uso |
|---|---|
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Interpretacion/transcripcion |
| `WHATSAPP_AUTH_PATH` | En Compose: `/app/.whatsapp-auth` |
| `DEMO_PUBLIC_WHATSAPP_QR` | Siempre `false` en produccion |
| `TRACCAR_SYNC_ENABLED` | `false` si el webhook funciona |
| `TRACCAR_BASE_URL` | API Traccar para polling |
| `TRACCAR_EMAIL`, `TRACCAR_PASSWORD` | Basic Auth polling |
| `TRACCAR_SYNC_INTERVAL_SECONDS` | Minimo efectivo 15; recomendado 30 |
| `BCV_RATE_API_URL`, `BCV_RATE_API_KEY` | Fuente opcional de tasa |
| `BCV_USD_RATE` | Fallback manual |

El `.env` raiz configura SinoTrack:

```env
SINOTRACK_MIRROR_HOST=host_original_verificado
SINOTRACK_MIRROR_PORT=puerto_original_verificado
SINOTRACK_DEBUG_HEX=false
SINOTRACK_DEBUG_BYTES=48
```

No inventes host/puerto espejo. Se obtienen del equipo/proveedor. Las variables antiguas `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` aparecen en el Dockerfile raiz y documentos, pero el frontend actual no usa Supabase; no son necesarias en el Compose separado.

## 12. Desarrollo y verificacion

Backend:

```powershell
cd backend
npm ci
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Frontend, otra terminal:

```powershell
cd frontend
npm ci
npm run dev
```

Vite sirve normalmente `http://localhost:5173` y envia `/api` y `/socket.io` a `http://localhost:3000`.

Traccar local:

```powershell
docker compose -f docker-compose.traccar.yml up -d
docker compose -f docker-compose.traccar.yml ps
docker compose -f docker-compose.traccar.yml logs --tail=100 traccar
```

El Compose exige variables SinoTrack. Define destinos validos o levanta solo los servicios necesarios. No conectes la misma identidad real de Baileys desde varias instancias.

No hay suite automatizada. Verificacion minima:

```powershell
cd frontend
npm run lint
npm run build
```

```powershell
cd backend
node --check src/server.js
npx prisma validate
npx prisma generate
```

Ejecuta `node --check` en cada JS backend modificado. Para esquema, aplica la migracion en una base de prueba.

`npm run check:production` consulta la base configurada y comprueba posiciones, retencion, RLS, grants, Realtime y secretos frontend. Es de solo lectura, pero verifica el entorno antes de apuntarlo a produccion.

Pruebas manuales segun alcance: auth y roles; crear/avanzar/liquidar viaje; doble asignacion; taller; gastos VES/USD; WhatsApp ambiguo/novedad; webhook GPS/token/IMEI/mapa; y UI desktop/movil.

## 13. Despliegue inicial en VPS

Objetivo: Ubuntu 24.04 LTS, usuario sudo, SSH por llave, Docker Engine/Compose plugin, DNS y HTTPS.

Los bloques de despliegue omiten `sudo` para facilitar lectura. Si el usuario no pertenece deliberadamente al grupo `docker`, antepone `sudo` a cada comando Docker; no cambies permisos del socket Docker para evitarlo.

### Acceso SSH desde Windows

Nunca guardes la llave privada dentro del repositorio, OneDrive compartido, correo o chat. La clave publica termina en `.pub` y si puede copiarse al proveedor; la privada no.

Entorno verificado el 30 de septiembre de 2026:

- VPS de San Roman: `104.251.219.40`, hostname `ubuntu-4gb-dal-hquw`.
- Usuario SSH vigente: `root`.
- Checkout: `/opt/sanroman`, rama `main`.
- Llave local autorizada: `~/.ssh/sanroman_vps_ed25519`.
- Acceso: `ssh -i $env:USERPROFILE\.ssh\sanroman_vps_ed25519 root@104.251.219.40`.
- Panel: `https://operacionestsr.site` (Caddy del Compose emite TLS y hace proxy a `frontend:80`; `www.` redirige al dominio raiz). Nginx del frontend solo escucha en `127.0.0.1:8080`.
- `104.237.5.23` no es el despliegue vigente de San Roman; no despliegues alli sin volver a identificarlo.

El VPS conserva cambios locales en `traccar/conf/traccar.xml` (token real del webhook) y archivos preparados bajo `traccar/traccar/`. No los reviertas, no uses `git reset --hard` y comprueba siempre que no colisionan con el commit entrante. `docker-compose.yml` ya no tiene cambios locales y el backend corre con `NODE_ENV=production` (verificado el 13 de noviembre de 2026). `backend/.env` tiene lineas repetidas de `NODE_ENV` y `GPS_WEBHOOK_TOKEN`; dotenv toma la ultima, pero conviene dejar una sola de cada.

Crear una llave dedicada desde PowerShell, solo si aun no existe:

```powershell
$key = Join-Path $env:USERPROFILE '.ssh\sanroman_vps_ed25519'
Test-Path $key
ssh-keygen -t ed25519 -a 64 -f $key -C sanroman-produccion
Get-Content ($key + '.pub')
```

Si `Test-Path` devuelve `True`, no sobrescribas la llave sin saber donde se utiliza. Pega en el proveedor solo la linea obtenida de `.pub`, que comienza con `ssh-ed25519`.

Primer acceso durante el aprovisionamiento:

```powershell
$key = Join-Path $env:USERPROFILE '.ssh\sanroman_vps_ed25519'
ssh -i $key root@IP_DEL_VPS
```

Acceso normal despues de crear un usuario administrativo:

```powershell
$key = Join-Path $env:USERPROFILE '.ssh\sanroman_vps_ed25519'
ssh -i $key USUARIO_ADMIN@IP_DEL_VPS
```

En la primera conexion, compara la huella mostrada por SSH con la huella publicada en la consola del proveedor. Si cambia posteriormente, detente y verifica que el VPS no fue reinstalado o comprometido. No ejecutes `ssh-keygen -R` a ciegas.

Para no escribir IP, usuario y llave cada vez, edita la configuracion local:

```powershell
notepad (Join-Path $env:USERPROFILE '.ssh\config')
```

Contenido sugerido:

```sshconfig
Host sanroman-prod
    HostName IP_DEL_VPS
    User USUARIO_ADMIN
    IdentityFile ~/.ssh/sanroman_vps_ed25519
    IdentitiesOnly yes
    ServerAliveInterval 30
    ServerAliveCountMax 3
```

Luego basta:

```powershell
ssh sanroman-prod
```

No escribas una IP historica de los documentos en el alias. Usa la IP vigente del panel del proveedor. Si existe dominio administrativo, verifica primero que su DNS apunta al VPS correcto.

### Primer acceso y usuario administrativo

Si el proveedor solo entrega `root`, crea un usuario dedicado. Sustituye `USUARIO_ADMIN` por el nombre elegido:

```bash
adduser USUARIO_ADMIN
usermod -aG sudo USUARIO_ADMIN
install -d -m 700 -o USUARIO_ADMIN -g USUARIO_ADMIN /home/USUARIO_ADMIN/.ssh
install -m 600 -o USUARIO_ADMIN -g USUARIO_ADMIN /root/.ssh/authorized_keys /home/USUARIO_ADMIN/.ssh/authorized_keys
```

Abre una segunda terminal y confirma que el usuario entra y puede ejecutar `sudo`. No cierres la sesion root original hasta terminar esta prueba.

Endurecimiento SSH recomendado, despues de comprobar el acceso alternativo:

```bash
sudoedit /etc/ssh/sshd_config.d/99-sanroman.conf
```

```text
PubkeyAuthentication yes
PasswordAuthentication no
PermitRootLogin no
```

```bash
sudo sshd -t
sudo systemctl reload ssh
```

El grupo `docker` equivale practicamente a acceso root. Es preferible usar `sudo docker ...`; si se agrega el usuario al grupo por ergonomia, debe ser una decision consciente y requiere cerrar/reabrir sesion.

Al entrar, identifica siempre el servidor antes de operar:

```bash
whoami
hostnamectl
pwd
cd /opt/sanroman
git status --short
docker --version
docker compose version
sudo docker compose ps
```

Si `cd /opt/sanroman` falla, no improvises otra ruta: localiza el checkout autorizado o confirma si aun no fue clonado. Para tareas largas usa `tmux` o una sesion persistente, de modo que una caida SSH no deje el despliegue a medias.

### 13.1 Seguridad base

1. Accede por llave y cambia cualquier contrasena temporal expuesta.
2. Crea un usuario sudo sin root directo.
3. Pruebalo en otra terminal antes de deshabilitar password y root por SSH.
4. Activa UFW solo con SSH, HTTP, HTTPS y puertos GPS necesarios.
5. Configura actualizaciones de seguridad, zona horaria y NTP.
6. Habilita MFA en GitHub, Supabase, VPS, correo y DNS.

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 5002/tcp   # solo Baanool por proxy
sudo ufw allow 5014/tcp   # solo SinoTrack por proxy
sudo ufw enable
```

No abras PostgreSQL, `3000`, `8080`, `8082` o `8088` si un proxy/red privada puede cubrirlos. El Compose publica puertos web en todas las interfaces; antes de produccion cambia bindings a loopback, por ejemplo `127.0.0.1:8080:80`.

### 13.2 Codigo

```bash
sudo mkdir -p /opt/sanroman
sudo chown $USER:$USER /opt/sanroman
git clone https://github.com/Yochi22/transporte-san-roman.git /opt/sanroman
cd /opt/sanroman
git checkout main
```

En repositorio privado usa deploy key de solo lectura, nunca un token en la URL.

### 13.3 Secretos

Crea `/opt/sanroman/backend/.env` con valores reales y nuevos:

```env
NODE_ENV=production
PORT=3000
TRUST_PROXY=1
DATABASE_URL=postgresql://...
DIRECT_URL=postgresql://...
JWT_SECRET=GENERAR_64_O_MAS_CARACTERES_ALEATORIOS
JWT_EXPIRES_IN=8h
FRONTEND_URL=https://panel.example.com
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=CLAVE_INICIAL_UNICA
DEMO_PUBLIC_WHATSAPP_QR=false
WHATSAPP_AUTH_PATH=/app/.whatsapp-auth
GPS_WEBHOOK_TOKEN=TOKEN_LARGO_ALEATORIO
TRACCAR_SYNC_ENABLED=false
DIAS_RETENCION_REPORTES=5
DIAS_RETENCION_RETORNABLES=30
GEMINI_API_KEY=...
```

Ejecuta `chmod 600 backend/.env`. Crea `/opt/sanroman/.env` solo si se usa SinoTrack, tambien con permisos `600`.

#### Como modificar `.env` por SSH

Archivos que no deben confundirse:

| Archivo | Contenido | Consumidor |
|---|---|---|
| `/opt/sanroman/backend/.env` | App, BD, auth, WhatsApp, Gemini, GPS y tasa | `backend` |
| `/opt/sanroman/.env` | Espejo/debug SinoTrack | Compose Traccar |
| `/opt/sanroman/traccar/conf/traccar.xml` | Protocolos, H2 y webhook | Traccar; no es `.env` |
| Configuracion reverse proxy | Dominio y TLS | Caddy/Nginx del host |

Antes de editar, confirma servidor, ruta y Git:

```bash
hostname
whoami
cd /opt/sanroman
pwd
git status --short
```

Haz una copia restringida fuera del repositorio. Esa copia tambien contiene secretos:

```bash
sudo install -d -m 700 /root/sanroman-env-backups
sudo cp --preserve=mode,timestamps backend/.env /root/sanroman-env-backups/backend.env.before-change
```

Edita con `nano` o `sudoedit`, nunca con un comando que deje el secreto en el historial:

```bash
nano /opt/sanroman/backend/.env
```

En Nano: `Ctrl+O`, Enter para guardar y `Ctrl+X` para salir. Protege el archivo:

```bash
chmod 600 /opt/sanroman/backend/.env
```

Para SinoTrack:

```bash
nano /opt/sanroman/.env
chmod 600 /opt/sanroman/.env
```

Reglas de formato:

- Una variable por linea: `NOMBRE=valor`.
- Sin espacios alrededor de `=`.
- Usa comillas si hay espacios o `#`.
- No agregues comentarios al final de un secreto.
- En URLs PostgreSQL, codifica caracteres especiales de usuario/contrasena.
- No reutilices `JWT_SECRET` como `GPS_WEBHOOK_TOKEN`.
- `GPS_WEBHOOK_TOKEN` debe coincidir exactamente con el webhook Traccar.
- No reemplaces todo el archivo para cambiar una sola variable.

Genera secretos nuevos y guardalos inmediatamente en un gestor:

```bash
openssl rand -hex 64
```

No pegues la salida en tickets, Git, logs ni conversaciones. Lista solo nombres, sin valores:

```bash
grep -E '^[A-Za-z_][A-Za-z0-9_]*=' backend/.env | cut -d= -f1 | sort
```

Claude nunca debe ejecutar `cat backend/.env`, imprimir `docker compose config` sin `--quiet`, mostrar el entorno del contenedor ni incluir valores en su respuesta. Debe comprobar presencia, longitud o conectividad sin revelar el valor.

Valida Compose sin imprimir la configuracion expandida:

```bash
cd /opt/sanroman
sudo docker compose config --quiet
sudo docker compose -f docker-compose.traccar.yml config --quiet
```

Despues de cambiar `backend/.env`, `docker compose restart` no basta: reiniciar conserva las variables con las que se creo el contenedor. Recrea backend y vigila su healthcheck:

```bash
cd /opt/sanroman
sudo docker compose up -d --force-recreate backend
sudo docker compose ps
sudo docker compose logs --tail=100 backend
```

Si el backend no queda `healthy`, restaura la copia restringida, conserva permiso `600` y vuelve a recrearlo. No publiques valores de error que contengan URLs o credenciales.

Si cambia una variable `VITE_*`, reconstruye frontend porque Vite la incorpora durante build. El frontend actual no necesita las variables Supabase antiguas:

```bash
sudo docker compose build frontend
sudo docker compose up -d --force-recreate frontend
```

Despues de cambiar `/opt/sanroman/.env`, recrea solo el proxy SinoTrack:

```bash
sudo docker compose -f docker-compose.traccar.yml up -d --force-recreate tcp-tee-sinotrack
sudo docker compose -f docker-compose.traccar.yml logs --tail=100 tcp-tee-sinotrack
```

Despues de cambiar `traccar.xml`, reinicia Traccar:

```bash
sudo docker compose -f docker-compose.traccar.yml restart traccar
sudo docker compose -f docker-compose.traccar.yml logs --tail=150 traccar
```

Matriz rapida de aplicacion:

| Cambio | Accion minima |
|---|---|
| `backend/.env` | Recrear `backend` |
| Codigo backend | Build, migracion si aplica, recrear `backend` |
| Codigo frontend | Build y recrear `frontend` |
| `.env` raiz SinoTrack | Recrear `tcp-tee-sinotrack` |
| `traccar.xml` | Reiniciar `traccar` |
| `frontend/nginx.conf` | Build y recrear `frontend` |
| Proxy HTTPS del host | Validar configuracion y recargar proxy |

Nunca edites secretos localmente para luego subirlos con Git. Tampoco uses `scp` para reemplazar todo `/opt/sanroman`: el codigo llega por Git y los secretos se administran separadamente en el VPS.

### 13.4 Traccar

`traccar/conf/traccar.xml` contiene placeholders. `forward.url` debe apuntar al dominio real y usar el mismo `GPS_WEBHOOK_TOKEN` del backend. No confirmes el token en Git.

El XML montado pertenece al repositorio y no interpola entorno. Un secreto en el checkout puede generar conflictos/exposicion. La mejora recomendada es montar una copia fuera del repo o generarla durante despliegue. Hasta implementarlo, revisa `git status` y nunca hagas commit del XML real.

```bash
cd /opt/sanroman
docker compose -f docker-compose.traccar.yml config --quiet
docker compose -f docker-compose.traccar.yml up -d
docker compose -f docker-compose.traccar.yml ps
docker compose -f docker-compose.traccar.yml logs --tail=150 traccar tcp-tee-baanool tcp-tee-sinotrack
```

### 13.5 Migraciones

La imagen final elimina dependencias de desarrollo y puede no incluir Prisma CLI. No dejes que `npx prisma` descargue una version mayor incompatible. Usa la version fijada:

```bash
cd /opt/sanroman
docker compose build backend
docker compose run --rm backend npx --yes prisma@5.22.0 migrate deploy
```

Confirma exito antes de iniciar codigo nuevo. Para despliegue offline, ajusta primero Dockerfile con una etapa de migracion que incluya Prisma fijado.

Para el modulo Empresas, la migracion esperada es `20260930150000_add_companies_and_loading_sites`. Es aditiva: crea `empresas` y `empresas_sedes`, agrega referencias nullable a `viajes` y `paradas`, indices, claves foraneas y proteccion RLS/grants. No necesita variables de entorno nuevas ni rellena viajes antiguos. Despliega primero la migracion y despues recrea backend/frontend; el codigo nuevo consulta estas tablas desde el arranque.

Estado verificado el 30 de septiembre de 2026: esta migracion ya fue aplicada en la base Supabase de produccion, figura terminada y no revertida en `_prisma_migrations`, y el despliegue `32e1a9e` quedo activo en el VPS. Las tablas tienen RLS y no exponen grants a `PUBLIC`, `anon` o `authenticated`.

Validacion posterior especifica:

1. Crea una empresa de prueba y dos sedes desde el panel.
2. Agenda un viaje seleccionando empresa y una sede de carga.
3. Confirma en el detalle que aparecen empresa, sede, lugar y ciudad.
4. Comprueba el filtro de empresa en activos, finalizados y liquidaciones.
5. Inactiva la empresa y confirma que desaparece del agendamiento, pero permanece visible en el viaje historico.
6. Reactivala o elimina los datos de prueba solo si no tienen historial real asociado.

Para el rol `CHOFER`, la migracion esperada es `20260930160000_add_chofer_role_and_report_origin`. Es aditiva: agrega el valor `CHOFER` a `Rol`, afloja `usuarios.email` a nullable, agrega `usuarios.username` y `usuarios.chofer_id` (unicos, FK a `choferes` con `ON DELETE CASCADE`), el tipo `OrigenReporte` y `reportes_chofer.origen` (default `WHATSAPP`). No rellena datos ni necesita variables de entorno nuevas. Validacion especifica tras desplegar:

1. Crea un chofer de prueba y usa "Crear acceso" en Recursos; copia la clave temporal mostrada (no se repite).
2. Inicia sesion con esa cedula/clave en un navegador aparte y confirma que entra a la vista de chofer, no al panel admin.
3. Con un viaje `EN_CURSO` asignado, recorre Cargando -> Carga lista -> Descargando -> Descarga lista -> Regresamos/Disponible y confirma en el panel admin (otra sesion) que las paradas cambian en vivo y que el reporte aparece con origen `App`.
4. Envia tambien un reporte por WhatsApp sobre el mismo chofer/viaje y confirma que ambos canales conviven sin pisarse.
5. Prueba "Revocar acceso" y confirma que la sesion del chofer muere de inmediato (401 en su siguiente accion).
6. Elimina el chofer/usuario de prueba solo si no generaron historial real.

Para el modulo de combustible, la migracion esperada es `20261109120000_add_fuel_control_module`. Es aditiva: crea `configuraciones_combustible_camion`, `tanques_combustible`, `puntos_calibracion_tanque`, `controles_combustible` y `eventos_combustible`, los enums `EstadoControlCombustible`, `TipoEventoCombustible` y `ClasificacionRendimiento`, con RLS habilitado y sin grants a `PUBLIC`/`anon`/`authenticated`. No rellena datos ni necesita variables de entorno nuevas; ninguna tabla existente se modifica. Validacion especifica tras desplegar:

1. Desde Combustible > Configuracion de unidades (ADMIN), configura 1-2 tanques con al menos 2 puntos de calibracion cada uno y los umbrales de rendimiento para una unidad real con viaje activo.
2. Desde la app de un chofer con viaje en curso usando esa unidad, abre un control de combustible con odometro y varilla inicial; confirma en el panel admin (Combustible > Controles activos) que aparece con los litros calculados.
3. Registra una recarga desde la app del chofer; confirma que aparece en el detalle del control en el panel admin.
4. Con dos unidades activas con controles abiertos, registra una transferencia de una a otra y confirma que aparece el evento espejo (ENTRADA) en el control de la unidad destino.
5. Cierra el control desde la app del chofer con la lectura final; confirma a mano el calculo de km recorridos, consumo neto, rendimiento y clasificacion contra los umbrales configurados, y que aparece en Combustible > Historico.
6. Si el control cierra en clasificacion CRITICO, confirma que aparece el aviso dentro del modulo de Combustible (no en el resumen de alertas operativas).
7. Confirma que un viaje se puede cerrar/liquidar normalmente sin haber tocado el control de combustible, y viceversa.
8. Elimina los datos de prueba (configuracion, control y eventos) solo si no representan operacion real.

Para el rol `COMBUSTIBLE_TALLER`, la migracion esperada es `20261110230000_add_combustible_taller_role`. Es aditiva: agrega el valor `COMBUSTIBLE_TALLER` a `Rol` (`ALTER TYPE ... ADD VALUE IF NOT EXISTS`). No rellena datos ni necesita variables de entorno nuevas; ninguna tabla existente se modifica. Validacion especifica tras desplegar:

1. Desde Usuarios (ADMIN), crea un usuario con rol "Combustible y Taller" y copia su clave inicial.
2. Inicia sesion con ese usuario en un navegador aparte y confirma que el menu solo muestra Combustible, Taller y Recursos (sin Viajes, Archivo, Reportes, Retornables, Agendamiento, Empresas, Usuarios ni Liquidaciones).
3. Confirma que puede abrir/cerrar un control de combustible, registrar un evento, editar la configuracion de tanques/umbrales de una unidad, y crear/completar una entrada de taller.
4. Confirma que no puede crear/editar/inactivar choferes o camiones (solo lectura en Recursos) y que la API responde 403 si se fuerza una llamada a `/api/viajes`, `/api/empresas`, `/api/retornables` o `/api/gastos`.
5. Confirma que `OPERACIONES` y `ADMIN` siguen funcionando exactamente igual que antes (el cambio es aditivo sobre los middlewares existentes).
6. Elimina el usuario de prueba solo si no generaron historial real.

Para los vencimientos de documentos, la migracion esperada es `20261114120000_add_document_expirations`. Es aditiva: crea `documentos_vencimiento` con RLS habilitado y sin grants a `PUBLIC`/`anon`/`authenticated`; ninguna tabla existente se modifica y no necesita variables de entorno nuevas. La exportacion a Excel no toca la base. Validacion especifica tras desplegar:

1. En Recursos confirma el selector Choferes / Unidades / Vencimientos (una sola vista a la vez).
2. Abre los documentos de una unidad (icono de documento en su fila), agrega uno con fecha de hace unos dias y confirma: marca roja junto a la placa, contador rojo en "Recursos" del menu y aviso en Resumen.
3. Usa "Renovar" para ponerle una fecha futura y confirma que la alerta desaparece.
4. En Vencimientos prueba los filtros por estado y por rango de fechas.
5. Con un usuario `OPERACIONES` confirma que ve los documentos pero no puede agregarlos ni renovarlos.
6. Usa "Exportar a Excel" con un rango corto, abre el archivo y confirma hojas, fechas en hora de Venezuela y montos. Con `OPERACIONES` confirma que no aparecen Gastos ni Liquidaciones.
7. Elimina los documentos de prueba.

Carga inicial de vencimientos desde la hoja de la oficina. El archivo JSON se genera a partir del Excel, contiene datos personales y se copia al VPS fuera del repositorio (por ejemplo `/root/vencimientos.json`, permisos `644`: el contenedor del backend corre sin privilegios y necesita leerlo; `/root` ya lo protege). No uses `--remove-orphans` ante el aviso de contenedores huerfanos: son Traccar y los proxies GPS, que viven en otro Compose. El script solo simula mientras no reciba `--aplicar`: lee la base y lista que choferes (por nombre, o por `cedula` si la fila la trae) y unidades (por placa) coinciden, cuales no, y cuantos documentos crearia o cambiaria.

```bash
cd /opt/sanroman
docker compose run --rm -v /root/vencimientos.json:/tmp/vencimientos.json:ro backend node scripts/importar_vencimientos.js /tmp/vencimientos.json
docker compose run --rm -v /root/vencimientos.json:/tmp/vencimientos.json:ro backend node scripts/importar_vencimientos.js /tmp/vencimientos.json --aplicar
```

Revisa la simulacion antes de aplicar, en especial las coincidencias marcadas como parciales. La carga es repetible: no duplica documentos y solo actualiza los que tengan otra fecha. Borra el JSON del VPS al terminar.

Para la foto de relacion de gastos, la migracion esperada es `20261116233000_add_relacion_gastos_foto`. Es aditiva: agrega `viajes.relacion_gastos_archivo` y `viajes.relacion_gastos_subida_at` (ambas nullable); ninguna tabla existente se modifica ni se rellenan datos. Requiere ademas, por primera vez en este modulo, **un volumen Docker nuevo** (`relacion_gastos`) y la variable `RELACION_GASTOS_PATH`: sin eso el backend igual arranca, pero las fotos se escribirian dentro del contenedor y se perderian en el siguiente `--force-recreate`. Validacion especifica tras desplegar:

Nginx conserva `client_max_body_size 100k` como limite general, pero la ruta exacta `POST /api/mi/viaje/:id/relacion-gastos` tiene una excepcion de `2m` en `frontend/nginx.conf`. No retires esa excepcion: la app reduce la foto a 1400 px y apunta a ~350 KB (`frontend/src/lib/imagenes.js`; nunca envia mas de 1.1 MB) y Multer aplica despues el tope efectivo de 1.2 MB. Sin ella, las fotos tomadas desde celulares son rechazadas por Nginx con 413 antes de llegar al backend.

1. Confirma que el volumen existe: `docker volume ls | grep relacion_gastos` (lo crea `docker compose up` solo, al estar declarado en `docker-compose.yml`).
2. Desde la app de un chofer con un viaje `EN_CURSO`, marca "Disponible": confirma que pide la foto antes de habilitar las ubicaciones, que la sube (toma unos segundos en comprimir) y que el reporte `LIBRE` se envia despues.
3. En el panel admin, abre ese viaje y confirma que la foto aparece en "Relacion de gastos del chofer", con su fecha.
4. Intenta liquidar el viaje y confirma que la foto sigue visible despues de liquidado.
5. Prueba que un `OPERACIONES` no ve esa seccion (es admin-only) pero el chofer si puede resubir la foto mientras el viaje no este liquidado, y que falla con 409 si ya esta liquidado.
6. Verifica que una imagen de mas de ~1.2 MB (sin comprimir, por ejemplo subida fuera de la app) se rechaza con 413 antes de escribirse a disco.
7. Elimina el viaje/chofer de prueba solo si no representan operacion real; si quieres limpiar el archivo sin esperar la depuracion automatica, hazlo por `docker compose exec backend sh -c "rm /app/.relacion-gastos/<archivo>"` y pon a `null` el campo en la base, nunca borres la carpeta completa.

Para los pasos nuevos del chofer, la migracion esperada es `20261208120000_add_parada_pasos_chofer`. Es aditiva: agrega el valor `ESPERANDO_DOCUMENTOS` a `TipoReporte` y las columnas nullable `paradas.inicio_at`, `documentos_at` y `salida_at`; no rellena datos ni necesita variables nuevas. Validacion especifica tras desplegar:

1. Con un chofer y un viaje de prueba (carga y descarga), recorre en la app todos los pasos de la carga, incluida "Esperando documentos", y confirma que la descarga se muestra solo despues de "En ruta hacia el destino".
2. En el panel, abre el viaje y confirma las horas de llegada, inicio, documentos y salida en cada parada.
3. Prueba "Saltar y marcar" en la llegada de la descarga.
4. Termina con "Regresamos / Disponible": la foto se toma desde el recuadro grande y se ve en miniatura antes de confirmar.
5. Elimina el viaje y chofer de prueba solo si no representan operacion real.

Para la alarma de espera en la descarga, la migracion esperada es `20261230150000_add_alarma_espera_descarga`. Es aditiva: agrega `paradas.alarma_apagada_nivel` (entero, por defecto 0), `alarma_apagada_at` y `alarma_apagada_por_nombre` (nullable); no rellena datos ni necesita variables nuevas. Despliega migracion, backend y frontend juntos. Validacion especifica tras desplegar: con un viaje de prueba marca "Llegue al sitio" en la descarga, corrige a mano `paradas.llegada_at` a hace 2 h 5 min y confirma el aviso rojo con sonido en dos paneles; "Apagar alarma" en uno calla a ambos; llevala a 4 h 5 min y confirma que vuelve a sonar; "Empieza la descarga" en la app quita la marca.

Para separar viajes por cerrar y por liquidar, la migracion esperada es `20261230120000_add_cierre_viaje`. Es aditiva: agrega `viajes.cerrado_at`, `cerrado_motivo` y `cerrado_por_nombre` (nullable) y rellena los viajes existentes: liquidados (`LIQUIDADO`); terminados con el retorno ya cerrado, con foto, con un `LIBRE` del chofer posterior a terminar o con otro viaje agendado despues (`DISPONIBLE` o `NUEVO_VIAJE`). Los demas terminados quedan por cerrar. No necesita variables nuevas. Despliega migracion, backend y frontend juntos: el panel nuevo lee `cerradoAt`. Validacion especifica tras desplegar: Resumen muestra Por cerrar y Por liquidar; en Viajes, "Cerrar y enviar a liquidar" mueve un viaje de Por cerrar a Pendientes de liquidacion; un chofer con un viaje cerrado sin foto ve "Por liquidar" en rojo con "1 foto pendiente".

Para el estado Retornando, la migracion esperada es `20261222120000_add_retorno_viaje`. Es aditiva: agrega el valor `RETORNANDO` a `TipoReporte` y las columnas nullable `viajes.retorno_inicio_at`, `retorno_destino`, `retorno_fin_at` y `retorno_cierre`; no rellena datos ni necesita variables nuevas. Despliega migracion, backend y frontend juntos. Validacion especifica tras desplegar:

1. Con un chofer y un viaje de prueba, termina la descarga en la app y usa "Inicio el retorno" eligiendo TSR2: el Resumen muestra la unidad en la tarjeta Retornando (no en TSR2 ni en viaje) y el detalle del viaje dice "Retornando a TSR2 desde ...".
2. Envia una novedad desde la app: el chofer sigue `EN_RUTA`.
3. Marca "Llegamos / Disponible": la unidad pasa a la sede elegida y el viaje queda por liquidar.
4. Repite hasta el retorno y agenda otro viaje a ese chofer: el retorno anterior se cierra solo.
5. Por WhatsApp prueba "vamos de regreso a tsr2" despues de la descarga y "llegue a tsr" al final.
6. Elimina los viajes y el chofer de prueba solo si no representan operacion real.

Para la revision y huella de combustible, la migracion esperada es `20261221120000_add_fuel_control_review_audit`. Es aditiva: agrega `controles_combustible.revisado_at`, `revisado_por_id` y `revisado_por_nombre` (nullable), el enum `AccionHuellaCombustible` y la tabla `huellas_control_combustible` con RLS y sin grants a `PUBLIC`/`anon`/`authenticated`. No rellena datos ni necesita variables nuevas. Despliega migracion, backend y frontend juntos: el backend nuevo consulta la tabla al listar controles. Validacion especifica tras desplegar:

1. Con `OPERACIONES`, en Combustible > Historico abre un control cerrado y usa "Corregir cierre": cambia solo los litros de un tanque y confirma que cambian litros finales, consumo y rendimiento, y que aparece en "Huella" con tu nombre y el valor anterior.
2. Corrige solo el odometro final y luego solo los cm de un tanque; confirma una huella por cada correccion.
3. Usa "Marcar revisado": la columna Revision muestra tu nombre y desaparecen "Corregir cierre" y "Marcar revisado".
4. Con `ADMIN`, usa "Quitar revision" y confirma la huella; vuelve a marcarlo.
5. En Nivel actual por unidad, busca esa unidad y confirma el mismo estado de revision.
6. Exporta a Excel combustible y confirma las columnas Correcciones, Revisado por y Revisado.

### 13.6 Aplicacion

```bash
cd /opt/sanroman
docker compose up -d --build
docker compose ps
docker compose logs --tail=150 backend frontend
```

El healthcheck de Compose valida `/health` dentro del backend. `docker compose ps` debe mostrar `healthy`. No uses `http://127.0.0.1:8080/health` como unica prueba: Nginx puede devolver la SPA.

### 13.7 DNS y HTTPS

Crea un registro `A` hacia el VPS. Coloca Caddy, Nginx o proxy del proveedor delante de `127.0.0.1:8080` y emite TLS.

```caddyfile
panel.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

El proxy debe conservar Host, `X-Forwarded-Proto` y WebSocket upgrade. `FRONTEND_URL` debe ser exactamente `https://panel.example.com`. Restringe Traccar por VPN, IP o autenticacion adicional.

El frontend ya sirve `manifest.webmanifest` y `sw.js` (ver `frontend/public/`) para que el panel sea instalable como PWA en el celular de los choferes. Mientras el VPS siga por IP sin TLS, la mayoria de navegadores moviles (Chrome/Android incluido) no registran el Service Worker ni ofrecen "Agregar a pantalla de inicio" fuera de `localhost`. No hace falta tocar nada del codigo: en cuanto quede el dominio con HTTPS de este apartado, la instalabilidad se activa sola.

### 13.8 Validacion inicial

1. Comprueba healthcheck y login.
2. Elimina `ADMIN_PASSWORD` y recrea backend.
3. Vincula WhatsApp y prueba persistencia tras reinicio.
4. Crea una unidad piloto con IMEI real.
5. Crea en Traccar el mismo IMEI como `uniqueId`.
6. Migra un solo GPS y valida Traccar, panel y plataforma original.
7. Confirma comandos remotos originales.
8. Ejecuta el chequeo productivo.
9. Realiza y restaura una copia de prueba antes de incorporar la flota.

### 13.9 Nuevo equipo de trabajo

Objetivo: habilitar una segunda computadora para desarrollar y desplegar sin afectar la que ya funciona. No se revoca ni se modifica nada del equipo actual; todo lo de esta seccion es aditivo.

1. Prerrequisitos en el equipo nuevo: Git, Node.js 20, Docker Desktop (solo si se correra Traccar local).
2. Clonar el repositorio:

```bash
git clone https://github.com/Yochi22/transporte-san-roman.git
```

3. Configurar acceso a GitHub desde el equipo nuevo (llave SSH propia agregada a la cuenta de GitHub, o un token personal) para poder hacer `git push`. No reutilices la llave SSH del VPS para esto; son credenciales distintas.
4. Generar una llave SSH **nueva y propia de ese equipo** para el VPS. Nunca copies la llave privada existente entre computadoras:

```powershell
$key = Join-Path $env:USERPROFILE '.ssh\sanroman_vps_ed25519'
ssh-keygen -t ed25519 -a 64 -f $key -C "sanroman-equipo-2"
Get-Content ($key + '.pub')
```

5. Agregar esa clave publica nueva a `~/.ssh/authorized_keys` del VPS **sin tocar las que ya existen** (se agrega, nunca se reemplaza el archivo):

```bash
echo "PEGAR_AQUI_LA_CLAVE_PUBLICA_NUEVA" >> ~/.ssh/authorized_keys
```

6. Confirmar acceso desde el equipo nuevo: `ssh -i ~/.ssh/sanroman_vps_ed25519 root@104.251.219.40`. El equipo original sigue entrando exactamente igual que antes.
7. Los secretos (`backend/.env`, `.env` raiz de SinoTrack, `traccar/conf/traccar.xml` real) **nunca viajan por Git ni por copia entre computadoras**. Viven unicamente en el VPS. El despliegue desde el equipo nuevo se hace por SSH directamente sobre el checkout `/opt/sanroman`, igual que en la seccion 14; no hace falta subir ni bajar ningun `.env` para desplegar.
8. Para desarrollar localmente en el equipo nuevo, crea tu propio `backend/.env` local (nunca el del VPS) siguiendo la tabla de la seccion 11. Antes de copiar `DATABASE_URL`/`DIRECT_URL` del equipo original, ten presente que ese `.env` local **apunta hoy al mismo proyecto Supabase de produccion** (puerto `6543`, pooler de transacciones) y no a una base de prueba separada: cualquier dato que crees o borres en desarrollo local es dato real de produccion. Mientras no exista una base de desarrollo aparte, ten el mismo cuidado en el equipo nuevo que en el original al correr el backend en local.

**Regla explicita sobre migraciones, valida para cualquier equipo o herramienta (Claude Code, DeepSeek u otra) que trabaje sobre este repositorio:** `npx prisma migrate deploy` nunca se corre contra un `backend/.env` local, sin importar la maquina. Siempre se aplica desde el checkout del VPS, por SSH, con el flujo de la seccion 13.5/14 (migracion revisada a mano, version de Prisma fijada, backend recreado y verificado despues). La razon es que no existe hoy una base de desarrollo separada: toda `DATABASE_URL`/`DIRECT_URL` que exista en cualquier `.env`, en cualquier equipo, apunta a la misma Supabase de produccion, asi que una herramienta con esas credenciales en un `.env` local tiene la misma capacidad de alterar el esquema real que el camino por VPS, pero sin la revision ni el registro que da ese camino. Antes de ejecutar una migracion desde una maquina nueva o una herramienta distinta, confirma que se esta haciendo por SSH contra `/opt/sanroman`, no contra credenciales locales.
9. Validar el flujo de despliegue continuo (seccion 14) desde el equipo nuevo: `git status`, `git fetch`, `git pull --ff-only`, build y recreate, sin que pida contrasena y sin que ningun secreto aparezca en pantalla.

## 14. Despliegue continuo

Antes: arbol limpio o cambios conocidos, backup reciente, variables nuevas creadas, migracion revisada y rollback definido.

```bash
cd /opt/sanroman
git status --short
git fetch origin
git log --oneline HEAD..origin/main
git pull --ff-only origin main
docker compose build backend frontend
docker compose run --rm backend npx --yes prisma@5.22.0 migrate deploy
docker compose up -d --force-recreate backend frontend
docker compose ps
docker compose logs --tail=200 backend frontend
```

Si cambia Traccar/proxy:

```bash
docker compose -f docker-compose.traccar.yml config --quiet
docker compose -f docker-compose.traccar.yml up -d --build
docker compose -f docker-compose.traccar.yml logs --tail=200 traccar tcp-tee-baanool tcp-tee-sinotrack
```

Nunca uses `git reset --hard`, `docker compose down -v`, `docker system prune --volumes` ni recrees volumenes en un despliegue normal.

## 15. Rollback

Codigo sin migracion incompatible:

```bash
cd /opt/sanroman
git log --oneline -10
git checkout ID_COMMIT_ANTERIOR
docker compose up -d --build --force-recreate backend frontend
```

Luego vuelve a rama/etiqueta normal; no dejes detached HEAD indefinidamente.

Una migracion no se revierte bajando codigo. Si elimina o transforma datos, exige SQL probado o restauracion. Prefiere migraciones aditivas: agrega nullable/default, despliega codigo compatible, migra datos y retira lo antiguo en otro ciclo.

Rollback GPS:

- Conserva host, puerto, APN y comando originales.
- Migra una unidad, luego grupo pequeno, finalmente el resto.
- Si falla, devuelve el equipo al destino original con el comando de ese modelo.
- No asumas que comandos Baanool y SinoTrack son intercambiables.

## 16. Backups

Debe existir retencion, cifrado, copia externa y restauracion periodica. Respalda:

- PostgreSQL operacional mediante proveedor/herramienta oficial.
- `traccar_data` con Traccar detenido o metodo consistente.
- `whatsapp_auth`, cifrado y muy restringido.
- `relacion_gastos`: fotos vigentes (viajes aun no liquidados, o liquidados hace menos de `DIAS_RETENCION_RELACION_GASTOS`). Se autodepura sola con el tiempo; no hace falta retenerla indefinidamente, pero si se pierde antes de que el admin liquide, se pierde el respaldo del pago de ese viaje.
- Reverse proxy y configuracion Traccar externa.
- Inventario de IMEI, destino original y configuracion por equipo.

No guardes backups en Git. No son validos hasta restaurarlos en entorno aislado. Una sesion WhatsApp restaurada puede estar invalidada y requerir QR nuevo.

## 17. Diagnostico

```bash
docker compose ps
docker compose logs --tail=200 backend frontend
docker compose -f docker-compose.traccar.yml ps
docker compose -f docker-compose.traccar.yml logs --tail=200 traccar tcp-tee-baanool tcp-tee-sinotrack
```

### Panel no abre

- Si `docker compose ps -a` muestra `frontend` en `Created` (no `Up`), arranco antes de que `backend` quedara `healthy`: `docker compose up -d frontend`. Caddy devuelve 502 mientras tanto.
- Comprueba DNS, certificado, proxy y `8080` loopback.
- Comprueba healthcheck backend y logs frontend.
- No abras CORS indiscriminadamente.

### Login funciona, Socket.IO falla

- Proxy debe soportar WebSocket upgrade.
- Origen debe coincidir exactamente con `FRONTEND_URL`.
- Cookie Secure requiere HTTPS.

### WhatsApp pide QR constantemente

- Verifica volumen `whatsapp_auth` y `WHATSAPP_AUTH_PATH`.
- Confirma permisos y una sola instancia usando la sesion.
- No borres volumen sin aceptar perdida de vinculacion.

### GPS llega al proxy, no a Traccar

- Revisa bytes y conectividad al primario.
- Activa `DEBUG_HEX` solo temporalmente.
- Confirma protocolo, puerto interno e IMEI.
- Crea dispositivo Traccar con `uniqueId` exacto.

### Traccar ve GPS, panel no

- Revisa `forward.url`, token y respuesta HTTP.
- Confirma `gpsImei` exacto en `camiones`.
- Si usa polling, revisa URL, credenciales y logs `Traccar sync`.
- Un IMEI desconocido devuelve 404; no crea camion automaticamente.

### Plataforma original pierde equipo

- Comprueba mirror y `RESPONSE_SOURCE=mirror`.
- Revierte al destino original si la operacion queda en riesgo.

No registres payloads completos de produccion. Enmascara IMEI, telefonos, JID, tokens y PII.

## 18. Convenciones de implementacion

### Backend

- Rutas -> controladores -> servicios -> Prisma.
- Controladores manejan HTTP; reglas/transacciones viven en servicios.
- Usa `ok` y middleware global de errores.
- Valida tipos, rangos, longitud y estados antes de escribir.
- Usa transacciones cuando varias entidades deben cambiar juntas.
- Usa `utils/prismaSelects.js` para evitar filtrar campos sensibles.
- Conserva limites y paginacion.
- Evita SQL inseguro; limita cualquier SQL dinamico a entradas internas.

### Frontend

- Conserva same-origin y `withCredentials`.
- Mutaciones usan Axios con cabecera CSRF.
- Usa Lucide y titulos accesibles.
- Usa tablas para volumen, modales para alta/edicion y drawer para viaje.
- El agendamiento usa selector de empresa con busqueda interna. No lo reemplaces por un `select` largo sin busqueda.
- El selector de sede solo ofrece sedes activas de la empresa elegida; al cambiar de empresa limpia una sede anterior incompatible.
- Viajes y liquidaciones conservan la opcion global `Todas las empresas` y la opcion historica `Sin empresa`.
- Cada tarjeta de viaje activo muestra de forma visible `Empresa: <nombre>` entre el codigo del viaje y el chofer; los registros historicos usan `Empresa: Sin empresa`.
- El panel Empresas es exclusivamente un catalogo operativo: alta, busqueda, estado, sedes y acciones. No muestra metricas generales ni por empresa; esos analisis pertenecen a Viajes o Archivo logistico.
- Evita cards decorativas, gradientes, heroes y texto instructivo innecesario.
- Mantiene iPhone/escritorio y evita desbordes de nombres, rutas y montos.
- Recursos muestra una sola vista a la vez mediante un selector (Choferes, Unidades, Vencimientos); no vuelvas a poner paneles lado a lado. Los vencimientos no tienen item propio en el menu lateral: viven dentro de Recursos, con contador en ese item.
- Los componentes nuevos van en `frontend/src/components/` y los avisos compartidos (SweetAlert) en `frontend/src/lib/alerts.js`, no dentro de `App.jsx`.
- Las cargas de datos en efectos asignan estado solo dentro de `.then/.catch/.finally` (ver `VencimientosView.jsx`); no llames `setState` de forma sincrona en el cuerpo del efecto.
- Si divides `App.jsx`, hazlo por dominio sin reescritura total incidental.

### Prisma

1. Edita `schema.prisma`.
2. Crea migracion nueva y descriptiva.
3. Revisa SQL, indices, defaults, nulos y datos existentes.
4. Ejecuta validate/generate.
5. Prueba en copia de base.
6. Actualiza selects, servicio, API y UI.
7. Define orden de despliegue y rollback.

No uses scripts `apply_*_migration.js` antiguos como primera opcion si Prisma Migrate cubre el cambio. Conservalos porque documentan recuperaciones historicas.

## 19. Acciones peligrosas

Requieren confirmacion explicita y backup:

- `backend/scripts/reset_demo_data.js`, que borra operacion y exige `ALLOW_DEMO_RESET=true`.
- `backend/scripts/reset_viajes.js`: limpieza para arrancar en produccion. Por defecto solo simula y lista lo que borraria; con `ALLOW_TRIPS_RESET=true` y `--aplicar` borra viajes, paradas, unidades por viaje, reportes/novedades, gastos y fotos de relacion de gastos (en disco), y deja choferes `DISPONIBLE` y unidades `DISPONIBLE` (o `EN_TALLER` si tienen un trabajo de taller abierto) en `--ubicacion` (por defecto `TSR1`). Conserva choferes, unidades, asignaciones chofer-unidad, usuarios, empresas, retornables (pierden el vinculo al viaje), taller (salvo `--taller`), documentos, tanques y posicion GPS. Opcionales: `--combustible` (controles y eventos), `--taller` (todos los ingresos a taller; las unidades que estaban `EN_TALLER` quedan `DISPONIBLE`), `--recursos-prueba` (choferes `TEST-...` y unidades `TEST...` con todo lo suyo) y `--desvincular-unidades`. Correr siempre la simulacion y respaldar antes de aplicar.
- `DELETE`, `TRUNCATE`, migracion destructiva o limpieza masiva.
- Borrar `.whatsapp-auth` o `whatsapp_auth`.
- Borrar el volumen `relacion_gastos` o archivos dentro de el a mano (la depuracion automatica ya se encarga; borrar manualmente antes de tiempo deja viajes sin su respaldo de pago).
- Borrar `traccar_data` o migrar H2.
- Cambiar servidor/puerto de toda la flota GPS.
- Rotar tokens sin actualizar ambos extremos.
- Habilitar QR publico.
- Exponer bases o interfaces administrativas a Internet.

## 20. Checklist de entrega

- [ ] `git status` revisado y cambios ajenos preservados.
- [ ] Reglas de negocio afectadas identificadas.
- [ ] Roles y autorizacion comprobados.
- [ ] Validacion del servidor presente; no confiar solo en UI.
- [ ] Secretos/PII ausentes de codigo, logs y respuestas.
- [ ] Migracion nueva si cambia esquema.
- [ ] Filtros y estadisticas de empresa verificados si cambia agendamiento, cierre o liquidacion.
- [ ] Frontend lint/build ejecutado si aplica.
- [ ] Prisma validate/generate y sintaxis backend ejecutados si aplica.
- [ ] Flujo manual critico probado.
- [ ] Compatibilidad movil revisada si cambia UI.
- [ ] Despliegue y variables nuevas documentados.
- [ ] Rollback definido para cambios de riesgo.
- [ ] No quedan procesos de prueba, debug HEX ni QR publico activos.

## 21. Deuda tecnica conocida

- No hay suite automatizada.
- Baileys no ofrece garantias de Cloud API.
- Falta MFA de aplicacion y auditoria inmutable.
- Gastos se eliminan en vez de anularse.
- Traccar usa H2 y publica puertos web en Compose.
- El token webhook se inserta manualmente en XML.
- Prisma CLI no queda en imagen final; migracion es paso separado.
- `App.jsx` concentra demasiados dominios.
- No existe evento Socket.IO de posicion GPS.
- Documentos historicos contradicen partes de la implementacion.
- Hay mojibake en codigo/documentacion.
- Falta backup/restore automatizado y probado.
- Falta monitoreo externo, alertas y rotacion formal de logs.

Esta lista orienta decisiones; no autoriza un refactor total durante una tarea acotada.

## 22. Criterio de terminado

Una tarea no termina solo porque compila. Debe:

1. Respetar reglas operativas y permisos.
2. Preservar datos/compatibilidad o incluir migracion segura.
3. Funcionar en frontend, API e integraciones afectadas.
4. Haber sido verificada proporcionalmente al riesgo.
5. Incluir despliegue si cambia runtime, variables, base, proxy, WhatsApp o GPS.
6. Declarar riesgos o verificaciones no ejecutadas.
