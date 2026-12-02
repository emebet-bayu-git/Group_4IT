import test from 'node:test'
import assert from 'node:assert/strict'
import { formatAbsentDays } from './academicCardAttendance.js'

test('formats recorded and manually overridden zero absences without inventing unrecorded totals', () => {
  assert.equal(formatAbsentDays(4), '4')
  assert.equal(formatAbsentDays(0), '0')
  assert.equal(formatAbsentDays(null), '—')
  assert.equal(formatAbsentDays(''), '—')
})
