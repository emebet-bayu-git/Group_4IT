import assert from 'node:assert/strict'
import test from 'node:test'
import { getStudentAgeDisplay } from './studentAgeDisplay.js'
import { getEthiopianDateParts } from '../../../shared/ethiopianCalendar.js'

test('directory age display derives the date over stale stored values', () => {
  assert.equal(getStudentAgeDisplay({
    dateOfBirth: '2008-01-01',
    age: 1,
  }), new Date().getUTCFullYear() - 2008)
})

test('directory age display supports birth year and stored values, then shows a dash', () => {
  const currentEthiopianYear = getEthiopianDateParts(new Date().toISOString().slice(0, 10)).year
  assert.equal(getStudentAgeDisplay({ birthYear: 2008 }), currentEthiopianYear - 2008)
  assert.equal(getStudentAgeDisplay({ age: 16 }), 16)
  assert.equal(getStudentAgeDisplay({}), '—')
})
