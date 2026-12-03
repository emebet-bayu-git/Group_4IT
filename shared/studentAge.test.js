import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateStudentAge, normalizeStudentBirthDetails } from './studentAge.js'

test('calculates full-date age before and after the birthday', () => {
  assert.equal(calculateStudentAge('2008-12-04', '', new Date('2026-12-03T00:00:00Z')), 17)
  assert.equal(calculateStudentAge('2008-12-02', '', new Date('2026-12-03T00:00:00Z')), 18)
})

test('normalizes year-only dates and falls back to a supplied birth year', () => {
  assert.deepEqual(normalizeStudentBirthDetails('2008', '', new Date('2026-12-03T00:00:00Z')), {
    valid: true, dateOfBirth: null, birthYear: 2008, age: 11,
  })
  assert.deepEqual(normalizeStudentBirthDetails('', '2008', new Date('2026-12-03T00:00:00Z')), {
    valid: true, dateOfBirth: null, birthYear: 2008, age: 11,
  })
})

test('rejects invalid, future, conflicting, and implausibly old dates without negative ages', () => {
  assert.equal(calculateStudentAge('2027-01-01', '', new Date('2026-12-03T00:00:00Z')), null)
  assert.equal(calculateStudentAge('2008-02-31', '', new Date('2026-12-03T00:00:00Z')), null)
  assert.equal(calculateStudentAge('', '1800', new Date('2026-12-03T00:00:00Z')), null)
  assert.equal(normalizeStudentBirthDetails('2008-01-01', '2007', new Date('2026-12-03T00:00:00Z')).valid, false)
})
