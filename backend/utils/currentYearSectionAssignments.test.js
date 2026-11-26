import assert from 'node:assert/strict'
import test from 'node:test'
import { isSameSectionAssignment } from './currentYearSectionAssignments.js'

test('matches current-year sections despite grade and section label formatting', () => {
  assert.equal(isSameSectionAssignment(
    { gradeLevel: 'Grade 9', sectionName: 'Section A', stream: null },
    { gradeLevel: '9', sectionName: 'A', stream: null }
  ), true)
})

test('keeps upper-grade streams distinct when matching section members', () => {
  assert.equal(isSameSectionAssignment(
    { gradeLevel: 'Grade 11', sectionName: 'A', stream: 'Natural Science' },
    { gradeLevel: '11', sectionName: 'Section A', stream: 'Social Science' }
  ), false)
})
