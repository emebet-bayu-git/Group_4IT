import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeStudentGender } from './studentGender.js'

test('normalizes gender and sex aliases to canonical filter values', () => {
  assert.equal(normalizeStudentGender({ gender: ' male ' }), 'Male')
  assert.equal(normalizeStudentGender({ gender: 'F' }), 'Female')
  assert.equal(normalizeStudentGender({ sex: 'm' }), 'Male')
})

test('falls back to sex when gender is absent or not recognized', () => {
  assert.equal(normalizeStudentGender({ gender: null, sex: 'female' }), 'Female')
  assert.equal(normalizeStudentGender({ gender: 'unknown', sex: 'f' }), 'Female')
  assert.equal(normalizeStudentGender({ gender: '', sex: '' }), '')
})
