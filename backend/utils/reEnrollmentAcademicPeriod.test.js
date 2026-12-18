import assert from 'node:assert/strict'
import test from 'node:test'
import {
  selectAcademicSemester,
  selectPreviousAcademicYear,
  selectPreviousArchivedAcademicYear,
  selectPreviousAcademicYearPeriod,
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

test('does not use an older year Semester 2 when the preceding academic year has none', () => {
  const years = [
    { id: 10, name: '2029/2030', startDate: '2029-09-01' },
    { id: 9, name: '2028/2029', startDate: '2028-09-01' },
    { id: 8, name: '2027/2028', startDate: '2027-09-01' },
  ]
  const terms = [
    { id: 80, academicYearId: 8, name: 'Semester 2', startDate: '2028-01-30' },
    { id: 90, academicYearId: 9, name: 'Semester 1', startDate: '2028-09-20' },
    { id: 100, academicYearId: 10, name: 'Semester 1', startDate: '2029-09-20' },
  ]

  assert.deepEqual(
    selectPreviousAcademicYearPeriod(years, terms, { academicYearId: 10 }),
    {
      ...years[1],
      id: 9,
      semesterOneTermId: 90,
      termId: null,
      semesterTwoStartDate: null,
    }
  )
})

test('uses Semester 2 from the immediately preceding academic year', () => {
  const years = [
    { id: 10, name: '2029/2030', startDate: '2029-09-01' },
    { id: 9, name: '2028/2029', startDate: '2028-09-01' },
  ]
  const terms = [
    { id: 90, academicYearId: 9, name: 'Semester 1', startDate: '2028-09-20' },
    { id: 91, academicYearId: 9, name: 'Semester 2', startDate: '2029-01-30' },
  ]

  assert.equal(
    selectPreviousAcademicYearPeriod(years, terms, { academicYearId: 10 }).termId,
    91
  )
})

test('selects the preceding archived year label when archival reuses the active year ID', () => {
  const archivedYears = [
    { academicYearId: 16, name: '2027/2028' },
    { academicYearId: 16, name: '2028/2029' },
    { academicYearId: 16, name: '2029/2030' },
  ]

  assert.deepEqual(
    selectPreviousArchivedAcademicYear(archivedYears, {
      academicYearId: 16,
      academicYear: '2029/2030',
    }),
    archivedYears[1]
  )
})
