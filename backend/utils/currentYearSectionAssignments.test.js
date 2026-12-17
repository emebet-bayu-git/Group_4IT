import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getCurrentYearSectionAssignments,
  isSameSectionAssignment,
} from './currentYearSectionAssignments.js'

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

test('excludes transferred students from current section assignments', async () => {
  let query = ''
  const assignments = await getCurrentYearSectionAssignments({
    async execute(statement) {
      query = statement
      return [[{
        studentStatus: 'Active',
        academicStatus: 'Transferred',
        sectionStatus: 'Transferred Out',
        sectionId: 15,
      }]]
    },
  }, 1, { academicYearId: 2019, termId: 1 })

  assert.match(query, /student\.academic_status/)
  assert.match(query, /student\.section_status/)
  assert.deepEqual(assignments, [])
})
