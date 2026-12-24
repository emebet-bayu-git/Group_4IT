import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import {
  getSupervisorReportOptions,
  generateSupervisorTotalReport,
  summarizeSupervisorSchools,
} from './supervisorReportController.js'

function createResponse() {
  return {
    statusCode: 200,
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

test('aggregates enrollment, attendance, and pass/fail counts across schools', () => {
  const totals = summarizeSupervisorSchools([
    {
      enrollment: 100,
      activeTeachers: 8,
      attendanceRecords: 80,
      presentRecords: 72,
      gradedStudents: 60,
      passingStudents: 48,
    },
    {
      enrollment: 50,
      activeTeachers: 4,
      attendanceRecords: 40,
      presentRecords: 36,
      gradedStudents: 20,
      passingStudents: 15,
    },
  ])

  assert.deepEqual(totals, {
    schoolCount: 2,
    enrollment: 150,
    activeTeachers: 12,
    attendanceRecords: 120,
    presentRecords: 108,
    gradedStudents: 80,
    passingStudents: 63,
    failingStudents: 17,
    attendanceRate: 90,
    passRate: 78.8,
  })
})

test('reports unavailable rates when no attendance or approved results exist', () => {
  const totals = summarizeSupervisorSchools([])

  assert.equal(totals.schoolCount, 0)
  assert.equal(totals.attendanceRate, null)
  assert.equal(totals.passRate, null)
  assert.equal(totals.failingStudents, 0)
})

test('returns zero-valued regional options without database records', async () => {
  const originalExecute = pool.execute
  pool.execute = async (sql) => {
    if (sql.includes('FROM users account')) {
      return [[{ name: 'Aster Bekele', signatureUrl: null, assignedRegion: 'Amhara' }], []]
    }
    if (sql.includes('COUNT(*) AS dispatchCount')) return [[{ dispatchCount: 0 }], []]
    if (sql.includes('COUNT(DISTINCT student.id)')) return [[{ totalStudents: 0 }], []]
    return [[], []]
  }

  try {
    const response = createResponse()
    await getSupervisorReportOptions({ user: { id: 8 } }, response, (error) => { throw error })

    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.body.overview, {
      managedSchools: 0,
      totalStudents: 0,
      overallPassRate: 0,
    })
    assert.equal(response.body.dispatchCount, 0)
    assert.deepEqual(response.body.periods, [])
  } finally {
    pool.execute = originalExecute
  }
})

test('rejects report requests outside the assigned school region', async () => {
  const originalExecute = pool.execute
  let queryCount = 0
  pool.execute = async () => {
    queryCount += 1
    return [[{ name: 'Aster Bekele', signatureUrl: null, assignedRegion: 'Amhara' }], []]
  }

  try {
    const response = createResponse()
    await generateSupervisorTotalReport({
      user: { id: 8 },
      body: {
        level: 'Regional',
        region: 'Oromia',
        academicYear: '2019 E.C.',
        semester: 'Semester 1',
      },
    }, response, (error) => { throw error })

    assert.equal(response.statusCode, 403)
    assert.equal(response.body.message, 'Reports are limited to your assigned region.')
    assert.equal(queryCount, 1)
  } finally {
    pool.execute = originalExecute
  }
})
