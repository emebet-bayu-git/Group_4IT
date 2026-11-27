import test from 'node:test'
import assert from 'node:assert/strict'
import { getAcademicYearStart, mergeAcademicYearOptions } from './academicYearOptions.js'

test('merges configured, archived, and submitted academic year labels newest first', () => {
  const options = mergeAcademicYearOptions(
    [{ name: '2028/2029', startDate: '2028-09-15' }],
    [{ academicYear: '2027-2028' }, { academicYear: '2025/2026' }],
    [{ name: '2027/2028' }, { name: '2026/2027' }]
  )

  assert.deepEqual(options, [
    { id: '2028/2029', name: '2028/2029' },
    { id: '2027/2028', name: '2027/2028' },
    { id: '2026/2027', name: '2026/2027' },
    { id: '2025/2026', name: '2025/2026' },
  ])
})

test('extracts the start year from slash- and dash-separated labels', () => {
  assert.equal(getAcademicYearStart('2027/2028'), 2027)
  assert.equal(getAcademicYearStart('2027-2028'), 2027)
  assert.equal(getAcademicYearStart('not a year'), null)
})
