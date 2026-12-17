import assert from 'node:assert/strict'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import { pool } from '../config/db.js'
import { authenticateUser, authorizeRoles } from './authMiddleware.js'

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

test('a password-reset token cannot authenticate as a normal session', async (t) => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })
  t.mock.method(pool, 'execute', async () => assert.fail('Purpose-bound reset tokens must be rejected before database access'))

  const token = jwt.sign({
    sub: '3',
    ver: 2,
    purpose: 'system_admin_password_reset',
  }, process.env.JWT_SECRET, { expiresIn: '10m' })
  const response = {
    statusCode: 200,
    body: null,
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body; return this },
  }
  let nextCalled = false

  await authenticateUser({
    get: (name) => (name === 'authorization' ? `Bearer ${token}` : ''),
  }, response, () => { nextCalled = true })

  assert.equal(nextCalled, false)
  assert.equal(response.statusCode, 401)
  assert.equal(response.body.message, 'Invalid authentication token.')
})

test('an existing session cannot access a transferred-out source-school account', async (t) => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })

  let lookedUpAccount = false
  t.mock.method(pool, 'execute', async (query, parameters) => {
    assert.match(query, /transferredStudent\.section_status/)
    assert.match(query, /transferredStudent\.status/)
    assert.deepEqual(parameters, [61])
    lookedUpAccount = true
    return [[{
      id: 61,
      full_name: 'Destaw',
      role: 'Student',
      schoolId: 1,
      is_active: true,
      token_version: 4,
      must_change_password: false,
      is_transferred_out: 1,
      session_timeout_minutes: 480,
    }]]
  })

  const token = jwt.sign(
    { sub: '61', role: 'Student', ver: 4 },
    process.env.JWT_SECRET,
    { expiresIn: '10m' }
  )
  const response = {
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
  let nextCalled = false

  await authenticateUser({
    get: (name) => (name === 'authorization' ? `Bearer ${token}` : ''),
  }, response, () => { nextCalled = true })

  assert.equal(lookedUpAccount, true)
  assert.equal(nextCalled, false)
  assert.equal(response.statusCode, 401)
  assert.match(response.body.message, /transferred to another school/)
})

test('authenticated routes reject an inactive account when MySQL returns the boolean as string zero', async (t) => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })

  t.mock.method(pool, 'execute', async () => [[{
    id: 79,
    full_name: 'Demam Ayale',
    role: 'Student',
    schoolId: 1,
    is_active: '0',
    token_version: 4,
    must_change_password: false,
    is_transferred_out: 0,
    session_timeout_minutes: 480,
  }]])
  const token = jwt.sign(
    { sub: '79', role: 'Student', ver: 4 },
    process.env.JWT_SECRET,
    { expiresIn: '10m' }
  )
  const response = {
    statusCode: 200,
    body: null,
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body; return this },
  }
  let nextCalled = false

  await authenticateUser({
    get: (name) => (name === 'authorization' ? `Bearer ${token}` : ''),
  }, response, () => { nextCalled = true })

  assert.equal(nextCalled, false)
  assert.equal(response.statusCode, 401)
  assert.match(response.body.message, /student account is inactive/)
})
