import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import { activateRole } from './authController.js'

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
