import assert from 'node:assert/strict'
import test from 'node:test'
import { canTransitionSectionResultStatus } from './sectionResultWorkflow.js'

test('enforces Registrar, Principal, and correction-return handoffs', () => {
  assert.equal(canTransitionSectionResultStatus('submitted_to_registrar', 'submitted_to_principal'), true)
  assert.equal(canTransitionSectionResultStatus('submitted_to_registrar', 'returned_to_unit_leader'), true)
  assert.equal(canTransitionSectionResultStatus('submitted_to_principal', 'approved_by_principal'), true)
  assert.equal(canTransitionSectionResultStatus('returned_to_unit_leader', 'submitted_to_registrar'), true)
  assert.equal(canTransitionSectionResultStatus('approved_by_principal', 'published'), true)
})

test('rejects skipping or repeating approval stages', () => {
  assert.equal(canTransitionSectionResultStatus('submitted_to_registrar', 'approved_by_principal'), false)
  assert.equal(canTransitionSectionResultStatus('published', 'submitted_to_principal'), false)
})
