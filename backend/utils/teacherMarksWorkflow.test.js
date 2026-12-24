import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getTeacherMarksWorkflow,
  resolveTeacherMarksWorkflow,
} from './teacherMarksWorkflow.js'

test('does not lock marks using section-level approval data or an empty subject batch', () => {
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: null,
    hasCompleteMarks: false,
  }), {
    workflowStatus: 'Draft',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: false,
    locked: false,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'SUBMITTED_TO_UNIT_LEADER',
    hasCompleteMarks: false,
  }), {
    workflowStatus: 'Pending Unit Leader Review',
    isSubmittedToUnitLeader: true,
    isLockedForRegistrar: false,
    locked: false,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'SUBMITTED_TO_UNIT_LEADER',
    hasCompleteMarks: '0',
  }), {
    workflowStatus: 'Pending Unit Leader Review',
    isSubmittedToUnitLeader: true,
    isLockedForRegistrar: false,
    locked: false,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'SUBMITTED_TO_REGISTRAR',
    submittedAt: null,
    hasCompleteMarks: true,
  }), {
    workflowStatus: 'Draft',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: false,
    locked: false,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'SUBMITTED_TO_REGISTRAR',
    submittedAt: '2026-12-01 10:00:00',
    hasCompleteMarks: false,
  }), {
    workflowStatus: 'Draft',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: false,
    locked: false,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'APPROVED',
    submittedAt: '2026-12-01 10:00:00',
    sectionSubmissionStatus: 'published',
    sectionSubmittedAt: '2026-12-02 10:00:00',
    hasCompleteMarks: false,
  }), {
    workflowStatus: 'Draft',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: false,
    locked: false,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'PENDING_APPROVAL',
    submittedAt: '2026-12-01 10:00:00',
    hasCompleteMarks: true,
  }), {
    workflowStatus: 'Draft',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: false,
    locked: false,
  })
  for (const subjectStatus of ['APPROVED', 'LOCKED']) {
    assert.deepEqual(resolveTeacherMarksWorkflow({
      subjectStatus,
      submittedAt: '2026-12-01 10:00:00',
      hasCompleteMarks: true,
    }), {
      workflowStatus: 'Draft',
      isSubmittedToUnitLeader: false,
      isLockedForRegistrar: false,
      locked: false,
    })
  }
})

test('separates Unit Leader submission state from Registrar forwarding state', () => {
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'DRAFT',
    hasCompleteMarks: true,
  }), {
    workflowStatus: 'Draft',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: false,
    locked: false,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'SUBMITTED_TO_UNIT_LEADER',
    submittedAt: '2026-12-01 10:00:00',
    hasCompleteMarks: false,
  }), {
    workflowStatus: 'Pending Unit Leader Review',
    isSubmittedToUnitLeader: true,
    isLockedForRegistrar: false,
    locked: false,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'SUBMITTED_TO_REGISTRAR',
    submittedAt: '2026-12-01 10:00:00',
    hasCompleteMarks: true,
  }), {
    workflowStatus: 'Draft',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: false,
    locked: false,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'APPROVED',
    submittedAt: '2026-12-01 10:00:00',
    hasCompleteMarks: true,
    sectionSubmissionStatus: 'submitted_to_registrar',
  }), {
    workflowStatus: 'Draft',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: false,
    locked: false,
  })
})

