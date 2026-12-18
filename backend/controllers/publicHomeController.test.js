import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import {
  getPublicAnnouncement,
  getPublicHomeStats,
  listPublicAnnouncements,
} from './publicHomeController.js'
import { getFeaturedHomeImages } from '../utils/publicSchoolData.js'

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

test('featured home image query returns every active carousel image', async (t) => {
  const expected = [
    { id: 21, imageUrl: '/uploads/gallery/assembly.jpg' },
    { id: 22, imageUrl: '/uploads/gallery/student-life.jpg' },
    { id: 23, imageUrl: '/uploads/gallery/flag-raising.jpg' },
  ]
  t.mock.method(pool, 'execute', async (query) => {
    assert.match(query, /FROM gallery_images/)
    assert.match(query, /is_featured_home = TRUE AND is_active = TRUE/)
    assert.match(query, /ORDER BY created_at DESC/)
    assert.doesNotMatch(query, /\bLIMIT\b/i)
    return [expected]
  })

  assert.deepEqual(await getFeaturedHomeImages(), expected)
})

test('public home statistics use database counts and report N/A metrics as null', async (t) => {
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('FROM students student')) return [[{ total: 14 }]]
    if (query.includes('FROM schools')) return [[{ total: 3 }]]
    if (query.includes('FROM approved_student_term_summaries')) {
      return [[{ resultCount: 0, passingCount: null }]]
    }
    if (query.includes('FROM `roles`')) return [[{ total: 9 }]]
    assert.fail(`Unexpected home statistics query: ${query}`)
  })

  const response = createResponse()
  await getPublicHomeStats({}, response, (error) => { throw error })

  assert.deepEqual(response.body, {
    activeStudents: 14,
    activeSchools: 3,
    approvedResultsPassRate: null,
    systemRoles: 9,
  })
})

test('public announcements filter and order published records and bind the result limit', async (t) => {
  const expected = [{ id: 2, title: 'Calendar update' }]
  t.mock.method(pool, 'execute', async (query, parameters) => {
    assert.match(query, /is_active = TRUE AND status = 'published'/)
    assert.match(query, /ORDER BY COALESCE\(event_date, published_at\) DESC/)
    assert.deepEqual(parameters, [3])
    return [expected]
  })

  const response = createResponse()
  await listPublicAnnouncements({ query: { limit: '3' } }, response, (error) => { throw error })

  assert.deepEqual(response.body, expected)
})

test('public announcement detail validates IDs and returns 404 for unavailable items', async (t) => {
  let queryCount = 0
  t.mock.method(pool, 'execute', async (query, parameters) => {
    queryCount += 1
    assert.match(query, /id = \? AND is_active = TRUE AND status = 'published'/)
    assert.deepEqual(parameters, ['42'])
    return [[]]
  })

  const invalidResponse = createResponse()
  await getPublicAnnouncement({ params: { id: '0' } }, invalidResponse, (error) => { throw error })
  assert.equal(invalidResponse.statusCode, 400)
  assert.equal(queryCount, 0)

  const missingResponse = createResponse()
  await getPublicAnnouncement({ params: { id: '42' } }, missingResponse, (error) => { throw error })
  assert.equal(missingResponse.statusCode, 404)
  assert.deepEqual(missingResponse.body, { message: 'Announcement not found.' })
  assert.equal(queryCount, 1)
})
