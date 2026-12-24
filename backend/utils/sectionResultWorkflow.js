const transitions = {
  submitted_to_registrar: ['submitted_to_principal', 'returned_to_unit_leader'],
  submitted_to_principal: ['approved_by_principal'],
  approved_by_principal: ['published'],
  returned_to_unit_leader: ['submitted_to_registrar'],
}

const registrarSubjectStatuses = new Set([
  'SUBMITTED_TO_REGISTRAR',
  'FORWARDED_TO_REGISTRAR',
  'APPROVED',
  'APPROVED_BY_PRINCIPAL',
  'LOCKED',
  'PUBLISHED',
])

const hasTimestamp = (value) => Boolean(value && String(value).trim())

export function getSectionResultWorkflowStage(submission, subjects = []) {
  const status = String(submission?.status || '').trim().toLowerCase()
  const hasSubmittedAt = hasTimestamp(submission?.submittedAt)

  if (status === 'published'
    && hasSubmittedAt
    && hasTimestamp(submission?.approvedAt)
    && hasTimestamp(submission?.publishedAt)) return 4
  if (status === 'approved_by_principal'
    && hasSubmittedAt
    && hasTimestamp(submission?.approvedAt)) return 4
  if (status === 'submitted_to_principal'
    && hasSubmittedAt
    && submission?.registrarUserId) return 3
  if (status === 'submitted_to_registrar'
    && hasSubmittedAt
    && subjects.length > 0
    && subjects.every((subject) => registrarSubjectStatuses.has(
      String(subject?.submissionStatus ?? subject?.status ?? '').trim().toUpperCase()
    ))) return 2
  return 0
}

export function isValidRegistrarQueueSubmission(submission, bundle) {
  return Boolean(bundle?.complete
    && getSectionResultWorkflowStage(submission, bundle.subjects) >= 2)
}

export function canTransitionSectionResultStatus(from, to) {
  return transitions[from]?.includes(to) || false
}

export function canSubmitSectionResultsToRegistrar(submission, subjects = []) {
  if (getSectionResultWorkflowStage(submission, subjects) >= 2) return false
  if (!submission) return true
  return String(submission.status || '').trim().toLowerCase() === 'submitted_to_registrar'
    || canTransitionSectionResultStatus(submission.status, 'submitted_to_registrar')
}
