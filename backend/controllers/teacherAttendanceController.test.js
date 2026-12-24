import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import {
  getTeacherAttendanceOptions,
  getTeacherAttendanceReports,
  getTeacherAttendanceRoster,
  submitTeacherAttendanceReport,
} from './teacherAttendanceController.js'

const leader = { id: 42, role: 'Unit Leader', schoolId: 4 }
const year = { id: 10, name: '2019 E.C', startDate: '2026-09-01', endDate: '2027-06-30' }
const term = { id: 21, name: 'Semester 1', academicYearId: 10, startDate: '2026-09-15', endDate: '2026-12-31' }
const section = {
  id: 7,
  gradeLevel: 'Grade 9',
  sectionName: 'A',
  stream: 'General',
}
const teacher = {
  teacherId: 88,
  fullName: 'Aster Teacher',
  employeeId: 'T-88',
  status: 'Present',
  remarks: '',
  submissionStatus: 'Draft',
}
const snapshot = {
  date: '2026-09-17',
  academicYear: year.name,
  academicYearId: year.id,
  semester: term.name,
  termId: term.id,
  section,
  summary: { present: 1, absent: 0, late: 0, excused: 0 },
  teachers: [{
    teacherId: teacher.teacherId,
    fullName: teacher.fullName,
    employeeId: teacher.employeeId,
    status: 'Present',
    remarks: '',
  }],
}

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

function createConnection(execute) {
  return {
    execute,
    committed: false,
    rolledBack: false,
    released: false,
    async beginTransaction() {},
    async commit() { this.committed = true },
    async rollback() { this.rolledBack = true },
    release() { this.released = true },
  }
}

function commonQuery(query) {
  if (query.includes('SELECT id FROM schools')) return [[{ id: 4 }]]
  if (query.includes('AS academicYearId') && query.includes('FROM academic_years')) {
    return [[{
      academicYearId: year.id,
      academicYear: year.name,
      yearStartDate: year.startDate,
      yearEndDate: year.endDate,
    }]]
  }
  if (query.includes('AS termId') && query.includes('AS semester')
    && query.includes('FROM academic_terms')) {
    return [[{
      termId: term.id,
      semester: term.name,
      startDate: term.startDate,
      isActive: true,
      isCurrent: true,
    }]]
  }
  if (query.includes('FROM academic_years WHERE id =')) return [[year]]
  if (query.includes('FROM academic_terms') && query.includes('WHERE id =')) return [[term]]
  if (query.includes('FROM school_sections section')
    && query.includes('unit_leader_section_assignments')) return [[section]]
  if (query.includes('FROM users account') && query.includes('teacher_attendance attendance')) return [[teacher]]
  return null
}

test('lists carried-over Unit Leader sections in the active semester attendance options', async (t) => {
  const semesterTwo = { ...term, id: 22, name: 'Semester 2' }
  const statements = []
  t.mock.method(pool, 'execute', async (query, values = []) => {
    statements.push({ query, values })
    if (query.includes('SELECT id FROM schools')) return [[{ id: 4 }]]
    if (query.includes('AS academicYearId') && query.includes('FROM academic_years')) {
      return [[{
        academicYearId: year.id,
        academicYear: year.name,
        yearStartDate: year.startDate,
        yearEndDate: year.endDate,
      }]]
    }
    if (query.includes('AS termId') && query.includes('AS semester')
      && query.includes('FROM academic_terms')) {
      return [[{
        termId: semesterTwo.id,
        semester: semesterTwo.name,
        startDate: '2027-01-01',
        isActive: true,
        isCurrent: true,
      }]]
    }
    if (query.includes('FROM academic_years WHERE id =')) return [[year]]
    if (query.includes('FROM academic_terms') && query.includes('WHERE id =')) {
      return [[semesterTwo]]
    }
    if (query.includes('FROM unit_leader_section_assignments assignment')
      && query.includes('JOIN academic_terms activeTerm')) {
      assert.match(query, /sectionTerm\.start_date < activeTerm\.start_date/)
      assert.doesNotMatch(query, /assignedTerm\.start_date/)
      assert.match(query, /NOT EXISTS/)
      assert.deepEqual(values, [
        semesterTwo.id, year.id, year.name,
        leader.id, 4, year.id, semesterTwo.id,
        year.id, year.name, semesterTwo.id,
        year.id, year.name,
      ])
      return [[section]]
    }
    assert.fail(`Unexpected teacher attendance options query: ${query}`)
  })

  const response = createResponse()
  await getTeacherAttendanceOptions({ user: leader }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.selectedTermId, semesterTwo.id)
  assert.deepEqual(response.body.sections.map(({ id }) => id), [section.id])
})

