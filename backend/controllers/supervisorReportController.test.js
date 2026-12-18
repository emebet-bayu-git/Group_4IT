import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeSupervisorSchools } from './supervisorReportController.js'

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
