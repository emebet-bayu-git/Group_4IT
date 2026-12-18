import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import {
  getActiveSections,
  getSchoolAdminCurriculum,
  saveAcademicCurriculumSubject,
  updateAcademicCurriculumSubject,
} from './academicVicePrincipalController.js'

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

test('gets sections using the active academic-year label when year IDs are reused', async () => {
  let query
  let parameters
  const rows = [{
    id: 58,
    gradeLevel: 'Grade 11',
    sectionName: 'Section B',
    academicYearId: 16,
    academicYearLabel: '2029/2030',
    academicTermId: 10,
    stream: 'Natural Science',
    homeroomTeacherId: 64,
    homeroomTeacherName: 'getu yibel',
    termStartDate: '2029-09-12',
  }]

  const sections = await getActiveSections({
    async execute(statement, values) {
      query = statement
      parameters = values
      return [rows]
    },
  }, 4, { academicYearId: 16, academicYear: '2029/2030', termId: 10 })

  assert.match(query, /section\.academic_year_label = \?/)
  assert.deepEqual(parameters, [4, '2029/2030', 10])
  assert.equal(sections.length, 1)
  assert.equal(sections[0].id, 58)
  assert.equal(sections[0].academicYearLabel, '2029/2030')
  assert.equal('academicTermId' in sections[0], false)
})

test('returns no sections when no active academic year is configured', async () => {
  const sections = await getActiveSections({
    execute() {
      assert.fail('The database should not be queried without an academic-year label.')
    },
  }, 4, null)

  assert.deepEqual(sections, [])
})

for (const { department, stream } of [
  { department: 'Natural', stream: 'Natural Science' },
  { department: 'Social', stream: 'Social Science' },
  { department: 'Both', stream: 'Both' },
]) {
  test(`registers a ${department} Grade 11 curriculum subject`, async (t) => {
    const savedStreams = []
    const connection = {
      async beginTransaction() {},
      async commit() {},
      async rollback() {},
      release() {},
      async execute(statement, parameters) {
        if (statement.includes('INSERT INTO school_subjects')) return [{ insertId: 27 }]
        if (statement.includes('INSERT INTO school_grade_curriculum')) {
          savedStreams.push(parameters[2])
          return [{ affectedRows: 1 }]
        }
        if (statement.includes('SELECT id AS academicYearId')) return [[]]
        assert.fail(`Unexpected curriculum query: ${statement}`)
      },
    }

    t.mock.method(pool, 'execute', async (statement, parameters) => {
      assert.match(statement, /SELECT school_id AS schoolId FROM users/)
      assert.deepEqual(parameters, [8])
      return [[{ schoolId: 41 }]]
    })
    t.mock.method(pool, 'getConnection', async () => connection)

    const req = {
      body: {
        gradeLevel: 'Grade 11',
        subjectName: 'Environmental Science',
        department,
        stream,
        weeklyPeriods: 4,
      },
      user: { id: 8, role: 'School Admin' },
    }
    const res = createResponse()

    await saveAcademicCurriculumSubject(req, res, (error) => { throw error })

    assert.deepEqual(savedStreams, department === 'Both'
      ? ['Natural Science', 'Social Science']
      : [stream])
    assert.equal(res.body.department, department)
    assert.equal(res.body.stream, department === 'Both' ? 'Both' : stream)
    assert.equal(res.body.subjectId, 27)
  })
}

test('lists a Both subject once with the combined stream label', async (t) => {
  const naturalRow = {
    subjectId: 27,
    name: 'Environmental Science',
    department: 'Both',
    weeklyPeriods: 4,
    stream: 'Natural Science',
  }
  t.mock.method(pool, 'execute', async (statement, parameters) => {
    if (statement.includes('SELECT school_id AS schoolId FROM users')) {
      return [[{ schoolId: 41 }]]
    }
    if (statement.includes('FROM academic_years')) {
      return [[{ academicYearId: 99, academicYear: '2019 E.C' }]]
    }
    if (statement.includes('FROM academic_terms')) return [[]]
    if (statement.includes('FROM school_grade_curriculum')) {
      assert.match(statement, /curriculum\.stream IN \(\?, \?\)/)
      assert.deepEqual(parameters, [41, 'Grade 11', 'Natural Science', 'Social Science'])
      return [[naturalRow, { ...naturalRow, stream: 'Social Science' }]]
    }
    assert.fail(`Unexpected curriculum query: ${statement}`)
  })

  const res = createResponse()
  await getSchoolAdminCurriculum({
    query: { grade: 'Grade 11', stream: 'Both' },
    user: { id: 8, role: 'School Admin' },
  }, res, (error) => { throw error })

  assert.equal(res.body.curriculumSubjects.length, 1)
  assert.equal(res.body.curriculumSubjects[0].stream, 'Both')
  assert.equal(res.body.curriculumSubjects[0].department, 'Both')
})

test('updates a single-stream curriculum subject to both streams', async (t) => {
  const savedStreams = []
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(statement, parameters) {
      if (statement.includes('SELECT curriculum.subject_id AS subjectId')) {
        return [[{ subjectId: 27, stream: 'Natural Science' }]]
      }
      if (statement.includes('SELECT id FROM school_subjects')) return [[]]
      if (statement.includes('UPDATE school_subjects')) return [{ affectedRows: 1 }]
      if (statement.includes('SELECT id AS academicYearId')) return [[]]
      if (statement.includes('INSERT INTO school_grade_curriculum')) {
        savedStreams.push(parameters[2])
        return [{ affectedRows: 1 }]
      }
      assert.fail(`Unexpected curriculum query: ${statement}`)
    },
  }
  t.mock.method(pool, 'execute', async () => [[{ schoolId: 41 }]])
  t.mock.method(pool, 'getConnection', async () => connection)

  const res = createResponse()
  await updateAcademicCurriculumSubject({
    params: { subjectId: '27' },
    body: {
      gradeLevel: 'Grade 11',
      subjectName: 'Environmental Science',
      department: 'Both',
      stream: 'Both',
      weeklyPeriods: 4,
    },
    user: { id: 8, role: 'School Admin' },
  }, res, (error) => { throw error })

  assert.deepEqual(savedStreams, ['Natural Science', 'Social Science'])
  assert.equal(res.body.stream, 'Both')
  assert.equal(res.body.department, 'Both')
})
