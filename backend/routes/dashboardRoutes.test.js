import assert from 'node:assert/strict'
import test from 'node:test'
import router from './dashboardRoutes.js'
import {
  acceptRegistrarIncomingResultTransfer,
  deleteRegistrarIncomingResultTransfer,
} from '../controllers/teacherController.js'
import { getAcademicHomeroomTeacher } from '../controllers/academicVicePrincipalController.js'
import {
  createUnitLeaderAssignment,
  deleteUnitLeaderAssignment,
  listUnitLeaderAssignments,
  updateUnitLeaderAssignment,
} from '../controllers/unitLeaderAssignmentController.js'
import {
  getTeacherAttendanceReports,
  getTeacherAttendanceRoster,
  submitTeacherAttendanceReport,
} from '../controllers/teacherAttendanceController.js'

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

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

test('registers Unit Leader teacher attendance routes and school-scoped report readers', () => {
  const expectedRoutes = [
    ['get', '/teacher-attendance/roster', getTeacherAttendanceRoster, ['Unit Leader', 'Teacher']],
    ['post', '/teacher-attendance/submit', submitTeacherAttendanceReport, ['Unit Leader', 'Teacher']],
    ['get', '/principal/teacher-attendance-reports', getTeacherAttendanceReports, null],
    ['get', '/school-admin/teacher-attendance-reports', getTeacherAttendanceReports, ['School Admin']],
  ]
  for (const [method, routePath, controller, roles] of expectedRoutes) {
    const route = router.stack.find((layer) => layer.route?.path === routePath && layer.route.methods[method])
    assert.ok(route, `${method.toUpperCase()} ${routePath} should be registered`)
    const handlers = route.route.stack.map((layer) => layer.handle)
    assert.equal(handlers[handlers.length - 1], controller)
    if (roles) {
      const authorize = handlers[1]
      for (const role of roles) {
        const response = createResponse()
        let nextCalled = false
        authorize({ user: { role } }, response, () => { nextCalled = true })
        assert.equal(nextCalled, true, `${role} should be authorized for ${routePath}`)
      }
      const response = createResponse()
      authorize({ user: { role: 'Registrar' } }, response, () => {})
      assert.equal(response.statusCode, 403)
    } else {
      assert.equal(handlers.length, 3)
      assert.equal(handlers[1].name, 'authorizePrincipalOrActing')
    }
  }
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

test('allows Unit Leaders on read-only schedule routes and homeroom Teachers on daily attendance routes', () => {
  const scheduleRoutes = ['/class-schedules/my', '/class-schedules/options']
  for (const routePath of scheduleRoutes) {
    const routeLayer = router.stack.find((layer) => layer.route?.path === routePath && layer.route.methods.get)
    assert.ok(routeLayer)
    const authorize = routeLayer.route.stack[1].handle
    const response = createResponse()
    let nextCalled = false
    authorize({ user: { role: 'Unit Leader' } }, response, () => { nextCalled = true })
    assert.equal(nextCalled, true, `${routePath} should authorize Unit Leaders`)
  }

  for (const [method, routePath] of [
    ['get', '/attendance/options'],
    ['get', '/attendance/roster'],
    ['put', '/attendance/daily'],
  ]) {
    const routeLayer = router.stack.find((layer) => layer.route?.path === routePath && layer.route.methods[method])
    assert.ok(routeLayer)
    const authorize = routeLayer.route.stack[1].handle
    const response = createResponse()
    let nextCalled = false
    authorize({ user: { role: 'Teacher' } }, response, () => { nextCalled = true })
    assert.equal(nextCalled, true, `${routePath} should authorize Teachers for scoped homeroom attendance`)
  }

  const reportsRoute = router.stack.find((layer) => (
    layer.route?.path === '/attendance/reports' && layer.route.methods.get
  ))
  const reportsAuthorize = reportsRoute.route.stack[1].handle
  const forbiddenResponse = createResponse()
  reportsAuthorize({ user: { role: 'Teacher' } }, forbiddenResponse, () => {})
  assert.equal(forbiddenResponse.statusCode, 403)
})

test('registers the scoped homeroom read route for Vice Principal, Principal, and School Admin', () => {
  const routeLayer = router.stack.find((layer) => (
    layer.route?.path === '/vice-principal/sections/:sectionId/homeroom'
    && layer.route.methods.get
  ))
  assert.ok(routeLayer)

  const handlers = routeLayer.route.stack.map((layer) => layer.handle)
  assert.equal(handlers.length, 3)
  assert.equal(handlers[0].name, 'authenticateUser')
  assert.equal(handlers[2], getAcademicHomeroomTeacher)

  for (const role of ['Vice Principal', 'Principal', 'School Admin']) {
    const response = createResponse()
    let nextCalled = false
    handlers[1]({ user: { role } }, response, () => { nextCalled = true })
    assert.equal(nextCalled, true, `${role} should be authorized to read homeroom assignments`)
  }
  const forbiddenResponse = createResponse()
  handlers[1]({ user: { role: 'Registrar' } }, forbiddenResponse, () => {})
  assert.equal(forbiddenResponse.statusCode, 403)
})

test('restricts Unit Leader assignments to Vice Principal and School Admin workspaces', () => {
  const expectedControllers = {
    get: listUnitLeaderAssignments,
    post: createUnitLeaderAssignment,
    put: updateUnitLeaderAssignment,
    delete: deleteUnitLeaderAssignment,
  }
  assert.equal(
    router.stack.some((layer) => layer.route?.path?.includes('/registrar/section-allocation/unit-leaders')),
    false,
    'Registrar assignment routes must not be registered'
  )

  for (const [method, controller] of Object.entries(expectedControllers)) {
    const routeSuffix = method === 'get' || method === 'post' ? '' : '/:id'
    const vicePrincipalRoute = router.stack.find((layer) => (
      layer.route?.path === `/vice-principal/unit-leader-assignments${routeSuffix}`
      && layer.route.methods[method]
    ))
    const adminRoute = router.stack.find((layer) => (
      layer.route?.path === `/admin/unit-leader-assignments${routeSuffix}`
      && layer.route.methods[method]
    ))
    assert.ok(vicePrincipalRoute, `Vice Principal ${method.toUpperCase()} assignment route should exist`)
    assert.ok(adminRoute, `School Admin ${method.toUpperCase()} assignment route should exist`)
    const vicePrincipalHandlers = vicePrincipalRoute.route.stack.map((layer) => layer.handle)
    const adminHandlers = adminRoute.route.stack.map((layer) => layer.handle)
    assert.equal(vicePrincipalHandlers[0].name, 'authenticateUser')
    assert.equal(vicePrincipalHandlers[2], controller)
    assert.equal(adminHandlers[2], controller)

    for (const role of ['Vice Principal']) {
      const response = createResponse()
      let nextCalled = false
      vicePrincipalHandlers[1]({ user: { role } }, response, () => { nextCalled = true })
      assert.equal(nextCalled, true, `${role} should manage Unit Leader assignments`)
    }
    const forbiddenResponse = createResponse()
    vicePrincipalHandlers[1]({ user: { role: 'Registrar' } }, forbiddenResponse, () => {})
    assert.equal(forbiddenResponse.statusCode, 403)

    const adminResponse = createResponse()
    let adminNextCalled = false
    adminHandlers[1]({ user: { role: 'School Admin' } }, adminResponse, () => { adminNextCalled = true })
    assert.equal(adminNextCalled, true, 'School Admin should retain assignment administration access')
    const adminForbiddenResponse = createResponse()
    adminHandlers[1]({ user: { role: 'Registrar' } }, adminForbiddenResponse, () => {})
    assert.equal(adminForbiddenResponse.statusCode, 403)
  }
})
