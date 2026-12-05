import test from 'node:test'
import assert from 'node:assert/strict'
import {
  attendanceSemesterNumber,
  attendanceReportRange,
  buildAttendanceReportSummary,
  canReadAttendanceReports,
  canRecordAttendance,
  normalizeDailyAttendanceEntries,
} from './attendanceData.js'

test('parses semester labels while rejecting unrelated academic terms', () => {
  assert.equal(attendanceSemesterNumber('Semester 1'), 1)
  assert.equal(attendanceSemesterNumber('Semister II'), 2)
  assert.equal(attendanceSemesterNumber('Second Term'), 2)
  assert.equal(attendanceSemesterNumber('Summer'), null)
})

test('only assigned homeroom Teachers can record; report readers cannot', () => {
  const section = { homeroomTeacherId: 7 }
  assert.equal(canRecordAttendance({ id: 7, role: 'Teacher' }, section), true)
  assert.equal(canRecordAttendance({ id: 8, role: 'Teacher' }, section), false)
  assert.equal(canRecordAttendance({ id: 7, role: 'Registrar' }, section), false)
  for (const role of ['Registrar', 'Unit Leader', 'Vice Principal', 'Principal', 'Admin', 'School Admin']) {
    assert.equal(canReadAttendanceReports(role), true)
  }
  assert.equal(canReadAttendanceReports('Teacher'), false)
})

test('monthly and semester reports resolve scoped date ranges', () => {
  const term = { startDate: '2026-09-15', endDate: '2027-01-20' }
  assert.deepEqual(attendanceReportRange('Monthly', '2026-09', term), {
    from: '2026-09-15',
    to: '2026-09-30',
    month: '2026-09',
  })
  assert.deepEqual(attendanceReportRange('Semester', '', term), {
    from: '2026-09-15',
    to: '2027-01-20',
    month: '',
  })
  assert.throws(() => attendanceReportRange('Monthly', '2026-08', term), /does not overlap/)
  assert.throws(() => attendanceReportRange('Monthly', '2026-13', term), /valid month/)
})

test('semester report summaries calculate status totals from saved daily attendance', () => {
  const scope = { schoolId: 4, academicYearId: 10, termId: 21, semester: 1, sectionId: 7 }
  const summary = buildAttendanceReportSummary(
    [{ id: 1, fullName: 'Ada Student' }, { id: 2, fullName: 'Ben Student' }],
    [
      { studentId: 1, ...scope, dailyRecordCount: 4, presentDays: 1, absentDays: 1, lateDays: 1, excusedDays: 1 },
      { studentId: 1, ...scope, academicYearId: 11, dailyRecordCount: 90, presentDays: 0, absentDays: 90, lateDays: 0, excusedDays: 0 },
    ],
    scope
  )
  assert.deepEqual(summary.map((student) => [
    student.presentDays,
    student.absentDays,
    student.lateDays,
    student.excusedDays,
  ]), [
    [1, 1, 1, 1],
    [null, null, null, null],
  ])
  assert.deepEqual(summary.map((student) => student.attendanceSource), ['daily', 'unrecorded'])
})

test('monthly report counts include only attendance records in the matching school and section', () => {
  const scope = { schoolId: 4, academicYearId: 10, termId: 21, semester: 1, sectionId: 7 }
  const [student] = buildAttendanceReportSummary(
    [{ id: 1, fullName: 'Ada Student' }],
    [
      { studentId: 1, ...scope, dailyRecordCount: 3, presentDays: 1, absentDays: 1, lateDays: 1, excusedDays: 0 },
      { studentId: 1, ...scope, schoolId: 5, dailyRecordCount: 30, presentDays: 0, absentDays: 30, lateDays: 0, excusedDays: 0 },
      { studentId: 1, ...scope, sectionId: 8, dailyRecordCount: 30, presentDays: 0, absentDays: 30, lateDays: 0, excusedDays: 0 },
    ],
    scope
  )
  assert.deepEqual([
    student.presentDays,
    student.absentDays,
    student.lateDays,
    student.excusedDays,
    student.attendanceSource,
  ], [1, 1, 1, 0, 'daily'])
})

test('daily batch defaults omitted roster students to Present and preserves selected statuses', () => {
  const result = normalizeDailyAttendanceEntries(
    [{ id: 1 }, { id: 2 }, { id: 3 }],
    [{ studentId: 2, status: 'Absent' }, { studentId: 3, status: 'Late', remarks: 'Bus delay' }]
  )
  assert.deepEqual(result, [
    { studentId: 1, status: 'Present', remarks: null },
    { studentId: 2, status: 'Absent', remarks: null },
    { studentId: 3, status: 'Late', remarks: 'Bus delay' },
  ])
})

test('rejects duplicate or out-of-section daily entries', () => {
  assert.throws(
    () => normalizeDailyAttendanceEntries([{ id: 1 }], [
      { studentId: 1, status: 'Absent' },
      { studentId: 1, status: 'Present' },
    ]),
    /duplicate student/
  )
  assert.throws(
    () => normalizeDailyAttendanceEntries([{ id: 1 }], [{ studentId: 2 }]),
    /outside the selected section/
  )
})
