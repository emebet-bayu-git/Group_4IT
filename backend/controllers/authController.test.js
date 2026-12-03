import assert from 'node:assert/strict'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import { pool } from '../config/db.js'
import { activateRole, login } from './authController.js'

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

test('a single-role user cannot activate an unassigned role', async (t) => {
  t.mock.method(pool, 'execute', async () => assert.fail('Unassigned roles must be rejected before database access'))
  const res = createResponse()

  await activateRole({
    body: { role: 'Teacher' },
    user: {
      id: 12,
      role: 'Vice Principal',
      assignedRoles: ['Vice Principal'],
    },
  }, res, (error) => { throw error })

  assert.equal(res.statusCode, 403)
  assert.match(res.body.message, /not assigned to your account/)
})

test('a multi-role user cannot activate a role outside the assigned list', async (t) => {
  t.mock.method(pool, 'execute', async () => assert.fail('Unassigned roles must be rejected before database access'))
  const res = createResponse()

  await activateRole({
    body: { role: 'Principal' },
    user: {
      id: 12,
      role: 'Vice Principal',
      assignedRoles: ['Vice Principal', 'Teacher'],
    },
  }, res, (error) => { throw error })

  assert.equal(res.statusCode, 403)
  assert.match(res.body.message, /not assigned to your account/)
})

test('a multi-role user can activate an assigned role only', async (t) => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.includes('SELECT id, full_name, school_id AS schoolId, token_version')) {
      assert.deepEqual(parameters, [12])
      return [[{ id: 12, full_name: 'Tiru Demeke', schoolId: 7, token_version: 2 }]]
    }
    if (query.includes('session_timeout_minutes')) return [[{ session_timeout_minutes: 480 }]]
    assert.fail(`Unexpected query: ${query}`)
  })

  const res = createResponse()
  await activateRole({
    body: { role: 'Teacher' },
    user: {
      id: 12,
      role: 'Vice Principal',
      assignedRoles: ['Vice Principal', 'Teacher'],
    },
  }, res, (error) => { throw error })

  assert.equal(res.statusCode, 200)
  assert.equal(res.body.role, 'Teacher')
  assert.deepEqual(res.body.assignedRoles, ['Vice Principal', 'Teacher'])
})

test('a transferred-out source account is blocked while the destination student can sign in', async (t) => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })
  let passwordComparisons = 0
  t.mock.method(bcrypt, 'compare', async () => {
    passwordComparisons += 1
    return true
  })
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.includes('email = ? AS matched_by_email')) {
      const sourceAccount = Number(parameters[4]) === 61
      return [[{
        id: sourceAccount ? 61 : 69,
        full_name: sourceAccount ? 'Demam Ayale (GIMBA)' : 'Demam Ayale (ENESSE)',
        password: 'password-hash',
        role: 'Student',
        schoolId: sourceAccount ? 1 : 2,
        avatar_path: null,
        is_active: sourceAccount ? false : true,
        failed_login_attempts: 0,
        locked_until: null,
        is_locked: 0,
        matched_by_email: 0,
        is_transferred_out: sourceAccount ? 1 : 0,
        token_version: 1,
        registration_source: 'registrar',
        must_change_password: false,
      }]]
    }
    if (query.includes("setting_key = 'is_system_active'")) return [[]]
    if (query.includes('UPDATE users SET failed_login_attempts = 0')) return [{ affectedRows: 1 }]
    if (query.includes('SELECT account.role AS primaryRole')) {
      return [[{ primaryRole: 'Student', previousRole: null, role: 'Student' }]]
    }
    if (query.includes('SELECT session_timeout_minutes')) return [[{ session_timeout_minutes: 480 }]]
    if (query.includes('INSERT INTO activity_logs')) return [{ affectedRows: 1 }]
    assert.fail(`Unexpected login query: ${query}`)
  })

  const sourceResponse = createResponse()
  await login({ body: { identifier: '61', password: 'student-password' } }, sourceResponse, (error) => { throw error })
  assert.equal(sourceResponse.statusCode, 403)
  assert.match(sourceResponse.body.message, /transferred to another school/)
  assert.equal(passwordComparisons, 0)

  const destinationResponse = createResponse()
  await login({ body: { identifier: '69', password: 'student-password' } }, destinationResponse, (error) => { throw error })
  assert.equal(destinationResponse.statusCode, 200)
  assert.equal(destinationResponse.body.role, 'Student')
  assert.equal(destinationResponse.body.identifier, '69')
  assert.equal(passwordComparisons, 1)
})

test('login rejects an inactive account when MySQL returns the boolean as string zero', async (t) => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })
  let passwordComparisons = 0
  t.mock.method(bcrypt, 'compare', async () => {
    passwordComparisons += 1
    return true
  })
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('email = ? AS matched_by_email')) {
      return [[{
        id: 79,
        full_name: 'Demam Ayale',
        password: 'password-hash',
        role: 'Student',
        schoolId: 1,
        is_active: '0',
        is_transferred_out: 0,
        registration_source: 'registrar',
      }]]
    }
    assert.fail(`Unexpected login query: ${query}`)
  })

  const response = createResponse()
  await login({ body: { identifier: '79', password: 'student-password' } }, response, (error) => { throw error })

  assert.equal(response.statusCode, 403)
  assert.equal(passwordComparisons, 0)
})
