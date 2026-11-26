import assert from 'node:assert/strict'
import test from 'node:test'
import { authorizeRoles } from './authMiddleware.js'

test('authorizes Super Admin role aliases without widening other role access', () => {
  for (const role of ['super_admin', 'SUPER ADMIN', 'system_admin', 'System Admin']) {
    let passed = false
    const response = { statusCode: null, body: null, status(code) { this.statusCode = code; return this }, json(body) { this.body = body; return this } }
    authorizeRoles('Super Admin')({ user: { role } }, response, () => { passed = true })
    assert.equal(passed, true, `${role} should be authorized as Super Admin`)
  }

  let passed = false
  const response = { statusCode: null, body: null, status(code) { this.statusCode = code; return this }, json(body) { this.body = body; return this } }
  authorizeRoles('Super Admin')({ user: { role: 'School Admin' } }, response, () => { passed = true })
  assert.equal(passed, false)
  assert.equal(response.statusCode, 403)
})
