import assert from 'node:assert/strict'
import test from 'node:test'
import { formatAcademicPeriodEc, formatAcademicYearEc } from './academicYearFormat.js'

test('formats Ethiopian academic-year labels without changing their source values', () => {
  for (const [value, expected] of [
    ['2019', '2019 E.C'],
    ['2019/2020', '2019 E.C'],
    ['2019 E.C', '2019 E.C'],
    ['2019 E.C.', '2019 E.C'],
    [' 2019 – 2020 ', '2019 E.C'],
    ['', ''],
    [null, ''],
  ]) {
    assert.equal(formatAcademicYearEc(value), expected)
  }
})

test('formats the shared period label while retaining the semester', () => {
  assert.equal(formatAcademicPeriodEc('2019/2020', 'Semester 1'), '2019 E.C · Semester 1')
  assert.equal(formatAcademicPeriodEc('2019', ''), '2019 E.C')
})
