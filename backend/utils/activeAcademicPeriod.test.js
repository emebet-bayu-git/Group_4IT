import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getAcademicPeriodHint,
  normalizeSemesterNumber,
  matchesAcademicPeriod,
  selectAcademicTerm,
} from './activeAcademicPeriod.js'

test('normalizes semester names and aliases', () => {
  for (const [value, expected] of [
    ['Semester 2', 2],
    ['Semister 2', 2],
    ['Term 2', 2],
    ['Second Semester', 2],
    ['2', 2],
    ['First Semester', 1],
  ]) {
    assert.equal(normalizeSemesterNumber(value), expected)
  }
  assert.equal(normalizeSemesterNumber('Summer'), null)
})

test('honors a term hint only among terms from the already-scoped active year', () => {
  const terms = [
    { termId: 11, semester: 'Semester 1', isCurrent: 1 },
    { termId: 12, semester: 'Semister 2', isCurrent: 0 },
  ]
  assert.equal(selectAcademicTerm(terms, { termId: 12 }).termId, 12)
  assert.equal(selectAcademicTerm(terms, { semester: 'Second Semester' }).termId, 12)
  assert.equal(selectAcademicTerm(terms, { termId: 99 }).termId, 11)
})

test('falls back to current, then active, then latest semester', () => {
  const terms = [
    { termId: 1, semester: 'Semester 1', isCurrent: 0, isActive: 0, startDate: '2026-09-01' },
    { termId: 2, semester: 'Semester 2', isCurrent: 0, isActive: 1, startDate: '2027-02-01' },
    { termId: 3, semester: 'Semester 1', isCurrent: 1, isActive: 0, startDate: '2026-08-01' },
  ]
  assert.equal(selectAcademicTerm(terms).termId, 3)
  assert.equal(selectAcademicTerm(terms.slice(0, 2)).termId, 2)
  assert.equal(selectAcademicTerm(terms.slice(0, 1)).termId, 1)
})

test('reads academic period hints from headers and query parameters', () => {
  const hint = getAcademicPeriodHint({
    headers: {
      'x-academic-year-id': '7',
      'x-academic-semester-id': '14',
    },
    query: { semester: 'Semester 1' },
  })
  assert.equal(hint.academicYearId, '7')
  assert.equal(hint.termId, '14')
  assert.equal(hint.semester, 'Semester 1')
})

test('matches section periods by authoritative IDs and legacy year/semester labels', () => {
  const activePeriod = {
    academicYearId: 16,
    academicYear: '2019/2020',
    termId: 10,
    semester: 'Semester 1',
  }
  assert.equal(matchesAcademicPeriod({
    academicYearId: 16,
    academicYearLabel: '2027/2028',
    academicTermId: 10,
  }, activePeriod), true)
  assert.equal(matchesAcademicPeriod({
    academicYearId: 15,
    academicYearLabel: '2019/2020',
    academicTermId: 10,
  }, activePeriod), false)
  assert.equal(matchesAcademicPeriod({
    academic_year: '2019 E.C',
    semester: '1',
  }, activePeriod), true)
  assert.equal(matchesAcademicPeriod({
    academicYearId: 16,
    academicTermId: 11,
  }, activePeriod), false)
})
