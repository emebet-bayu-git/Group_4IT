const RETURNED_STATUSES = new Set([
  'RETURNED_TO_TEACHER',
  'RETURNED_TO_UNIT_LEADER',
  'RETURNED_FOR_REVISION',
  'REJECTED',
  'REOPENED',
])

const REGISTRAR_STATUSES = new Set([
  'FORWARDED_TO_REGISTRAR',
  'SUBMITTED_TO_REGISTRAR',
])

const RETURNED_SECTION_STATUSES = new Set([
  'RETURNED_TO_UNIT_LEADER',
])

function normalizeWorkflowStatus(value) {
  return String(value ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_')
}

export function resolveTeacherMarksWorkflow({
  subjectStatus,
  sectionSubmissionStatus,
  sectionSubmittedAt = null,
  registrarUserId = null,
  approvedAt = null,
  publishedAt = null,
  submittedAt = null,
  hasCompleteMarks = false,
}) {
  const subject = normalizeWorkflowStatus(subjectStatus)
  const sectionSubmission = normalizeWorkflowStatus(sectionSubmissionStatus)
  const hasSubjectSubmissionTimestamp = submittedAt !== null
    && submittedAt !== undefined
    && String(submittedAt).trim() !== ''
  const hasSectionSubmissionTimestamp = sectionSubmittedAt !== null
    && sectionSubmittedAt !== undefined
    && String(sectionSubmittedAt).trim() !== ''

  const isFinalSectionStatus = ['APPROVED_BY_PRINCIPAL', 'PUBLISHED', 'FINALIZED'].includes(sectionSubmission)
  const hasFinalApproval = sectionSubmission === 'APPROVED_BY_PRINCIPAL'
    ? Boolean(approvedAt)
    : sectionSubmission === 'PUBLISHED' || sectionSubmission === 'FINALIZED'
      ? Boolean(approvedAt && publishedAt)
      : false
  if (isFinalSectionStatus && hasSectionSubmissionTimestamp && hasFinalApproval) {
    return {
      workflowStatus: 'Approved / Locked',
      isSubmittedToUnitLeader: false,
      isLockedForRegistrar: true,
      forwardedToRegistrar: true,
      locked: true,
    }
  }

  if (sectionSubmission === 'SUBMITTED_TO_PRINCIPAL'
    && hasSectionSubmissionTimestamp
    && registrarUserId) {
    return {
      workflowStatus: 'Pending Principal Approval',
      isSubmittedToUnitLeader: false,
      isLockedForRegistrar: true,
      forwardedToRegistrar: true,
      locked: true,
    }
  }

  if (RETURNED_STATUSES.has(subject) || RETURNED_SECTION_STATUSES.has(sectionSubmission)) {
    return {
      workflowStatus: 'Returned for Revision',
      isSubmittedToUnitLeader: false,
      isLockedForRegistrar: false,
      locked: false,
    }
  }
  const hasForwardedToRegistrar = hasSectionSubmissionTimestamp
    && sectionSubmission === 'SUBMITTED_TO_REGISTRAR'
  const isRegistrarStatus = REGISTRAR_STATUSES.has(subject)
  const hasCompletedMarks = hasCompleteMarks === true
    || hasCompleteMarks === 1
    || hasCompleteMarks === '1'
  if (hasForwardedToRegistrar && isRegistrarStatus && hasSubjectSubmissionTimestamp && hasCompletedMarks) {
    return {
      workflowStatus: 'Pending Registrar Approval',
      isSubmittedToUnitLeader: false,
      isLockedForRegistrar: true,
      forwardedToRegistrar: true,
      locked: true,
    }
  }
  if (subject === 'SUBMITTED_TO_UNIT_LEADER') {
    return {
      workflowStatus: 'Pending Unit Leader Review',
      isSubmittedToUnitLeader: true,
      isLockedForRegistrar: false,
      locked: false,
    }
  }
  return {
    workflowStatus: 'Draft',
    isSubmittedToUnitLeader: false,
    isLockedForRegistrar: false,
    locked: false,
  }
}

export async function getTeacherMarksWorkflow(executor, assignment, context) {
  const [rows] = await executor.execute(
    `SELECT subjectSubmission.status AS subjectStatus,
       subjectSubmission.submitted_at AS submittedAt,
       sectionSubmission.status AS sectionSubmissionStatus,
       sectionSubmission.submitted_at AS sectionSubmittedAt,
       sectionSubmission.registrar_user_id AS registrarUserId,
       sectionSubmission.approved_at AS approvedAt,
       sectionSubmission.published_at AS publishedAt,
       EXISTS (
         SELECT 1 FROM student_grades grade
         WHERE grade.assignment_id = teacherAssignment.id
           AND grade.school_id = teacherAssignment.school_id
           AND grade.academic_year_id = ?
           AND grade.term_id = ?
           AND grade.assessment_40 IS NOT NULL
           AND grade.final_60 IS NOT NULL
       ) AS hasCompleteMarks
     FROM teacher_class_assignments teacherAssignment
     JOIN school_sections assignedSection
       ON assignedSection.id = teacherAssignment.section_id
       AND assignedSection.school_id = teacherAssignment.school_id
       AND assignedSection.is_active = TRUE
       AND (assignedSection.academic_year_id = ? OR assignedSection.academic_year_id IS NULL)
     JOIN school_sections section
       ON section.id = ?
       AND section.school_id = teacherAssignment.school_id
       AND section.is_active = TRUE
       AND section.academic_year_id = ?
     JOIN school_subjects subject
       ON subject.school_id = teacherAssignment.school_id
       AND subject.name COLLATE utf8mb4_unicode_ci
         = teacherAssignment.subject COLLATE utf8mb4_unicode_ci
     LEFT JOIN teacher_subject_result_submissions subjectSubmission
       ON subjectSubmission.assignment_id = teacherAssignment.id
       AND subjectSubmission.section_id = section.id
       AND subjectSubmission.school_id = teacherAssignment.school_id
       AND subjectSubmission.academic_year_id = ?
       AND subjectSubmission.term_id = ?
     LEFT JOIN section_result_submissions sectionSubmission
       ON sectionSubmission.section_id = section.id
       AND sectionSubmission.school_id = teacherAssignment.school_id
       AND sectionSubmission.academic_year_id = ?
       AND sectionSubmission.term_id = ?
     WHERE teacherAssignment.id = ?
       AND teacherAssignment.section_id = ?
       AND teacherAssignment.school_id = ?
       AND teacherAssignment.teacher_id = ?
       AND subject.id = ?
     LIMIT 1`,
    [
      context.period.academicYearId, context.period.termId,
      context.period.academicYearId,
      assignment.sectionId,
      context.period.academicYearId,
      context.period.academicYearId, context.period.termId,
      context.period.academicYearId, context.period.termId,
      assignment.id, assignment.assignmentSectionId ?? assignment.sectionId,
      context.schoolId, context.teacherId,
      assignment.subjectId,
    ]
  )
  const state = rows[0] || {}
  return {
    ...resolveTeacherMarksWorkflow({
      subjectStatus: state.subjectStatus,
      sectionSubmissionStatus: state.sectionSubmissionStatus,
      sectionSubmittedAt: state.sectionSubmittedAt,
      registrarUserId: state.registrarUserId,
      approvedAt: state.approvedAt,
      publishedAt: state.publishedAt,
      submittedAt: state.submittedAt,
      hasCompleteMarks: state.hasCompleteMarks,
    }),
    subjectSubmissionStatus: state.subjectStatus ?? null,
    subjectSubmissionAt: state.submittedAt ?? null,
    sectionSubmissionStatus: state.sectionSubmissionStatus ?? null,
    sectionSubmittedAt: state.sectionSubmittedAt ?? null,
    hasCompleteMarks: Boolean(Number(state.hasCompleteMarks || 0)),
  }
}
