import assert from 'node:assert/strict'
import test from 'node:test'
import {
  selectAcademicSemester,
  selectPreviousAcademicYear,
  selectPriorSemesterTwoTerm,
} from './reEnrollmentAcademicPeriod.js'

test('selects the preceding academic year by normalized adjacent year labels', () => {
  const years = [
    { id: 4, name: '2026-2027', startDate: '2026-09-01' },
    { id: 5, name: '2027/2028', startDate: '2027-09-01' },
    { id: 6, name: '2028-2029', startDate: '2028-09-01' },
  ]

  assert.equal(selectPreviousAcademicYear(years, {
    academicYearId: 6,
    academicYear: '2028/2029',
    yearStartDate: '2028-09-01',
  }).id, 5)
})

test('falls back to chronological dates and then preceding IDs when labels do not match', () => {
  assert.equal(selectPreviousAcademicYear([
    { id: 20, name: 'Current', startDate: '2028-09-01' },
    { id: 18, name: 'Prior', startDate: '2027-09-01' },
    { id: 19, name: 'Older', startDate: '2026-09-01' },
  ], { academicYearId: 20 }).id, 18)
  assert.equal(selectPreviousAcademicYear([
    { id: 9, name: 'Current' },
    { id: 8, name: 'Prior' },
  ], { academicYearId: 9 }).id, 8)
  assert.equal(selectPreviousAcademicYear([
    { id: 30, start_year: 2027, end_year: 2028 },
    { id: 31, start_year: 2028, end_year: 2029 },
  ], { academicYearId: 31 }).id, 30)
})

test('recognizes semester number fields and common Semester 2 labels', () => {
  assert.equal(selectAcademicSemester([
    { id: 1, name: 'First Semester' },
    { id: 2, semester_number: '2', name: 'Term B' },
  ], 2).id, 2)
  assert.equal(selectAcademicSemester([
    { id: 1, name: 'semester 1' },
    { id: 2, name: 'Second Semester' },
  ], 2).id, 2)
  assert.equal(selectAcademicSemester([
    { id: 2, name: '2' },
  ], 2).id, 2)
})

test('finds an earlier Semester 2 term when the academic year row is reused', () => {
  const terms = [
    { id: 9, academicYearId: 16, name: 'Semester 2', startDate: '2027-01-30' },
    { id: 10, academicYearId: 16, name: 'Semester 1', startDate: '2028-09-20' },
  ]

  assert.equal(selectPriorSemesterTwoTerm(terms, 10).id, 9)
})