test('teacher roster is limited to subjects assigned in the Unit Leader section and active period', async (t) => {
  const statements = []
  t.mock.method(pool, 'execute', async (query, values = []) => {
    statements.push({ query, values })
    const result = commonQuery(query)
    if (result) return result
    if (query.includes('FROM teacher_attendance_submissions')) return [[]]
    assert.fail(`Unexpected teacher attendance query: ${query}`)
  })

  const response = createResponse()
  await getTeacherAttendanceRoster({
    user: leader,
    query: { academicYearId: '10', termId: '21', sectionId: '7', date: '2026-09-17' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.teachers.map((item) => item.teacherId), [teacher.teacherId])
  const unitAssignment = statements.find(({ query }) => query.includes('unit_leader_section_assignments'))
  assert.match(unitAssignment.query, /assignment\.unit_leader_id = \?/)
  assert.match(unitAssignment.query, /assignedSection\.id = assignment\.section_id/)
  assert.match(unitAssignment.query, /assignedSection\.academic_year_id = \?/)
  assert.doesNotMatch(unitAssignment.query, /assignedSection\.academic_term_id/)
  assert.deepEqual(unitAssignment.values, [
    leader.id, 10, '7', 4, 10, year.name,
    10, year.name,
  ])
  const roster = statements.find(({ query }) => query.includes('FROM users account')
    && query.includes('teacher_attendance attendance'))
  assert.match(roster.query, /assignment\.school_id = \? AND assignment\.academic_year_id = \?/)
  assert.match(roster.query, /currentSection\.id = \?/)
  assert.match(roster.query, /attendance\.term_id = \? AND attendance\.section_id = \?/)
  assert.doesNotMatch(roster.query, /assignedSection\.academic_term_id = \?/)
  assert.match(roster.query, /scheduleEntry\.school_id = \? AND scheduleEntry\.academic_year_id = \?[\s\S]*scheduleEntry\.section_id = \?/)
  assert.doesNotMatch(roster.query, /scheduleEntry\.academic_term_id = \?/)
  assert.match(roster.query, /legacyAssignment\.school_id = \?/)
  assert.match(roster.query, /currentSection\.id = \?/)
  assert.doesNotMatch(roster.query, /assignedSection\.academic_term_id = \?/)
  assert.deepEqual(roster.values, [
    10, 21, 7, '2026-09-17', 4,
    7, 4, 10, 10, year.name,
    4, 10, 7,
    7, 4, 10, year.name,
  ])
})

test('teacher attendance rejects academic years outside the active school period', async (t) => {
  t.mock.method(pool, 'execute', async (query) => {
    const result = commonQuery(query)
    if (result) return result
    assert.fail(`Unexpected stale-period query: ${query}`)
  })

  const response = createResponse()
  await getTeacherAttendanceRoster({
    user: leader,
    query: { academicYearId: '11', termId: '21', sectionId: '7', date: '2026-09-17' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 409)
  assert.match(response.body.message, /active academic year and semester/)
})

test('submitting saves a locked snapshot visible through Principal and School Admin report reads', async (t) => {
  const statements = []
  const connection = createConnection(async (query, values = []) => {
    statements.push({ query, values })
    const result = commonQuery(query)
    if (result) return result
    if (query.includes('FROM teacher_attendance_submissions') && query.includes('FOR UPDATE')) return [[]]
    if (query.includes('FROM teacher_attendance') && query.includes('FOR UPDATE')) {
      return [[{ teacherId: teacher.teacherId, status: teacher.status, remarks: null }]]
    }
    if (query.includes('INSERT INTO teacher_attendance_submissions')) return [{ insertId: 123 }]
    if (query.includes('UPDATE teacher_attendance')) return [{ affectedRows: 1 }]
    assert.fail(`Unexpected submission query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)
  t.mock.method(pool, 'execute', async (query, values = []) => {
    statements.push({ query, values })
    if (query.includes('SELECT id FROM schools')) return [[{ id: 4 }]]
    if (query.includes('SELECT DISTINCT section.id')) return [[section]]
    if (query.includes('FROM teacher_attendance_submissions submission')) {
      return [[{
        id: 123,
        date: new Date('2026-09-17T00:00:00.000Z'),
        academicYearId: 10,
        termId: 21,
        sectionId: 7,
        submittedBy: 'Unit Leader',
        snapshot: JSON.stringify(snapshot),
      }]]
    }
    assert.fail(`Unexpected report query: ${query}`)
  })

  const submitResponse = createResponse()
  const body = {
    academicYearId: 10,
    termId: 21,
    sectionId: 7,
    date: '2026-09-17',
    entries: [{ teacherId: teacher.teacherId, status: teacher.status, remarks: '' }],
  }
  await submitTeacherAttendanceReport({ user: leader, body }, submitResponse, (error) => { throw error })
  assert.equal(submitResponse.statusCode, 200)
  assert.equal(submitResponse.body.report.summary.present, 1)
  assert.equal(connection.committed, true)
  assert.equal(connection.rolledBack, false)
  assert.equal(connection.released, true)
  const insert = statements.find(({ query }) => query.includes('INSERT INTO teacher_attendance_submissions'))
  assert.deepEqual(JSON.parse(insert.values[6]), snapshot)
  assert.ok(statements.some(({ query }) => query.includes("SET submission_status = 'Submitted'")))

  for (const role of ['Principal', 'School Admin']) {
    const response = createResponse()
    await getTeacherAttendanceReports({
      user: { id: role === 'Principal' ? 50 : 60, role, schoolId: 4 },
      query: { date: '2026-09-17', sectionId: '7' },
    }, response, (error) => { throw error })
    assert.equal(response.statusCode, 200)
    assert.equal(response.body.reports.length, 1)
    assert.equal(response.body.reports[0].teachers[0].fullName, 'Aster Teacher')
    assert.equal(response.body.reports[0].section.id, 7)
    assert.deepEqual(response.body.sections.map((item) => item.id), [7])
  }
})

test('teacher attendance reports reject Unit Leaders and unrelated school roles', async () => {
  for (const role of ['Unit Leader', 'Teacher', 'Registrar']) {
    const response = createResponse()
    await getTeacherAttendanceReports({
      user: { id: 42, role, schoolId: 4 },
      query: {},
    }, response, (error) => { throw error })
    assert.equal(response.statusCode, 403)
  }
})
