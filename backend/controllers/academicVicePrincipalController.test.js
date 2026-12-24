import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import {
  getAcademicHomeroomTeacher,
  getActiveSections,
  getSchoolAdminCurriculum,
  saveAcademicHomeroomTeacher,
  saveAcademicCurriculumSubject,
  updateAcademicCurriculumSubject,
} from './academicVicePrincipalController.js'

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    set(name, value) {
      this.headers[name] = value
      return this
    },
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

function mockHomeroomLookups(t, section) {
  t.mock.method(pool, 'execute', async (statement, parameters = []) => {
    if (statement.includes('FROM users') && statement.includes('WHERE id = ? AND is_active = TRUE')) {
      return [[{ schoolId: 4 }]]
    }
    if (statement.includes('FROM academic_years')) {
      return [[{ academicYearId: 16, academicYear: '2019/2020' }]]
    }
    if (statement.includes('FROM academic_terms')) {
      return [[{ termId: 10, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
    }
    if (statement.includes('FROM school_sections section')) {
      assert.match(statement, /section\.school_id = \?/)
      assert.match(statement, /section\.academic_year_id = \?/)
      assert.match(statement, /section\.academic_term_id = \?/)
      assert.deepEqual(parameters, ['53', 4, 16, 10])
      return [[...(section ? [{
        academicYearId: 16,
        academicYearLabel: '2019/2020',
        academicTermId: 10,
        ...section,
      }] : [])]]
    }
    assert.fail(`Unexpected homeroom lookup query: ${statement}`)
  })
}

test('returns a null homeroom teacher with 200 for unassigned or unavailable sections', async (t) => {
  for (const section of [
    { id: 53, teacherId: null, teacherName: null },
    { id: 53, teacherId: 71, teacherName: 'Previous Teacher', academicYearLabel: '2018/2019' },
    null,
  ]) {
    mockHomeroomLookups(t, section)
    const response = createResponse()
    await getAcademicHomeroomTeacher({
      params: { sectionId: '53' },
      user: { id: 8, role: 'Vice Principal' },
    }, response, (error) => { throw error })

    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.body, { sectionId: 53, homeroomTeacher: null })
    assert.equal(response.headers['Cache-Control'], 'no-store')
    t.mock.restoreAll()
  }
})

test('returns the active homeroom teacher for an accessible section', async (t) => {
  mockHomeroomLookups(t, { id: 53, teacherId: 71, teacherName: 'Teacher A' })
  const response = createResponse()

  await getAcademicHomeroomTeacher({
    params: { sectionId: '53' },
    user: { id: 8, role: 'Vice Principal' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body, {
    sectionId: 53,
    homeroomTeacher: { id: 71, name: 'Teacher A' },
  })
})

test('saves a homeroom teacher for a section in the active academic year', async (t) => {
  const statements = []
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(statement, parameters = []) {
      statements.push({ statement, parameters })
      if (statement.includes('FROM academic_years')) {
        return [[{ academicYearId: 16, academicYear: '2019/2020' }]]
      }
      if (statement.includes('FROM academic_terms')) {
        return [[{ termId: 10, semester: 'Semester 1', isActive: 1, isCurrent: 1 }]]
      }
      if (statement.includes('FROM school_sections section')) {
        assert.match(statement, /WHERE section\.id = \? AND section\.school_id = \?/)
        return [[{
          id: 53,
          gradeLevel: 'Grade 9',
          sectionName: 'Section A',
          academicYearId: 16,
          academicYearLabel: '2019/2020',
          academicTermId: 10,
          isActive: 1,
        }]]
      }
      if (statement.includes('SELECT id, homeroom_teacher_id AS teacherId')) {
        return [[{
          id: 53,
          teacherId: null,
          academicYearId: 16,
          academicYearLabel: '2019/2020',
        }]]
      }
      if (statement.includes('SELECT id, full_name AS name, role FROM users')) {
        return [[{ id: 71, name: 'Teacher A', role: 'Teacher' }]]
      }
      if (statement.includes('UPDATE school_sections SET homeroom_teacher_id')) return [{ affectedRows: 1 }]
      if (statement.includes('INSERT INTO activity_logs')) return [{ affectedRows: 1 }]
      assert.fail(`Unexpected homeroom assignment connection query: ${statement}`)
    },
  }
  t.mock.method(pool, 'execute', async (statement) => {
    if (statement.includes('FROM users') && statement.includes('WHERE id = ? AND is_active = TRUE')) {
      return [[{ schoolId: 4 }]]
    }
    assert.fail(`Unexpected homeroom assignment pool query: ${statement}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  const response = createResponse()

  await saveAcademicHomeroomTeacher({
    params: { sectionId: '53' },
    body: {
      teacherId: 71,
      academicYearId: 16,
      academicYear: '2019/2020',
      semesterId: 10,
      semester: 'Semester 1',
    },
    user: { id: 8, role: 'Vice Principal' },
    ip: '127.0.0.1',
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body, {
    message: 'Homeroom teacher assignment saved.',
    sectionId: 53,
    homeroomTeacher: { id: 71, name: 'Teacher A' },
  })
  assert.ok(statements.some(({ statement }) => statement.includes('UPDATE school_sections SET homeroom_teacher_id')))
})

test('excludes Grade 9 sections whose year label conflicts with the selected year ID', async () => {
  const queries = []
  const rows = ['9', 'Grade 9'].map((gradeLevel, index) => ({
    id: 58 + index,
    gradeLevel,
    sectionName: `Section ${index === 0 ? 'A' : 'B'}`,
    academicYearId: 16,
    academicYearLabel: '2027/2028',
    academicTermId: 10,
    stream: null,
    homeroomTeacherId: null,
    homeroomTeacherName: null,
    termStartDate: '2019-09-12',
  }))

  const sections = await getActiveSections({
    async execute(statement, values) {
      queries.push({ statement, values })
      return queries.length === 1 ? [rows] : [[]]
    },
  }, 4, { academicYearId: 16, academicYear: '2019/2020', termId: 10 }, 'Grade 9')

  assert.equal(queries.length, 2)
  assert.match(queries[0].statement, /section\.academic_year_id = \?[\s\S]*OR section\.academic_year_id IS NULL/)
  assert.match(queries[0].statement, /section\.academic_term_id = \?/)
  assert.match(queries[0].statement, /TRIM\(REPLACE\(LOWER\(TRIM\(section\.grade_level\)\), 'grade', ''\)\) = \?/)
  assert.doesNotMatch(queries[0].statement, /JOIN section_subject_teachers/)
  assert.deepEqual(queries[0].values, [4, 16, 10, '9', 10])
  assert.deepEqual(sections, [])
})

test('matches a numeric grade query against a "Grade N" section label', async () => {
  let parameters
  const sections = await getActiveSections({
    async execute(_statement, values) {
      parameters = values
      return [[{
        id: 59,
        gradeLevel: 'Grade 9',
        sectionName: 'A',
        academicYearId: 16,
        academicYearLabel: '2029/2030',
      }]]
    },
  }, 4, { academicYearId: 16, academicYear: '2029/2030' }, '9')

  assert.equal(parameters[2], '9')
  assert.equal(sections.length, 1)
  assert.equal(sections[0].gradeLevel, 'Grade 9')
})

test('falls back to distinct student allocations when no active period sections are configured', async () => {
  const statements = []
  const allocatedRows = ['Section A', 'Section B'].map((sectionName, index) => ({
    id: 70 + index,
    gradeLevel: 'Grade 9',
    sectionName,
    academicYearId: 16,
    academicYearLabel: '2029/2030',
    academicTermId: 10,
    homeroomTeacherId: null,
    homeroomTeacherName: null,
  }))
  const sections = await getActiveSections({
    async execute(statement, parameters) {
      statements.push({ statement, parameters })
      if (statements.length === 1) return [[]]
      return [[...allocatedRows, allocatedRows[0]]]
    },
  }, 4, { academicYearId: 16, academicYear: '2029/2030', termId: 10 }, '9')

  assert.equal(statements.length, 2)
  assert.match(statements[1].statement, /FROM students student/)
  assert.match(statements[1].statement, /student\.section_id IS NOT NULL/)
  assert.match(statements[1].statement, /section\.academic_term_id = \?/)
  assert.match(statements[1].statement, /student\.enrollment_year_id = \?/)
  assert.deepEqual(statements[1].parameters, [4, 16, 16, 10, '9', 10])
  assert.deepEqual(sections.map((section) => section.sectionName), ['Section A', 'Section B'])
  assert.ok(sections.every((section) => section.homeroomTeacherId === null))
})

test('matches legacy Ethiopian year labels after filtering candidate active sections', async () => {
  const sections = await getActiveSections({
    async execute(statement, parameters) {
      assert.doesNotMatch(statement, /section\.academic_year_label = \?/)
      assert.deepEqual(parameters, [4, 16, 10, 10])
      return [[
        {
          id: 63,
          gradeLevel: 'Grade 9',
          sectionName: 'Legacy Year',
          academicYearId: null,
          academicYearLabel: '2019 E.C',
          academicTermId: 10,
        },
        {
          id: 64,
          gradeLevel: 'Grade 9',
          sectionName: 'Other Year',
          academicYearId: null,
          academicYearLabel: '2018 E.C',
          academicTermId: 10,
        },
      ]]
    },
  }, 4, { academicYearId: 16, academicYear: '2019/2020', termId: 10 })

  assert.deepEqual(sections.map(({ id }) => id), [63])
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
