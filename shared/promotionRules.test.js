import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluatePromotion, isFailingMark } from './promotionRules.js'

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

test('detains below each required average and whenever four subjects fail', () => {
  assert.equal(evaluatePromotion([49, 52.998]).promotionStatus, 'Detained')
  assert.equal(evaluatePromotion([49, 52.9]).promotionStatus, 'Detained')
  assert.equal(evaluatePromotion([49, 49, 60.9]).promotionStatus, 'Detained')
  assert.equal(evaluatePromotion([49, 49, 49, 72.9]).promotionStatus, 'Detained')
  assert.equal(evaluatePromotion([49, 49, 49, 49, 100, 100, 100, 100]).promotionStatus, 'Detained')
})

test('ignores missing marks and reports no decision when no marks exist', () => {
  assert.deepEqual(evaluatePromotion([null, '', 'not-a-mark']), {
    average: null,
    failedSubjectCount: 0,
    promotionStatus: null,
  })
  assert.equal(evaluatePromotion([null, 50]).promotionStatus, 'Promoted')
})

test('marks only scores below 50 as failures', () => {
  assert.equal(isFailingMark(49.99), true)
  assert.equal(isFailingMark(50), false)
  assert.equal(isFailingMark(null), false)
})
