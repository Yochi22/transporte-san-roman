const express = require('express')
const router = express.Router()
const ctrl = require('./combustible.controller')
const { autenticar, soloAdmin, rolesPermitidos } = require('../../middlewares/auth.middleware')

router.use(autenticar, rolesPermitidos('ADMIN', 'OPERACIONES', 'COMBUSTIBLE_TALLER'))

router.get('/configuracion/:camionId', ctrl.obtenerConfiguracion)
router.put('/configuracion/:camionId', rolesPermitidos('ADMIN', 'COMBUSTIBLE_TALLER'), ctrl.guardarConfiguracion)

router.get('/controles', ctrl.listarControles)
router.get('/controles/resumen', ctrl.obtenerResumen)
router.get('/nivel', ctrl.listarNiveles)
router.get('/nivel/:camionId', ctrl.obtenerNivelActual)
router.get('/controles/:id', ctrl.obtenerControl)
router.post('/controles', ctrl.abrirControl)
// ADMIN, operaciones y combustible/taller corrigen odometros y lecturas
// (tambien de un control cerrado) y marcan el check de revision, con huella.
// Un control revisado ya no se corrige; solo ADMIN quita el check.
router.patch('/controles/:id', ctrl.editarControl)
router.post('/controles/:id/revisar', ctrl.revisarControl)
router.delete('/controles/:id/revisar', soloAdmin, ctrl.anularRevision)
router.post('/controles/:id/eventos', ctrl.registrarEvento)
router.delete('/controles/:id/eventos/:eventoId', soloAdmin, ctrl.eliminarEvento)
router.post('/controles/:id/cerrar', ctrl.cerrarControl)

module.exports = router
