import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildStudentDirectoryCsv,
  filterStudentsForActiveAcademicYear,
} from './studentDirectoryCsv.js'

test('exports filtered directory fields with a UTF-8 BOM and escaped CSV values', () => {
  const csv = buildStudentDirectoryCsv([
    {
      name: 'አማኑኤል, "M"',
      roll: '17',
      dateOfBirth: '2008-02-03',
      guardianName: 'Guardian\nName',
      academicYear: '2017',
    },
  ])

  assert.ok(csv.startsWith('\uFEFF'))
  assert.match(csv, /"Full Name","Student ID","Gender","Age","Date of Birth \(Ethiopian\)"/)
  assert.match(csv, /"አማኑኤል, ""M"""/)
  assert.match(csv, /"Guardian\nName"/)
  assert.match(csv, /"2017"/)
})

test('exports Gregorian database dates as round-trippable Ethiopian dates', () => {
  const csv = buildStudentDirectoryCsv([{
    dateOfBirth: '2023-09-12',
    registrationDate: '2024-09-11',
    academicYear: '2017/2018',
  }])

  assert.match(csv, /"01\/01\/2016"/)
  assert.match(csv, /"01\/01\/2017"/)
  assert.match(csv, /"2016"/)
})

test('limits exported rows to the active academic year', () => {
  const students = [
    { id: 1, academicYear: '2017' },
    { id: 2, academicYear: '2016' },
  ]

  assert.deepEqual(filterStudentsForActiveAcademicYear(students, '2017'), [students[0]])
  assert.deepEqual(filterStudentsForActiveAcademicYear(students, null), students)
})
