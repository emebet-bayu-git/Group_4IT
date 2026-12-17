import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import { createAcademicYear } from './academicController.js'
import { parseFlexibleDate } from '../../shared/ethiopianCalendar.js'

test('academic year creation accepts Ethiopian dates and normalizes a single year label', async (t) => {
  let insertedValues
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values) => {
      if (sql.includes('INSERT INTO academic_years')) {
        insertedValues = values
        return [{ insertId: 101 }]
      }
      return [{ affectedRows: 1 }]
    },
  }
  t.mock.method(pool, 'getConnection', async () => connection)
  t.mock.method(pool, 'execute', async (sql) => {
    if (sql.includes('SELECT school_id AS schoolId, role FROM users')) {
      return [[{ schoolId: 41, role: 'School Admin' }]]
    }
    if (sql.includes('SELECT id, name, start_date AS startDate')) {
      return [[{ id: 101, name: '2017/2018' }]]
    }
    assert.fail(`Unexpected pool query: ${sql}`)
  })
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }

  await createAcademicYear({
    user: { id: 8 },
    body: {
      name: '2017',
      startDate: '1 Meskerem 2017',
      endDate: '1 Pagume 2017',
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 201)
  assert.deepEqual(insertedValues.slice(0, 3), [
    '2017/2018',
    parseFlexibleDate('1 Meskerem 2017').date,
    parseFlexibleDate('1 Pagume 2017').date,
  ])
})

test('academic year creation rejects impossible Ethiopian dates and reversed ranges', async () => {
  const response = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }
  await createAcademicYear({
    user: { id: 8 },
    body: {
      name: '2017/2018',
      startDate: '30 Pagume 2017',
      endDate: '1 Meskerem 2018',
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.match(response.body.message, /valid Ethiopian/)

  response.statusCode = 200
  await createAcademicYear({
    user: { id: 8 },
    body: {
      name: '2017/2018',
      startDate: '1 Pagume 2017',
      endDate: '1 Meskerem 2017',
    },
  }, response, (error) => { throw error })
  assert.equal(response.statusCode, 400)
})
