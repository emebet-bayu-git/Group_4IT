import assert from 'node:assert/strict'
import test from 'node:test'
import router from './dashboardRoutes.js'
import {
  acceptRegistrarIncomingResultTransfer,
  deleteRegistrarIncomingResultTransfer,
} from '../controllers/teacherController.js'

test('registers the transfer acceptance route with student and guardian photo parsing before its controller', () => {
  const routeLayer = router.stack.find((layer) => (
    layer.route?.path === '/registrar/result-transfers/:transferId/accept'
  ))
  assert.ok(routeLayer)

  const handlers = routeLayer.route.stack.map((layer) => layer.handle)
  assert.equal(handlers.length, 5)
  assert.equal(handlers[2].name, 'multerMiddleware')
  assert.equal(handlers[3].name, 'attachStudentPhotos')
  assert.equal(handlers[4], acceptRegistrarIncomingResultTransfer)
})

test('registers a Registrar-only incoming transfer deletion route', () => {
  const routeLayer = router.stack.find((layer) => (
    layer.route?.path === '/registrar/result-transfers/:transferId'
    && layer.route.methods.delete
  ))
  assert.ok(routeLayer)

  const handlers = routeLayer.route.stack.map((layer) => layer.handle)
  assert.equal(handlers.length, 3)
  assert.equal(handlers[2], deleteRegistrarIncomingResultTransfer)
})