test('locks forwarded and approved batches after the section is submitted to Registrar', () => {
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'FORWARDED_TO_REGISTRAR',
    submittedAt: '2026-12-01 10:00:00',
    hasCompleteMarks: true,
    sectionSubmissionStatus: 'submitted_to_registrar',
    sectionSubmittedAt: '2026-12-02 10:00:00',
  }), {
    workflowStatus: 'Pending Registrar Approval',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: true,
    forwardedToRegistrar: true,
    locked: true,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'SUBMITTED_TO_REGISTRAR',
    submittedAt: '2026-12-01 10:00:00',
    hasCompleteMarks: true,
    sectionSubmissionStatus: 'submitted_to_registrar',
    sectionSubmittedAt: '2026-12-02 10:00:00',
  }), {
    workflowStatus: 'Pending Registrar Approval',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: true,
    forwardedToRegistrar: true,
    locked: true,
  })
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'APPROVED',
    submittedAt: '2026-12-01 10:00:00',
    hasCompleteMarks: true,
    sectionSubmissionStatus: 'approved_by_principal',
    sectionSubmittedAt: '2026-12-02 10:00:00',
    approvedAt: '2026-12-03 10:00:00',
  }), {
    workflowStatus: 'Approved / Locked',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: true,
    forwardedToRegistrar: true,
    locked: true,
  })
})

test('labels and locks Stage 3 while awaiting Principal approval', () => {
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'SUBMITTED_TO_UNIT_LEADER',
    sectionSubmissionStatus: 'submitted_to_principal',
    sectionSubmittedAt: '2026-12-02 10:00:00',
    registrarUserId: 54,
    hasCompleteMarks: false,
  }), {
    workflowStatus: 'Pending Principal Approval',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: true,
    forwardedToRegistrar: true,
    locked: true,
  })
})

test('keeps already-approved section marks locked even if a subject row has a stale Unit Leader status', () => {
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'SUBMITTED_TO_UNIT_LEADER',
    submittedAt: '2026-12-19 10:00:00',
    sectionSubmissionStatus: 'published',
    sectionSubmittedAt: '2026-11-26 17:10:21',
    approvedAt: '2026-11-26 14:12:43',
    publishedAt: '2026-11-26 17:34:17',
    hasCompleteMarks: false,
  }), {
    workflowStatus: 'Approved / Locked',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: true,
    forwardedToRegistrar: true,
    locked: true,
  })
})

test('makes returned and reopened batches editable', () => {
  for (const subjectStatus of ['RETURNED_TO_TEACHER', 'REJECTED', 'REOPENED']) {
    assert.deepEqual(resolveTeacherMarksWorkflow({
      subjectStatus,
      sectionStatus: 'approved_by_principal',
      hasCompleteMarks: true,
    }), {
      workflowStatus: 'Returned for Revision',
      isSubmittedToUnitLeader: false,
      isLockedForRegistrar: false,
      locked: false,
    })
  }
  assert.deepEqual(resolveTeacherMarksWorkflow({
    subjectStatus: 'SUBMITTED_TO_REGISTRAR',
    submittedAt: '2026-12-01 10:00:00',
    sectionSubmissionStatus: 'returned_to_unit_leader',
    sectionSubmittedAt: '2026-12-02 10:00:00',
    hasCompleteMarks: true,
  }), {
    workflowStatus: 'Returned for Revision',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: false,
    locked: false,
  })
})

