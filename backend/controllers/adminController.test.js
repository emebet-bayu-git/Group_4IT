import assert from 'node:assert/strict'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import { pool } from '../config/db.js'
import { resetSchoolAdminUserPassword } from './adminController.js'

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

function mockPasswordReset(t, target) {
  const statements = []
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, parameters) => {
      statements.push({ sql, parameters })
      if (sql.includes('SELECT full_name AS name, role, email FROM users')) return [[target].filter(Boolean)]
      if (sql.includes('FROM system_security_policy')) {
        return [[{
          min_password_length: 10,
          require_password_mixed_case: true,
          require_password_number: true,
        }]]
      }
      if (sql.includes('UPDATE users')) return [{ affectedRows: 1 }]
      if (sql.includes('INSERT INTO activity_logs')) return [{ affectedRows: 1 }]
      assert.fail(`Unexpected connection query: ${sql}`)
    },
  }

  t.mock.method(pool, 'execute', async (sql, parameters) => {
    assert.match(sql, /SELECT school_id FROM users WHERE id = \? AND role = \?/)
    assert.deepEqual(parameters, [8, 'School Admin'])
    return [[{ school_id: 41 }]]
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  return statements
}

for (const target of [
  { id: 64, role: 'Vice Principal', email: 'vp@example.test' },
  { id: 97, role: 'Student', email: 'student@example.test' },
]) {
  test(`School Admin can reset a same-school ${target.role} password`, async (t) => {
    const statements = mockPasswordReset(t, target)
    const req = {
      params: { id: String(target.id) },
      body: { password: 'StrongPass123' },
      user: { id: 8, role: 'School Admin', name: 'School Admin' },
      ip: '127.0.0.1',
    }
    const res = createResponse()

    await resetSchoolAdminUserPassword(req, res, (error) => { throw error })

    assert.equal(res.statusCode, 200)
    assert.match(res.body.message, /Password reset/)
    const update = statements.find(({ sql }) => sql.includes('UPDATE users'))
    assert.ok(update)
    assert.deepEqual(update.parameters.slice(1), [String(target.id), 41])
    assert.equal(await bcrypt.compare('StrongPass123', update.parameters[0]), true)
    assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO activity_logs')))
  })
}

test('School Admin cannot reset an account from another school', async (t) => {
  const statements = mockPasswordReset(t, null)
  const req = {
    params: { id: '88' },
    body: { password: 'StrongPass123' },
    user: { id: 8, role: 'School Admin' },
  }
  const res = createResponse()

  await resetSchoolAdminUserPassword(req, res, (error) => { throw error })

  assert.equal(res.statusCode, 404)
  assert.match(res.body.message, /not found in your assigned school/)
  assert.equal(statements.some(({ sql }) => sql.includes('UPDATE users')), false)
})

test('School Admin cannot reset a Super Admin account', async (t) => {
  const statements = mockPasswordReset(t, { id: 99, role: 'Super Admin', email: 'root@example.test' })
  const req = {
    params: { id: '99' },
    body: { password: 'StrongPass123' },
    user: { id: 8, role: 'School Admin' },
  }
  const res = createResponse()

  await resetSchoolAdminUserPassword(req, res, (error) => { throw error })

  assert.equal(res.statusCode, 403)
  assert.equal(statements.some(({ sql }) => sql.includes('UPDATE users')), false)
})

test('School Admin password reset enforces the configured password policy', async (t) => {
  const statements = mockPasswordReset(t, { id: 64, role: 'Teacher', email: 'teacher@example.test' })
  const req = {
    params: { id: '64' },
    body: { password: 'short' },
    user: { id: 8, role: 'School Admin' },
  }
  const res = createResponse()

  await resetSchoolAdminUserPassword(req, res, (error) => { throw error })

  assert.equal(res.statusCode, 400)
  assert.match(res.body.message, /at least 10 characters/)
  assert.equal(statements.some(({ sql }) => sql.includes('UPDATE users')), false)
})
