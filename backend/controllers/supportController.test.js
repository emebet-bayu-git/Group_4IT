import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import { createSupportTicket, listPublicRoles } from './supportController.js'

function createResponse() {
  return {
    body: null,
    statusCode: 200,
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

const validTicket = {
  fullName: 'Alemu Kebede',
  role: 'Teacher',
  school: 'Bahir Dar Secondary School',
  category: 'attendance',
  subject: 'Attendance correction',
  message: 'Please help correct an attendance record.',
}

test('support ticket validation returns field errors without writing to the database', async (t) => {
  t.mock.method(pool, 'execute', async () => assert.fail('Invalid tickets must not query or write to the database.'))
  const response = createResponse()

  await createSupportTicket({ body: { ...validTicket, fullName: 'A', category: 'unknown' } }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.equal(response.body.errors.fullName, 'Enter your name (2–120 characters).')
  assert.equal(response.body.errors.category, 'Choose a valid support category.')
})

test('support tickets validate the active role and return a tracking ID after insertion', async (t) => {
  const statements = []
  t.mock.method(pool, 'execute', async (query, parameters) => {
    statements.push({ query, parameters })
    if (query.includes('SELECT name FROM `roles`')) return [[{ name: 'Teacher' }]]
    if (query.includes('INSERT INTO support_tickets')) return [{ insertId: 1 }]
    assert.fail(`Unexpected support ticket query: ${query}`)
  })
  const response = createResponse()

  await createSupportTicket({ body: validTicket }, response, (error) => { throw error })

  assert.equal(response.statusCode, 201)
  assert.match(response.body.ticketId, /^[A-F0-9]{16}$/)
  assert.deepEqual(statements[0].parameters, ['Teacher'])
  assert.deepEqual(statements[1].parameters.slice(1), [
    validTicket.fullName,
    validTicket.role,
    validTicket.school,
    validTicket.category,
    validTicket.subject,
    validTicket.message,
  ])
})

test('public role options are read from active database roles', async (t) => {
  t.mock.method(pool, 'execute', async (query) => {
    assert.match(query, /FROM `roles` WHERE is_active = TRUE ORDER BY name/)
    return [[{ name: 'Registrar' }, { name: 'Teacher' }]]
  })
  const response = createResponse()

  await listPublicRoles({}, response, (error) => { throw error })

  assert.deepEqual(response.body, ['Registrar', 'Teacher'])
})
