import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import { listPublicServices } from './publicServicesController.js'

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

test('public services query MySQL with active filters and return database-backed options', async (t) => {
  const expectedServices = [{
    id: 8,
    slug: 'attendance-management',
    titleEn: 'Attendance Management',
    titleAm: 'የመገኘት አስተዳደር',
    allowedRoles: ['Teacher', 'Registrar'],
    detailsEn: ['Record attendance.'],
    detailsAm: ['መገኘትን ይመዝግቡ።'],
  }]
  let serviceQueryCount = 0
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('SELECT id, slug')) {
      serviceQueryCount += 1
      assert.match(query, /JSON_CONTAINS\(allowed_roles, JSON_QUOTE\(\?\)\)/)
      assert.match(query, /active_role\.is_active = TRUE/)
      assert.match(query, /category = \?/)
      assert.match(query, /title_en LIKE \?/)
      assert.deepEqual(parameters, [
        'Teacher',
        'Teacher',
        'attendance',
        '%class%',
        '%class%',
        '%class%',
        '%class%',
        '%class%',
        '%class%',
        '%class%',
        '%class%',
        '%class%',
      ])
      return [expectedServices]
    }
    if (query.includes('GROUP BY category')) {
      return [[{ slug: 'attendance', titleEn: 'Attendance', titleAm: 'መገኘት' }]]
    }
    if (query.includes('FROM `roles`')) {
      return [[{ name: 'Teacher' }, { name: 'Registrar' }]]
    }
    assert.fail(`Unexpected public services query: ${query}`)
  })

  const response = createResponse()
  await listPublicServices(
    { query: { role: 'Teacher', category: 'attendance', search: 'class' } },
    response,
    (error) => { throw error }
  )

  assert.equal(response.statusCode, 200)
  assert.equal(serviceQueryCount, 1)
  assert.deepEqual(response.body, {
    services: expectedServices,
    categories: [{ slug: 'attendance', titleEn: 'Attendance', titleAm: 'መገኘት' }],
    roles: ['Teacher', 'Registrar'],
  })
})

test('public services reject repeated or oversized filters without querying the database', async (t) => {
  let queryCount = 0
  t.mock.method(pool, 'execute', async () => {
    queryCount += 1
    return [[]]
  })

  const repeatedFilterResponse = createResponse()
  await listPublicServices({ query: { role: ['Teacher', 'Student'] } }, repeatedFilterResponse, (error) => { throw error })
  assert.equal(repeatedFilterResponse.statusCode, 400)

  const oversizedFilterResponse = createResponse()
  await listPublicServices({ query: { search: 'x'.repeat(101) } }, oversizedFilterResponse, (error) => { throw error })
  assert.equal(oversizedFilterResponse.statusCode, 400)
  assert.equal(queryCount, 0)
})
