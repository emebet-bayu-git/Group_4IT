import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canSubmitSectionResultsToRegistrar,
  canTransitionSectionResultStatus,
  getSectionResultWorkflowStage,
  isValidRegistrarQueueSubmission,
} from './sectionResultWorkflow.js'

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

test('recognizes only evidenced section stages and rejects stale status-only rows', () => {
  const submittedAt = '2026-12-19 10:00:00'
  assert.equal(getSectionResultWorkflowStage({
    status: 'submitted_to_registrar',
    submittedAt,
  }, [{ submissionStatus: 'SUBMITTED_TO_UNIT_LEADER' }]), 0)
  assert.equal(getSectionResultWorkflowStage({
    status: 'submitted_to_registrar',
    submittedAt,
  }, [
    { submissionStatus: 'SUBMITTED_TO_REGISTRAR' },
    { submissionStatus: 'FORWARDED_TO_REGISTRAR' },
  ]), 2)
  assert.equal(getSectionResultWorkflowStage({
    status: 'submitted_to_principal',
    submittedAt,
    registrarUserId: 7,
  }), 3)
  assert.equal(getSectionResultWorkflowStage({
    status: 'approved_by_principal',
    submittedAt,
    approvedAt: '2026-12-19 11:00:00',
  }), 4)
  assert.equal(getSectionResultWorkflowStage({
    status: 'published',
    submittedAt,
    approvedAt: '2026-12-19 11:00:00',
  }), 0)
  assert.equal(getSectionResultWorkflowStage({
    status: 'published',
    submittedAt,
    approvedAt: '2026-12-19 11:00:00',
    publishedAt: '2026-12-19 12:00:00',
  }, [{ submissionStatus: 'SUBMITTED_TO_UNIT_LEADER' }]), 4)
})

test('shares the same forward eligibility for stale, ready, and already-forwarded section rows', () => {
  const readySubjects = [{ submissionStatus: 'SUBMITTED_TO_UNIT_LEADER' }]
  assert.equal(canSubmitSectionResultsToRegistrar(null, readySubjects), true)
  assert.equal(canSubmitSectionResultsToRegistrar({
    status: 'submitted_to_registrar',
    submittedAt: '2026-12-19 10:00:00',
  }, readySubjects), true)
  assert.equal(canSubmitSectionResultsToRegistrar({
    status: 'returned_to_unit_leader',
  }, readySubjects), true)
  assert.equal(canSubmitSectionResultsToRegistrar({
    status: 'submitted_to_registrar',
    submittedAt: '2026-12-19 10:00:00',
  }, [{ submissionStatus: 'SUBMITTED_TO_REGISTRAR' }]), false)
  assert.equal(canSubmitSectionResultsToRegistrar({
    status: 'published',
    submittedAt: '2026-11-26 17:10:21',
    approvedAt: '2026-11-26 14:12:43',
    publishedAt: '2026-11-26 17:34:17',
  }, readySubjects), false)
  assert.equal(canSubmitSectionResultsToRegistrar({
    status: 'published',
  }, readySubjects), false)
})

test('only exposes complete sections with an evidenced Registrar handoff in the Registrar queue', () => {
  const submission = {
    status: 'submitted_to_registrar',
    submittedAt: '2026-12-19 10:00:00',
  }
  const bundle = {
    complete: true,
    subjects: [
      { submissionStatus: 'SUBMITTED_TO_REGISTRAR' },
      { submissionStatus: 'FORWARDED_TO_REGISTRAR' },
    ],
  }

  assert.equal(isValidRegistrarQueueSubmission(submission, bundle), true)
  assert.equal(isValidRegistrarQueueSubmission(submission, { ...bundle, complete: false }), false)
  assert.equal(isValidRegistrarQueueSubmission(submission, {
    ...bundle,
    subjects: [{ submissionStatus: 'SUBMITTED_TO_UNIT_LEADER' }],
  }), false)
})