test('loads workflow state scoped to assignment, subject, school, year, and term', async () => {
  let observedQuery = ''
  let observedParameters
  const state = await getTeacherMarksWorkflow({
    async execute(query, parameters) {
      observedQuery = query
      observedParameters = parameters
      return [[{
        subjectStatus: 'SUBMITTED_TO_REGISTRAR',
        submittedAt: '2026-12-01 10:00:00',
        sectionSubmissionStatus: 'submitted_to_registrar',
        sectionSubmittedAt: '2026-12-02 10:00:00',
        hasCompleteMarks: 1,
      }]]
    },
  }, {
    id: 81,
    sectionId: 53,
    assignmentSectionId: 52,
    subjectId: 12,
  }, {
    schoolId: 4,
    teacherId: 91,
    period: { academicYearId: 16, termId: 10 },
  })

  assert.match(observedQuery, /subjectSubmission\.assignment_id = teacherAssignment\.id/)
  assert.match(observedQuery, /subjectSubmission\.section_id = section\.id/)
  assert.match(observedQuery, /subjectSubmission\.school_id = teacherAssignment\.school_id/)
  assert.match(observedQuery, /subjectSubmission\.academic_year_id = \?/)
  assert.match(observedQuery, /subjectSubmission\.term_id = \?/)
  assert.match(observedQuery, /sectionSubmission\.section_id = section\.id/)
  assert.match(observedQuery, /sectionSubmission\.school_id = teacherAssignment\.school_id/)
  assert.match(observedQuery, /sectionSubmission\.academic_year_id = \?/)
  assert.match(observedQuery, /sectionSubmission\.term_id = \?/)
  assert.match(observedQuery, /sectionSubmission\.submitted_at AS sectionSubmittedAt/)
  assert.match(observedQuery, /sectionSubmission\.registrar_user_id AS registrarUserId/)
  assert.match(observedQuery, /sectionSubmission\.approved_at AS approvedAt/)
  assert.match(observedQuery, /sectionSubmission\.published_at AS publishedAt/)
  assert.match(observedQuery, /subject\.id = \?/)
  assert.match(observedQuery, /subjectSubmission\.submitted_at AS submittedAt/)
  assert.match(observedQuery, /section\.is_active = TRUE/)
  assert.match(observedQuery, /section\.academic_year_id = \?/)
  assert.doesNotMatch(observedQuery, /section\.academic_term_id/)
  assert.match(observedQuery, /assignedSection\.academic_year_id = \? OR assignedSection\.academic_year_id IS NULL/)
  assert.match(observedQuery, /grade\.assignment_id = teacherAssignment\.id/)
  assert.match(observedQuery, /grade\.school_id = teacherAssignment\.school_id/)
  assert.match(observedQuery, /grade\.assessment_40 IS NOT NULL/)
  assert.match(observedQuery, /grade\.final_60 IS NOT NULL/)
  assert.deepEqual(observedParameters, [
    16, 10, 16, 53, 16, 16, 10, 16, 10, 81, 52, 4, 91, 12,
  ])
  assert.deepEqual(state, {
    workflowStatus: 'Pending Registrar Approval',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: true,
    forwardedToRegistrar: true,
    locked: true,
    subjectSubmissionStatus: 'SUBMITTED_TO_REGISTRAR',
    subjectSubmissionAt: '2026-12-01 10:00:00',
    sectionSubmissionStatus: 'submitted_to_registrar',
    sectionSubmittedAt: '2026-12-02 10:00:00',
    hasCompleteMarks: true,
  })
})

test('reads the selected term submission for a carried-over year-scoped section', async () => {
  let observedQuery = ''
  let observedParameters
  const state = await getTeacherMarksWorkflow({
    async execute(query, parameters) {
      observedQuery = query
      observedParameters = parameters
      return [[{
        subjectStatus: 'RETURNED_TO_TEACHER',
        submittedAt: '2026-12-24 11:04:26',
        sectionSubmissionStatus: null,
        hasCompleteMarks: 1,
      }]]
    },
  }, {
    id: 60,
    sectionId: 63,
    assignmentSectionId: 63,
    subjectId: 40,
  }, {
    schoolId: 4,
    teacherId: 64,
    period: { academicYearId: 16, termId: 9 },
  })

  assert.match(observedQuery, /section\.academic_year_id = \?/)
  assert.doesNotMatch(observedQuery, /section\.academic_term_id/)
  assert.match(observedQuery, /subjectSubmission\.academic_year_id = \?/)
  assert.match(observedQuery, /subjectSubmission\.term_id = \?/)
  assert.deepEqual(observedParameters, [
    16, 9, 16, 63, 16, 16, 9, 16, 9, 60, 63, 4, 64, 40,
  ])
  assert.equal(state.workflowStatus, 'Returned for Revision')
  assert.equal(state.subjectSubmissionStatus, 'RETURNED_TO_TEACHER')
  assert.equal(state.isSubmittedToUnitLeader, false)
  assert.equal(state.subjectSubmissionAt, '2026-12-24 11:04:26')
})
