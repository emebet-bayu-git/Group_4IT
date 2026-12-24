import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildStudentAbsenceAlerts,
  buildTeacherAbsenceAlerts,
} from './attendancePolicyAlerts.js'

test('student administrative alerts trigger only above 11 unauthorized absences', () => {
  const alerts = buildStudentAbsenceAlerts([
    { studentId: 1, fullName: 'Ada Student', unauthorizedAbsenceDays: 11 },
    { studentId: 2, fullName: 'Ben Student', unauthorizedAbsenceDays: 12 },
  ])

  assert.deepEqual(alerts, [{
    category: 'student-unauthorized-absence',
    studentId: 2,
    name: 'Ben Student',
    unauthorizedAbsenceDays: 12,
    threshold: 11,
  }])
})

test('teacher administrative alerts trigger after more than three consecutive recorded absences', () => {
  const alerts = buildTeacherAbsenceAlerts([
    { staffId: 1, fullName: 'Ada Teacher', attendanceDate: '2026-09-14', status: 'Absent' },
    { staffId: 1, fullName: 'Ada Teacher', attendanceDate: '2026-09-15', status: 'Absent' },
    { staffId: 1, fullName: 'Ada Teacher', attendanceDate: '2026-09-16', status: 'Absent' },
    { staffId: 1, fullName: 'Ada Teacher', attendanceDate: '2026-09-17', status: 'Absent' },
    { staffId: 2, fullName: 'Ben Teacher', attendanceDate: '2026-09-14', status: 'Absent' },
    { staffId: 2, fullName: 'Ben Teacher', attendanceDate: '2026-09-15', status: 'Absent' },
    { staffId: 2, fullName: 'Ben Teacher', attendanceDate: '2026-09-16', status: 'Present' },
    { staffId: 2, fullName: 'Ben Teacher', attendanceDate: '2026-09-17', status: 'Absent' },
  ])

  assert.deepEqual(alerts, [{
    category: 'teacher-consecutive-unauthorized-absence',
    staffId: 1,
    name: 'Ada Teacher',
    consecutiveUnauthorizedAbsenceDays: 4,
    threshold: 3,
  }])
})

test('teacher absence sequences bridge weekends but reset across longer unrecorded periods', () => {
  const alerts = buildTeacherAbsenceAlerts([
    { staffId: 1, fullName: 'Ada Teacher', attendanceDate: '2026-09-18', status: 'Absent' },
    { staffId: 1, fullName: 'Ada Teacher', attendanceDate: '2026-09-21', status: 'Absent' },
    { staffId: 1, fullName: 'Ada Teacher', attendanceDate: '2026-09-22', status: 'Absent' },
    { staffId: 1, fullName: 'Ada Teacher', attendanceDate: '2026-09-23', status: 'Absent' },
    { staffId: 1, fullName: 'Ada Teacher', attendanceDate: '2026-09-29', status: 'Absent' },
  ])

  assert.equal(alerts[0].consecutiveUnauthorizedAbsenceDays, 4)
})
