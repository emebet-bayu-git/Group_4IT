import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatEthiopianDate,
  getEthiopianDateParts,
  isEthiopianLeapYear,
  normalizeAcademicYearName,
  parseFlexibleDate,
} from './ethiopianCalendar.js'
import { calculateStudentAge, normalizeStudentBirthDetails } from './studentAge.js'

test('parses Ethiopian numeric dates, year-first dates, and Amharic month names', () => {
  assert.equal(parseFlexibleDate('1/01/2016').date, '2023-09-12')
  assert.equal(parseFlexibleDate('2016/01/01').date, '2023-09-12')
  assert.equal(parseFlexibleDate('1 መስከረም 2016').date, '2023-09-12')
  assert.equal(parseFlexibleDate('ጥቅምት 1, 2016').date, '2023-10-12')
  assert.equal(parseFlexibleDate('01-10-2016').date, '2024-06-08')
})

test('validates Pagume day count and converts dates in Ethiopian leap years', () => {
  assert.equal(isEthiopianLeapYear(2015), true)
  assert.equal(parseFlexibleDate('6/13/2015').date, '2023-09-11')
  assert.deepEqual(getEthiopianDateParts('2023-09-11'), { year: 2015, month: 13, day: 6 })
  assert.equal(parseFlexibleDate('6/13/2016').valid, false)
  assert.equal(parseFlexibleDate('31/01/2016').valid, false)
  assert.equal(parseFlexibleDate('30/13/2016').valid, false)
})

test('keeps existing ISO Gregorian dates intact and formats exports as Ethiopian dates', () => {
  assert.deepEqual(getEthiopianDateParts('2023-09-12'), { year: 2016, month: 1, day: 1 })
  assert.equal(formatEthiopianDate('2023-09-12'), '01/01/2016')
  assert.equal(parseFlexibleDate('2023-09-12').date, '2023-09-12')
})

test('normalizes Ethiopian academic years while retaining flexible year ranges', () => {
  assert.equal(normalizeAcademicYearName('2017'), '2017/2018')
  assert.equal(normalizeAcademicYearName('2017 - 2018'), '2017/2018')
  assert.equal(normalizeAcademicYearName('2017 / 2018'), '2017/2018')
  assert.equal(normalizeAcademicYearName('2017 2018'), '2017/2018')
  assert.equal(normalizeAcademicYearName('20x7/2018'), null)
})

test('derives age from Ethiopian full dates and year-only birth years', () => {
  const asOf = new Date('2026-12-03T00:00:00Z')
  assert.equal(calculateStudentAge('01/01/2016', '', asOf), 3)
  assert.equal(calculateStudentAge('', '2008', asOf), 11)
  assert.deepEqual(normalizeStudentBirthDetails('1 Meskerem 2016', '', asOf), {
    valid: true,
    dateOfBirth: '2023-09-12',
    birthYear: 2016,
    age: 3,
  })
})
