import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import { getRegistrarSectionAllocation, listStudents } from './dashboardController.js'

function createResponse() {
  return {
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

test('Student directory keeps a transferred source student out of Active status', async (t) => {
  const student = {
    id: 80,
    studentId: 79,
    name: 'demam ayale',
    className: 'Grade 9',
    section: 'A',
    academicStatus: 'Enrolled',
    sectionStatus: 'Transferred Out',
    status: 'Archived',
    sectionId: 10,
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id, role FROM users')) {
      return [[{ school_id: 1, role: 'Registrar' }]]
    }
    if (query.includes('FROM academic_years')) return [[]]
    if (query.includes('FROM students student')) return [[student]]
    assert.fail(`Unexpected Student directory query: ${query}`)
  })

  const response = createResponse()
  await listStudents({ user: { id: 9 } }, response, (error) => { throw error })

  assert.equal(response.body[0].id, 80)
  assert.equal(response.body[0].status, 'Archived')
  assert.equal(response.body[0].academicStatus, 'Transferred')
  assert.equal(response.body[0].sectionStatus, 'Transferred Out')
  assert.equal(response.body[0].section, null)
  assert.notEqual(response.body[0].status, 'Active')
})

test('section allocation excludes transferred students from unassigned candidates', async (t) => {
  const transferredCandidate = {
    id: 79,
    userId: 80,
    studentNumber: 'GIM-79',
    name: 'demam ayale',
    gender: 'Female',
    gradeLevel: 'Grade 9',
    academicStatus: 'Enrolled',
    sectionStatus: 'Transferred Out',
    promotedFromYearId: null,
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id, role FROM users')) {
      return [[{ school_id: 1, role: 'Registrar' }]]
    }
    if (query.includes('FROM academic_years')) {
      return [[{
        academicYearId: 19,
        academicYear: '2019',
        yearStartDate: '2026-09-01',
        yearEndDate: '2027-08-31',
      }]]
    }
    if (query.includes('FROM academic_terms')) {
      return [[{
        termId: 29,
        semester: 'Semester 1',
        startDate: '2026-09-01',
        isActive: 1,
        isCurrent: 1,
      }]]
    }
    if (query.includes('SELECT section.id, section.grade_level AS gradeLevel')) return [[]]
    if (query.includes('SELECT student.id AS studentId')) return [[]]
    if (query.includes('SELECT student.id, student.user_id AS userId')) {
      assert.match(query, /account\.is_active = TRUE/)
      assert.match(query, /student\.academic_status/)
      assert.match(query, /student\.section_status/)
      return [[transferredCandidate]]
    }
    assert.fail(`Unexpected section allocation query: ${query}`)
  })

  const response = createResponse()
  await getRegistrarSectionAllocation({
    query: { grade: 'Grade 9' },
    user: { id: 9 },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode || 200, 200)
  assert.deepEqual(response.body.students, [])
  assert.deepEqual(response.body.assignedStudents, [])
})
