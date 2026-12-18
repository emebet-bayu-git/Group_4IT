import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import {
  getRegistrarStudentAcademicRecords,
  markRegistrarStudentTransferredOut,
} from './teacherController.js'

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

test('transferring a student out archives and disables only the source-school account', async (t) => {
  const state = {
    student: {
      id: 61,
      userId: 61,
      schoolId: 1,
      status: 'Active',
      academicStatus: 'Enrolled',
      sectionStatus: 'Confirmed / Enrolled',
    },
    sourceAccount: { id: 61, schoolId: 1, active: true, tokenVersion: 4 },
    destinationAccount: { id: 69, schoolId: 2, active: true, tokenVersion: 1 },
    sourceProfile: { userId: 61, status: 'Active', section: 'Section A' },
  }
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(query, parameters) {
      if (query.includes('SELECT student.id, student.user_id AS userId')) {
        assert.deepEqual(parameters, [1, '61', '61', '61'])
        return [[{ id: state.student.id, userId: state.student.userId }]]
      }
      if (query.includes('UPDATE students')) {
        assert.deepEqual(parameters, [state.student.id, 1])
        state.student.status = 'Archived'
        state.student.academicStatus = 'Transferred'
        state.student.sectionStatus = 'Transferred Out'
        return [{ affectedRows: 1 }]
      }
      if (query.includes('UPDATE student_records')) {
        assert.deepEqual(parameters.slice(0, 2), [1, state.sourceProfile.userId])
        state.sourceProfile.status = 'Archived'
        state.sourceProfile.section = null
        return [{ affectedRows: 1 }]
      }
      if (query.includes('UPDATE users')) {
        assert.deepEqual(parameters.slice(0, 2), [1, state.sourceAccount.id])
        assert.match(query, /school_id = \?/)
        assert.match(query, /LOWER\(TRIM\(role\)\) = 'student'/)
        state.sourceAccount.active = false
        state.sourceAccount.tokenVersion += 1
        return [{ affectedRows: 1 }]
      }
      assert.fail(`Unexpected transfer-out query: ${query}`)
    },
  }
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 1 }]]
    assert.fail(`Unexpected pool query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const response = createResponse()
  await markRegistrarStudentTransferredOut({
    params: { studentId: '61' },
    user: { id: 9, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(state.student.academicStatus, 'Transferred')
  assert.equal(state.student.status, 'Archived')
  assert.equal(state.student.sectionStatus, 'Transferred Out')
  assert.deepEqual(state.sourceProfile, { userId: 61, status: 'Archived', section: null })
  assert.equal(state.sourceAccount.active, false)
  assert.equal(state.sourceAccount.tokenVersion, 5)
  assert.equal(state.destinationAccount.active, true)
  assert.equal(state.destinationAccount.tokenVersion, 1)
})

test('Registrar transcript records remain available for a transferred-out student', async (t) => {
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.includes('SELECT school_id AS schoolId FROM users')) return [[{ schoolId: 1 }]]
    if (query.includes('SELECT DISTINCT completion.academic_year AS name')) return [[]]
    if (query.includes('SELECT student.id, student.school_id AS schoolId')) {
      return [[{
        id: 61,
        schoolId: 1,
        name: 'Demam Ayale',
        studentNumber: 'GIM-61',
        gradeLevel: 'Grade 9',
        academicStatus: 'Transferred',
        status: 'Archived',
      }]]
    }
    if (query.includes('SELECT name AS school_name')) return [[{ school_name: 'Gimbal' }]]
    if (query.includes('SELECT record.id, record.student_name AS studentName')) {
      assert.deepEqual(parameters, [1, 61])
      return [[{
        id: 701,
        studentName: 'Demam Ayale',
        studentNumber: 'GIM-61',
        academicYearId: 19,
        termId: 29,
        gradeLevel: 'Grade 9',
        sectionName: 'A',
        academicYear: '2019',
        semester: 'Semester 1',
        subject: 'Mathematics',
        total100: '84',
      }]]
    }
    if (query.includes('SELECT period.id, period.source_school_name')) return [[]]
    assert.fail(`Unexpected Registrar transcript query: ${query}`)
  })

  const response = createResponse()
  await getRegistrarStudentAcademicRecords({
    params: { studentId: '61' },
    query: {},
    user: { id: 9, role: 'Registrar' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.student.academicStatus, 'Transferred')
  assert.equal(response.body.student.status, 'Archived')
  assert.equal(response.body.records[0].subjects[0].name, 'Mathematics')
  assert.equal(response.body.records[0].subjects[0].total100, 84)
})
