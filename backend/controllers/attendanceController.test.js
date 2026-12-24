import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import {
  getAttendanceOptions,
  getAttendanceRecords,
  getAttendanceReportOptions,
  getAttendanceReportSummary,
  getAttendanceRoster,
  saveDailyAttendance,
  submitAttendanceReport,
  updateAttendanceRecord,
} from './attendanceController.js'

const user = { id: 42, role: 'Unit Leader', schoolId: 4 }
const year = { id: 10, name: '2019 E.C', startDate: '2026-09-01', endDate: '2027-06-30' }
const term = { id: 21, name: 'Semester 1', academicYearId: 10, startDate: '2026-09-15', endDate: '2026-12-31' }
const section = {
  id: 7,
  gradeLevel: 'Grade 9',
  sectionName: 'A',
  academicYearId: 10,
  academicYearLabel: '2019 E.C',
  academicTermId: 21,
  homeroomTeacherId: 42,
  academicYear: '2019 E.C',
  schoolName: 'Gimba',
}
const roster = [
  { id: 1, fullName: 'Ada Student', studentCode: 'S-1' },
  { id: 2, fullName: 'Ben Student', studentCode: 'S-2' },
]
const scope = { schoolId: 4, academicYearId: 10, termId: 21, semester: 1, sectionId: 7 }
const dailyRows = [
  { studentId: 1, ...scope, dailyRecordCount: 3, presentDays: 1, absentDays: 1, lateDays: 1, excusedDays: 0 },
  { studentId: 2, ...scope, dailyRecordCount: 1, presentDays: 0, absentDays: 0, lateDays: 0, excusedDays: 1 },
]
const totals = {
  recordedDays: 2,
  studentDayRecords: 4,
  studentsWithRecords: 2,
  presentDays: 1,
  absentDays: 1,
  lateDays: 1,
  excusedDays: 1,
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

function periodQueryResult(query, overrides = {}) {
  if (query.includes('SELECT id FROM schools')) return [[{ id: 4 }]]
  if (query.includes('FROM academic_years WHERE id = ?')) return [[year]]
  if (query.includes('FROM academic_terms') && query.includes('WHERE id = ?')) return [[term]]
  if (query.includes('FROM school_sections section')) return [[section]]
  if (query.includes('SELECT attendance.id')) return [overrides.records || [{
    id: 55,
    studentId: 1,
    studentName: 'Ada Student',
    studentCode: 'S-1',
    attendanceDate: new Date('2026-09-17T00:00:00.000Z'),
    month: '2026-09',
    status: 'Present',
    remarks: 'On time',
  }]]
  if (query.includes('FROM student_attendance') && query.includes('FOR UPDATE')) return [[{ id: 55 }]]
  if (query.includes('FROM students student')) return [roster]
  if (query.includes('GROUP BY attendance.student_id, student.full_name')) return [[]]
  if (query.includes('FROM student_attendance') && query.includes('GROUP BY student_id')) {
    return [overrides.dailyRows || dailyRows]
  }
  if (query.includes('COUNT(DISTINCT attendance_date)')) return [[{ ...totals, ...overrides.totals }]]
  return null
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

function expectAttendanceGrid(report) {
  assert.deepEqual(report.dates, ['2026-09-17'])
  assert.equal(report.schoolName, 'Gimba')
  assert.equal(report.academicYear, '2019 E.C')
  assert.equal(report.semesterName, 'Semester 1')
  assert.deepEqual(report.section, {
    id: 7,
    gradeLevel: 'Grade 9',
    sectionName: 'A',
    stream: '',
  })
}

test('attendance options include only assigned Unit Leader sections for the selected school', async (t) => {
  let sectionQuery
  t.mock.method(pool, 'execute', async (query, values) => {
    if (query.includes('SELECT id FROM schools')) return [[{ id: 4 }]]
    if (query.includes('FROM academic_years WHERE school_id')) return [[year]]
    if (query.includes('FROM academic_terms')) return [[{ ...term, isActive: true }]]
    if (query.includes('FROM school_sections section')) {
      sectionQuery = { query, values }
      return [[section]]
    }
    assert.fail(`Unexpected attendance options query: ${query}`)
  })

  const response = createResponse()
  await getAttendanceOptions({ user, query: {} }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.sections.map((item) => item.id), [7])
  assert.match(sectionQuery.query, /section\.school_id = \?/)
  assert.match(sectionQuery.query, /unit_leader_section_assignments/)
  assert.match(sectionQuery.query, /assignment\.academic_year_id = \?/)
  assert.match(sectionQuery.query, /assignment\.unit_leader_id = \?/)
  assert.deepEqual(sectionQuery.values, [4, 10, '2019 E.C', user.id, 10])
  assert.doesNotMatch(sectionQuery.query, /AND section\.academic_term_id/)
})

test('homeroom Teachers receive only their active homeroom in attendance options', async (t) => {
  let sectionQuery
  t.mock.method(pool, 'execute', async (query, values = []) => {
    if (query.includes('SELECT id FROM schools')) return [[{ id: 4 }]]
    if (query.includes('FROM academic_years WHERE school_id')) return [[year]]
    if (query.includes('FROM academic_terms')) return [[{ ...term, isActive: true }]]
    if (query.includes('FROM school_sections section')) {
      sectionQuery = { query, values }
      return [[section]]
    }
    assert.fail(`Unexpected homeroom attendance options query: ${query}`)
  })

  const response = createResponse()
  await getAttendanceOptions({
    user: { id: 42, role: 'Teacher', schoolId: 4, assignedRoles: ['Teacher'] },
    query: {},
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.sections.map((item) => item.id), [7])
  assert.match(sectionQuery.query, /section\.homeroom_teacher_id = \?/)
  assert.doesNotMatch(sectionQuery.query, /unit_leader_section_assignments/)
  assert.deepEqual(sectionQuery.values, [4, 10, '2019 E.C', 42])
  assert.doesNotMatch(sectionQuery.query, /AND section\.academic_term_id/)
})

test('homeroom Teachers can read attendance only for their own active homeroom section', async (t) => {
  let sectionScopeQuery
  t.mock.method(pool, 'execute', async (query, values = []) => {
    const result = periodQueryResult(query)
    if (result) {
      if (query.includes('FROM school_sections section')) {
        sectionScopeQuery = { query, values }
      }
      return result
    }
    if (query.includes('SELECT id FROM schools')) return [[{ id: 4 }]]
    assert.fail(`Unexpected homeroom attendance roster query: ${query}`)
  })

  const response = createResponse()
  await getAttendanceRoster({
    user: { id: 42, role: 'Teacher', schoolId: 4, assignedRoles: ['Teacher'] },
    query: { academicYearId: 10, termId: 21, sectionId: 7 },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.section.id, 7)
  assert.match(sectionScopeQuery.query, /section\.homeroom_teacher_id = \?/)
  assert.deepEqual(sectionScopeQuery.values, [10, 7, 4, 10, '2019 E.C', 42])
  assert.doesNotMatch(sectionScopeQuery.query, /section\.academic_term_id = \?/)
})

test('daily attendance saves every roster student with selected statuses and notes', async (t) => {
  const statements = []
  const connection = createConnection(async (query, values) => {
    statements.push({ query, values })
    const result = periodQueryResult(query)
    if (result) return result
    if (query.includes('INSERT INTO student_attendance')) return [{ affectedRows: 2 }]
    assert.fail(`Unexpected daily attendance query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const response = createResponse()
  await saveDailyAttendance({
    user,
    body: {
      academicYearId: 10,
      termId: 21,
      sectionId: 7,
      date: '2026-09-17',
      entries: [
        { studentId: 1, status: 'Absent', remarks: 'Ill' },
        { studentId: 2, status: 'Late', remarks: 'Bus delay' },
      ],
    },
  }, response, (error) => { throw error })

  const saved = statements.find(({ query }) => query.includes('INSERT INTO student_attendance'))
  assert.ok(saved)
  assert.deepEqual(saved.values, [
    4, 1, 10, 21, 1, 7, '2026-09-17', 'Absent', 'Ill', user.id, user.id,
    4, 2, 10, 21, 1, 7, '2026-09-17', 'Late', 'Bus delay', user.id, user.id,
  ])
  assert.equal(response.body.savedCount, 2)
  assert.equal(connection.committed, true)
  assert.equal(connection.rolledBack, false)
  assert.equal(connection.released, true)
})

test('monthly and semester previews calculate status totals from saved attendance in the assigned scope', async (t) => {
  const queries = []
  t.mock.method(pool, 'execute', async (query, values) => {
    queries.push({ query, values })
    const result = periodQueryResult(query)
    if (result) return result
    assert.fail(`Unexpected attendance summary query: ${query}`)
  })

  for (const [reportType, month, expectedRange] of [
    ['Monthly', '2026-09', ['2026-09-15', '2026-09-30']],
    ['Semester', undefined, ['2026-09-15', '2026-12-31']],
  ]) {
    const query = { academicYearId: '10', termId: '21', sectionId: '7', reportType }
    if (month) query.month = month
    const response = createResponse()
    await getAttendanceReportSummary({ user, query }, response, (error) => { throw error })

    assert.equal(response.statusCode, 200)
    assert.deepEqual([response.body.range.from, response.body.range.to], expectedRange)
    assert.deepEqual({
      recordedDays: response.body.summary.recordedDays,
      studentDayRecords: response.body.summary.studentDayRecords,
      studentsWithRecords: response.body.summary.studentsWithRecords,
      presentDays: response.body.summary.presentDays,
      absentDays: response.body.summary.absentDays,
      lateDays: response.body.summary.lateDays,
      excusedDays: response.body.summary.excusedDays,
    }, totals)
    assert.deepEqual(response.body.summary.students.map((student) => student.absentDays), [1, 0])
  }

  const sectionLookup = queries.find(({ query }) => query.includes('FROM school_sections section'))
  assert.match(sectionLookup.query, /section\.school_id = \?/)
  assert.match(sectionLookup.query, /unit_leader_section_assignments/)
  assert.match(sectionLookup.query, /assignment\.academic_year_id = \?/)
  assert.match(sectionLookup.query, /assignment\.unit_leader_id = \?/)
  assert.equal(queries.some(({ query }) => query.includes('student_attendance_semester_totals')), false)
})

test('submitted report persists the same calculated daily-attendance summary', async (t) => {
  let storedSummary
  const connection = createConnection(async (query, values) => {
    const result = periodQueryResult(query)
    if (result) return result
    if (query.includes('FROM attendance_report_submissions')) return [[]]
    if (query.includes('INSERT INTO attendance_report_submissions')) {
      storedSummary = JSON.parse(values[7])
      return [{ insertId: 33 }]
    }
    assert.fail(`Unexpected report submission query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const response = createResponse()
  await submitAttendanceReport({
    user,
    body: {
      academicYearId: 10,
      termId: 21,
      sectionId: 7,
      reportType: 'Semester',
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 201)
  assert.equal(response.body.reportId, 33)
  assert.equal(storedSummary.recordedDays, 2)
  assert.equal(storedSummary.absentDays, 1)
  assert.equal(storedSummary.lateDays, 1)
  assert.equal(storedSummary.excusedDays, 1)
  assert.deepEqual(storedSummary.dates, ['2026-09-17'])
  assert.ok(storedSummary.records.some((record) => (
    record.studentName === 'Ada Student'
      && record.studentCode === 'S-1'
      && record.attendanceDate === '2026-09-17'
      && record.status === 'Present'
  )))
  assert.equal(storedSummary.schoolName, 'Gimba')
  assert.equal(storedSummary.academicYear, '2019 E.C')
  assert.equal(storedSummary.semesterName, 'Semester 1')
  assert.equal(connection.committed, true)
  assert.equal(connection.rolledBack, false)
  assert.equal(connection.released, true)
})

test('report submission rejects a period with no saved attendance days', async (t) => {
  const connection = createConnection(async (query) => {
    const result = periodQueryResult(query, {
      totals: {
        recordedDays: 0,
        studentDayRecords: 0,
        studentsWithRecords: 0,
        presentDays: 0,
        absentDays: 0,
        lateDays: 0,
        excusedDays: 0,
      },
    })
    if (result) return result
    assert.fail(`A report without attendance must not be stored: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const response = createResponse()
  await submitAttendanceReport({
    user,
    body: {
      academicYearId: 10,
      termId: 21,
      sectionId: 7,
      reportType: 'Semester',
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.match(response.body.message, /Save daily attendance/)
  assert.equal(connection.rolledBack, true)
  assert.equal(connection.released, true)
})

test('attendance options reject users without Unit Leader or Teacher roles', async (t) => {
  t.mock.method(pool, 'execute', async () => {
    assert.fail('Unauthorized attendance options must be rejected before school lookup.')
  })

  const response = createResponse()
  await getAttendanceOptions({ user: { ...user, role: 'Student' }, query: {} }, response, (error) => { throw error })

  assert.equal(response.statusCode, 403)
})

test('Unit Leader report options identify only assigned sections as editable', async (t) => {
  const unitLeader = { id: 77, role: 'Unit Leader', schoolId: 4 }
  let sectionLookup
  t.mock.method(pool, 'execute', async (query, values) => {
    if (query.includes('SELECT id FROM schools')) return [[{ id: 4 }]]
    if (query.includes('FROM academic_years WHERE school_id')) return [[year]]
    if (query.includes('FROM academic_terms')) return [[{ ...term, isActive: true }]]
    if (query.includes('FROM school_sections section')) {
      sectionLookup = { query, values }
      return [[{ ...section, canEditAttendance: 1 }]]
    }
    assert.fail(`Unexpected report options query: ${query}`)
  })

  const response = createResponse()
  await getAttendanceReportOptions({ user: unitLeader, query: {} }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.sections[0].canEditAttendance, 1)
  assert.match(sectionLookup.query, /unit_leader_section_assignments/)
  assert.match(sectionLookup.query, /assignment\.unit_leader_id = \?/)
  assert.deepEqual(sectionLookup.values, [unitLeader.id, 10, 4, 10, '2019 E.C', unitLeader.id, 10])
})

test('attendance detail records include date, month, student ID, and student status totals in assigned Unit Leader scope', async (t) => {
  const unitLeader = { id: 77, role: 'Unit Leader', schoolId: 4 }
  const queries = []
  t.mock.method(pool, 'execute', async (query, values) => {
    queries.push({ query, values })
    const result = periodQueryResult(query)
    if (result) return result
    assert.fail(`Unexpected attendance record query: ${query}`)
  })

  const response = createResponse()
  await getAttendanceRecords({
    user: unitLeader,
    query: {
      academicYearId: '10',
      termId: '21',
      sectionId: '7',
      reportType: 'Monthly',
      month: '2026-09',
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.range, {
    from: '2026-09-15',
    to: '2026-09-30',
    month: '2026-09',
  })
  assert.deepEqual(response.body.records[0], {
    id: 55,
    studentId: 1,
    studentName: 'Ada Student',
    studentCode: 'S-1',
    attendanceDate: '2026-09-17',
    month: '2026-09',
    status: 'Present',
    remarks: 'On time',
  })
  expectAttendanceGrid(response.body)
  assert.deepEqual(response.body.summary.students.map((student) => student.fullName), ['Ada Student', 'Ben Student'])
  const sectionLookup = queries.find(({ query }) => query.includes('FROM school_sections section'))
  assert.match(sectionLookup.query, /unit_leader_section_assignments/)
  assert.deepEqual(sectionLookup.values, ['10', '7', 4, '10', '2019 E.C', unitLeader.id, '10'])
})

test('attendance date columns contain only unique saved dates in chronological order', async (t) => {
  const savedRecords = [
    {
      id: 57,
      studentId: 2,
      studentName: 'Ben Student',
      studentCode: 'S-2',
      attendanceDate: new Date('2026-09-19T00:00:00.000Z'),
      month: '2026-09',
      status: 'Absent',
      remarks: '',
    },
    {
      id: 56,
      studentId: 2,
      studentName: 'Ben Student',
      studentCode: 'S-2',
      attendanceDate: new Date('2026-09-17T00:00:00.000Z'),
      month: '2026-09',
      status: 'Late',
      remarks: '',
    },
    {
      id: 55,
      studentId: 1,
      studentName: 'Ada Student',
      studentCode: 'S-1',
      attendanceDate: new Date('2026-09-17T00:00:00.000Z'),
      month: '2026-09',
      status: 'Present',
      remarks: '',
    },
  ]
  t.mock.method(pool, 'execute', async (query) => {
    const result = periodQueryResult(query, { records: savedRecords })
    if (result) return result
    assert.fail(`Unexpected attendance date query: ${query}`)
  })

  const response = createResponse()
  await getAttendanceRecords({
    user,
    query: {
      academicYearId: '10',
      termId: '21',
      sectionId: '7',
      reportType: 'Monthly',
      month: '2026-09',
    },
  }, response, (error) => { throw error })

  assert.deepEqual(response.body.dates, ['2026-09-17', '2026-09-19'])
})

test('attendance report snapshot has no date columns when the selected period has no saved records', async (t) => {
  t.mock.method(pool, 'execute', async (query) => {
    const result = periodQueryResult(query, {
      records: [],
      dailyRows: [],
      totals: {
        recordedDays: 0,
        studentDayRecords: 0,
        studentsWithRecords: 0,
        presentDays: 0,
        absentDays: 0,
        lateDays: 0,
        excusedDays: 0,
      },
    })
    if (result) return result
    assert.fail(`Unexpected empty attendance query: ${query}`)
  })

  const response = createResponse()
  await getAttendanceRecords({
    user,
    query: {
      academicYearId: '10',
      termId: '21',
      sectionId: '7',
      reportType: 'Monthly',
      month: '2026-09',
    },
  }, response, (error) => { throw error })

  assert.deepEqual(response.body.records, [])
  assert.deepEqual(response.body.dates, [])
  assert.equal(response.body.summary.recordedDays, 0)
})

test('attendance corrections persist and refresh monthly and semester report snapshots', async (t) => {
  const unitLeader = { id: 77, role: 'Unit Leader', schoolId: 4 }
  const statements = []
  let savedStatus = 'Present'
  const connection = createConnection(async (query, values) => {
    statements.push({ query, values })
    if (query.includes('UPDATE student_attendance')) {
      savedStatus = values[0]
      return [{ affectedRows: 1 }]
    }
    if (query.includes('FROM attendance_report_submissions') && query.includes('FOR UPDATE')) {
      return [[
        { id: 1, reportType: 'Monthly', reportMonth: '2026-09' },
        { id: 2, reportType: 'Semester', reportMonth: '' },
      ]]
    }
    if (query.includes('UPDATE attendance_report_submissions')) return [{ affectedRows: 1 }]
    if (query.includes('SELECT attendance.id') && savedStatus === 'Absent') {
      return [[{
        id: 55,
        studentId: 1,
        studentName: 'Ada Student',
        studentCode: 'S-1',
        attendanceDate: new Date('2026-09-17T00:00:00.000Z'),
        month: '2026-09',
        status: 'Absent',
        remarks: 'Verified absence',
      }]]
    }
    const updatedDailyRows = savedStatus === 'Absent'
      ? [
        { studentId: 1, ...scope, dailyRecordCount: 3, presentDays: 0, absentDays: 2, lateDays: 1, excusedDays: 0 },
        dailyRows[1],
      ]
      : dailyRows
    const result = periodQueryResult(query, {
      dailyRows: updatedDailyRows,
      totals: savedStatus === 'Absent'
        ? { presentDays: 0, absentDays: 2, lateDays: 1, excusedDays: 1 }
        : {},
    })
    if (result) return result
    assert.fail(`Unexpected attendance correction query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const response = createResponse()
  await updateAttendanceRecord({
    user: unitLeader,
    body: {
      academicYearId: 10,
      termId: 21,
      sectionId: 7,
      studentId: 1,
      date: '2026-09-17',
      status: 'Absent',
      remarks: 'Verified absence',
    },
  }, response, (error) => { throw error })

  const saved = statements.find(({ query }) => query.includes('UPDATE student_attendance'))
  assert.deepEqual(saved.values, ['Absent', 'Verified absence', unitLeader.id, 55, 4])
  const refreshedReports = statements.filter(({ query }) => query.includes('UPDATE attendance_report_submissions'))
  assert.equal(refreshedReports.length, 2)
  assert.equal(JSON.parse(refreshedReports[0].values[0]).absentDays, 2)
  assert.equal(JSON.parse(refreshedReports[1].values[0]).absentDays, 2)
  assert.equal(JSON.parse(refreshedReports[0].values[0]).records[0].status, 'Absent')
  assert.equal(JSON.parse(refreshedReports[1].values[0]).records[0].remarks, 'Verified absence')
  assert.deepEqual(JSON.parse(refreshedReports[0].values[0]).dates, ['2026-09-17'])
  assert.deepEqual(JSON.parse(refreshedReports[1].values[0]).dates, ['2026-09-17'])
  assert.equal(response.statusCode, 200)
  assert.equal(response.body.recordId, 55)
  assert.equal(connection.committed, true)
  assert.equal(connection.rolledBack, false)
  assert.equal(connection.released, true)
})

test('Unit Leader cannot edit attendance in a section outside their assignment', async (t) => {
  const unitLeader = { id: 77, role: 'Unit Leader', schoolId: 4 }
  let updateAttempted = false
  const connection = createConnection(async (query) => {
    if (query.includes('FROM school_sections section')) return [[]]
    if (query.includes('UPDATE student_attendance')) updateAttempted = true
    const result = periodQueryResult(query)
    if (result) return result
    assert.fail(`Unexpected out-of-scope correction query: ${query}`)
  })
  t.mock.method(pool, 'getConnection', async () => connection)

  const response = createResponse()
  await updateAttendanceRecord({
    user: unitLeader,
    body: {
      academicYearId: 10,
      termId: 21,
      sectionId: 8,
      studentId: 1,
      date: '2026-09-17',
      status: 'Excused',
      remarks: '',
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 404)
  assert.equal(updateAttempted, false)
  assert.equal(connection.rolledBack, true)
  assert.equal(connection.released, true)
})
