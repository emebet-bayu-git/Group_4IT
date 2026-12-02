import assert from 'node:assert/strict'
import test from 'node:test'
import { getArchivedReEnrollmentProgression } from './reEnrollmentProgression.js'

test('uses an archived Grade 10 promotion marker for the matching prior year', () => {
  const progression = getArchivedReEnrollmentProgression({
    gradeLevel: 'Grade 11',
    academicStatus: 'Promoted to Grade 11',
    promotedFromYearId: 29,
  }, 29)

  assert.equal(progression.priorGradeLevel, 'Grade 10')
  assert.equal(progression.targetGradeLevel, 'Grade 11')
  assert.equal(progression.promotionStatus, 'Promoted')
})

test('keeps an archived Grade 10 retention marker in Grade 10', () => {
  const progression = getArchivedReEnrollmentProgression({
    gradeLevel: 'Grade 10',
    academicStatus: 'Repeating Grade 10',
    promotedFromYearId: 29,
  }, 29)

  assert.equal(progression.priorGradeLevel, 'Grade 10')
  assert.equal(progression.targetGradeLevel, 'Grade 10')
  assert.equal(progression.promotionStatus, 'Retained')
})

test('rejects archived markers from another year or inconsistent grade progression', () => {
  assert.equal(getArchivedReEnrollmentProgression({
    gradeLevel: 'Grade 11',
    academicStatus: 'Promoted to Grade 11',
    promotedFromYearId: 28,
  }, 29), null)
  assert.equal(getArchivedReEnrollmentProgression({
    gradeLevel: 'Grade 12',
    academicStatus: 'Promoted to Grade 11',
    promotedFromYearId: 29,
  }, 29), null)
})
