import assert from 'node:assert/strict'
import test from 'node:test'
import { getAcademicPeriodWorkflowState } from './academicPeriodWorkflow.js'

test('requires academic setup only when no active academic period exists', () => {
  assert.deepEqual(getAcademicPeriodWorkflowState(null), {
    academicPeriodAvailable: false,
    semesterOneWorkflowOpen: false,
    academicSetupRequired: true,
  })
})

test('keeps Semester 2 available without reopening Semester 1 workflows', () => {
  assert.deepEqual(getAcademicPeriodWorkflowState({
    academicYearId: 7,
    termId: 14,
    semester: 'Semester 2',
    termIsActive: 1,
  }), {
    academicPeriodAvailable: true,
    semesterOneWorkflowOpen: false,
    academicSetupRequired: false,
  })
})

test('opens check-in and allocation during active Semester 1', () => {
  assert.deepEqual(getAcademicPeriodWorkflowState({
    academicYearId: 7,
    termId: 13,
    semester: 'Semester 1',
    termIsActive: 1,
  }), {
    academicPeriodAvailable: true,
    semesterOneWorkflowOpen: true,
    academicSetupRequired: false,
  })
})

test('recognizes semester aliases even when the term is not explicitly flagged current', () => {
  assert.equal(getAcademicPeriodWorkflowState({
    academicYearId: 7,
    termId: 13,
    semester: 'Semister 1',
    termIsActive: 0,
  }).semesterOneWorkflowOpen, true)
})
