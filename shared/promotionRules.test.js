import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateAnnualPromotion, evaluatePromotion, isFailingMark } from './promotionRules.js'

test('applies the passing average for zero through three failed subjects', () => {
  const cases = [
    { marks: [50, 50], average: 50, status: 'Promoted' },
    { marks: [49, 53], average: 51, status: 'Promoted' },
    { marks: [49, 49, 61], average: 53, status: 'Promoted' },
    { marks: [49, 49, 49, 73], average: 55, status: 'Promoted' },
  ]

  for (const { marks, average, status } of cases) {
    const result = evaluatePromotion(marks)
    assert.equal(result.average, average)
    assert.equal(result.promotionStatus, status)
  }
})

test('retains below each required average and whenever more than three subjects fail', () => {
  assert.equal(evaluatePromotion([49, 52.998]).promotionStatus, 'Retained')
  assert.equal(evaluatePromotion([49, 52.9]).promotionStatus, 'Retained')
  assert.equal(evaluatePromotion([49, 49, 60.9]).promotionStatus, 'Retained')
  assert.equal(evaluatePromotion([49, 49, 49, 72.9]).promotionStatus, 'Retained')
  assert.equal(evaluatePromotion([49, 49, 49, 49, 100, 100, 100, 100]).promotionStatus, 'Retained')
})

test('does not calculate an average or promotion status until every subject has a mark', () => {
  assert.deepEqual(evaluatePromotion([null, '', 'not-a-mark']), {
    average: null,
    failedSubjectCount: 0,
    promotionStatus: null,
  })
  assert.deepEqual(evaluatePromotion([null, 50]), {
    average: null,
    failedSubjectCount: 0,
    promotionStatus: null,
  })
})

test('retains immediately after more than three known subject failures', () => {
  assert.deepEqual(evaluatePromotion([49, 49, 49, 49, null]), {
    average: null,
    failedSubjectCount: 4,
    promotionStatus: 'Retained',
  })
})

test('marks only scores below 50 as failures', () => {
  assert.equal(isFailingMark(49.99), true)
  assert.equal(isFailingMark(50), false)
  assert.equal(isFailingMark(null), false)
  assert.equal(evaluatePromotion([49.99, 50, 100]).failedSubjectCount, 1)
})

test('calculates annual marks from both semesters and applies promotion thresholds', () => {
  const result = evaluateAnnualPromotion([
    { subjectId: 7, semester1: 48, semester2: 50 },
    { subjectId: 8, semester1: 54, semester2: 54 },
  ])
  assert.equal(result.complete, true)
  assert.equal(result.subjects[0].annualMark, 49)
  assert.equal(result.subjects[1].annualMark, 54)
  assert.equal(result.failedSubjectCount, 1)
  assert.equal(result.average, 51.5)
  assert.equal(result.promotionStatus, 'Promoted')
  assert.equal(result.subjects[0].subjectId, 7)
})

test('does not finalize an annual promotion while any subject lacks either semester mark', () => {
  const result = evaluateAnnualPromotion([
    { subjectId: 7, semester1: 40, semester2: 45 },
    { subjectId: 8, semester1: 70, semester2: null },
  ])
  assert.equal(result.complete, false)
  assert.equal(result.average, null)
  assert.equal(result.failedSubjectCount, null)
  assert.equal(result.promotionStatus, null)
})
