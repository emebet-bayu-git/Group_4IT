import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canRecordStaffAttendance,
  canViewStaffAttendanceReports,
  getStaffAttendanceLocalClock,
} from './staffAttendancePolicy.js'

test('only designated administrators and Vice Principals can record staff roll-call', () => {
  for (const role of ['Admin', 'School Admin', 'Vice Principal']) {
    assert.equal(canRecordStaffAttendance({ role }), true)
  }
  for (const role of ['Principal', 'Teacher', 'Registrar']) {
    assert.equal(canRecordStaffAttendance({ role }), false)
  }
})

test('Principal can view reports but staff without leadership roles cannot', () => {
  for (const role of ['Admin', 'School Admin', 'Vice Principal', 'Principal']) {
    assert.equal(canViewStaffAttendanceReports({ role }), true)
  }
  for (const role of ['Teacher', 'Registrar']) {
    assert.equal(canViewStaffAttendanceReports({ role }), false)
  }
})

test('roll-call timestamps use the fixed school-local clock', () => {
  assert.deepEqual(getStaffAttendanceLocalClock(new Date('2026-03-02T04:30:00Z')), {
    date: '2026-03-02',
    time: '07:30:00',
  })
})
