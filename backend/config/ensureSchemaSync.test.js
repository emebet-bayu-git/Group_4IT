import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from './db.js'
import { ensureDefaultHomeImages } from './ensureSchemaSync.js'

test('default home images fill the carousel to three featured active records', async (t) => {
  const existingPaths = new Set(['/school-images/Amhara%20Region%20School%20Assembly.png'])
  const insertedPaths = []
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('SELECT image_path AS imagePath FROM gallery_images')) {
      return [[...existingPaths].map((imagePath) => ({ imagePath }))]
    }
    if (query.includes('SELECT id FROM gallery_images WHERE image_path = ?')) {
      return [existingPaths.has(parameters[0]) ? [{ id: 1 }] : []]
    }
    if (query.includes('INSERT INTO gallery_images')) {
      insertedPaths.push(parameters[2])
      existingPaths.add(parameters[2])
      return [{ insertId: insertedPaths.length }]
    }
    assert.fail(`Unexpected home image seed query: ${query}`)
  })


  await ensureDefaultHomeImages()

  assert.deepEqual(insertedPaths, [
    '/school-images/secondary-school-student-life.png',
    '/school-images/grade-9-12-flag-raising-ceremony.png',
  ])
  assert.equal(existingPaths.size, 3)
})
