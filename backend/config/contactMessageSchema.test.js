import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from './db.js'
import { ensureContactMessageColumns } from './ensureSchemaSync.js'

test('contact-message schema adds optional inquiry columns to existing installations', async (t) => {
  const statements = []
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    assert.match(query, /information_schema\.columns/)
    assert.deepEqual(parameters, ['phone', 'role', 'school_name_or_id', 'send_copy'])
    return [[{ columnName: 'phone' }, { columnName: 'role' }]]
  })
  t.mock.method(pool, 'query', async (query) => {
    statements.push(query)
    return [{ affectedRows: 0 }]
  })

  await ensureContactMessageColumns()

  assert.equal(statements.length, 2)
  assert.match(statements[0], /ADD COLUMN `school_name_or_id` VARCHAR\(255\) NULL/)
  assert.match(statements[1], /ADD COLUMN `send_copy` BOOLEAN NOT NULL DEFAULT FALSE/)
})
