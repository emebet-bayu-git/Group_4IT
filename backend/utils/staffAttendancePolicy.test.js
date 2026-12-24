import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canRecordStaffAttendance,
  canViewStaffAttendanceReports,
  getStaffAttendanceLocalClock,
} from './staffAttendancePolicy.js'

test('only Unit Leaders can record teacher roll-call', () => {
  for (const role of ['Unit Leader']) {
    assert.equal(canRecordStaffAttendance({ role }), true)
  }
  for (const role of ['Admin', 'School Admin', 'Vice Principal', 'Principal', 'Teacher', 'Registrar']) {
    assert.equal(canRecordStaffAttendance({ role }), false)
  }
})

test('only Unit Leaders can view teacher attendance reports', () => {
  for (const role of ['Unit Leader']) {
    assert.equal(canViewStaffAttendanceReports({ role }), true)
  }
  for (const role of ['Admin', 'School Admin', 'Vice Principal', 'Principal', 'Teacher', 'Registrar']) {
    assert.equal(canViewStaffAttendanceReports({ role }), false)
  }
})

test('roll-call timestamps use the fixed school-local clock', () => {
  assert.deepEqual(getStaffAttendanceLocalClock(new Date('2026-03-02T04:30:00Z')), {
    date: '2026-03-02',
    time: '07:30:00',
  })
})
