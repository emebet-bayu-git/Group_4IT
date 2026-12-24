import crypto from 'node:crypto'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import { pool } from '../config/db.js'
import {
  copyUploadedFile,
  deleteUploadedFile,
  getUploadedFile,
  saveUploadedFile,
} from '../utils/uploadedFileStorage.js'
import { DEFAULT_TEMPORARY_PASSWORD } from '../utils/accountDefaults.js'
import { getAssignedRoles } from '../utils/effectiveRoles.js'
import { isValidMarkPair, parseMark } from '../utils/markValidation.js'
import { getCurrentYearSectionAssignments, isSameSectionAssignment } from '../utils/currentYearSectionAssignments.js'
import { getActiveSections } from './academicVicePrincipalController.js'
import { getResultApprovalAuthority } from './resultApprovalController.js'
import { evaluateAnnualPromotion, evaluatePromotion } from '../../shared/promotionRules.js'
import { parseFlexibleDate } from '../../shared/ethiopianCalendar.js'
import { deriveStudentDateOfBirth } from '../../shared/studentAge.js'
import { isValidEthiopianMobilePhone } from '../../shared/ethiopianMobilePhone.js'
import { recordActivity } from '../utils/activityLog.js'
import {
  canSubmitSectionResultsToRegistrar,
  canTransitionSectionResultStatus,
  getSectionResultWorkflowStage,
  isValidRegistrarQueueSubmission,
} from '../utils/sectionResultWorkflow.js'
import {
  getAcademicPeriodHint,
  getActiveAcademicPeriod,
  matchesAcademicPeriod,
  normalizeSemesterNumber,
} from '../utils/activeAcademicPeriod.js'
import { getAcademicYearStart, mergeAcademicYearOptions } from '../utils/academicYearOptions.js'
import { getActiveSchoolSignatories } from '../utils/activeSchoolSignatories.js'
import { resolveTeacherIdentity } from '../utils/teacherIdentity.js'
import { getTeacherMarksWorkflow } from '../utils/teacherMarksWorkflow.js'
import { getActiveEnrolledSectionCounts } from '../utils/activeEnrolledSectionCounts.js'
import {
  validatePriorSchoolTranscriptPayload,
  validatePriorTranscriptAttachment,
} from '../utils/priorSchoolTranscript.js'
import {
  validateResultTransferPayload,
  validateReceivingTransferGuardian,
  validateTransferStudentProfile,
} from '../utils/resultTransfer.js'

const validId = (value) => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0
const submittedSubjectStatuses = new Set([
  'submitted_to_homeroom',
  'submitted_to_unit_leader',
  'submitted_to_registrar',
  'forwarded_to_registrar',
  'approved',
  'approved_by_principal',
  'locked',
  'published',
])
function isVerifiedRegistrarSubmission(sectionSubmission, subjectSubmission) {
  return getSectionResultWorkflowStage(sectionSubmission, [subjectSubmission]) >= 2
}

const normalizeSemesterName = (name) => {
  const semesterNumber = normalizeSemesterNumber(name)
  return semesterNumber ? `semester ${semesterNumber}` : String(name || '').trim().toLowerCase()
}

async function copyTransferStudentPhoto(photoUrl, prefix) {
  const value = typeof photoUrl === 'string' ? photoUrl.trim() : ''
  if (!value || value.length > 500) return { url: null, filePath: null }
  if (/^https?:\/\//i.test(value)) return { url: value, filePath: null }
  const photoPrefix = '/uploads/students/'
  if (!value.startsWith(photoPrefix)) return { url: null, filePath: null }
  const sourceFileName = path.basename(value.slice(photoPrefix.length))
  const extension = path.extname(sourceFileName).toLowerCase()
  if (value !== `${photoPrefix}${sourceFileName}`
    || !['.jpg', '.jpeg', '.png', '.webp'].includes(extension)) {
    return { url: null, filePath: null }
  }
  const targetFileName = `${prefix}-${crypto.randomUUID()}${extension}`
  const storageKey = `uploads/students/${targetFileName}`
  const copiedKey = await copyUploadedFile(`uploads/students/${sourceFileName}`, storageKey)
  if (!copiedKey) return { url: null, filePath: null }
  return { url: `${photoPrefix}${targetFileName}`, filePath: copiedKey }
}

async function removeTransferStudentPhoto(filePath) {
  if (!filePath) return
  try {
    await deleteUploadedFile(filePath)
  } catch (error) {
    console.error('Unable to remove a result-transfer student photo:', error.message)
  }
}

const roundedAverage = (values) => Math.round(values.reduce((sum, value) => sum + Number(value), 0) / values.length * 100) / 100
const isStreamGrade = (grade) => ['11', '12'].includes(
  String(grade || '').trim().toUpperCase().replace(/^GRADE\s*/, '').replace(/\s+/g, '')
)
const normalizeSqlValue = (value) => value === '?' ? 'CONVERT(? USING utf8mb4)' : value
const normalizeGradeSql = (value) =>
  `REPLACE(REPLACE(UPPER(TRIM(${normalizeSqlValue(value)})) COLLATE utf8mb4_unicode_ci, 'GRADE', ''), ' ', '')`
const normalizeSectionSql = (value) =>
  `REPLACE(REPLACE(REPLACE(UPPER(TRIM(${normalizeSqlValue(value)})) COLLATE utf8mb4_unicode_ci, 'SECTION', ''), ' ', ''), '·', '')`
const normalizeTeacherGrade = (value) => {
  const text = String(value ?? '').trim()
  const match = /^(?:grade\s*)?(\d+)$/i.exec(text)
  return match ? `Grade ${Number(match[1])}` : text
}

function sectionIdentity(section) {
  const normalize = (value) => String(value ?? '').trim().toLowerCase().replace(/^section\s*/, '')
  const grade = normalize(section.gradeLevel).replace(/^grade\s*/, '')
  return [
    grade,
    normalize(section.sectionName),
    ['11', '12'].includes(grade) ? normalize(section.stream) : '',
  ].join('\u0000')
}

function isSameAcademicYear(section, period) {
  const sectionYearId = section.academicYearId ?? section.academic_year_id
  if (sectionYearId !== null && sectionYearId !== undefined) {
    return Number(sectionYearId) === Number(period.academicYearId)
  }
  return matchesAcademicPeriod(
    { ...section, academicTermId: period.termId },
    period
  )
}

async function getTeacherPeriodSections(executor, schoolId, period) {
  if (!period) return []
  const activeSections = await getActiveSections(executor, schoolId, period)
  if (!period.termId) return activeSections

  const sectionKeys = new Set(activeSections.map(sectionIdentity))
  const [earlierSections] = await executor.execute(
    `SELECT section.id, section.grade_level AS gradeLevel,
            section.section_name AS sectionName,
            section.academic_year_id AS academicYearId,
            section.academic_year_label AS academicYearLabel,
            section.academic_term_id AS academicTermId,
            section.stream,
            section.homeroom_teacher_id AS homeroomTeacherId,
            homeroom.full_name AS homeroomTeacherName,
            term.start_date AS termStartDate
     FROM school_sections section
     JOIN academic_terms term ON term.id = section.academic_term_id
       AND term.school_id = section.school_id
     JOIN academic_terms activeTerm ON activeTerm.id = ?
       AND activeTerm.school_id = section.school_id
     LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
       AND homeroom.school_id = section.school_id
     WHERE section.school_id = ? AND COALESCE(section.is_active, 0) = 1
       AND (section.academic_year_id = ? OR section.academic_year_id IS NULL)
       AND term.start_date < activeTerm.start_date
     ORDER BY term.start_date DESC, section.id DESC`,
    [period.termId, schoolId, period.academicYearId]
  )

  const carriedSections = []
  for (const section of earlierSections) {
    if (!isSameAcademicYear(section, period)) continue
    const key = sectionIdentity(section)
    if (sectionKeys.has(key)) continue
    sectionKeys.add(key)
    carriedSections.push(section)
  }
  return [...activeSections, ...carriedSections]
}

const sectionResultSubmitterScope = `(
  UPPER(REPLACE(submitter.role, ' ', '_')) = 'UNIT_LEADER'
  OR EXISTS (
    SELECT 1 FROM unit_leader_section_assignments assignedUnitLeader
    WHERE assignedUnitLeader.section_id = submission.section_id
      AND assignedUnitLeader.school_id = submission.school_id
      AND assignedUnitLeader.academic_year_id = submission.academic_year_id
      AND assignedUnitLeader.unit_leader_id = submitter.id
  )
  OR EXISTS (
    SELECT 1 FROM school_sections assignedSection
    WHERE assignedSection.id = submission.section_id
      AND assignedSection.school_id = submission.school_id
      AND assignedSection.homeroom_teacher_id = submitter.id
  )
)`

function logTeacherEndpointError(endpoint, error) {
  console.error('Teacher workspace request failed:', {
    endpoint,
    code: error.code || null,
    sqlMessage: error.sqlMessage || null,
    message: error.message,
  })
}

function getSectionNameAliases(gradeLevel, sectionName) {
  const gradeNumber = String(gradeLevel).match(/\d+/)?.[0] || ''
  const rawSectionName = String(sectionName).trim().toUpperCase()
  const className = rawSectionName
    .replace(/^GRADE\s*\d+\s*[·.-]?\s*/, '')
    .replace(new RegExp(`^${gradeNumber}\\s*`), '')
    .replace(/\s+/g, '')
  return [...new Set([
    rawSectionName,
    className,
    `${gradeNumber}${className}`,
    `${gradeNumber} ${className}`,
    `GRADE ${gradeNumber} · ${className}`,
    `GRADE ${gradeNumber} ${className}`,
  ].filter(Boolean))]
}

const formatSemesterName = (name) => {
  if (!name) return null
  const semesterNumber = normalizeSemesterNumber(name)
  return semesterNumber ? `Semester ${semesterNumber}` : String(name).trim()
}

async function getAssignedSectionUnitLeader(executor, section, schoolId, period) {
  if (!period?.academicYearId || !period.termId) return null
  const sectionId = section.id ?? section.sectionId
  const sectionPredicate = `(${normalizeGradeSql('candidate.grade_level')}
      = ${normalizeGradeSql('?')}
    AND ${normalizeSectionSql('candidate.section_name')}
      = ${normalizeSectionSql('?')}
    AND candidate.stream COLLATE utf8mb4_unicode_ci
      <=> CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci)`
  const parameters = [
    schoolId,
    sectionId,
    section.gradeLevel,
    section.sectionName,
    section.stream ?? null,
    period.academicYearId,
    period.termId,
    sectionId,
  ]
  const [homeroomRows] = await executor.execute(
    `SELECT homeroom.id, homeroom.full_name AS name,
            candidate.id AS sectionId
     FROM school_sections candidate
     LEFT JOIN academic_terms candidateTerm ON candidateTerm.id = candidate.academic_term_id
       AND candidateTerm.school_id = candidate.school_id
     JOIN users homeroom ON homeroom.id = candidate.homeroom_teacher_id
       AND homeroom.school_id = candidate.school_id
       AND homeroom.is_active = TRUE
     WHERE candidate.school_id = ? AND candidate.is_active = TRUE
       AND (candidate.id = ? OR ${sectionPredicate})
       AND candidate.academic_year_id = ?
     ORDER BY (candidate.academic_term_id = ?) DESC,
       (candidate.academic_term_id IS NULL) DESC,
       candidateTerm.start_date DESC, (candidate.id = ?) DESC
     LIMIT 1`,
    parameters
  )
  if (homeroomRows.length) return homeroomRows[0]

  const [legacyRows] = await executor.execute(
    `SELECT leader.id, leader.full_name AS name,
            candidate.id AS sectionId
     FROM unit_leader_section_assignments assignment
     JOIN school_sections candidate ON candidate.id = assignment.section_id
       AND candidate.school_id = assignment.school_id
     LEFT JOIN academic_terms candidateTerm ON candidateTerm.id = candidate.academic_term_id
       AND candidateTerm.school_id = candidate.school_id
     JOIN users leader ON leader.id = assignment.unit_leader_id
       AND leader.school_id = assignment.school_id
       AND leader.is_active = TRUE
     WHERE assignment.school_id = ? AND candidate.is_active = TRUE
       AND assignment.academic_year_id = candidate.academic_year_id
       AND (
         UPPER(REPLACE(leader.role, '_', ' ')) COLLATE utf8mb4_unicode_ci = 'UNIT LEADER'
         OR EXISTS (
           SELECT 1
           FROM user_roles assignedRole
           WHERE assignedRole.user_id = leader.id
             AND assignedRole.is_active = TRUE
             AND UPPER(REPLACE(assignedRole.role, '_', ' ')) COLLATE utf8mb4_unicode_ci = 'UNIT LEADER'
         )
       )
       AND (candidate.id = ? OR ${sectionPredicate})
       AND candidate.academic_year_id = ?
     ORDER BY (candidate.academic_term_id = ?) DESC,
       (candidate.academic_term_id IS NULL) DESC,
       candidateTerm.start_date DESC, (candidate.id = ?) DESC
     LIMIT 1`,
    parameters
  )
  return legacyRows[0] || null
}

async function getTeacherContext(user, request = null) {
  const userId = user.id
  if (!validId(userId)) return null
  const assignedRoles = Array.isArray(user.assignedRoles)
    ? user.assignedRoles
    : await getAssignedRoles({ id: userId })
  if (!assignedRoles.includes('Teacher') && !assignedRoles.includes('Unit Leader')) return null
  const identity = await resolveTeacherIdentity(pool, userId)
  if (!identity) return null
  const role = user.role
  const period = await getActiveAcademicPeriod(
    pool, identity.schoolId, getAcademicPeriodHint(request)
  )
  return {
    ...identity,
    role,
    hasTeacherRole: assignedRoles.includes('Teacher'),
    hasUnitLeaderRole: assignedRoles.includes('Unit Leader'),
    period: period ? { ...period, semester: formatSemesterName(period.semester) } : null,
  }
}

async function canUnitLeaderAccessSection(context, userId, sectionId, executor = pool, lock = false) {
  if (context.role !== 'Unit Leader' || context.hasTeacherRole) return true
  const [[assignment]] = await executor.execute(
    `SELECT 1
     FROM unit_leader_section_assignments assignment
     JOIN school_sections assignedSection ON assignedSection.id = assignment.section_id
       AND assignedSection.school_id = assignment.school_id
     JOIN school_sections requestedSection ON requestedSection.id = ?
       AND requestedSection.school_id = assignment.school_id
     WHERE assignment.school_id = ? AND assignment.unit_leader_id = ?
       AND assignment.academic_year_id = assignedSection.academic_year_id
       AND assignedSection.academic_year_id = ?
       AND requestedSection.academic_year_id = ?
       AND ${normalizeGradeSql('assignedSection.grade_level')}
         = ${normalizeGradeSql('requestedSection.grade_level')}
       AND ${normalizeSectionSql('assignedSection.section_name')}
         = ${normalizeSectionSql('requestedSection.section_name')}
       AND assignedSection.stream COLLATE utf8mb4_unicode_ci
         <=> requestedSection.stream COLLATE utf8mb4_unicode_ci
     LIMIT 1 ${lock ? 'FOR UPDATE' : ''}`,
    [sectionId, context.schoolId, userId,
      context.period?.academicYearId ?? null, context.period?.academicYearId ?? null]
  )
  return Boolean(assignment)
}

async function hasCurrentUnitLeaderSectionAssignment(context, userId, sectionId, executor = pool, lock = false) {
  if (!context.period || !validId(sectionId)) return false
  const [assignments] = await executor.execute(
    `SELECT assignedSection.academic_year_id AS academicYearId,
          assignedSection.academic_year_label AS academicYearLabel
     FROM unit_leader_section_assignments assignment
     JOIN school_sections assignedSection ON assignedSection.id = assignment.section_id
       AND assignedSection.school_id = assignment.school_id
     JOIN academic_terms activeTerm ON activeTerm.id = ?
       AND activeTerm.school_id = assignment.school_id
     JOIN school_sections requestedSection ON requestedSection.id = ?
       AND requestedSection.school_id = assignment.school_id
     LEFT JOIN academic_terms requestedTerm ON requestedTerm.id = requestedSection.academic_term_id
       AND requestedTerm.school_id = requestedSection.school_id
     WHERE assignment.school_id = ? AND assignment.unit_leader_id = ?
       AND assignment.academic_year_id = ?
       AND COALESCE(assignedSection.is_active, 0) = 1
       AND COALESCE(requestedSection.is_active, 0) = 1
       AND (assignedSection.academic_year_id = ? OR (
         assignedSection.academic_year_id IS NULL
         AND (assignedSection.academic_year_label IS NULL OR assignedSection.academic_year_label = ?)
       ))
       AND (requestedSection.academic_year_id = ? OR (
         requestedSection.academic_year_id IS NULL
         AND (requestedSection.academic_year_label IS NULL
           OR requestedSection.academic_year_label = ?)
       ))
       AND (requestedSection.academic_term_id IS NULL
         OR requestedSection.academic_term_id = activeTerm.id
         OR (
           requestedTerm.start_date < activeTerm.start_date
           AND NOT EXISTS (
             SELECT 1 FROM school_sections currentSection
             WHERE currentSection.school_id = requestedSection.school_id
               AND currentSection.is_active = TRUE
               AND (currentSection.academic_year_id = ? OR (
                 currentSection.academic_year_id IS NULL
                 AND (currentSection.academic_year_label IS NULL
                   OR currentSection.academic_year_label = ?)
               ))
               AND currentSection.academic_term_id = activeTerm.id
               AND ${normalizeGradeSql('currentSection.grade_level')}
                 = ${normalizeGradeSql('requestedSection.grade_level')}
               AND ${normalizeSectionSql('currentSection.section_name')}
                 = ${normalizeSectionSql('requestedSection.section_name')}
               AND currentSection.stream COLLATE utf8mb4_unicode_ci
                 <=> requestedSection.stream COLLATE utf8mb4_unicode_ci
           )
         ))
       AND ${normalizeGradeSql('assignedSection.grade_level')} = ${normalizeGradeSql('requestedSection.grade_level')}
       AND ${normalizeSectionSql('assignedSection.section_name')} = ${normalizeSectionSql('requestedSection.section_name')}
       AND assignedSection.stream COLLATE utf8mb4_unicode_ci
         <=> requestedSection.stream COLLATE utf8mb4_unicode_ci
     LIMIT 1 ${lock ? 'FOR UPDATE' : ''}`,
    [
      Number(context.period.termId),
      Number(sectionId),
      Number(context.schoolId),
      Number(userId),
      Number(context.period.academicYearId),
      Number(context.period.academicYearId),
      context.period.academicYear,
      Number(context.period.academicYearId),
      context.period.academicYear,
      Number(context.period.academicYearId),
      context.period.academicYear,
    ]
  )
  return assignments.length > 0
}

async function getUnitLeaderAssignedActiveSections(context, userId, executor = pool) {
  if (!context.period) return []
  const schoolId = Number(context.schoolId)
  const unitLeaderId = Number(userId)
  const academicYearId = Number(context.period.academicYearId)
  const termId = Number(context.period.termId)
  const period = { ...context.period, academicYearId, termId }
  const configuredSections = await getTeacherPeriodSections(
    executor, schoolId, period
  )
  if (!configuredSections.length) return []
  const assignments = context.hasUnitLeaderRole
    ? (await executor.execute(
      `SELECT assignedSection.grade_level AS gradeLevel,
              assignedSection.section_name AS sectionName, assignedSection.stream
       FROM unit_leader_section_assignments assignment
       JOIN school_sections assignedSection ON assignedSection.id = assignment.section_id
         AND assignedSection.school_id = assignment.school_id
       WHERE assignment.school_id = ? AND assignment.unit_leader_id = ?
         AND assignment.academic_year_id = ?
         AND (assignedSection.academic_year_id = ? OR (
           assignedSection.academic_year_id IS NULL
           AND (assignedSection.academic_year_label IS NULL OR assignedSection.academic_year_label = ?)
         ))
         AND COALESCE(assignedSection.is_active, 0) = 1`,
      [
        schoolId,
        unitLeaderId,
        academicYearId,
        academicYearId,
        context.period.academicYear,
      ]
    ))[0]
    : []
  const assignedKeys = new Set(assignments.map(sectionIdentity))
  const assignedSections = configuredSections.filter((section) => (
    assignedKeys.has(sectionIdentity(section))
    || Number(section.homeroomTeacherId) === Number(userId)
  ))
  if (!assignedSections.length) return []
  const activeEnrollmentCounts = await getActiveEnrolledSectionCounts(
    executor,
    schoolId,
    period,
    configuredSections.map((section) => Number(section.id))
  )
  return assignedSections
    .map((section) => ({
      ...section,
      studentCount: activeEnrollmentCounts.get(Number(section.id)) || 0,
    }))
    .filter((section) => section.studentCount > 0)
}

async function getActiveHomeroomSections(context, userId, executor = pool) {
  if (!context.period) return []
  const sections = await getTeacherPeriodSections(
    executor, context.schoolId, context.period
  )
  const [assignments] = await executor.execute(
    `SELECT assignedSection.grade_level AS gradeLevel,
            assignedSection.section_name AS sectionName, assignedSection.stream
     FROM school_sections assignedSection
     WHERE assignedSection.school_id = ? AND assignedSection.homeroom_teacher_id = ?
       AND COALESCE(assignedSection.is_active, 0) = 1
     AND (assignedSection.academic_year_id = ? OR (
       assignedSection.academic_year_id IS NULL
       AND (assignedSection.academic_year_label IS NULL OR assignedSection.academic_year_label = ?)
     ))`,
    [
      context.schoolId,
      userId,
      context.period.academicYearId,
      context.period.academicYear,
    ]
  )
  const assignedKeys = new Set(assignments.map(sectionIdentity))
  return sections.filter((section) => (
    Number(section.homeroomTeacherId) === Number(userId)
    || assignedKeys.has(sectionIdentity(section))
  ))
}

async function getTeacherClassAssignment(executor, context, assignmentId) {
  const periodSections = await getTeacherPeriodSections(
    executor, context.schoolId, context.period
  )
  const sectionIds = periodSections.map((section) => Number(section.id))
  if (!sectionIds.length) return null

  const [[assignment]] = await executor.execute(
    `SELECT assignment.id, assignedSection.id AS assignmentSectionId,
            assignedSubject.id AS subjectId, section.id AS sectionId,
            section.grade_level AS gradeLevel,
            section.section_name AS sectionName, section.stream,
            assignment.subject
     FROM teacher_class_assignments assignment
     JOIN school_sections assignedSection ON assignedSection.id = assignment.section_id
       AND assignedSection.school_id = assignment.school_id
       AND COALESCE(assignedSection.is_active, 0) = 1
     JOIN school_sections section ON section.school_id = assignment.school_id
       AND section.is_active = TRUE
       AND section.id IN (${sectionIds.map(() => '?').join(', ')})
       AND ${normalizeGradeSql('section.grade_level')} = ${normalizeGradeSql('assignedSection.grade_level')}
       AND ${normalizeSectionSql('section.section_name')} = ${normalizeSectionSql('assignedSection.section_name')}
       AND section.stream COLLATE utf8mb4_unicode_ci
         <=> assignedSection.stream COLLATE utf8mb4_unicode_ci
     JOIN school_subjects assignedSubject ON assignedSubject.school_id = assignment.school_id
       AND assignedSubject.name COLLATE utf8mb4_unicode_ci = assignment.subject COLLATE utf8mb4_unicode_ci
     JOIN section_subject_teachers activeAssignment ON activeAssignment.school_id = assignment.school_id
       AND activeAssignment.section_id = assignedSection.id
       AND activeAssignment.subject_id = assignedSubject.id
       AND activeAssignment.teacher_id = assignment.teacher_id
       AND activeAssignment.academic_year_id = ?
     WHERE assignment.id = ? AND assignment.teacher_id = ? AND assignment.school_id = ?
       AND (assignedSection.academic_year_id = ? OR (
         assignedSection.academic_year_id IS NULL
         AND (assignedSection.academic_year_label IS NULL
           OR assignedSection.academic_year_label = ?)
       ))
       AND (activeAssignment.academic_year_id = assignedSection.academic_year_id
         OR assignedSection.academic_year_id IS NULL)
     LIMIT 1`,
    [
      ...sectionIds,
      context.period.academicYearId,
      assignmentId,
      context.teacherId,
      context.schoolId,
      context.period.academicYearId,
      context.period.academicYear,
    ]
  )
  return assignment || null
}

async function getSectionYearMembers(executor, schoolId, period, section) {
  const assignments = await getCurrentYearSectionAssignments(executor, schoolId, period)
  return assignments.filter((assignment) => isSameSectionAssignment(assignment, section))
}

async function markSubjectSubmissionNeedsResubmission(executor, classAssignment, context) {
  await executor.execute(
    `UPDATE teacher_subject_result_submissions
     SET status = 'DRAFT'
     WHERE assignment_id = ? AND section_id = ? AND school_id = ?
       AND academic_year_id = ? AND term_id = ?
       AND status IN
         ('SUBMITTED_TO_UNIT_LEADER', 'FORWARDED_TO_REGISTRAR',
          'SUBMITTED_TO_REGISTRAR', 'APPROVED', 'LOCKED')`,
    [
      classAssignment.id,
      classAssignment.sectionId,
      context.schoolId,
      context.period.academicYearId,
      context.period.termId,
    ]
  )
}

export async function listTeacherClasses(req, res, next) {
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context) return res.status(403).json({ message: 'Your teacher account is not assigned to a school.' })
    const periodSections = await getTeacherPeriodSections(
      pool, context.schoolId, context.period
    )
    const periodSectionIds = periodSections.map((section) => Number(section.id))
    const [classRows] = periodSectionIds.length
      ? await pool.execute(
      `SELECT DISTINCT assignment.id, section.id AS sectionId, assignedSubject.id AS subjectId,
              section.grade_level AS gradeLevel,
              section.section_name AS sectionName, section.stream,
              assignment.subject,
              COALESCE(section.homeroom_teacher_id = assignment.teacher_id, FALSE) AS isHomeroomTeacher,
              submission.status AS submissionStatus,
              subjectSubmission.status AS subjectSubmissionStatus
       FROM teacher_class_assignments assignment
       JOIN school_sections assignedSection ON assignedSection.id = assignment.section_id
         AND assignedSection.school_id = assignment.school_id
         AND COALESCE(assignedSection.is_active, 0) = 1
       JOIN school_sections section ON section.school_id = assignment.school_id
         AND section.is_active = TRUE
         AND (section.academic_year_id = ? OR (
           section.academic_year_id IS NULL
           AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
         ))
         AND section.id IN (${periodSectionIds.map(() => '?').join(', ')})
         AND ${normalizeGradeSql('section.grade_level')} = ${normalizeGradeSql('assignedSection.grade_level')}
         AND ${normalizeSectionSql('section.section_name')} = ${normalizeSectionSql('assignedSection.section_name')}
         AND section.stream COLLATE utf8mb4_unicode_ci
           <=> assignedSection.stream COLLATE utf8mb4_unicode_ci
       JOIN school_subjects assignedSubject ON assignedSubject.school_id = assignment.school_id
         AND assignedSubject.name COLLATE utf8mb4_unicode_ci = assignment.subject COLLATE utf8mb4_unicode_ci
       JOIN section_subject_teachers activeAssignment ON activeAssignment.school_id = assignment.school_id
         AND activeAssignment.section_id = assignedSection.id
         AND activeAssignment.subject_id = assignedSubject.id
         AND activeAssignment.teacher_id = assignment.teacher_id
         AND activeAssignment.academic_year_id = ?
         AND (activeAssignment.academic_year_id = assignedSection.academic_year_id
           OR assignedSection.academic_year_id IS NULL)
       LEFT JOIN section_result_submissions submission ON submission.section_id = section.id
         AND submission.school_id = assignment.school_id
         AND submission.academic_year_id = ? AND submission.term_id = ?
       LEFT JOIN teacher_subject_result_submissions subjectSubmission ON subjectSubmission.assignment_id = assignment.id
         AND subjectSubmission.school_id = assignment.school_id
         AND subjectSubmission.academic_year_id = ? AND subjectSubmission.term_id = ?
       WHERE assignment.teacher_id = ? AND assignment.school_id = ?
         AND (assignedSection.academic_year_id = ? OR (
           assignedSection.academic_year_id IS NULL
           AND (assignedSection.academic_year_label IS NULL
             OR assignedSection.academic_year_label = ?)
         ))
         AND (? <> 'Unit Leader' OR ? = TRUE OR EXISTS (
           SELECT 1 FROM unit_leader_section_assignments unitAssignment
           JOIN school_sections unitLeaderSection ON unitLeaderSection.id = unitAssignment.section_id
             AND unitLeaderSection.school_id = unitAssignment.school_id
           WHERE unitAssignment.school_id = assignment.school_id
             AND unitAssignment.unit_leader_id = assignment.teacher_id
             AND unitAssignment.academic_year_id = ?
             AND (unitLeaderSection.academic_year_id = ? OR (
               unitLeaderSection.academic_year_id IS NULL
               AND (unitLeaderSection.academic_year_label IS NULL
                 OR unitLeaderSection.academic_year_label = ?)
             ))
             AND ${normalizeGradeSql('unitLeaderSection.grade_level')} = ${normalizeGradeSql('section.grade_level')}
             AND ${normalizeSectionSql('unitLeaderSection.section_name')} = ${normalizeSectionSql('section.section_name')}
             AND unitLeaderSection.stream COLLATE utf8mb4_unicode_ci
               <=> section.stream COLLATE utf8mb4_unicode_ci
         ))
       ORDER BY section.grade_level, section.section_name, assignment.subject`,
      [context.period.academicYearId, context.period.academicYear,
        ...periodSectionIds,
        context.period.academicYearId, context.period.academicYearId, context.period.termId,
        context.period?.academicYearId ?? null, context.period?.termId ?? null,
        context.teacherId, context.schoolId, context.period?.academicYearId ?? null,
        context.period?.academicYear ?? null,
        context.role, context.hasTeacherRole ? 1 : 0,
        context.period?.academicYearId ?? null,
        context.period?.academicYearId ?? null, context.period?.academicYear ?? null]
      )
      : [[]]
    const activeSectionCounts = await getActiveEnrolledSectionCounts(
      pool, context.schoolId, context.period, periodSectionIds
    )
    const classes = classRows.map((classItem) => ({
      ...classItem,
      gradeLevel: normalizeTeacherGrade(classItem.gradeLevel),
       studentCount: activeSectionCounts.get(Number(classItem.sectionId)) || 0,
    })).filter((classItem) => classItem.studentCount > 0)
    const advisorSections = context.period
      ? (await getActiveHomeroomSections(context, context.userId)).map((section) => ({
        ...section,
         studentCount: activeSectionCounts.get(Number(section.id)) || 0,
       })).filter((section) => section.studentCount > 0)
      : []
    return res.json({ classes, advisorSections, period: context.period })
  } catch (error) {
    logTeacherEndpointError('GET /api/teacher/classes', error)
    return res.status(503).json({ message: 'Unable to load assigned classes. Please retry or contact your school administrator.' })
  }
}

export async function getTeacherClassGrades(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid assigned class ID.' })
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context) return res.status(403).json({ message: 'Your teacher account is not assigned to a school.' })
    if (!context.period) return res.status(409).json({ message: 'An active academic year and term must be configured.' })
    const classAssignment = await getTeacherClassAssignment(
      pool, context, req.params.id
    )
    if (!classAssignment) return res.status(404).json({ message: 'Assigned class not found.' })
    classAssignment.gradeLevel = normalizeTeacherGrade(classAssignment.gradeLevel)
    if (!await canUnitLeaderAccessSection(context, req.user.id, classAssignment.sectionId)) {
      return res.status(403).json({ message: 'This class is not assigned to you as Unit Leader.' })
    }
    const unitLeader = await getAssignedSectionUnitLeader(
      pool, classAssignment, context.schoolId, context.period
    )
    if (!unitLeader) {
      return res.status(409).json({
        message: 'No Unit Leader is assigned to this section. Ask the Vice Principal to assign a Unit Leader first.',
      })
    }
    classAssignment.unitLeaderId = Number(unitLeader.id)
    classAssignment.unitLeaderName = unitLeader.name
    const sectionNameAliases = getSectionNameAliases(classAssignment.gradeLevel, classAssignment.sectionName)
    const sectionNamePlaceholders = sectionNameAliases.map(() => '?').join(', ')
    const sectionMembers = await getSectionYearMembers(
      pool, context.schoolId, context.period, classAssignment
    )
    const carriedStudentIds = sectionMembers.map((student) => Number(student.studentId))
    const carriedStudentClause = carriedStudentIds.length
      ? `OR student.id IN (${carriedStudentIds.map(() => '?').join(', ')})`
      : ''
    Object.assign(classAssignment, await getTeacherMarksWorkflow(pool, classAssignment, context))
    const [students] = await pool.execute(
      `SELECT student.id AS id, student.full_name AS name,
              COALESCE(student.grade, student.grade_level) AS gradeLevel, student.section,
              grade.assessment_40 AS assessment40, grade.final_60 AS final60,
              grade.total_100 AS total100
       FROM students student
       JOIN users account ON account.id = student.user_id
         AND account.role = 'Student' AND account.is_active = TRUE
       LEFT JOIN student_grades grade ON grade.assignment_id = ?
         AND grade.school_id = ?
         AND grade.student_id = student.id
         AND grade.academic_year_id = ? AND grade.term_id = ?
       WHERE student.school_id = ? AND (
         (student.status = 'Active'
           AND student.section_status = 'Confirmed / Enrolled'
           AND student.enrollment_year_id = ?
           AND ${normalizeGradeSql('COALESCE(student.grade COLLATE utf8mb4_unicode_ci, student.grade_level COLLATE utf8mb4_unicode_ci)')}
             = ${normalizeGradeSql('?')}
           AND (student.section_id = ?
             OR student.section COLLATE utf8mb4_unicode_ci IN (${sectionNamePlaceholders})
             OR ${normalizeSectionSql('student.section')} = ${normalizeSectionSql('?')}))
         ${carriedStudentClause}
       )
       ORDER BY student.full_name, student.user_id`,
      [classAssignment.id, context.schoolId, context.period?.academicYearId ?? null,
       context.period?.termId ?? null,
       context.schoolId, context.period?.academicYearId ?? null,
       classAssignment.gradeLevel, classAssignment.sectionId, ...sectionNameAliases,
       classAssignment.sectionName, ...carriedStudentIds]
    )
    return res.json({ class: classAssignment, period: context.period, students })
  } catch (error) {
    logTeacherEndpointError('GET /api/teacher/classes/:id/grades', error)
    return res.status(503).json({ message: 'Unable to load this assigned class. Please retry or contact your school administrator.' })
  }
}

export async function submitTeacherClassGrades(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid assigned class ID.' })
  let connection
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context) return res.status(403).json({ message: 'Your teacher account is not assigned to a school.' })
    if (!context.period) return res.status(409).json({ message: 'An active academic year and term must be configured.' })
    const classAssignment = await getTeacherClassAssignment(
      pool, context, req.params.id
    )
    if (!classAssignment) return res.status(404).json({ message: 'Assigned class not found.' })
    if (!await canUnitLeaderAccessSection(context, req.user.id, classAssignment.sectionId)) {
      return res.status(403).json({ message: 'This class is not assigned to you as Unit Leader.' })
    }
    const sectionNameAliases = getSectionNameAliases(classAssignment.gradeLevel, classAssignment.sectionName)
    const sectionNamePlaceholders = sectionNameAliases.map(() => '?').join(', ')
    const sectionMembers = await getSectionYearMembers(
      pool, context.schoolId, context.period, classAssignment
    )
    const carriedStudentIds = sectionMembers.map((student) => Number(student.studentId))
    const carriedStudentClause = carriedStudentIds.length
      ? `OR student.id IN (${carriedStudentIds.map(() => '?').join(', ')})`
      : ''
    const unitLeader = await getAssignedSectionUnitLeader(
      pool, classAssignment, context.schoolId, context.period
    )
    if (!unitLeader) {
      return res.status(409).json({
        message: 'No Unit Leader is assigned to this section. Contact the Vice Principal.',
      })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    if (!await canUnitLeaderAccessSection(context, req.user.id, classAssignment.sectionId, connection, true)) {
      await connection.rollback()
      return res.status(403).json({ message: 'This class is not assigned to you as Unit Leader.' })
    }
    await connection.execute(
      'SELECT id FROM school_sections WHERE id = ? AND school_id = ? FOR UPDATE',
      [classAssignment.sectionId, context.schoolId]
    )
    const [[currentAssignment]] = await connection.execute(
      `SELECT id FROM section_subject_teachers
       WHERE school_id = ? AND academic_year_id = ? AND section_id = ?
         AND subject_id = ? AND teacher_id = ? FOR UPDATE`,
      [context.schoolId, context.period.academicYearId, classAssignment.sectionId,
        classAssignment.subjectId, context.teacherId]
    )
    if (!currentAssignment) {
      await connection.rollback()
      return res.status(404).json({ message: 'This subject is no longer assigned to you for the active academic year.' })
    }
    const workflow = await getTeacherMarksWorkflow(connection, classAssignment, context)
    if (workflow.locked || workflow.isSubmittedToUnitLeader) {
      await connection.rollback()
      return res.status(423).json({
        message: `Marks are locked: ${workflow.workflowStatus}.`,
        workflowStatus: workflow.workflowStatus,
      })
    }
    const [[gradeCounts]] = await connection.execute(
      `SELECT COUNT(DISTINCT student.id) AS studentCount,
              COUNT(DISTINCT CASE WHEN grade.student_id IS NOT NULL THEN student.id END) AS gradedCount,
              COUNT(DISTINCT CASE WHEN grade.student_id IS NOT NULL
                AND (grade.assessment_40 IS NULL OR grade.assessment_40 < 0 OR grade.assessment_40 > 40
                  OR grade.final_60 IS NULL OR grade.final_60 < 0 OR grade.final_60 > 60
                  OR grade.assessment_40 + grade.final_60 > 100
                  OR grade.total_100 IS NULL OR grade.total_100 < 0 OR grade.total_100 > 100)
                THEN student.id END) AS invalidMarkCount
       FROM students student
       JOIN users account ON account.id = student.user_id
         AND account.role = 'Student' AND account.is_active = TRUE
       LEFT JOIN student_grades grade ON grade.assignment_id = ?
         AND grade.school_id = ?
         AND grade.student_id = student.id
         AND grade.academic_year_id = ? AND grade.term_id = ?
       WHERE student.school_id = ? AND (
         (student.status = 'Active'
           AND student.section_status = 'Confirmed / Enrolled'
           AND student.enrollment_year_id = ?
           AND ${normalizeGradeSql('COALESCE(student.grade COLLATE utf8mb4_unicode_ci, student.grade_level COLLATE utf8mb4_unicode_ci)')}
             = ${normalizeGradeSql('?')}
           AND (student.section_id = ?
             OR student.section COLLATE utf8mb4_unicode_ci IN (${sectionNamePlaceholders})
             OR ${normalizeSectionSql('student.section')} = ${normalizeSectionSql('?')}))
         ${carriedStudentClause}
       )`,
      [classAssignment.id, context.schoolId, context.period.academicYearId, context.period.termId,
        context.schoolId, context.period.academicYearId,
        classAssignment.gradeLevel, classAssignment.sectionId, ...sectionNameAliases,
        classAssignment.sectionName, ...carriedStudentIds]
    )
    if (!Number(gradeCounts.studentCount) || !Number(gradeCounts.gradedCount)) {
      await connection.rollback()
      return res.status(409).json({ message: 'Enter marks for at least one active student before submitting this subject to the Unit Leader.' })
    }
    if (Number(gradeCounts.invalidMarkCount) > 0) {
      await connection.rollback()
      return res.status(400).json({
        message: 'Assessment marks must be 0–40, Final marks must be 0–60, and Total marks must be 0–100.',
      })
    }
    await connection.execute(
      `INSERT INTO teacher_subject_result_submissions
        (assignment_id, section_id, school_id, academic_year_id, term_id,
         status, submitted_by, submitted_at)
       VALUES (?, ?, ?, ?, ?, 'SUBMITTED_TO_UNIT_LEADER', ?, CURRENT_TIMESTAMP)
       ON DUPLICATE KEY UPDATE status = 'SUBMITTED_TO_UNIT_LEADER',
         submitted_by = VALUES(submitted_by), submitted_at = CURRENT_TIMESTAMP`,
      [classAssignment.id, classAssignment.sectionId, context.schoolId,
        context.period.academicYearId, context.period.termId, req.user.id]
    )
    await recordActivity(connection, req, {
      action: 'evaluation.submitted',
      module: 'evaluations',
      details: {
        assignmentId: Number(classAssignment.id),
        sectionId: Number(classAssignment.sectionId),
        gradeLevel: classAssignment.gradeLevel,
        sectionName: classAssignment.sectionName,
        subjectId: Number(classAssignment.subjectId),
        studentCount: Number(gradeCounts.studentCount),
        status: 'SUBMITTED_TO_UNIT_LEADER',
      },
    })
    await connection.commit()
    return res.json({
      message: 'Marks submitted to the assigned Unit Leader.',
      status: 'SUBMITTED_TO_UNIT_LEADER',
    })
  } catch (error) {
    if (connection) await connection.rollback()
    console.error('Unable to submit teacher subject grades:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}

async function loadSectionResultBundle(executor, sectionId, schoolId, academicYearId, termId) {
  const [[section]] = await executor.execute(
    `SELECT section.id, section.grade_level AS gradeLevel,
            section.section_name AS sectionName,
            section.stream AS stream,
            section.homeroom_teacher_id AS homeroomTeacherId,
            homeroom.full_name AS homeroomTeacherName
     FROM school_sections section
     LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
     WHERE section.id = ? AND section.school_id = ? LIMIT 1`,
    [sectionId, schoolId]
  )
  if (!section) return null

  const sectionNameAliases = getSectionNameAliases(section.gradeLevel, section.sectionName)
  const sectionNamePlaceholders = sectionNameAliases.map(() => '?').join(', ')
  const sectionMembers = await getSectionYearMembers(
    executor, schoolId, { academicYearId, termId }, section
  )
  const carriedStudentIds = sectionMembers.map((student) => Number(student.studentId))
  const carriedStudentClause = carriedStudentIds.length
    ? `OR student.id IN (${carriedStudentIds.map(() => '?').join(', ')})`
    : ''
  const [students] = await executor.execute(
    `SELECT student.id, student.user_id AS userId, student.full_name AS name,
            account.student_number AS studentNumber
     FROM students student
     JOIN users account ON account.id = student.user_id
       AND account.role = 'Student' AND account.is_active = TRUE
     WHERE student.school_id = ? AND (
       (student.status = 'Active'
         AND student.section_status = 'Confirmed / Enrolled'
         AND student.enrollment_year_id = ?
         AND ${normalizeGradeSql('COALESCE(student.grade COLLATE utf8mb4_unicode_ci, student.grade_level COLLATE utf8mb4_unicode_ci)')}
           = ${normalizeGradeSql('?')}
         AND (student.section_id = ?
           OR student.section COLLATE utf8mb4_unicode_ci IN (${sectionNamePlaceholders})
           OR ${normalizeSectionSql('student.section')} = ${normalizeSectionSql('?')}))
       ${carriedStudentClause}
     )
     ORDER BY student.full_name COLLATE utf8mb4_unicode_ci, student.user_id`,
    [schoolId, academicYearId, section.gradeLevel, section.id, ...sectionNameAliases,
      section.sectionName, ...carriedStudentIds]
  )
  const [subjects] = await executor.execute(
    `SELECT assignment.id AS assignmentId, assignedSubject.id AS subjectId,
            assignment.subject,
            teacher.id AS teacherId, teacher.full_name AS teacherName,
            subjectSubmission.status AS submissionStatus,
            COUNT(DISTINCT studentAccount.id) AS studentCount,
            COUNT(DISTINCT CASE WHEN studentAccount.id IS NOT NULL THEN grade.student_id END) AS gradedCount
     FROM teacher_class_assignments assignment
     JOIN users teacher ON teacher.id = assignment.teacher_id
       AND (teacher.role IN ('Teacher', 'Unit Leader') OR teacher.previous_role = 'Teacher'
         OR EXISTS (SELECT 1 FROM user_roles assignedRole
                    WHERE assignedRole.user_id = teacher.id
                      AND assignedRole.role IN ('Teacher', 'Unit Leader')
                      AND assignedRole.is_active = TRUE))
     JOIN school_subjects assignedSubject ON assignedSubject.school_id = assignment.school_id
       AND assignedSubject.name COLLATE utf8mb4_unicode_ci = assignment.subject COLLATE utf8mb4_unicode_ci
     JOIN section_subject_teachers activeAssignment ON activeAssignment.school_id = assignment.school_id
       AND activeAssignment.section_id = assignment.section_id
       AND activeAssignment.subject_id = assignedSubject.id
       AND activeAssignment.teacher_id = assignment.teacher_id
       AND activeAssignment.academic_year_id = ?
     LEFT JOIN students student ON student.school_id = assignment.school_id
       AND (
         (${normalizeGradeSql('COALESCE(student.grade COLLATE utf8mb4_unicode_ci, student.grade_level COLLATE utf8mb4_unicode_ci)')}
           = ${normalizeGradeSql('?')}
          AND (student.section_id = assignment.section_id
            OR student.section COLLATE utf8mb4_unicode_ci IN (${sectionNamePlaceholders})
            OR ${normalizeSectionSql('student.section')} = ${normalizeSectionSql('?')})
          AND student.status = 'Active'
          AND student.section_status = 'Confirmed / Enrolled'
          AND student.enrollment_year_id = ?)
         ${carriedStudentClause}
       )
     LEFT JOIN users studentAccount ON studentAccount.id = student.user_id
       AND studentAccount.role = 'Student' AND studentAccount.is_active = TRUE
     LEFT JOIN student_grades grade ON grade.assignment_id = assignment.id
       AND grade.school_id = assignment.school_id
       AND grade.student_id = student.id AND grade.academic_year_id = ?
       AND grade.term_id = ?
     LEFT JOIN teacher_subject_result_submissions subjectSubmission ON subjectSubmission.assignment_id = assignment.id
       AND subjectSubmission.school_id = assignment.school_id
       AND subjectSubmission.academic_year_id = ? AND subjectSubmission.term_id = ?
     WHERE assignment.school_id = ?
       AND (
         assignment.section_id = ?
         OR EXISTS (
           SELECT 1 FROM school_sections assignmentSection
           JOIN academic_years assignmentYear ON assignmentYear.id = ?
             AND assignmentYear.school_id = assignment.school_id
           WHERE assignmentSection.id = assignment.section_id
             AND assignmentSection.school_id = assignment.school_id
             AND assignmentSection.is_active = TRUE
             AND (assignmentSection.academic_year_id = assignmentYear.id OR (
               assignmentSection.academic_year_id IS NULL
               AND (assignmentSection.academic_year_label IS NULL
                 OR assignmentSection.academic_year_label = assignmentYear.name)
             ))
             AND ${normalizeGradeSql('assignmentSection.grade_level')}
               = ${normalizeGradeSql('?')}
             AND ${normalizeSectionSql('assignmentSection.section_name')}
               = ${normalizeSectionSql('?')}
             AND assignmentSection.stream COLLATE utf8mb4_unicode_ci
               <=> CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci
         )
       )
     GROUP BY assignment.id, assignment.subject, teacher.id, teacher.full_name, subjectSubmission.status
     ORDER BY assignment.subject, teacher.full_name`,
    [academicYearId, section.gradeLevel, ...sectionNameAliases, section.sectionName,
      academicYearId, ...carriedStudentIds, academicYearId, termId,
    academicYearId, termId, schoolId, sectionId, academicYearId,
    section.gradeLevel, section.sectionName, section.stream ?? null]
  )
  const subjectIds = subjects.map(({ assignmentId }) => assignmentId)
  let grades = []
  if (subjectIds.length) {
    const placeholders = subjectIds.map(() => '?').join(', ')
    const [gradeRows] = await executor.execute(
      `SELECT assignment_id AS assignmentId, student_id AS studentId,
              assessment_40 AS assessment40, final_60 AS final60, total_100 AS total100
       FROM student_grades
       WHERE school_id = ? AND academic_year_id = ? AND term_id = ?
         AND assignment_id IN (${placeholders})`,
      [schoolId, academicYearId, termId, ...subjectIds]
    )
    grades = gradeRows
  }
  const gradeMap = new Map(grades.map((grade) => [
    `${grade.studentId}:${grade.assignmentId}`,
    grade,
  ]))
  const normalizedSubjects = subjects.map((subject) => ({
    ...subject,
    subjectId: Number(subject.subjectId),
    studentCount: Number(subject.studentCount),
    gradedCount: Number(subject.gradedCount),
    submittedToUnitLeader: submittedSubjectStatuses.has(
      String(subject.submissionStatus || '').trim().toLowerCase()
    ),
    submittedToHomeroom: submittedSubjectStatuses.has(
      String(subject.submissionStatus || '').trim().toLowerCase()
    ),
    submissionStatus: subject.submissionStatus || 'DRAFT',
    complete: students.length > 0
      && Number(subject.studentCount) === students.length
      && Number(subject.gradedCount) === students.length,
  }))
  const marksheet = students.map((student) => {
    const results = normalizedSubjects.map((subject) => ({
      assignmentId: subject.assignmentId,
      subject: subject.subject,
      subjectId: subject.subjectId,
      assessment40: gradeMap.get(`${student.id}:${subject.assignmentId}`)?.assessment40 ?? null,
      final60: gradeMap.get(`${student.id}:${subject.assignmentId}`)?.final60 ?? null,
      total100: gradeMap.get(`${student.id}:${subject.assignmentId}`)?.total100 ?? null,
    }))
    const decision = evaluatePromotion(results.map((result) => result.total100))
    return {
      ...student,
      results,
      failedCount: decision.failedSubjectCount,
      averageScore: decision.average,
      promotionStatus: decision.promotionStatus,
    }
  })
  return {
    section: { ...section, homeroomTeacherId: Number(section.homeroomTeacherId) },
    students: marksheet,
    subjects: normalizedSubjects,
    complete: students.length > 0 && normalizedSubjects.length > 0
      && normalizedSubjects.every((subject) => subject.complete),
    readyToForward: students.length > 0 && normalizedSubjects.length > 0
      && normalizedSubjects.every((subject) => subject.complete && subject.submittedToUnitLeader),
  }
}

const roundResultScore = (value) => Math.round(Number(value) * 100) / 100
const resultScore = (value) => value === null || value === undefined
  ? null
  : Number.isFinite(Number(value)) ? Number(value) : null

function rankSectionResultStudents(students, semesterNumber) {
  const ranked = students.map((student) => ({
    ...student,
    rankScore: semesterNumber === 1
      ? student.sem1Average
      : student.yearlyAverage ?? (student.sem1Average === null ? student.sem2Average : null),
  })).sort((left, right) => {
    if (left.rankScore === null) return right.rankScore === null
      ? String(left.name || '').localeCompare(String(right.name || ''))
      : 1
    if (right.rankScore === null) return -1
    return right.rankScore - left.rankScore
      || String(left.name || '').localeCompare(String(right.name || ''))
  })

  let rank = 0
  let rankedCount = 0
  let previousScore = null
  return ranked.map((student) => {
    if (student.rankScore === null) return { ...student, rank: null }
    rankedCount += 1
    if (student.rankScore !== previousScore) rank = rankedCount
    previousScore = student.rankScore
    return { ...student, rank }
  })
}

async function addSectionSemesterResults(executor, bundle, schoolId, academicYearId, termId, semester) {
  const semesterNumber = normalizeSemesterNumber(semester)
  const students = bundle.students
  const subjects = bundle.subjects
  const studentIds = students.map((student) => Number(student.id))
  const subjectIds = subjects.map((subject) => Number(subject.subjectId))
  const studentPlaceholders = studentIds.map(() => '?').join(', ')
  const subjectPlaceholders = subjectIds.map(() => '?').join(', ')
  let semester1TermId = null
  let semester1Marks = new Map()
  let semester1Averages = new Map()

  if (semesterNumber === 2) {
    const [terms] = await executor.execute(
      `SELECT id, name FROM academic_terms
       WHERE school_id = ? AND academic_year_id = ?`,
      [schoolId, academicYearId]
    )
    const semester1Term = terms.find((term) => normalizeSemesterName(term.name) === 'semester 1')
    semester1TermId = semester1Term ? Number(semester1Term.id) : null

    if (semester1TermId && studentIds.length && subjectIds.length) {
      const sectionScope = `
        AND (assignmentSection.academic_year_id = assignmentYear.id OR (
          assignmentSection.academic_year_id IS NULL
          AND (assignmentSection.academic_year_label IS NULL
            OR assignmentSection.academic_year_label = assignmentYear.name)
        ))
        AND ${normalizeGradeSql('assignmentSection.grade_level')} = ${normalizeGradeSql('?')}
        AND ${normalizeSectionSql('assignmentSection.section_name')} = ${normalizeSectionSql('?')}
        AND assignmentSection.stream COLLATE utf8mb4_unicode_ci
          <=> CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci`
      const [gradeRows] = await executor.execute(
        `SELECT assignedSubject.id AS subjectId, grade.student_id AS studentId,
                grade.assessment_40 AS assessment40, grade.final_60 AS final60,
                grade.total_100 AS total100
         FROM student_grades grade
         JOIN teacher_class_assignments assignment ON assignment.id = grade.assignment_id
           AND assignment.school_id = grade.school_id
         JOIN school_sections assignmentSection ON assignmentSection.id = assignment.section_id
           AND assignmentSection.school_id = assignment.school_id
         JOIN academic_years assignmentYear ON assignmentYear.id = grade.academic_year_id
           AND assignmentYear.school_id = grade.school_id
         JOIN school_subjects assignedSubject ON assignedSubject.school_id = assignment.school_id
           AND assignedSubject.name COLLATE utf8mb4_unicode_ci
             = assignment.subject COLLATE utf8mb4_unicode_ci
         WHERE grade.school_id = ? AND grade.academic_year_id = ? AND grade.term_id = ?
           AND grade.student_id IN (${studentPlaceholders})
           AND assignedSubject.id IN (${subjectPlaceholders})
           ${sectionScope}`,
        [schoolId, academicYearId, semester1TermId, ...studentIds, ...subjectIds,
          bundle.section.gradeLevel, bundle.section.sectionName, bundle.section.stream ?? null]
      )
      const [archivedRows] = await executor.execute(
        `SELECT assignedSubject.id AS subjectId, record.student_id AS studentId,
                record.assessment_40 AS assessment40, record.final_60 AS final60,
                record.total_100 AS total100
         FROM permanent_academic_records record
         JOIN teacher_class_assignments assignment ON assignment.id = record.assignment_id
           AND assignment.school_id = record.school_id
         JOIN school_sections assignmentSection ON assignmentSection.id = assignment.section_id
           AND assignmentSection.school_id = assignment.school_id
         JOIN academic_years assignmentYear ON assignmentYear.id = record.academic_year_id
           AND assignmentYear.school_id = record.school_id
         JOIN school_subjects assignedSubject ON assignedSubject.school_id = assignment.school_id
           AND assignedSubject.name COLLATE utf8mb4_unicode_ci
             = assignment.subject COLLATE utf8mb4_unicode_ci
         WHERE record.school_id = ? AND record.academic_year_id = ? AND record.term_id = ?
           AND record.student_id IN (${studentPlaceholders})
           AND assignedSubject.id IN (${subjectPlaceholders})
           ${sectionScope}`,
        [schoolId, academicYearId, semester1TermId, ...studentIds, ...subjectIds,
          bundle.section.gradeLevel, bundle.section.sectionName, bundle.section.stream ?? null]
      )
      semester1Marks = new Map()
      for (const row of gradeRows) {
        const key = `${row.studentId}:${row.subjectId}`
        semester1Marks.set(key, {
          assessment40: row.assessment40,
          final60: row.final60,
          total100: row.total100 === null ? null : Number(row.total100),
        })
      }
      for (const row of archivedRows) {
        const key = `${row.studentId}:${row.subjectId}`
        if (!semester1Marks.has(key)) {
          semester1Marks.set(key, {
            assessment40: row.assessment40,
            final60: row.final60,
            total100: row.total100 === null ? null : Number(row.total100),
          })
        }
      }
    }

    if (semester1TermId && studentIds.length) {
      const [summaryRows] = await executor.execute(
        `SELECT summary.student_id AS studentId, summary.average_100 AS average
         FROM approved_student_term_summaries summary
         JOIN school_sections summarySection ON summarySection.id = summary.section_id
           AND summarySection.school_id = summary.school_id
         JOIN academic_years summaryYear ON summaryYear.id = summary.academic_year_id
           AND summaryYear.school_id = summary.school_id
         WHERE summary.school_id = ? AND summary.academic_year_id = ?
           AND summary.term_id = ? AND summary.student_id IN (${studentPlaceholders})
           AND (summarySection.academic_year_id = summaryYear.id OR (
             summarySection.academic_year_id IS NULL
             AND (summarySection.academic_year_label IS NULL
               OR summarySection.academic_year_label = summaryYear.name)
           ))
           AND ${normalizeGradeSql('summarySection.grade_level')} = ${normalizeGradeSql('?')}
           AND ${normalizeSectionSql('summarySection.section_name')} = ${normalizeSectionSql('?')}
           AND summarySection.stream COLLATE utf8mb4_unicode_ci
             <=> CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci`,
        [schoolId, academicYearId, semester1TermId, ...studentIds,
          bundle.section.gradeLevel, bundle.section.sectionName, bundle.section.stream ?? null]
      )
      semester1Averages = new Map(summaryRows.map((row) => [
        Number(row.studentId),
        Number(row.average),
      ]))
    }
  }

  const semesterStudents = students.map((student) => {
    const results = student.results.map((result) => {
      const semester1Mark = semesterNumber === 1
        ? { total100: result.total100 }
        : semester1Marks.get(`${student.id}:${result.subjectId}`)
      const sem1Total = resultScore(semester1Mark?.total100)
      const sem2Assessment = semesterNumber === 2 ? resultScore(result.assessment40) : null
      const sem2Final = semesterNumber === 2 ? resultScore(result.final60) : null
      const sem2Total = semesterNumber === 2 ? resultScore(result.total100) : null
      return {
        ...result,
        sem1Total,
        sem2Assessment,
        sem2Final,
        sem2Total,
        subjectAverage: sem1Total === null || sem2Total === null
          ? null
          : roundResultScore((Number(sem1Total) + Number(sem2Total)) / 2),
      }
    })
    const sem1Decision = evaluatePromotion(results.map((result) => result.sem1Total))
    const sem2Decision = evaluatePromotion(results.map((result) => result.sem2Total))
    const annualMarks = results.map((result) => result.subjectAverage)
    const yearlyDecision = evaluatePromotion(annualMarks)
    const annualComplete = annualMarks.length > 0 && annualMarks.every((value) => value !== null)
    const yearlyAverage = annualComplete ? yearlyDecision.average : null
    const yearlyTotal = annualComplete
      ? roundResultScore(annualMarks.reduce((sum, value) => sum + Number(value), 0))
      : null
    const sem1Average = semesterNumber === 1
      ? sem1Decision.average
      : semester1Averages.get(Number(student.id)) ?? sem1Decision.average
    const sem2Average = semesterNumber === 2 ? sem2Decision.average : null
    const failedSubjects = semesterNumber === 1
      ? sem1Decision.failedSubjectCount
      : annualComplete
      ? yearlyDecision.failedSubjectCount
      : sem1Average === null
        ? sem2Decision.failedSubjectCount
        : yearlyDecision.failedSubjectCount
    const promotionStatus = annualComplete
      ? yearlyDecision.promotionStatus
      : semesterNumber === 1
        ? sem1Decision.promotionStatus
        : sem1Average === null
          ? sem2Decision.promotionStatus
          : null
    return {
      ...student,
      results,
      sem1Average,
      sem2Average,
      yearlyAverage,
      yearlyTotal,
      failedSubjects,
      sem1FailedSubjects: sem1Decision.failedSubjectCount,
      sem2FailedSubjects: sem2Decision.failedSubjectCount,
      promotionStatus,
      sem1PromotionStatus: sem1Decision.promotionStatus,
      sem2PromotionStatus: sem2Decision.promotionStatus,
    }
  })

  const rankedStudents = rankSectionResultStudents(semesterStudents, semesterNumber)
    .map(({ rankScore, ...student }) => student)
  return { ...bundle, students: rankedStudents }
}

async function saveRegistrarTermSummaries(executor, schoolId, submission, bundle) {
  const rankedStudents = bundle.students.map((student) => ({
    studentId: Number(student.id),
    average: roundedAverage(student.results.map((result) => result.total100)),
  })).sort((left, right) => right.average - left.average)
  let previousAverage = null
  let previousRank = 0
  for (let index = 0; index < rankedStudents.length; index += 1) {
    const item = rankedStudents[index]
    if (item.average !== previousAverage) previousRank = index + 1
    item.rank = previousRank
    previousAverage = item.average
    await executor.execute(
      `INSERT INTO approved_student_term_summaries
        (school_id, student_id, section_id, submission_id, academic_year_id, term_id,
         grade_level, section_name, average_100, section_rank, approved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON DUPLICATE KEY UPDATE
         section_id = VALUES(section_id), submission_id = VALUES(submission_id),
         grade_level = VALUES(grade_level), section_name = VALUES(section_name),
         average_100 = VALUES(average_100), section_rank = VALUES(section_rank),
         approved_at = VALUES(approved_at)`,
      [schoolId, item.studentId, bundle.section.id, submission.id,
        submission.academicYearId, submission.termId, bundle.section.gradeLevel,
        bundle.section.sectionName, item.average, item.rank]
    )
  }

  const [terms] = await executor.execute(
    `SELECT id, name FROM academic_terms
     WHERE school_id = ? AND academic_year_id = ?`,
    [schoolId, submission.academicYearId]
  )
  const semester1 = terms.find((term) => normalizeSemesterName(term.name) === 'semester 1')
  const semester2 = terms.find((term) => normalizeSemesterName(term.name) === 'semester 2')
  if (!semester1 || Number(semester2?.id) !== Number(submission.termId)) return

  const [priorSummaries] = await executor.execute(
    `SELECT summary.student_id AS studentId
     FROM approved_student_term_summaries summary
     JOIN school_sections section ON section.id = summary.section_id
       AND section.school_id = summary.school_id
     WHERE summary.school_id = ? AND summary.academic_year_id = ?
       AND summary.term_id = ?
       AND ${normalizeGradeSql('summary.grade_level')} = ${normalizeGradeSql('?')}
       AND section.stream <=> ?`,
    [schoolId, submission.academicYearId, semester1.id,
      bundle.section.gradeLevel, bundle.section.stream]
  )
  const priorStudentIds = new Set(priorSummaries.map((item) => Number(item.studentId)))
  const studentIds = rankedStudents.map((item) => item.studentId)
  const studentPlaceholders = studentIds.map(() => '?').join(', ')
  const [firstSemesterMarks] = studentIds.length
    ? await executor.execute(
      `SELECT grade.student_id AS studentId, subject.id AS subjectId,
              grade.total_100 AS total
       FROM student_grades grade
       JOIN teacher_class_assignments assignment
         ON assignment.id = grade.assignment_id AND assignment.school_id = grade.school_id
       JOIN school_sections section
         ON section.id = assignment.section_id AND section.school_id = assignment.school_id
       JOIN school_subjects subject
         ON subject.school_id = assignment.school_id
         AND subject.name COLLATE utf8mb4_unicode_ci = assignment.subject COLLATE utf8mb4_unicode_ci
       JOIN approved_student_term_summaries scoreSummary
         ON scoreSummary.school_id = grade.school_id
         AND scoreSummary.student_id = grade.student_id
         AND scoreSummary.academic_year_id = grade.academic_year_id
         AND scoreSummary.term_id = grade.term_id
         AND scoreSummary.section_id = assignment.section_id
       WHERE grade.school_id = ? AND grade.academic_year_id = ? AND grade.term_id = ?
         AND ${normalizeGradeSql('section.grade_level')} = ${normalizeGradeSql('?')}
         AND section.stream <=> ?
         AND grade.student_id IN (${studentPlaceholders})`,
      [schoolId, submission.academicYearId, semester1.id,
        bundle.section.gradeLevel, bundle.section.stream, ...studentIds]
    )
    : [[]]
  const annualMarksByStudent = new Map()
  for (const row of firstSemesterMarks) {
    const subjectsById = annualMarksByStudent.get(Number(row.studentId)) || new Map()
    const marks = subjectsById.get(Number(row.subjectId)) || {}
    marks.semester1 = Number(row.total)
    subjectsById.set(Number(row.subjectId), marks)
    annualMarksByStudent.set(Number(row.studentId), subjectsById)
  }
  const subjectByAssignment = new Map(bundle.subjects.map((subject) => [
    Number(subject.assignmentId), Number(subject.subjectId),
  ]))
  for (const student of bundle.students) {
    const subjectsById = annualMarksByStudent.get(Number(student.id)) || new Map()
    for (const result of student.results) {
      const subjectId = subjectByAssignment.get(Number(result.assignmentId))
      if (!subjectId) continue
      const marks = subjectsById.get(subjectId) || {}
      marks.semester2 = Number(result.total100)
      subjectsById.set(subjectId, marks)
    }
    annualMarksByStudent.set(Number(student.id), subjectsById)
  }
  const annual = rankedStudents.flatMap((item) => {
    const marksBySubjectId = annualMarksByStudent.get(item.studentId) || new Map()
    const annualSubjectIds = new Set([
      ...bundle.subjects.map((subject) => Number(subject.subjectId)),
      ...marksBySubjectId.keys(),
    ])
    const annualDecision = evaluateAnnualPromotion([...annualSubjectIds].map((subjectId) => ({
      subjectId,
      semester1: marksBySubjectId.get(subjectId)?.semester1 ?? null,
      semester2: marksBySubjectId.get(subjectId)?.semester2 ?? null,
    })))
    return priorStudentIds.has(item.studentId) && annualDecision.complete ? [{
      ...item,
      average: annualDecision.average,
      promotionStatus: annualDecision.promotionStatus,
    }] : []
  }).sort((left, right) => right.average - left.average)
  const finalizedAnnualStudentIds = new Set(annual.map((item) => item.studentId))
  for (const item of rankedStudents) {
    if (finalizedAnnualStudentIds.has(item.studentId)) continue
    await executor.execute(
      `UPDATE approved_student_term_summaries
       SET annual_average_100 = NULL, annual_rank = NULL, promotion_status = NULL
       WHERE school_id = ? AND student_id = ? AND academic_year_id = ?
         AND term_id = ? AND section_id = ?`,
      [schoolId, item.studentId, submission.academicYearId,
        submission.termId, bundle.section.id]
    )
  }
  previousAverage = null
  previousRank = 0
  for (let index = 0; index < annual.length; index += 1) {
    const item = annual[index]
    if (item.average !== previousAverage) previousRank = index + 1
    item.rank = previousRank
    previousAverage = item.average
    await executor.execute(
      `UPDATE approved_student_term_summaries
       SET annual_average_100 = ?, annual_rank = ?, promotion_status = ?
       WHERE school_id = ? AND student_id = ? AND academic_year_id = ?
         AND term_id = ? AND section_id = ?`,
      [item.average, item.rank, item.promotionStatus,
        schoolId, item.studentId, submission.academicYearId,
        submission.termId, bundle.section.id]
    )
  }
}

export async function listTeacherAdvisorSections(req, res, next) {
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context) return res.status(403).json({ message: 'Your teacher account is not assigned to a school.' })
    if (!context.period) return res.json({ sections: [], period: null })
    const assignedSections = await getActiveHomeroomSections(context, req.user.id)
    const sections = await Promise.all(assignedSections.map(async (section) => {
      const bundle = await loadSectionResultBundle(
        pool, section.id, context.schoolId,
        context.period.academicYearId, context.period.termId
      )
      return { ...section, subjects: bundle.subjects, complete: bundle.complete }
    }))
    return res.json({ sections, period: context.period })
  } catch (error) {
    console.error('Unable to load homeroom result sections:', error.message)
    return next(error)
  }
}

export async function getTeacherAdvisorSectionResults(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid grade section ID.' })
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context) return res.status(403).json({ message: 'Your teacher account is not assigned to a school.' })
    if (!context.period) return res.status(409).json({ message: 'An active academic year and term must be configured.' })
    const section = (await getActiveHomeroomSections(context, req.user.id))
      .find((item) => Number(item.id) === Number(req.params.id))
    if (!section) return res.status(404).json({ message: 'This section is not assigned to you as homeroom teacher.' })
    const bundle = await loadSectionResultBundle(
      pool, section.id, context.schoolId,
      context.period.academicYearId, context.period.termId
    )
    const [[submission]] = await pool.execute(
      `SELECT status, submitted_at AS submittedAt, registrar_return_note AS returnNote
       FROM section_result_submissions
       WHERE section_id = ? AND school_id = ? AND academic_year_id = ? AND term_id = ? LIMIT 1`,
      [section.id, context.schoolId, context.period.academicYearId, context.period.termId]
    )
    return res.json({ ...bundle, period: context.period, submission: submission || null })
  } catch (error) {
    console.error('Unable to load homeroom section marksheet:', error.message)
    return next(error)
  }
}

export async function listUnitLeaderSections(req, res, next) {
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context || !['Unit Leader', 'Teacher'].includes(context.role)) {
      return res.status(403).json({ message: 'A Teacher or Unit Leader role is required.' })
    }
    if (!context.period) {
      return res.json({
        sections: [],
        period: null,
        hasActiveUnitLeaderAssignment: false,
        isHomeroomTeacher: false,
      })
    }
    const schoolId = Number(context.schoolId)
    const unitLeaderId = Number(context.userId)
    const academicYearId = Number(context.period.academicYearId)
    const [sections, [unitLeaderAssignments], homeroomSections] = await Promise.all([
      getUnitLeaderAssignedActiveSections(context, unitLeaderId),
      pool.execute(
        `SELECT section.id, section.grade_level AS gradeLevel,
                section.section_name AS sectionName, section.stream,
                section.academic_year_id AS academicYearId,
                section.academic_year_label AS academicYearLabel,
                section.academic_term_id AS academicTermId
         FROM unit_leader_section_assignments assignment
         JOIN school_sections section ON section.id = assignment.section_id
           AND section.school_id = assignment.school_id
         WHERE assignment.school_id = ? AND assignment.unit_leader_id = ?
           AND assignment.academic_year_id = ?
           AND COALESCE(section.is_active, 0) = 1
           AND (section.academic_year_id = ? OR (
             section.academic_year_id IS NULL
             AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
           ))`,
        [
          schoolId,
          unitLeaderId,
          academicYearId,
          academicYearId,
          context.period.academicYear,
        ]
      ),
      getActiveHomeroomSections(context, unitLeaderId),
    ])
    const unitLeaderKeys = new Set(unitLeaderAssignments.map(sectionIdentity))
    const unitLeaderSections = sections
      .filter((section) => unitLeaderKeys.has(sectionIdentity(section)))
      .map((section) => ({ ...section, id: Number(section.id) }))
    const reviewSections = context.role === 'Unit Leader'
      ? sections.filter((section) => unitLeaderSections.some(
        (assignedSection) => assignedSection.id === Number(section.id)
      ))
      : sections
    return res.json({
      sections: reviewSections,
      period: context.period,
      unitLeaderSections,
      hasActiveUnitLeaderAssignment: unitLeaderSections.length > 0,
      isHomeroomTeacher: homeroomSections.length > 0,
    })
  } catch (error) {
    return next(error)
  }
}

export async function getUnitLeaderSectionResults(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid grade section ID.' })
  let context = null
  try {
    context = await getTeacherContext(req.user, req)
    if (!context || !['Unit Leader', 'Teacher'].includes(context.role)) {
      return res.status(403).json({ message: 'A Teacher or Unit Leader role is required.' })
    }
    if (!context.period) return res.status(409).json({ message: 'An active academic year and term must be configured.' })
    if (context.role === 'Unit Leader'
      && (!context.hasUnitLeaderRole
        || !await hasCurrentUnitLeaderSectionAssignment(context, req.user.id, req.params.id))) {
      return res.status(403).json({ message: 'This section is not assigned to you as Unit Leader.' })
    }
    if (context.role !== 'Unit Leader') {
      const sections = await getUnitLeaderAssignedActiveSections(context, req.user.id)
      if (!sections.some((section) => Number(section.id) === Number(req.params.id))) {
        return res.status(403).json({ message: 'This section is not assigned to you as Unit Leader or Homeroom Teacher.' })
      }
    }
    const bundle = await loadSectionResultBundle(
      pool, req.params.id, context.schoolId,
      context.period.academicYearId, context.period.termId
    )
    if (!bundle) return res.status(404).json({ message: 'The assigned section was not found.' })
    const sectionResults = await addSectionSemesterResults(
      pool, bundle, context.schoolId, context.period.academicYearId,
      context.period.termId, context.period.semester
    )
    const [[submission]] = await pool.execute(
      `SELECT status, submitted_at AS submittedAt, registrar_user_id AS registrarUserId,
              approved_at AS approvedAt, published_at AS publishedAt,
              registrar_return_note AS returnNote
       FROM section_result_submissions
       WHERE section_id = ? AND school_id = ? AND academic_year_id = ? AND term_id = ? LIMIT 1`,
      [req.params.id, context.schoolId, context.period.academicYearId, context.period.termId]
    )
    const workflowStage = getSectionResultWorkflowStage(submission, bundle.subjects)
    const canManageWorkflow = context.role === 'Unit Leader'
    return res.json({
      ...sectionResults,
      period: context.period,
      submission: submission ?? null,
      workflowStage,
      canManageWorkflow,
      canForwardToRegistrar: canManageWorkflow
        && canSubmitSectionResultsToRegistrar(submission, bundle.subjects)
        && bundle.readyToForward,
    })
  } catch (error) {
    req.sectionResultErrorContext = {
      school_id: context?.schoolId ?? null,
      academic_year_id: context?.period?.academicYearId ?? null,
      term_id: context?.period?.termId ?? null,
      section_id: Number(req.params.id),
      route: req.originalUrl || req.path,
    }
    return next(error)
  }
}

export async function returnUnitLeaderSubject(req, res, next) {
  const sectionId = req.params.id
  const assignmentId = req.params.assignmentId
  if (!validId(sectionId) || !validId(assignmentId)) {
    return res.status(400).json({ message: 'Provide a valid section and subject assignment.' })
  }
  let connection
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context || context.role !== 'Unit Leader') {
      return res.status(403).json({ message: 'Only a Unit Leader can return subject marks.' })
    }
    if (!context.period) return res.status(409).json({ message: 'An active academic year and term must be configured.' })
    if (!context.hasUnitLeaderRole
      || !await hasCurrentUnitLeaderSectionAssignment(context, req.user.id, sectionId)) {
      return res.status(403).json({ message: 'This section is not assigned to you as Unit Leader.' })
    }
    const unitLeaderAssignmentClause = context.role === 'Unit Leader'
      ? `OR EXISTS (
           SELECT 1 FROM unit_leader_section_assignments unitAssignment
           WHERE unitAssignment.section_id = section.id
             AND unitAssignment.school_id = section.school_id
             AND unitAssignment.unit_leader_id = ?
             AND unitAssignment.academic_year_id = subjectSubmission.academic_year_id
         )`
      : ''
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[section]] = await connection.execute(
      `SELECT id FROM school_sections
       WHERE id = ? AND school_id = ? FOR UPDATE`,
      [sectionId, context.schoolId]
    )
    if (!section) {
      await connection.rollback()
      return res.status(404).json({ message: 'The assigned section was not found.' })
    }
    const [[submission]] = await connection.execute(
      `SELECT subjectSubmission.id, subjectSubmission.status,
              subjectSubmission.submitted_at AS submittedAt
       FROM teacher_subject_result_submissions subjectSubmission
       JOIN teacher_class_assignments assignment ON assignment.id = subjectSubmission.assignment_id
       JOIN school_sections section ON section.id = subjectSubmission.section_id
         AND section.school_id = subjectSubmission.school_id
       WHERE subjectSubmission.section_id = ? AND subjectSubmission.assignment_id = ?
         AND subjectSubmission.school_id = ? AND subjectSubmission.academic_year_id = ?
         AND subjectSubmission.term_id = ?
         AND assignment.section_id = section.id
         AND (section.homeroom_teacher_id = ? ${unitLeaderAssignmentClause})
       LIMIT 1 FOR UPDATE`,
      [sectionId, assignmentId, context.schoolId, context.period.academicYearId,
        context.period.termId, req.user.id,
        ...(context.role === 'Unit Leader' ? [req.user.id] : [])]
    )
    if (!submission) {
      await connection.rollback()
      return res.status(404).json({ message: 'No submitted subject marks were found to return.' })
    }
    const [[sectionSubmission]] = await connection.execute(
      `SELECT status, submitted_at AS submittedAt,
              registrar_user_id AS registrarUserId, approved_at AS approvedAt,
              published_at AS publishedAt
       FROM section_result_submissions
       WHERE section_id = ? AND school_id = ? AND academic_year_id = ? AND term_id = ?
       LIMIT 1 FOR UPDATE`,
      [sectionId, context.schoolId, context.period.academicYearId, context.period.termId]
    )
    if (isVerifiedRegistrarSubmission(sectionSubmission, submission)) {
      await connection.rollback()
      return res.status(423).json({ message: 'Subject marks cannot be returned after the section is submitted to the Registrar.' })
    }
    if (!['SUBMITTED_TO_UNIT_LEADER', 'SUBMITTED_TO_HOMEROOM']
      .includes(String(submission.status || '').trim().toUpperCase())) {
      await connection.rollback()
      return res.status(409).json({ message: 'These subject marks are not currently submitted to the Unit Leader.' })
    }
    const [updated] = await connection.execute(
      `UPDATE teacher_subject_result_submissions
       SET status = 'RETURNED_TO_TEACHER'
       WHERE id = ? AND assignment_id = ? AND section_id = ? AND school_id = ?
         AND academic_year_id = ? AND term_id = ?
         AND status IN ('SUBMITTED_TO_UNIT_LEADER', 'SUBMITTED_TO_HOMEROOM')`,
      [submission.id, assignmentId, sectionId, context.schoolId,
        context.period.academicYearId, context.period.termId]
    )
    if (!updated.affectedRows) {
      await connection.rollback()
      return res.status(409).json({ message: 'These subject marks are no longer submitted to the Unit Leader.' })
    }
    await connection.commit()
    return res.json({ message: 'Subject marks returned to the teacher.', status: 'RETURNED_TO_TEACHER' })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function submitUnitLeaderSectionResults(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid grade section ID.' })
  let connection
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context || context.role !== 'Unit Leader') {
      return res.status(403).json({ message: 'Only a Unit Leader can submit section results to the Registrar.' })
    }
    if (!context.period) return res.status(409).json({ message: 'An active academic year and term must be configured.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[sectionRow]] = await connection.execute(
      'SELECT id FROM school_sections WHERE id = ? AND school_id = ? FOR UPDATE',
      [req.params.id, context.schoolId]
    )
    if (!sectionRow) {
      await connection.rollback()
      return res.status(404).json({ message: 'The assigned section was not found.' })
    }
    if (!context.hasUnitLeaderRole
      || !await hasCurrentUnitLeaderSectionAssignment(
        context, req.user.id, req.params.id, connection, true
      )) {
      await connection.rollback()
      return res.status(403).json({ message: 'This section is not assigned to you as Unit Leader.' })
    }
    const [[existingSubmission]] = await connection.execute(
      `SELECT id, status, submitted_at AS submittedAt,
              registrar_user_id AS registrarUserId, approved_at AS approvedAt,
              published_at AS publishedAt
       FROM section_result_submissions
       WHERE section_id = ? AND school_id = ? AND academic_year_id = ? AND term_id = ?
       LIMIT 1 FOR UPDATE`,
      [req.params.id, context.schoolId, context.period.academicYearId, context.period.termId]
    )
    const bundle = await loadSectionResultBundle(
      connection, req.params.id, context.schoolId,
      context.period.academicYearId, context.period.termId
    )
    const workflowStage = getSectionResultWorkflowStage(existingSubmission, bundle.subjects)
    if (!canSubmitSectionResultsToRegistrar(existingSubmission, bundle.subjects)) {
      if (workflowStage >= 2) {
        await connection.rollback()
        const message = workflowStage === 3
          ? 'This section is already awaiting Principal approval.'
          : workflowStage === 4
            ? 'This section has already been approved and finalized.'
            : 'This section has already been submitted to the Registrar.'
        return res.status(409).json({ message })
      }
      await connection.rollback()
      return res.status(409).json({ message: 'This section is in a later approval state and cannot be forwarded again.' })
    }
    if (!bundle.readyToForward) {
      await connection.rollback()
      const missing = bundle.subjects
        .filter((subject) => !subject.complete || !subject.submittedToUnitLeader)
        .map((subject) => subject.subject)
      return res.status(409).json({
        message: missing.length
          ? `Missing submitted marks for: ${missing.join(', ')}.`
          : 'All subject marks must be complete and submitted to the Unit Leader or Homeroom Teacher first.',
      })
    }
    if (existingSubmission) {
      await connection.execute(
        `UPDATE section_result_submissions
         SET status = 'submitted_to_registrar', submitted_by = ?,
             submitted_at = CURRENT_TIMESTAMP, registrar_return_note = NULL
         WHERE id = ? AND school_id = ?`,
        [req.user.id, existingSubmission.id, context.schoolId]
      )
    } else {
      await connection.execute(
        `INSERT INTO section_result_submissions
          (section_id, school_id, academic_year_id, term_id, status, submitted_by, submitted_at)
         VALUES (?, ?, ?, ?, 'submitted_to_registrar', ?, CURRENT_TIMESTAMP)`,
        [req.params.id, context.schoolId, context.period.academicYearId,
          context.period.termId, req.user.id]
      )
    }
    await connection.execute(
      `UPDATE teacher_subject_result_submissions
       SET status = 'SUBMITTED_TO_REGISTRAR'
       WHERE section_id = ? AND school_id = ? AND academic_year_id = ? AND term_id = ?`,
      [req.params.id, context.schoolId, context.period.academicYearId, context.period.termId]
    )
    await recordActivity(connection, req, {
      action: 'evaluation.submitted',
      module: 'evaluations',
      details: {
        sectionId: Number(req.params.id),
        academicYearId: Number(context.period.academicYearId),
        termId: Number(context.period.termId),
        status: 'submitted_to_registrar',
      },
    })
    await connection.commit()
    return res.json({ message: 'Section results submitted to the Registrar.', status: 'submitted_to_registrar' })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    if (connection) connection.release()
  }
}

export async function submitTeacherAdvisorSectionResults(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid grade section ID.' })
  let connection
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context || context.role !== 'Unit Leader') {
      return res.status(403).json({ message: 'Only a Unit Leader can forward section results to the Registrar.' })
    }
    if (!context.period) return res.status(409).json({ message: 'An active academic year and term must be configured.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    await connection.execute(
      'SELECT id FROM school_sections WHERE id = ? AND school_id = ? FOR UPDATE',
      [req.params.id, context.schoolId]
    )
    const section = (await getActiveHomeroomSections(context, req.user.id, connection))
      .find((item) => Number(item.id) === Number(req.params.id))
    if (!section) {
      await connection.rollback()
      return res.status(404).json({ message: 'This section is not assigned to you as homeroom teacher.' })
    }
    const [[existingSubmission]] = await connection.execute(
      `SELECT id, status FROM section_result_submissions
       WHERE section_id = ? AND academic_year_id = ? AND term_id = ? LIMIT 1`,
      [section.id, context.period.academicYearId, context.period.termId]
    )
    if (existingSubmission && !canTransitionSectionResultStatus(existingSubmission.status, 'submitted_to_registrar')) {
      await connection.rollback()
      return res.status(409).json({ message: 'This section has already been submitted to the Registrar.' })
    }
    const bundle = await loadSectionResultBundle(
      connection, section.id, context.schoolId,
      context.period.academicYearId, context.period.termId
    )
    if (!bundle.readyToForward) {
      await connection.rollback()
      return res.status(409).json({ message: 'Every subject teacher must submit complete grades to the homeroom teacher before forwarding section results to the Registrar.' })
    }
    if (existingSubmission) {
      await connection.execute(
        `UPDATE section_result_submissions
         SET status = 'submitted_to_registrar', submitted_by = ?,
             submitted_at = CURRENT_TIMESTAMP, registrar_return_note = NULL
         WHERE id = ? AND school_id = ?`,
        [req.user.id, existingSubmission.id, context.schoolId]
      )
    } else {
      await connection.execute(
        `INSERT INTO section_result_submissions
          (section_id, school_id, academic_year_id, term_id, status, submitted_by, submitted_at)
         VALUES (?, ?, ?, ?, 'submitted_to_registrar', ?, CURRENT_TIMESTAMP)`,
        [section.id, context.schoolId, context.period.academicYearId,
          context.period.termId, req.user.id]
      )
    }
    await connection.execute(
      `UPDATE teacher_subject_result_submissions
       SET status = 'SUBMITTED_TO_REGISTRAR'
       WHERE section_id = ? AND school_id = ? AND academic_year_id = ? AND term_id = ?`,
      [section.id, context.schoolId, context.period.academicYearId, context.period.termId]
    )
    await connection.commit()
    return res.json({ message: 'Section results submitted to the Registrar.', status: 'submitted_to_registrar' })
  } catch (error) {
    if (connection) await connection.rollback()
    console.error('Unable to submit homeroom section results:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}

async function getRegistrarSchoolId(userId) {
  const [[registrar]] = await pool.execute(
    `SELECT school_id AS schoolId FROM users
     WHERE id = ? AND is_active = TRUE
       AND (role = 'Registrar' OR previous_role = 'Registrar'
         OR EXISTS (SELECT 1 FROM user_roles assignedRole
                    WHERE assignedRole.user_id = users.id
                      AND assignedRole.role = 'Registrar' AND assignedRole.is_active = TRUE))
     LIMIT 1`,
    [userId]
  )
  return registrar?.schoolId || null
}

async function getLeadershipSchoolId(userId) {
  const [[leader]] = await pool.execute(
    `SELECT school_id AS schoolId FROM users
     WHERE id = ? AND is_active = TRUE
       AND (role IN ('Principal', 'Vice Principal')
         OR EXISTS (SELECT 1 FROM user_roles assignedRole
                    WHERE assignedRole.user_id = users.id
                      AND assignedRole.role IN ('Principal', 'Vice Principal')
                      AND assignedRole.is_active = TRUE))
     LIMIT 1`,
    [userId]
  )
  return leader?.schoolId || null
}

export async function listLeadershipSectionSubmissions(req, res, next) {
  try {
    const schoolId = await getLeadershipSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your leadership account is not assigned to a school.' })
    const approvalAuthority = await getResultApprovalAuthority(pool, schoolId, req.user.id)
    const [submissions] = await pool.execute(
      `SELECT submission.id, submission.section_id AS sectionId,
              section.grade_level AS gradeLevel, section.section_name AS sectionName,
              year.name AS academicYear, term.name AS semester,
              submission.status, submission.submitted_at AS submittedAt,
              submitter.full_name AS submittedBy,
              submitter.role AS submittedByRole
       FROM section_result_submissions submission
       JOIN school_sections section ON section.id = submission.section_id
       JOIN academic_years year ON year.id = submission.academic_year_id
       JOIN academic_terms term ON term.id = submission.term_id
       JOIN users submitter ON submitter.id = submission.submitted_by
         AND ${sectionResultSubmitterScope}
       WHERE submission.school_id = ?
         AND submission.status = 'submitted_to_principal'
       ORDER BY submission.submitted_at DESC, section.grade_level, section.section_name`,
      [schoolId]
    )
    return res.json({ submissions, approvalAuthority: {
      canApprove: approvalAuthority.canApprove,
      actingPrincipal: approvalAuthority.actingPrincipal,
    } })
  } catch (error) {
    console.error('Unable to load leadership section submissions:', error.message)
    return next(error)
  }
}

export async function getLeadershipSectionSubmission(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid submission ID.' })
  try {
    const schoolId = await getLeadershipSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your leadership account is not assigned to a school.' })
    const [[submission]] = await pool.execute(
      `SELECT submission.id, submission.section_id AS sectionId,
              submission.academic_year_id AS academicYearId, submission.term_id AS termId,
              submission.status, submission.submitted_at AS submittedAt,
              submission.approved_at AS approvedAt, submission.approval_name AS principalName,
              submission.approved_by AS approvedBy,
              submission.approved_by_role AS approvedByRole,
              submission.delegated_by_user_id AS delegatedByUserId,
              submission.approval_delegation_id AS approvalDelegationId,
              submission.approval_context AS approvalContext,
              approver.full_name AS approvedByName,
              grantor.full_name AS delegatedByName,
              section.grade_level AS gradeLevel, section.section_name AS sectionName,
              year.name AS academicYear, term.name AS semester,
              submitter.full_name AS submittedBy
       FROM section_result_submissions submission
       JOIN school_sections section ON section.id = submission.section_id
       JOIN academic_years year ON year.id = submission.academic_year_id
       JOIN academic_terms term ON term.id = submission.term_id
       JOIN users submitter ON submitter.id = submission.submitted_by
         AND ${sectionResultSubmitterScope}
       LEFT JOIN users approver ON approver.id = submission.approved_by
       LEFT JOIN users grantor ON grantor.id = submission.delegated_by_user_id
       WHERE submission.id = ? AND submission.school_id = ?
         AND submission.status = 'submitted_to_principal'
       LIMIT 1`,
      [req.params.id, schoolId]
    )
    if (!submission) return res.status(404).json({ message: 'Submitted section results not found.' })
    const approvalAuthority = await getResultApprovalAuthority(pool, schoolId, req.user.id)
    const [approvalHistory] = await pool.execute(
      `SELECT history.approved_by_user_id AS approvedByUserId,
              history.approved_by_role AS approvedByRole,
              approver.full_name AS approvedByName,
              history.delegated_by_user_id AS delegatedByUserId,
              grantor.full_name AS delegatedByName,
              history.approval_delegation_id AS delegationId,
              history.approval_name AS approvalName,
              history.approval_context AS approvalContext,
              history.approved_at AS approvedAt
       FROM section_result_approval_history history
       JOIN users approver ON approver.id = history.approved_by_user_id
       LEFT JOIN users grantor ON grantor.id = history.delegated_by_user_id
       WHERE history.submission_id = ? AND history.school_id = ?
       ORDER BY history.approved_at DESC`,
      [submission.id, schoolId]
    )
    const bundle = await loadSectionResultBundle(
      pool, submission.sectionId, schoolId, submission.academicYearId, submission.termId
    )
    return res.json({
      ...bundle,
      submission,
      approvalAuthority: {
        canApprove: approvalAuthority.canApprove,
        actingPrincipal: approvalAuthority.actingPrincipal,
      },
      approvalHistory,
    })
  } catch (error) {
    console.error('Unable to load leadership section marksheet:', error.message)
    return next(error)
  }
}

export async function approveLeadershipSectionSubmission(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid submission ID.' })
  let connection
  try {
    const schoolId = await getLeadershipSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your leadership account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[school]] = await connection.execute(
      `SELECT id, name, code, address, region, zone, wereda, contact, contact_details
       FROM schools WHERE id = ? FOR UPDATE`,
      [schoolId]
    )
    if (!school) {
      await connection.rollback()
      return res.status(404).json({ message: 'Assigned school not found.' })
    }
    const [[submission]] = await connection.execute(
      `SELECT id, section_id AS sectionId, academic_year_id AS academicYearId,
              term_id AS termId, status
       FROM section_result_submissions
       WHERE id = ? AND school_id = ? FOR UPDATE`,
      [req.params.id, schoolId]
    )
    if (!submission) {
      await connection.rollback()
      return res.status(404).json({ message: 'Submitted section results not found.' })
    }
    if (submission.status === 'approved_by_principal' || submission.status === 'published') {
      await connection.rollback()
      return res.status(409).json({ message: 'These section results have already been approved.' })
    }
    if (!canTransitionSectionResultStatus(submission.status, 'approved_by_principal')) {
      await connection.rollback()
      return res.status(409).json({ message: 'Only section results submitted by the Registrar can be approved.' })
    }
    const authority = await getResultApprovalAuthority(connection, schoolId, req.user.id, true)
    if (!authority.canApprove) {
      await connection.rollback()
      return res.status(403).json({ message: 'Final result approval requires an active Principal delegation.' })
    }
    const bundle = await loadSectionResultBundle(
      connection, submission.sectionId, schoolId,
      submission.academicYearId, submission.termId
    )
    if (!bundle?.complete) {
      await connection.rollback()
      return res.status(409).json({ message: 'These section results are incomplete and cannot be approved.' })
    }
    const approvedAt = new Date()
    const approvalName = authority.actingPrincipal
      ? `${authority.user.name} (Acting Principal)`
      : authority.user.name
    const approvalContext = authority.actingPrincipal
      ? `Approved by ${authority.user.name} (Acting Principal)`
      : `Approved by ${authority.user.name} (Principal)`
    const delegation = authority.delegation
    await connection.execute(
      `UPDATE section_result_submissions
       SET status = 'approved_by_principal', approved_by = ?, approved_by_role = ?,
           delegated_by_user_id = ?, approval_delegation_id = ?,
           approved_at = UTC_TIMESTAMP(), approval_name = ?, approved_by_name = ?,
           approval_context = ?, approval_school_name = ?, approval_school_code = ?, approval_school_address = ?,
           approval_school_region = ?, approval_school_zone = ?, approval_school_wereda = ?,
           approval_school_contact = ?
       WHERE id = ? AND school_id = ?`,
      [authority.user.id, authority.user.role,
        delegation?.delegatedByUserId || null, delegation?.id || null,
        approvalName, authority.user.name, approvalContext,
        school.name, school.code, school.address, school.region,
        school.zone, school.wereda, school.contact || school.contact_details,
        submission.id, schoolId]
    )
    await connection.execute(
      `INSERT INTO section_result_approval_history
         (school_id, submission_id, approved_by_user_id, approved_by_role,
          delegated_by_user_id, approval_delegation_id, approval_name,
          approval_context, approved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [schoolId, submission.id, authority.user.id, authority.user.role,
        delegation?.delegatedByUserId || null, delegation?.id || null,
        approvalName, approvalContext]
    )
    await recordActivity(connection, req, {
      action: 'result_approval.approved',
      module: 'evaluations',
      actor: authority.user,
      details: {
        submissionId: Number(submission.id),
        schoolId: Number(schoolId),
        approvalContext,
        delegationId: delegation?.id || null,
        delegatedByUserId: delegation?.delegatedByUserId || null,
      },
    })
    await connection.commit()
    return res.json({
      message: 'Section results approved.',
      status: 'approved_by_principal',
      approvedAt: approvedAt.toISOString(),
      approvalContext,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    console.error('Unable to approve leadership section results:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function listRegistrarSectionSubmissions(req, res, next) {
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const [[submissions], [configuredYearRows], [archivedYearRows]] = await Promise.all([
      pool.execute(
        `SELECT submission.id, submission.section_id AS sectionId,
                submission.academic_year_id AS academicYearId,
                submission.term_id AS termId,
                section.grade_level AS gradeLevel, section.section_name AS sectionName,
                COALESCE(
                  (SELECT archived.academic_year
                   FROM permanent_academic_records archived
                   WHERE archived.school_id = submission.school_id
                     AND archived.source_submission_id = submission.id
                   ORDER BY archived.id
                   LIMIT 1),
                  year.name
                ) AS academicYear,
                term.name AS semester,
                submission.status, submission.submitted_at AS submittedAt,
                submission.registrar_return_note AS returnNote,
                COALESCE(submitter.full_name, 'Former staff') AS submittedBy,
                submitter.role AS submittedByRole
         FROM section_result_submissions submission
         JOIN school_sections section ON section.id = submission.section_id
           AND section.school_id = submission.school_id
         JOIN academic_years year ON year.id = submission.academic_year_id
           AND year.school_id = submission.school_id
         JOIN academic_terms term ON term.id = submission.term_id
           AND term.school_id = submission.school_id
         LEFT JOIN users submitter ON submitter.id = submission.submitted_by
           AND submitter.school_id = submission.school_id
         WHERE submission.school_id = ?
           AND submission.status IN ('submitted_to_registrar', 'submitted_to_principal',
             'approved_by_principal', 'returned_to_unit_leader', 'published')
         ORDER BY submission.submitted_at DESC, section.grade_level, section.section_name`,
        [schoolId]
      ),
      pool.execute(
        `SELECT year.name, year.start_date AS startDate
         FROM academic_years year
         WHERE year.school_id = ?
        `,
        [schoolId]
      ),
      pool.execute(
        `SELECT DISTINCT archived.academic_year AS name, NULL AS startDate
         FROM permanent_academic_records archived
         WHERE archived.school_id = ?`,
        [schoolId]
      ),
    ])
    const validSubmissions = []
    for (const submission of submissions) {
      if (String(submission.status).toLowerCase() !== 'submitted_to_registrar') {
        validSubmissions.push(submission)
        continue
      }
      const bundle = await loadSectionResultBundle(
        pool,
        submission.sectionId,
        schoolId,
        submission.academicYearId,
        submission.termId
      )
      if (isValidRegistrarQueueSubmission(submission, bundle)) {
        validSubmissions.push(submission)
      }
    }
    const academicYears = mergeAcademicYearOptions(
      configuredYearRows,
      validSubmissions.map((submission) => ({ name: submission.academicYear })),
      archivedYearRows
    )
    const period = await getActiveAcademicPeriod(pool, schoolId)
    return res.json({
      submissions: validSubmissions,
      academicYears,
      period: period
        ? {
            academicYearId: period.academicYearId,
            academicYear: period.academicYear,
            termId: period.termId,
            semester: period.semester,
          }
        : null,
    })
  } catch (error) {
    console.error('Unable to load Registrar section submissions:', error.message)
    return next(error)
  }
}

export async function submitRegistrarSectionSubmission(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid submission ID.' })
  let connection
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[submission]] = await connection.execute(
      `SELECT id, section_id AS sectionId, academic_year_id AS academicYearId,
              term_id AS termId, status
       FROM section_result_submissions
       WHERE id = ? AND school_id = ? FOR UPDATE`,
      [req.params.id, schoolId]
    )
    if (!submission) {
      await connection.rollback()
      return res.status(404).json({ message: 'Submitted section results not found.' })
    }
    if (!canTransitionSectionResultStatus(submission.status, 'submitted_to_principal')) {
      await connection.rollback()
      return res.status(409).json({ message: 'Only section results awaiting Registrar review can be submitted to the Principal.' })
    }
    const bundle = await loadSectionResultBundle(
      connection, submission.sectionId, schoolId,
      submission.academicYearId, submission.termId
    )
    if (!bundle?.complete) {
      await connection.rollback()
      return res.status(409).json({ message: 'These section results are incomplete and cannot be submitted to the Principal.' })
    }
    await connection.execute(
      `UPDATE section_result_submissions
       SET status = 'submitted_to_principal', registrar_return_note = NULL, registrar_user_id = ?
       WHERE id = ? AND school_id = ?`,
      [req.user.id, submission.id, schoolId]
    )
    await recordActivity(connection, req, {
      action: 'result_submission.sent_to_principal',
      module: 'evaluations',
      details: { submissionId: Number(submission.id), schoolId: Number(schoolId) },
    })
    await connection.commit()
    return res.json({
      message: 'Section results submitted to the Principal.',
      status: 'submitted_to_principal',
    })
  } catch (error) {
    if (connection) await connection.rollback()
    console.error('Unable to submit Registrar section results to Principal:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function returnRegistrarSectionSubmission(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid submission ID.' })
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : ''
  if (!reason || reason.length > 500) {
    return res.status(400).json({ message: 'Provide a correction note of up to 500 characters.' })
  }
  let connection
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[submission]] = await connection.execute(
      `SELECT id, section_id AS sectionId, academic_year_id AS academicYearId,
              term_id AS termId, status
       FROM section_result_submissions
       WHERE id = ? AND school_id = ? FOR UPDATE`,
      [req.params.id, schoolId]
    )
    if (!submission) {
      await connection.rollback()
      return res.status(404).json({ message: 'Submitted section results not found.' })
    }
    if (!canTransitionSectionResultStatus(submission.status, 'returned_to_unit_leader')) {
      await connection.rollback()
      return res.status(409).json({ message: 'Only section results awaiting Registrar review can be returned for correction.' })
    }
    await connection.execute(
      `UPDATE section_result_submissions
       SET status = 'returned_to_unit_leader', registrar_return_note = ?, registrar_user_id = NULL
       WHERE id = ? AND school_id = ?`,
      [reason, submission.id, schoolId]
    )
    await connection.execute(
      `UPDATE teacher_subject_result_submissions
       SET status = 'RETURNED_TO_TEACHER'
       WHERE section_id = ? AND school_id = ? AND academic_year_id = ? AND term_id = ?`,
      [submission.sectionId, schoolId, submission.academicYearId, submission.termId]
    )
    await recordActivity(connection, req, {
      action: 'result_submission.returned_for_correction',
      module: 'evaluations',
      details: { submissionId: Number(submission.id), schoolId: Number(schoolId), reason },
    })
    await connection.commit()
    return res.json({
      message: 'Section results returned to the Unit Leader for correction.',
      status: 'returned_to_unit_leader',
    })
  } catch (error) {
    if (connection) await connection.rollback()
    console.error('Unable to return Registrar section results for correction:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function getRegistrarSectionSubmission(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid submission ID.' })
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const [[submission]] = await pool.execute(
      `SELECT submission.id, submission.section_id AS sectionId,
              submission.academic_year_id AS academicYearId,
              submission.term_id AS termId, submission.status,
              submission.registrar_return_note AS returnNote,
              section.grade_level AS gradeLevel, section.section_name AS sectionName,
              COALESCE(
                (SELECT archived.academic_year
                 FROM permanent_academic_records archived
                 WHERE archived.school_id = submission.school_id
                   AND archived.source_submission_id = submission.id
                 ORDER BY archived.id
                 LIMIT 1),
                year.name
              ) AS academicYear,
              term.name AS semester,
              submission.submitted_at AS submittedAt,
              submission.approved_by AS approvedBy,
              submission.approved_by_role AS approvedByRole,
              submission.delegated_by_user_id AS delegatedByUserId,
              submission.approval_delegation_id AS approvalDelegationId,
              submission.approval_context AS approvalContext,
              submission.approval_name AS principalName,
              submission.approved_at AS approvedAt,
              EXISTS (
                SELECT 1 FROM section_result_approval_history approvalHistory
                WHERE approvalHistory.submission_id = submission.id
                  AND approvalHistory.school_id = submission.school_id
              ) AS hasApprovalHistory,
              approver.full_name AS approvedByName,
              grantor.full_name AS delegatedByName,
              submitter.full_name AS submittedBy
       FROM section_result_submissions submission
       JOIN school_sections section ON section.id = submission.section_id
         AND section.school_id = submission.school_id
       JOIN academic_years year ON year.id = submission.academic_year_id
         AND year.school_id = submission.school_id
       JOIN academic_terms term ON term.id = submission.term_id
         AND term.school_id = submission.school_id
       LEFT JOIN users submitter ON submitter.id = submission.submitted_by
         AND submitter.school_id = submission.school_id
       LEFT JOIN users approver ON approver.id = submission.approved_by
       LEFT JOIN users grantor ON grantor.id = submission.delegated_by_user_id
       WHERE submission.id = ? AND submission.school_id = ? LIMIT 1`,
      [req.params.id, schoolId]
    )
    if (!submission) return res.status(404).json({ message: 'Submitted section results not found.' })
    if (submission.status === 'published') {
      const [archivedRows] = await pool.execute(
        `SELECT archived.student_id AS studentId, archived.student_name AS name,
                archived.student_number AS studentNumber, archived.grade_level AS gradeLevel,
                archived.section_name AS sectionName, archived.academic_year AS academicYear,
                archived.semester, archived.assessment_40 AS assessment40,
                archived.final_60 AS final60, archived.total_100 AS total100,
                archived.grade_point AS gradePoint, archived.sgpa, archived.cgpa,
                archived.school_name AS schoolName,
                archived.principal_name AS principalName,
                archived.homeroom_teacher_name AS homeroomTeacherName,
                archived.approved_at AS approvedAt, archived.archived_at AS archivedAt,
                archived.approved_by AS approvedBy,
                archived.approved_by_role AS approvedByRole,
                archived.delegated_by_user_id AS delegatedByUserId,
                archived.approval_delegation_id AS approvalDelegationId,
                archived.approval_context AS approvalContext,
                approver.full_name AS approvedByName,
                grantor.full_name AS delegatedByName,
                archiveUser.full_name AS archivedByName,
                archived.assignment_id AS assignmentId, archived.subject,
                archived.source_submission_id AS sourceSubmissionId
         FROM permanent_academic_records archived
         LEFT JOIN users archiveUser ON archiveUser.id = archived.archived_by
         LEFT JOIN users approver ON approver.id = archived.approved_by
         LEFT JOIN users grantor ON grantor.id = archived.delegated_by_user_id
         WHERE archived.school_id = ?
           AND archived.source_submission_id = ?
         ORDER BY archived.student_name COLLATE utf8mb4_unicode_ci, archived.subject`,
        [schoolId, submission.id]
      )
      if (!archivedRows.length) {
        return res.status(409).json({ message: 'This section is marked archived, but its permanent grade records are missing.' })
      }
      const subjectsById = new Map()
      const studentsById = new Map()
      for (const row of archivedRows) {
        const assignmentId = Number(row.assignmentId)
        subjectsById.set(assignmentId, { assignmentId, subject: row.subject })
        if (!studentsById.has(Number(row.studentId))) {
          studentsById.set(Number(row.studentId), {
            id: Number(row.studentId),
            name: row.name,
            studentNumber: row.studentNumber,
            gradeLevel: row.gradeLevel,
            sectionName: row.sectionName,
            academicYear: row.academicYear,
            semester: row.semester,
            sgpa: Number(row.sgpa),
            cgpa: Number(row.cgpa),
            schoolName: row.schoolName,
            principalName: row.principalName,
            homeroomTeacherName: row.homeroomTeacherName,
            approvedAt: row.approvedAt,
            archivedAt: row.archivedAt,
            approvedByRole: row.approvedByRole,
            delegatedByUserId: row.delegatedByUserId,
            approvalDelegationId: row.approvalDelegationId,
            approvedBy: row.approvedBy,
            approvalContext: row.approvalContext,
            approvedByName: row.approvedByName,
            delegatedByName: row.delegatedByName,
            archivedByName: row.archivedByName,
            results: [],
          })
        }
        studentsById.get(Number(row.studentId)).results.push({
          assignmentId,
          subject: row.subject,
          assessment40: Number(row.assessment40),
          final60: Number(row.final60),
          total100: Number(row.total100),
          gradePoint: Number(row.gradePoint),
        })
      }
      const firstArchivedRow = archivedRows[0]
      const archivedStudents = [...studentsById.values()].map((student) => {
        const decision = evaluatePromotion(student.results.map((result) => result.total100))
        return {
          ...student,
          failedCount: decision.failedSubjectCount,
          averageScore: decision.average,
          promotionStatus: decision.promotionStatus,
        }
      })
      return res.json({
        section: { gradeLevel: submission.gradeLevel, sectionName: submission.sectionName },
        subjects: [...subjectsById.values()],
        students: archivedStudents,
        complete: true,
        submission: {
          ...submission,
          schoolName: firstArchivedRow.schoolName,
          principalName: firstArchivedRow.principalName,
          approvedByRole: firstArchivedRow.approvedByRole,
          delegatedByUserId: firstArchivedRow.delegatedByUserId,
          approvalDelegationId: firstArchivedRow.approvalDelegationId,
          approvedBy: firstArchivedRow.approvedBy,
          approvalContext: firstArchivedRow.approvalContext,
          approvedByName: firstArchivedRow.approvedByName,
          delegatedByName: firstArchivedRow.delegatedByName,
          homeroomTeacherName: firstArchivedRow.homeroomTeacherName,
          archivedByName: firstArchivedRow.archivedByName,
          approvedAt: firstArchivedRow.approvedAt,
          archivedAt: firstArchivedRow.archivedAt,
        },
      })
    }
    const bundle = await loadSectionResultBundle(
      pool, submission.sectionId, schoolId,
      submission.academicYearId, submission.termId
    )
    return res.json({ ...bundle, submission })
  } catch (error) {
    console.error('Unable to load Registrar section marksheet:', error.message)
    return next(error)
  }
}

function getStudentAge(dateOfBirth) {
  if (!dateOfBirth) return null
  const [year, month, day] = dateOfBirth instanceof Date
    ? [dateOfBirth.getFullYear(), dateOfBirth.getMonth() + 1, dateOfBirth.getDate()]
    : String(dateOfBirth).slice(0, 10).split('-').map(Number)
  if (![year, month, day].every(Number.isFinite) || month < 1 || month > 12 || day < 1 || day > 31) return null
  const today = new Date()
  const birthdayPassed = today.getMonth() + 1 > month
    || (today.getMonth() + 1 === month && today.getDate() >= day)
  return today.getFullYear() - year - (birthdayPassed ? 0 : 1)
}

async function loadRegistrarOfficialReportCards(executor, schoolId, submission, requestedStudentId, selectedBundle) {
  const signatories = await getActiveSchoolSignatories(executor, schoolId)
  const currentApproval = (approval) => {
    if (!approval) return null
    const approver = approval.approvedByRole === 'Vice Principal'
      ? signatories.vicePrincipal
      : signatories.principal
    return {
      ...approval,
      recordedApproverName: approval.approvedByName || approval.principalName || '',
      approvedByName: approver?.name || '',
      principalName: approver?.name || '',
      signaturePath: approver?.signatureUrl || null,
      registrarName: signatories.registrar?.name || '',
      registrarSignaturePath: signatories.registrar?.signatureUrl || null,
    }
  }
  const [terms] = await executor.execute(
    `SELECT id, name FROM academic_terms
     WHERE school_id = ? AND academic_year_id = ?
     ORDER BY start_date, id`,
    [schoolId, submission.academicYearId]
  )
  const semester1 = terms.find((term) => normalizeSemesterName(term.name) === 'semester 1')
  const semester2 = terms.find((term) => normalizeSemesterName(term.name) === 'semester 2')
  const semesterTerms = [semester1, semester2].filter(Boolean)
  const termIds = semesterTerms.map((term) => Number(term.id))
  if (!termIds.length) return { cards: [] }

  const termPlaceholders = termIds.map(() => '?').join(', ')
  const [sectionSubmissions] = await executor.execute(
    `SELECT submission.id, submission.term_id AS termId, submission.status,
            submission.approved_at AS approvedAt,
            submission.approval_name AS principalName,
            COALESCE(submission.approved_by_name, approver.full_name) AS approvedByName,
            submission.approved_by_role AS approvedByRole,
            COALESCE(school.school_stamp_url, school.stamp_path, school.stamp_url) AS stampPath,
            school.logo_path AS logoPath,
            submission.approval_school_name AS schoolName,
            submission.approval_school_code AS schoolCode,
            submission.approval_school_address AS schoolAddress,
            submission.approval_school_region AS schoolRegion,
            submission.approval_school_zone AS schoolZone,
            submission.approval_school_wereda AS schoolWereda,
            submission.approval_school_contact AS schoolContact,
            submission.approval_context AS approvalContext,
            section.id AS sectionId,
            homeroom.full_name AS homeroomTeacherName,
            homeroom.signature_url AS homeroomSignaturePath
     FROM section_result_submissions submission
     JOIN school_sections section ON section.id = submission.section_id
       AND section.school_id = submission.school_id
     JOIN schools school ON school.id = submission.school_id
     LEFT JOIN users approver ON approver.id = submission.approved_by
     LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
       AND homeroom.school_id = submission.school_id AND homeroom.is_active = TRUE
       AND (
         homeroom.role = 'Teacher'
         OR EXISTS (
           SELECT 1 FROM user_roles homeroomRole
           WHERE homeroomRole.user_id = homeroom.id
             AND homeroomRole.role = 'Teacher' AND homeroomRole.is_active = TRUE
         )
       )
     WHERE submission.school_id = ?
       AND submission.academic_year_id = ? AND submission.term_id IN (${termPlaceholders})
       AND submission.status IN ('approved_by_principal', 'published')
       AND submission.section_id = ?
       AND CONVERT(COALESCE(
         (SELECT MIN(archived.academic_year)
          FROM permanent_academic_records archived
          WHERE archived.school_id = submission.school_id
            AND archived.source_submission_id = submission.id),
         (SELECT year.name FROM academic_years year
          WHERE year.id = submission.academic_year_id
            AND year.school_id = submission.school_id LIMIT 1)
       ) USING utf8mb4) COLLATE utf8mb4_unicode_ci
         = CONVERT(? USING utf8mb4) COLLATE utf8mb4_unicode_ci
       AND ${normalizeGradeSql('section.grade_level')} = ${normalizeGradeSql('?')}
       AND section.stream <=> ?`,
    [schoolId, submission.academicYearId, ...termIds, submission.sectionId,
      submission.academicYear, submission.gradeLevel, submission.stream]
  )
  const submissionsByTerm = new Map(sectionSubmissions.map((item) => [
    Number(item.id), item,
  ]))
  const sectionSubmissionIds = sectionSubmissions.length
    ? sectionSubmissions.map((item) => Number(item.id))
    : [Number(submission.id)]
  const sectionSubmissionPlaceholders = sectionSubmissionIds.map(() => '?').join(', ')

  const rosterByStudent = new Map()
  const subjectsById = new Map()
  const scoresByStudent = new Map()
  const approvalByStudentTerm = new Map()
  const addStudent = (student) => {
    const id = Number(student.id)
    if (!rosterByStudent.has(id)) {
      rosterByStudent.set(id, {
        id,
        name: student.name,
        studentNumber: student.studentNumber || null,
      })
    }
    return id
  }
  const addScore = (studentId, termId, subjectId, subject, total) => {
    if (!subjectId) return
    subjectsById.set(Number(subjectId), { subjectId: Number(subjectId), name: subject })
    const studentScores = scoresByStudent.get(studentId) || new Map()
    const termScores = studentScores.get(termId) || new Map()
    const mark = total === null || total === undefined ? null : Number(total)
    const normalizedMark = Number.isFinite(mark) ? mark : null
    if (normalizedMark !== null || !termScores.has(Number(subjectId))) {
      termScores.set(Number(subjectId), normalizedMark)
    }
    studentScores.set(termId, termScores)
    scoresByStudent.set(studentId, studentScores)
  }

  const [archivedRoster] = await executor.execute(
    `SELECT DISTINCT student.id, student.full_name AS name,
            account.student_number AS studentNumber
     FROM approved_student_term_summaries summary
     JOIN section_result_submissions approvedSubmission
       ON approvedSubmission.id = summary.submission_id
       AND approvedSubmission.school_id = summary.school_id
       AND approvedSubmission.status IN ('approved_by_principal', 'published')
     JOIN students student ON student.id = summary.student_id
       AND student.school_id = summary.school_id
     LEFT JOIN users account ON account.id = student.user_id AND account.role = 'Student'
     WHERE summary.school_id = ? AND summary.section_id = ?
       AND summary.academic_year_id = ? AND summary.term_id IN (${termPlaceholders})
       AND summary.submission_id IN (${sectionSubmissionPlaceholders})
     ORDER BY student.full_name`,
    [schoolId, submission.sectionId, submission.academicYearId, ...termIds,
      ...sectionSubmissionIds]
  )
  for (const student of archivedRoster) addStudent(student)
  for (const student of selectedBundle?.students || []) addStudent(student)
  const rosterIds = new Set(rosterByStudent.keys())
  for (const subject of selectedBundle?.subjects || []) {
    subjectsById.set(Number(subject.subjectId), {
      subjectId: Number(subject.subjectId), name: subject.subject,
    })
  }

  for (const termSubmission of sectionSubmissions) {
    if (termSubmission.status === 'published') continue
    const termId = Number(termSubmission.termId)
    const bundle = await loadSectionResultBundle(
      executor, termSubmission.sectionId, schoolId, submission.academicYearId, termId
    )
    for (const subject of bundle?.subjects || []) {
      subjectsById.set(Number(subject.subjectId), {
        subjectId: Number(subject.subjectId), name: subject.subject,
      })
    }
    for (const student of bundle?.students || []) {
      const studentId = Number(student.id)
      if (!rosterIds.has(studentId)) continue
      const termApprovals = approvalByStudentTerm.get(studentId) || new Map()
      if (!termApprovals.has(termId) || Number(termSubmission.id) === Number(submission.id)) {
        termApprovals.set(termId, termSubmission)
      }
      approvalByStudentTerm.set(studentId, termApprovals)
      for (const result of student.results) {
        addScore(studentId, termId, result.subjectId, result.subject, result.total100)
      }
    }
  }

  const submissionIds = sectionSubmissionIds
  const submissionPlaceholders = submissionIds.map(() => '?').join(', ')
  if (submissionIds.length) {
    const [archivedRows] = await executor.execute(
      `SELECT record.student_id AS studentId, record.student_name AS name,
              record.student_number AS studentNumber, subject.id AS subjectId,
              record.subject, record.total_100 AS total,
              record.source_submission_id AS submissionId
       FROM permanent_academic_records record
       JOIN teacher_class_assignments assignment
         ON assignment.id = record.assignment_id AND assignment.school_id = record.school_id
       JOIN school_subjects subject ON subject.school_id = assignment.school_id
         AND subject.name COLLATE utf8mb4_unicode_ci = assignment.subject COLLATE utf8mb4_unicode_ci
       WHERE record.school_id = ? AND record.academic_year_id = ?
         AND record.source_submission_id IN (${submissionPlaceholders})
       ORDER BY record.student_name, record.subject`,
      [schoolId, submission.academicYearId, ...submissionIds]
    )
    for (const row of archivedRows) {
      const studentId = Number(row.studentId)
      if (!rosterIds.has(studentId)) continue
      const sourceSubmission = submissionsByTerm.get(Number(row.submissionId))
      const termId = Number(sourceSubmission?.termId)
      const termApprovals = approvalByStudentTerm.get(studentId) || new Map()
      if (!termApprovals.has(termId) || Number(sourceSubmission?.id) === Number(submission.id)) {
        termApprovals.set(termId, sourceSubmission)
      }
      approvalByStudentTerm.set(studentId, termApprovals)
      addScore(studentId, termId, row.subjectId, row.subject, row.total)
    }
  }

  const subjects = [...subjectsById.values()].sort((left, right) => left.name.localeCompare(right.name))
  const studentIds = [...rosterByStudent.keys()]
  if (!studentIds.length || !subjects.length) return { cards: [] }
  const studentPlaceholders = studentIds.map(() => '?').join(', ')
  const [studentDetails] = await executor.execute(
    `SELECT student.id, student.full_name AS name,
            student.gender AS sex, COALESCE(student.date_of_birth, student.dob) AS dateOfBirth,
            student.registration_date AS admissionDate,
            student.guardian_name AS guardianName,
            student.guardian_phone AS guardianPhone, student.address,
            student.photo_path AS photoUrl,
            account.student_number AS studentNumber
     FROM students student
     LEFT JOIN users account ON account.id = student.user_id AND account.role = 'Student'
     WHERE student.school_id = ? AND student.id IN (${studentPlaceholders})`,
    [schoolId, ...studentIds]
  )
  const detailsByStudent = new Map(studentDetails.map((student) => [
    Number(student.id), student,
  ]))
  const [summaries] = await executor.execute(
    `SELECT summary.student_id AS studentId, summary.term_id AS termId,
            summary.average_100 AS average, summary.section_rank AS sectionRank,
            summary.annual_average_100 AS annualAverage,
            summary.annual_rank AS annualRank, summary.promotion_status AS promotionStatus,
            (SELECT COUNT(*) FROM student_attendance daily
             WHERE daily.school_id = summary.school_id
               AND daily.student_id = summary.student_id
               AND daily.academic_year_id = summary.academic_year_id
               AND daily.term_id = summary.term_id
               AND daily.section_id = summary.section_id) AS dailyAttendanceCount,
            (SELECT SUM(daily.status = 'Absent') FROM student_attendance daily
             WHERE daily.school_id = summary.school_id
               AND daily.student_id = summary.student_id
               AND daily.academic_year_id = summary.academic_year_id
               AND daily.term_id = summary.term_id
               AND daily.section_id = summary.section_id) AS dailyAbsentCount
     FROM approved_student_term_summaries summary
     JOIN section_result_submissions approvedSubmission
       ON approvedSubmission.id = summary.submission_id
       AND approvedSubmission.school_id = summary.school_id
       AND approvedSubmission.status IN ('approved_by_principal', 'published')
     JOIN school_sections summarySection ON summarySection.id = summary.section_id
       AND summarySection.school_id = summary.school_id
     WHERE summary.school_id = ? AND summary.academic_year_id = ?
       AND summary.term_id IN (${termPlaceholders})
       AND summary.submission_id IN (${submissionPlaceholders})
       AND summary.student_id IN (${studentPlaceholders})
       AND ${normalizeGradeSql('summary.grade_level')} = ${normalizeGradeSql('?')}
       AND summarySection.stream <=> ?
     ORDER BY summary.student_id, summary.term_id`,
    [schoolId, submission.academicYearId, ...termIds, ...submissionIds, ...studentIds,
      submission.gradeLevel, submission.stream]
  )
  const summariesByStudent = new Map()
  for (const summary of summaries) {
    const studentSummaries = summariesByStudent.get(Number(summary.studentId)) || new Map()
    studentSummaries.set(Number(summary.termId), summary)
    summariesByStudent.set(Number(summary.studentId), studentSummaries)
  }
  const round = (value) => Math.round(value * 100) / 100
  const hasTerm = (term) => Boolean(term && sectionSubmissions.some(
    (item) => Number(item.termId) === Number(term.id)
  ))
  const gradePointAverage = (marks) => {
    const points = marks.filter(Number.isFinite).map((mark) => (
      mark >= 90 ? 4 : mark >= 80 ? 3 : mark >= 70 ? 2 : mark >= 60 ? 1 : 0
    ))
    return points.length ? round(points.reduce((sum, point) => sum + point, 0) / points.length) : null
  }
  const makeTermRow = (studentId, term) => {
    if (!hasTerm(term)) return null
    const termId = Number(term.id)
    const termScores = scoresByStudent.get(studentId)?.get(termId) || new Map()
    const marks = subjects.map((subject) => termScores.get(subject.subjectId) ?? null)
    const total = marks.some(Number.isFinite)
      ? round(marks.filter(Number.isFinite).reduce((sum, mark) => sum + mark, 0))
      : null
    const decision = evaluatePromotion(marks)
    const summary = summariesByStudent.get(studentId)?.get(termId)
    const supportsAttendanceCard = ['Grade 9', 'Grade 10', 'Grade 11'].includes(submission.gradeLevel)
    const hasAttendanceRecords = Number(summary?.dailyAttendanceCount) > 0
    return {
      subjects: subjects.map((subject, index) => ({
        subjectId: subject.subjectId,
        name: subject.name,
        total: marks[index],
      })),
      total,
      average: summary?.average !== null && summary?.average !== undefined
        ? Number(summary.average)
        : decision.average,
      failedSubjectCount: decision.failedSubjectCount,
      promotionStatus: summary?.promotionStatus || decision.promotionStatus,
      rank: summary?.sectionRank !== null && summary?.sectionRank !== undefined
        ? Number(summary.sectionRank)
        : null,
      gpa: gradePointAverage(marks),
      absentDays: supportsAttendanceCard && hasAttendanceRecords
        ? Number(summary.dailyAbsentCount) || 0
        : null,
      approval: currentApproval(approvalByStudentTerm.get(studentId)?.get(termId)),
    }
  }
  const cards = [...rosterByStudent.values()]
    .map((rosterStudent) => {
      const studentId = Number(rosterStudent.id)
      const detail = detailsByStudent.get(studentId) || rosterStudent
      const semester1Row = makeTermRow(studentId, semester1)
      const semester2Row = makeTermRow(studentId, semester2)
      const annualDecision = evaluateAnnualPromotion(subjects.map((subject) => ({
        subjectId: subject.subjectId,
        name: subject.name,
        semester1: semester1Row?.subjects.find((item) => item.subjectId === subject.subjectId)?.total ?? null,
        semester2: semester2Row?.subjects.find((item) => item.subjectId === subject.subjectId)?.total ?? null,
      })))
      const hasAnnual = Boolean(semester1Row && semester2Row && annualDecision.complete)
      const annualSummary = summariesByStudent.get(studentId)?.get(Number(semester2?.id))
      const annualMarks = annualDecision.subjects.map((subject) => subject.annualMark)
      const annualTotal = hasAnnual
        ? round(annualMarks.reduce((sum, mark) => sum + mark, 0))
        : null
      const annualAverage = hasAnnual ? annualDecision.average : null
      const annualAbsentDays = [semester1Row?.absentDays, semester2Row?.absentDays]
        .filter((value) => value !== null && value !== undefined)
      const totalAnnualAbsentDays = annualAbsentDays.length === 2
        ? annualAbsentDays.reduce((sum, value) => sum + Number(value), 0)
        : null
      const termApprovals = approvalByStudentTerm.get(studentId) || new Map()
      const approvalFor = (term) => term
        ? currentApproval(termApprovals.get(Number(term.id)))
        : null
      const sex = String(detail.sex || '').toUpperCase()
      return {
        student: {
          id: studentId,
          name: detail.name || rosterStudent.name,
          studentNumber: detail.studentNumber || rosterStudent.studentNumber,
          sex: sex === 'MALE' || sex === 'M' ? 'M' : sex === 'FEMALE' || sex === 'F' ? 'F' : '',
          age: getStudentAge(detail.dateOfBirth),
          admissionDate: detail.admissionDate || null,
          guardianName: detail.guardianName || null,
          guardianPhone: detail.guardianPhone || null,
          address: detail.address || null,
          photoUrl: detail.photoUrl || null,
        },
        schoolName: submission.schoolName,
        schoolCode: submission.schoolCode,
        schoolAddress: submission.schoolAddress,
        schoolRegion: submission.schoolRegion,
        schoolZone: submission.schoolZone,
        schoolWereda: submission.schoolWereda,
        schoolContact: submission.schoolContact,
        logoPath: submission.logoPath,
        academicYear: submission.academicYear,
        gradeLevel: submission.gradeLevel,
        sectionName: submission.sectionName,
        stream: submission.stream,
        submittedBy: submission.submittedBy,
        homeroomTeacherName: submission.homeroomTeacherName,
        semester1: semester1Row,
        semester2: semester2Row,
        annual: hasAnnual ? {
          subjects: annualDecision.subjects.map((subject) => ({
            subjectId: Number(subject.subjectId),
            name: subject.name || subjects.find((item) => item.subjectId === Number(subject.subjectId))?.name,
            average: subject.annualMark,
          })),
          total: annualTotal,
          average: annualAverage,
          absentDays: ['Grade 9', 'Grade 10', 'Grade 11'].includes(submission.gradeLevel)
            ? totalAnnualAbsentDays
            : null,
          failedSubjectCount: annualDecision.failedSubjectCount,
          promotionStatus: annualSummary?.promotionStatus || annualDecision.promotionStatus,
          rank: annualSummary?.annualRank === null || annualSummary?.annualRank === undefined
            ? null
            : Number(annualSummary.annualRank),
          remark: annualSummary?.promotionStatus || annualDecision.promotionStatus || '',
          gpa: gradePointAverage(annualMarks),
          approval: approvalFor(semester2),
        } : null,
        approvalByTerm: {
          semester1: approvalFor(semester1),
          semester2: approvalFor(semester2),
        },
      }
    })
    .sort((left, right) => String(left.student.name).localeCompare(String(right.student.name)))

  const assignRanks = (field) => {
    const ranked = cards.filter((card) => Number.isFinite(card[field]?.average))
      .sort((left, right) => right[field].average - left[field].average)
    let previousAverage = null
    let calculatedRank = 0
    for (let index = 0; index < ranked.length; index += 1) {
      const row = ranked[index][field]
      if (row.average !== previousAverage) calculatedRank = index + 1
      if (row.rank === null) row.rank = calculatedRank
      previousAverage = row.average
    }
  }
  assignRanks('semester1')
  assignRanks('semester2')
  assignRanks('annual')

  const selectedCards = requestedStudentId
    ? cards.filter((card) => String(card.student.id) === String(requestedStudentId))
    : cards
  return {
    schoolName: submission.schoolName,
    academicYear: submission.academicYear,
    gradeLevel: submission.gradeLevel,
    sectionName: submission.sectionName,
    stream: submission.stream,
    semester: submission.semester,
    submittedBy: submission.submittedBy,
    principalName: submission.principalName,
    stampPath: submission.stampPath,
    signatories,
    subjects,
    cards: selectedCards,
  }
}

export async function getRegistrarSectionReportCards(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid submission ID.' })
  const requestedStudentId = req.query.studentId
  if (requestedStudentId !== undefined && !validId(requestedStudentId)) {
    return res.status(400).json({ message: 'Provide a valid student ID.' })
  }
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const [[submission]] = await pool.execute(
      `SELECT submission.id, submission.section_id AS sectionId,
              submission.academic_year_id AS academicYearId,
              submission.term_id AS termId,
              submission.status,
              section.grade_level AS gradeLevel, section.section_name AS sectionName,
              section.stream AS stream,
              homeroom.full_name AS homeroomTeacherName,
              COALESCE(submission.approval_school_name, school.name) AS schoolName,
              COALESCE(
                (SELECT archived.academic_year
                 FROM permanent_academic_records archived
                 WHERE archived.school_id = submission.school_id
                   AND archived.source_submission_id = submission.id
                 ORDER BY archived.id
                 LIMIT 1),
                year.name
              ) AS academicYear,
              term.name AS semester,
              COALESCE(submitter.full_name, 'Former staff') AS submittedBy,
              submission.approval_name AS principalName,
              submission.approved_at AS approvedAt,
              COALESCE(submission.approved_by_name, approver.full_name) AS approvedByName,
              submission.approved_by AS approvedBy,
              submission.approved_by_role AS approvedByRole,
              submission.delegated_by_user_id AS delegatedByUserId,
              submission.approval_delegation_id AS approvalDelegationId,
              submission.approval_context AS approvalContext,
              grantor.full_name AS delegatedByName,
              COALESCE(school.school_stamp_url, school.stamp_path, school.stamp_url) AS stampPath,
              school.logo_path AS logoPath,
              submission.approval_school_code AS schoolCode,
              submission.approval_school_address AS schoolAddress,
              submission.approval_school_region AS schoolRegion,
              submission.approval_school_zone AS schoolZone,
              submission.approval_school_wereda AS schoolWereda,
              submission.approval_school_contact AS schoolContact
       FROM section_result_submissions submission
       JOIN school_sections section ON section.id = submission.section_id
         AND section.school_id = submission.school_id
       JOIN schools school ON school.id = submission.school_id
       JOIN academic_years year ON year.id = submission.academic_year_id
         AND year.school_id = submission.school_id
       JOIN academic_terms term ON term.id = submission.term_id
         AND term.school_id = submission.school_id
       LEFT JOIN users submitter ON submitter.id = submission.submitted_by
         AND submitter.school_id = submission.school_id
       LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
         AND homeroom.school_id = submission.school_id AND homeroom.is_active = TRUE
         AND (
           homeroom.role = 'Teacher'
           OR EXISTS (
             SELECT 1 FROM user_roles homeroomRole
             WHERE homeroomRole.user_id = homeroom.id
               AND homeroomRole.role = 'Teacher' AND homeroomRole.is_active = TRUE
           )
         )
       LEFT JOIN users approver ON approver.id = submission.approved_by
       LEFT JOIN users grantor ON grantor.id = submission.delegated_by_user_id
       WHERE submission.id = ? AND submission.school_id = ?
       LIMIT 1`,
      [req.params.id, schoolId]
    )
    if (!submission) return res.status(404).json({ message: 'Submitted section results not found.' })

    if (submission.status === 'published') {
      const bundle = await loadSectionResultBundle(
        pool, submission.sectionId, schoolId, submission.academicYearId, submission.termId
      )
      const report = await loadRegistrarOfficialReportCards(
        pool, schoolId, submission, requestedStudentId, bundle
      )
      return res.json({
        ...report,
        currentTerm: false,
        printScope: 'fullYear',
      })
    }

    if (submission.status === 'approved_by_principal') {
      const bundle = await loadSectionResultBundle(
        pool, submission.sectionId, schoolId, submission.academicYearId, submission.termId
      )
      if (!bundle?.complete) {
        return res.status(409).json({ message: 'These section results are incomplete and cannot be printed as report cards.' })
      }
      const report = await loadRegistrarOfficialReportCards(
        pool, schoolId, submission, requestedStudentId, bundle
      )
      return res.json({
        ...report,
        currentTerm: false,
        printScope: 'fullYear',
      })
    }

    if (!['approved_by_principal', 'published'].includes(submission.status)) {
      return res.status(409).json({ message: 'Report cards are available after the Unit Leader submits section results to the Registrar.' })
    }

    const [terms] = await pool.execute(
      `SELECT id, name FROM academic_terms
       WHERE school_id = ? AND academic_year_id = ?
       ORDER BY start_date, id`,
      [schoolId, submission.academicYearId]
    )
    const semester1 = terms.find((term) => normalizeSemesterName(term.name) === 'semester 1')
      || (!terms.some((term) => normalizeSemesterName(term.name) === 'semester 2')
        ? terms.find((term) => Number(term.id) === Number(submission.termId))
        : null)
    const semester2 = terms.find((term) => normalizeSemesterName(term.name) === 'semester 2')
    const termIds = [...new Set([semester1?.id, semester2?.id].filter(Boolean).map(Number))]
    if (!termIds.length) {
      return res.json({
        schoolName: submission.schoolName,
        academicYear: submission.academicYear,
        gradeLevel: submission.gradeLevel,
        sectionName: submission.sectionName,
        stream: submission.stream,
        cards: [],
      })
    }

    const termPlaceholders = termIds.map(() => '?').join(', ')
    const [roster] = await pool.execute(
      `SELECT DISTINCT summary.student_id AS studentId
       FROM approved_student_term_summaries summary
       JOIN section_result_submissions approvedSubmission
         ON approvedSubmission.id = summary.submission_id
         AND approvedSubmission.school_id = summary.school_id
         AND approvedSubmission.status IN ('approved_by_principal', 'published')
       WHERE summary.school_id = ? AND summary.section_id = ?
         AND summary.academic_year_id = ? AND summary.term_id IN (${termPlaceholders})`,
      [schoolId, submission.sectionId, submission.academicYearId, ...termIds]
    )
    const studentIds = [...new Set(roster.map((student) => Number(student.studentId)))]
    if (!studentIds.length) {
      return res.json({
        schoolName: submission.schoolName,
        academicYear: submission.academicYear,
        gradeLevel: submission.gradeLevel,
        sectionName: submission.sectionName,
        stream: submission.stream,
        cards: [],
      })
    }

    const studentPlaceholders = studentIds.map(() => '?').join(', ')
    const [summaries] = await pool.execute(
      `SELECT summary.student_id AS studentId, summary.term_id AS termId,
              summary.average_100 AS average, summary.section_rank AS sectionRank,
              summary.annual_rank AS annualRank,
             summarySection.stream AS stream,
              student.full_name AS name, student.gender AS sex,
              student.date_of_birth AS dateOfBirth,
              account.student_number AS studentNumber
       FROM approved_student_term_summaries summary
       JOIN section_result_submissions approvedSubmission
         ON approvedSubmission.id = summary.submission_id
         AND approvedSubmission.school_id = summary.school_id
         AND approvedSubmission.status IN ('approved_by_principal', 'published')
       JOIN school_sections summarySection ON summarySection.id = summary.section_id
         AND summarySection.school_id = summary.school_id
       JOIN students student ON student.id = summary.student_id
         AND student.school_id = summary.school_id
       JOIN users account ON account.id = student.user_id AND account.role = 'Student'
       WHERE summary.school_id = ? AND summary.academic_year_id = ?
         AND summary.term_id IN (${termPlaceholders})
         AND summary.student_id IN (${studentPlaceholders})
         AND summarySection.grade_level = ? AND summarySection.section_name = ?
         AND summarySection.stream <=> ?
       ORDER BY student.full_name, summary.term_id`,
      [schoolId, submission.academicYearId, ...termIds, ...studentIds,
        submission.gradeLevel, submission.sectionName, submission.stream]
    )
    const [grades] = await pool.execute(
      `SELECT grade.student_id AS studentId, grade.term_id AS termId,
              assignedSubject.id AS subjectId, assignment.subject, grade.total_100 AS total
       FROM student_grades grade
       JOIN approved_student_term_summaries summary
         ON summary.school_id = grade.school_id
         AND summary.student_id = grade.student_id
         AND summary.academic_year_id = grade.academic_year_id
         AND summary.term_id = grade.term_id
       JOIN school_sections summarySection ON summarySection.id = summary.section_id
         AND summarySection.school_id = summary.school_id
       JOIN teacher_class_assignments assignment
         ON assignment.id = grade.assignment_id AND assignment.school_id = grade.school_id
         AND assignment.section_id = summary.section_id
       JOIN school_subjects assignedSubject
         ON assignedSubject.school_id = assignment.school_id
         AND assignedSubject.name COLLATE utf8mb4_unicode_ci = assignment.subject COLLATE utf8mb4_unicode_ci
       WHERE grade.school_id = ? AND grade.academic_year_id = ?
         AND grade.term_id IN (${termPlaceholders})
         AND grade.student_id IN (${studentPlaceholders})
         AND summarySection.grade_level = ? AND summarySection.section_name = ?
         AND summarySection.stream <=> ?
       ORDER BY assignment.subject`,
      [schoolId, submission.academicYearId, ...termIds, ...studentIds,
        submission.gradeLevel, submission.sectionName, submission.stream]
    )

    const subjectsById = new Map()
    const scoresByStudent = new Map()
    for (const grade of grades) {
      const studentId = Number(grade.studentId)
      const termId = Number(grade.termId)
      const studentScores = scoresByStudent.get(studentId) || new Map()
      const termScores = studentScores.get(termId) || new Map()
      const score = Number(grade.total)
      const subjectId = Number(grade.subjectId)
      termScores.set(subjectId, Number.isFinite(score) ? score : null)
      studentScores.set(termId, termScores)
      scoresByStudent.set(studentId, studentScores)
      subjectsById.set(subjectId, { subjectId, name: grade.subject })
    }

    const subjects = [...subjectsById.values()].sort((left, right) => left.name.localeCompare(right.name))
    const summariesByStudent = new Map()
    for (const summary of summaries) {
      const studentId = Number(summary.studentId)
      const studentSummaries = summariesByStudent.get(studentId) || new Map()
      studentSummaries.set(Number(summary.termId), summary)
      summariesByStudent.set(studentId, studentSummaries)
    }

    const sumScores = (scores) => {
      const values = [...scores.values()].filter(Number.isFinite)
      return values.length ? Math.round(values.reduce((sum, score) => sum + score, 0) * 100) / 100 : null
    }
    const cards = [...summariesByStudent.entries()].map(([studentId, studentSummaries]) => {
      const source = summaries.find((summary) => Number(summary.studentId) === studentId)
      const semester1Summary = semester1 ? studentSummaries.get(Number(semester1.id)) : null
      const semester2Summary = semester2 ? studentSummaries.get(Number(semester2.id)) : null
      const studentScores = scoresByStudent.get(studentId) || new Map()
      const semester1Scores = semester1
        ? studentScores.get(Number(semester1.id)) || new Map()
        : new Map()
      const semester2Scores = semester2
        ? studentScores.get(Number(semester2.id)) || new Map()
        : new Map()
      const sameAnnualStream = Boolean(
        semester1Summary
        && semester2Summary
        && (!isStreamGrade(submission.gradeLevel)
          || semester1Summary.stream === semester2Summary.stream)
      )
      const annualDecision = evaluateAnnualPromotion(subjects.map((subject) => ({
        subjectId: subject.subjectId,
        name: subject.name,
        semester1: semester1Scores.get(subject.subjectId) ?? null,
        semester2: semester2Scores.get(subject.subjectId) ?? null,
      })))
      const annualSubjects = annualDecision.subjects.map((subject) => ({
        name: subject.name,
        subjectId: subject.subjectId,
        average: subject.annualMark,
      }))
      const annualSubjectTotals = annualSubjects.map((subject) => subject.average)
      const hasAnnual = sameAnnualStream && annualDecision.complete
      const semester1Decision = evaluatePromotion([...semester1Scores.values()])
      const semester2Decision = evaluatePromotion([...semester2Scores.values()])
      const annualAverage = hasAnnual ? annualDecision.average : null
      return {
        student: {
          id: studentId,
          name: source.name,
          studentNumber: source.studentNumber,
          sex: source.sex,
          age: getStudentAge(source.dateOfBirth),
        },
        schoolName: submission.schoolName,
        academicYear: submission.academicYear,
        gradeLevel: submission.gradeLevel,
        sectionName: submission.sectionName,
        stream: submission.stream,
        semester1: semester1Summary ? {
          subjects: subjects.map((subject) => ({
            name: subject.name,
            total: semester1Scores.get(subject.subjectId) ?? null,
          })),
          total: sumScores(semester1Scores),
          average: Number(semester1Summary.average),
          failedSubjectCount: semester1Decision.failedSubjectCount,
          promotionStatus: semester1Decision.promotionStatus,
          rank: semester1Summary.sectionRank === null || semester1Summary.sectionRank === undefined
            ? null
            : Number(semester1Summary.sectionRank),
        } : null,
        semester2: semester2Summary ? {
          subjects: subjects.map((subject) => ({
            name: subject.name,
            total: semester2Scores.get(subject.subjectId) ?? null,
          })),
          total: sumScores(semester2Scores),
          average: Number(semester2Summary.average),
          failedSubjectCount: semester2Decision.failedSubjectCount,
          promotionStatus: semester2Decision.promotionStatus,
          rank: semester2Summary.sectionRank === null || semester2Summary.sectionRank === undefined
            ? null
            : Number(semester2Summary.sectionRank),
        } : null,
        annual: hasAnnual ? {
          subjects: annualSubjects,
          total: annualSubjectTotals.length
            ? Math.round(annualSubjectTotals.reduce((sum, score) => sum + score, 0) * 100) / 100
            : null,
          average: annualAverage,
          failedSubjectCount: annualDecision.failedSubjectCount,
          promotionStatus: annualDecision.promotionStatus,
          rank: semester2Summary.annualRank === null || semester2Summary.annualRank === undefined
            ? null
            : Number(semester2Summary.annualRank),
          remark: annualDecision.promotionStatus || '',
          stream: semester2Summary.stream,
        } : null,
        homeroomTeacherName: submission.homeroomTeacherName,
        principalName: submission.principalName,
        approvedBy: submission.approvedBy,
        approvedByName: submission.approvedByName,
        approvedByRole: submission.approvedByRole,
        delegatedByUserId: submission.delegatedByUserId,
        delegatedByName: submission.delegatedByName,
        approvalDelegationId: submission.approvalDelegationId,
        approvalContext: submission.approvalContext,
        stampPath: submission.stampPath,
      }
    })
    const annualRanking = cards
      .filter((card) => card.annual)
      .sort((left, right) => right.annual.average - left.annual.average)
    let previousAverage = null
    let previousRank = 0
    for (let index = 0; index < annualRanking.length; index += 1) {
      const card = annualRanking[index]
      if (card.annual.average !== previousAverage) previousRank = index + 1
      if (card.annual.rank === null) card.annual.rank = previousRank
      previousAverage = card.annual.average
    }
    const selectedCards = requestedStudentId
      ? cards.filter((card) => String(card.student.id) === String(requestedStudentId))
      : cards
    const selectedCard = selectedCards.length === 1 ? selectedCards[0] : null
    return res.json({
      schoolName: submission.schoolName,
      academicYear: submission.academicYear,
      gradeLevel: submission.gradeLevel,
      sectionName: submission.sectionName,
      stream: submission.stream,
      ...(selectedCard ? {
        student: selectedCard.student,
        semester1: selectedCard.semester1,
        semester2: selectedCard.semester2,
        annual: selectedCard.annual,
      } : {}),
      cards: selectedCards,
    })
  } catch (error) {
    console.error('Unable to build Registrar report cards:', error.message)
    return next(error)
  }
}

async function loadApprovedStudentTermResults(executor, summary, studentId, schoolId) {
  const [results] = await executor.execute(
    `SELECT assignment.id AS assignmentId, assignedSubject.id AS subjectId,
            assignment.subject,
            grade.assessment_40 AS assessment40, grade.final_60 AS final60,
            grade.total_100 AS total100
     FROM teacher_class_assignments assignment
     JOIN school_sections section ON section.id = assignment.section_id
       AND section.school_id = assignment.school_id
     JOIN school_subjects assignedSubject ON assignedSubject.school_id = assignment.school_id
       AND assignedSubject.name COLLATE utf8mb4_unicode_ci = assignment.subject COLLATE utf8mb4_unicode_ci
     JOIN student_grades grade ON grade.assignment_id = assignment.id
       AND grade.school_id = assignment.school_id
       AND grade.academic_year_id = ? AND grade.term_id = ?
       AND grade.student_id = ?
     WHERE assignment.school_id = ? AND assignment.section_id = ?
     ORDER BY assignment.subject, assignment.id`,
    [summary.academicYearId, summary.termId, studentId, schoolId, summary.sectionId]
  )
  return {
    subjects: results.map(({ assignmentId, subjectId, subject }) => ({
      assignmentId, subjectId: Number(subjectId), subject,
    })),
    results: results.map((result) => ({
      ...result,
      assessment40: Number(result.assessment40),
      final60: Number(result.final60),
      total100: Number(result.total100),
    })),
  }
}

async function loadApprovedStudentReportCard(executor, student, schoolId, academicYearId = null) {
  const yearCondition = academicYearId ? 'AND summary.academic_year_id = ?' : ''
  const queryValues = academicYearId ? [schoolId, student.id, academicYearId] : [schoolId, student.id]
  const [summaries] = await executor.execute(
    `SELECT summary.section_id AS sectionId, summary.submission_id AS submissionId,
            summary.academic_year_id AS academicYearId, summary.term_id AS termId,
            summary.grade_level AS gradeLevel, summary.section_name AS sectionName,
            summary.average_100 AS average, summary.section_rank AS sectionRank,
            summary.annual_rank AS annualRank,
            section.stream AS stream,
            homeroom.full_name AS homeroomTeacherName,
            submission.status, submission.approved_at AS approvedAt,
            submission.approval_name AS principalName,
            COALESCE(submission.approved_by_name, approver.full_name) AS approvedByName,
            submission.approved_by AS approvedBy,
            submission.approved_by_role AS approvedByRole,
            submission.delegated_by_user_id AS delegatedByUserId,
            submission.approval_delegation_id AS approvalDelegationId,
            submission.approval_context AS approvalContext,
            grantor.full_name AS delegatedByName,
            COALESCE(school.school_stamp_url, school.stamp_path, school.stamp_url) AS stampPath,
            homeroom.signature_url AS homeroomSignaturePath,
            school.logo_path AS logoPath,
            submission.approval_school_code AS schoolCode,
            submission.approval_school_address AS schoolAddress,
            submission.approval_school_region AS schoolRegion,
            submission.approval_school_zone AS schoolZone,
            submission.approval_school_wereda AS schoolWereda,
            submission.approval_school_contact AS schoolContact,
            COALESCE(submission.approval_school_name, school.name) AS schoolName,
            year.name AS academicYear,
            term.name AS semester,
            (SELECT COUNT(*) FROM student_attendance daily
             WHERE daily.school_id = summary.school_id
               AND daily.student_id = summary.student_id
               AND daily.academic_year_id = summary.academic_year_id
               AND daily.term_id = summary.term_id
               AND daily.section_id = summary.section_id) AS dailyAttendanceCount,
            (SELECT SUM(daily.status = 'Absent') FROM student_attendance daily
             WHERE daily.school_id = summary.school_id
               AND daily.student_id = summary.student_id
               AND daily.academic_year_id = summary.academic_year_id
               AND daily.term_id = summary.term_id
               AND daily.section_id = summary.section_id) AS dailyAbsentCount
     FROM approved_student_term_summaries summary
     JOIN section_result_submissions submission ON submission.id = summary.submission_id
       AND submission.status IN ('approved_by_principal', 'published')
     JOIN schools school ON school.id = submission.school_id
     JOIN academic_years year ON year.id = summary.academic_year_id
     JOIN academic_terms term ON term.id = summary.term_id
     LEFT JOIN school_sections section ON section.id = summary.section_id
       AND section.school_id = summary.school_id
     LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
       AND homeroom.school_id = summary.school_id AND homeroom.is_active = TRUE
       AND (
         homeroom.role = 'Teacher'
         OR EXISTS (
           SELECT 1 FROM user_roles homeroomRole
           WHERE homeroomRole.user_id = homeroom.id
             AND homeroomRole.role = 'Teacher' AND homeroomRole.is_active = TRUE
         )
       )
     LEFT JOIN users approver ON approver.id = submission.approved_by
     LEFT JOIN users grantor ON grantor.id = submission.delegated_by_user_id
     WHERE summary.school_id = ? AND summary.student_id = ? ${yearCondition}
     ORDER BY year.start_date DESC, term.start_date DESC, term.id DESC`,
    queryValues
  )
  if (!summaries.length) return null
  const latestYearId = Number(summaries[0].academicYearId)
  const latestYearSummaries = summaries.filter((item) => Number(item.academicYearId) === latestYearId)
  const semesters = []
  for (const summary of latestYearSummaries) {
    const { subjects, results } = await loadApprovedStudentTermResults(executor, summary, student.id, schoolId)
    if (!results.length) continue
    const decision = evaluatePromotion(results.map((result) => result.total100))
    const resultMarks = results.map((result) => Number(result.total100))
    const hasAttendanceRecords = Number(summary.dailyAttendanceCount) > 0
    const supportsAttendanceCard = ['Grade 9', 'Grade 10', 'Grade 11'].includes(summary.gradeLevel)
    semesters.push({
      semester: formatSemesterName(summary.semester),
      gradeLevel: summary.gradeLevel,
      sectionName: summary.sectionName,
      stream: summary.stream,
      homeroomTeacherName: summary.homeroomTeacherName,
      total: resultMarks.every(Number.isFinite)
        ? Math.round(resultMarks.reduce((sum, mark) => sum + mark, 0) * 100) / 100
        : null,
      average: summary.average === null || summary.average === undefined
        ? null
        : Number(summary.average),
      failedSubjectCount: decision.failedSubjectCount,
      absentDays: supportsAttendanceCard && hasAttendanceRecords
        ? Number(summary.dailyAbsentCount) || 0
        : null,
      attendanceSource: supportsAttendanceCard && hasAttendanceRecords ? 'daily' : 'unrecorded',
      promotionStatus: decision.promotionStatus,
      sectionRank: summary.sectionRank === null || summary.sectionRank === undefined
        ? null
        : Number(summary.sectionRank),
      annualRank: summary.annualRank === null || summary.annualRank === undefined
        ? null
        : Number(summary.annualRank),
      subjects,
      results,
      approval: {
        status: summary.status,
        approvedAt: summary.approvedAt,
        principalName: summary.principalName,
        approvedBy: summary.approvedBy,
        approvedByName: summary.approvedByName,
        approvedByRole: summary.approvedByRole,
        delegatedByUserId: summary.delegatedByUserId,
        delegatedByName: summary.delegatedByName,
        approvalDelegationId: summary.approvalDelegationId,
        approvalContext: summary.approvalContext,
        stampPath: summary.stampPath,
        homeroomSignaturePath: summary.homeroomSignaturePath,
        logoPath: summary.logoPath,
        schoolCode: summary.schoolCode,
        schoolAddress: summary.schoolAddress,
        schoolRegion: summary.schoolRegion,
        schoolZone: summary.schoolZone,
        schoolWereda: summary.schoolWereda,
        schoolContact: summary.schoolContact,
        schoolName: summary.schoolName,
        academicYear: summary.academicYear,
        semester: formatSemesterName(summary.semester),
      },
    })
  }
  const semester1 = semesters.find((item) => normalizeSemesterName(item.semester) === 'semester 1')
  const semester2 = semesters.find((item) => normalizeSemesterName(item.semester) === 'semester 2')
  let annualReport = null
  const sameAnnualStream = Boolean(
    (semester1 || semester2)
    && (!semester1 || !semester2 || !isStreamGrade(semester1.gradeLevel)
      || semester1.stream === semester2.stream)
  )
  if (semester1 || semester2) {
    const annualSubjects = new Map()
    for (const result of semester1?.results || []) {
      annualSubjects.set(Number(result.subjectId), {
        subjectId: Number(result.subjectId),
        name: result.subject,
        semester1Total: result.total100 === null || result.total100 === undefined
          ? null
          : Number(result.total100),
        semester2Total: null,
      })
    }
    for (const result of semester2?.results || []) {
      const subjectId = Number(result.subjectId)
      const subject = annualSubjects.get(subjectId) || {
        subjectId,
        name: result.subject,
        semester1Total: null,
        semester2Total: null,
      }
      subject.semester2Total = result.total100 === null || result.total100 === undefined
        ? null
        : Number(result.total100)
      annualSubjects.set(subjectId, subject)
    }
    const annualDecision = evaluateAnnualPromotion([...annualSubjects.values()].map((subject) => ({
      subjectId: subject.subjectId,
      name: subject.name,
      semester1: subject.semester1Total,
      semester2: subject.semester2Total,
    })))
    for (const subject of annualDecision.subjects) {
      const record = annualSubjects.get(Number(subject.subjectId))
      record.yearlyAverage = sameAnnualStream ? subject.annualMark : null
    }
    const canFinalizeAnnual = sameAnnualStream && annualDecision.complete
    const metadataSemester = semester2 || semester1
    const annualAbsentDays = [semester1?.absentDays, semester2?.absentDays]
      .filter((value) => value !== null && value !== undefined)
    annualReport = {
      gradeLevel: metadataSemester.gradeLevel,
      sectionName: metadataSemester.sectionName,
      stream: metadataSemester.stream,
      homeroomTeacherName: metadataSemester.homeroomTeacherName,
      total: canFinalizeAnnual
        ? Math.round(annualDecision.subjects.reduce((sum, subject) => sum + subject.annualMark, 0) * 100) / 100
        : null,
      annualAverage: canFinalizeAnnual ? annualDecision.average : null,
      absentDays: ['Grade 9', 'Grade 10', 'Grade 11'].includes(metadataSemester.gradeLevel)
        && annualAbsentDays.length === 2
        ? annualAbsentDays.reduce((sum, value) => sum + Number(value), 0)
        : null,
      failedSubjectCount: canFinalizeAnnual ? annualDecision.failedSubjectCount : null,
      sectionRank: canFinalizeAnnual && metadataSemester.annualRank !== null
        && metadataSemester.annualRank !== undefined
        ? Number(metadataSemester.annualRank)
        : null,
      promotionStatus: canFinalizeAnnual ? annualDecision.promotionStatus : null,
      subjects: [...annualSubjects.values()],
      approval: metadataSemester.approval,
    }
  }
  return {
    student,
    academicYear: latestYearSummaries[0].academicYear,
    semesters,
    annualReport,
  }
}

export async function getStudentApprovedReportCard(req, res, next) {
  try {
    const [[student]] = await pool.execute(
      `SELECT student.id, student.school_id AS schoolId, student.full_name AS name,
              account.student_number AS studentNumber,
              COALESCE(student.grade, student.grade_level) AS gradeLevel, student.section,
              student.academic_status AS academicStatus,
              student.gender AS sex,
              COALESCE(student.date_of_birth, student.dob) AS dateOfBirth,
              student.registration_date AS admissionDate,
              student.guardian_name AS guardianName,
              student.guardian_phone AS guardianPhone,
              student.address, student.photo_path AS photoUrl
       FROM students student
       JOIN users account ON account.id = student.user_id
         AND account.role = 'Student' AND account.is_active = TRUE
       WHERE student.user_id = ? LIMIT 1`,
      [req.user.id]
    )
    if (!student) return res.status(404).json({ message: 'Your student record was not found.' })
    const report = await loadApprovedStudentReportCard(pool, student, student.schoolId)
    if (!report) return res.status(404).json({ message: 'No published semester results are available yet.' })
    const signatories = await getActiveSchoolSignatories(pool, student.schoolId)
    return res.json({
      ...report,
      signatories,
      student: { ...report.student, age: getStudentAge(report.student.dateOfBirth) },
    })
  } catch (error) {
    console.error('Unable to load approved student report card:', error.message)
    return next(error)
  }
}

async function loadPermanentRecords(schoolId, studentId, throughAcademicYear = null) {
  const throughAcademicYearId = Number.isSafeInteger(throughAcademicYear)
    ? throughAcademicYear
    : validId(throughAcademicYear) ? Number(throughAcademicYear) : null
  const throughAcademicYearName = throughAcademicYearId === null
    && typeof throughAcademicYear === 'string' ? throughAcademicYear : null
  const throughAcademicYearStart = getAcademicYearStart(throughAcademicYearName)
  const yearCondition = throughAcademicYearId
    ? `AND EXISTS (
         SELECT 1 FROM academic_years archived_year
         JOIN academic_years target_year
           ON target_year.id = ? AND target_year.school_id = ?
         WHERE archived_year.id = record.academic_year_id
           AND archived_year.school_id = record.school_id
           AND archived_year.start_date <= target_year.start_date
       )`
    : ''
  const queryValues = throughAcademicYearId
    ? [schoolId, studentId, throughAcademicYearId, schoolId]
    : [schoolId, studentId]
  const [loadedRecords] = await pool.execute(
    `SELECT record.id, record.student_name AS studentName, record.student_number AS studentNumber,
            record.academic_year_id AS academicYearId, record.term_id AS termId,
            record.grade_level AS gradeLevel, record.section_name AS sectionName,
            (SELECT section.stream
             FROM school_sections section
             WHERE section.school_id = record.school_id
               AND section.grade_level COLLATE utf8mb4_unicode_ci = record.grade_level COLLATE utf8mb4_unicode_ci
               AND section.section_name COLLATE utf8mb4_unicode_ci = record.section_name COLLATE utf8mb4_unicode_ci
               AND (
                 (section.academic_year_id = record.academic_year_id
                   AND (section.academic_term_id = record.term_id OR section.academic_term_id IS NULL))
                 OR (section.academic_year_id IS NULL AND section.academic_term_id IS NULL)
               )
             ORDER BY (section.academic_year_id = record.academic_year_id
               AND section.academic_term_id = record.term_id) DESC, section.id DESC
             LIMIT 1) AS stream,
            record.subject, record.academic_year AS academicYear, record.semester,
            record.assessment_40 AS assessment40, record.final_60 AS final60, record.total_100 AS total100,
            record.grade_point AS gradePoint, record.sgpa, record.cgpa, record.school_name AS schoolName,
            record.school_code AS schoolCode, record.school_address AS schoolAddress,
            record.school_region AS schoolRegion, record.school_zone AS schoolZone,
            record.school_wereda AS schoolWereda, record.school_contact AS schoolContact,
            homeroom.signature_url AS homeroomSignaturePath,
            record.principal_name AS principalName,
            record.homeroom_teacher_name AS homeroomTeacherName,
            record.approved_at AS approvedAt, record.archived_at AS archivedAt,
            record.approved_by AS approvedBy,
            record.approved_by_role AS approvedByRole,
            record.delegated_by_user_id AS delegatedByUserId,
            record.approval_delegation_id AS approvalDelegationId,
            record.approval_context AS approvalContext,
            COALESCE(record.approved_by_name, approver.full_name, record.principal_name) AS approvedByName,
            grantor.full_name AS delegatedByName,
            summary.section_rank AS sectionRank, summary.annual_rank AS annualRank,
            summary.promotion_status AS promotionStatus,
            summary.annual_average_100 AS annualAverage
     FROM permanent_academic_records record
     LEFT JOIN approved_student_term_summaries summary
       ON summary.school_id = record.school_id AND summary.student_id = record.student_id
       AND summary.academic_year_id = record.academic_year_id AND summary.term_id = record.term_id
     LEFT JOIN users approver ON approver.id = record.approved_by
     LEFT JOIN section_result_submissions sourceSubmission
       ON sourceSubmission.id = record.source_submission_id
       AND sourceSubmission.school_id = record.school_id
     LEFT JOIN school_sections sourceSection ON sourceSection.id = sourceSubmission.section_id
       AND sourceSection.school_id = record.school_id
     LEFT JOIN users homeroom ON homeroom.id = sourceSection.homeroom_teacher_id
       AND homeroom.school_id = record.school_id AND homeroom.is_active = TRUE
       AND (
         homeroom.role = 'Teacher'
         OR EXISTS (
           SELECT 1 FROM user_roles homeroomRole
           WHERE homeroomRole.user_id = homeroom.id
             AND homeroomRole.role = 'Teacher' AND homeroomRole.is_active = TRUE
         )
       )
     LEFT JOIN users grantor ON grantor.id = record.delegated_by_user_id
     WHERE record.school_id = ? AND record.student_id = ? ${yearCondition}
     ORDER BY record.academic_year DESC, record.term_id DESC, record.subject`,
    queryValues
  )
  const nullableTranscriptNumber = (value) => {
    if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return null
    const number = Number(value)
    return Number.isFinite(number) ? number : null
  }
  const records = throughAcademicYearName
    ? loadedRecords.filter((record) => {
      const startYear = getAcademicYearStart(record.academicYear)
      return throughAcademicYearStart === null
        ? record.academicYear === throughAcademicYearName
        : startYear !== null && startYear <= throughAcademicYearStart
    })
    : loadedRecords
  const periods = new Map()
  for (const record of records) {
    const key = JSON.stringify([
      record.gradeLevel,
      record.academicYear,
      record.semester,
      record.stream || '',
    ])
    if (!periods.has(key)) periods.set(key, {
      academicYear: record.academicYear,
      academicYearId: Number(record.academicYearId),
      termId: Number(record.termId),
      semester: record.semester,
      studentName: record.studentName,
      studentNumber: record.studentNumber,
      gradeLevel: record.gradeLevel,
      sectionName: record.sectionName,
      stream: record.stream,
      sgpa: nullableTranscriptNumber(record.sgpa),
      cgpa: nullableTranscriptNumber(record.cgpa),
      sectionRank: nullableTranscriptNumber(record.sectionRank),
      annualRank: nullableTranscriptNumber(record.annualRank),
      promotionStatus: record.promotionStatus,
      annualAverage: nullableTranscriptNumber(record.annualAverage),
      schoolName: record.schoolName,
      schoolCode: record.schoolCode,
      schoolAddress: record.schoolAddress,
      schoolRegion: record.schoolRegion,
      schoolZone: record.schoolZone,
      schoolWereda: record.schoolWereda,
      schoolContact: record.schoolContact,
      homeroomSignaturePath: record.homeroomSignaturePath,
      principalName: record.principalName,
      homeroomTeacherName: record.homeroomTeacherName,
      approvedBy: record.approvedBy,
      approvedByName: record.approvedByName || record.principalName,
      approvedByRole: record.approvedByRole,
      approvedAt: record.approvedAt,
      approvalStatus: 'published',
      delegatedByUserId: record.delegatedByUserId,
      delegatedByName: record.delegatedByName,
      approvalDelegationId: record.approvalDelegationId,
      approvalContext: record.approvalContext,
      archivedAt: record.archivedAt,
      subjects: [],
    })
    periods.get(key).subjects.push({
      name: record.subject,
      assessment40: nullableTranscriptNumber(record.assessment40),
      final60: nullableTranscriptNumber(record.final60),
      total100: nullableTranscriptNumber(record.total100),
      gradePoint: nullableTranscriptNumber(record.gradePoint),
    })
  }
  return [...periods.values()]
}

async function loadPriorSchoolTranscriptRecords(executor, schoolId, studentId, throughAcademicYear = null) {
  const [rows] = await executor.execute(
    `SELECT period.id, period.source_school_name AS sourceSchoolName,
            period.source_school_identifier AS sourceSchoolIdentifier,
            period.source_school_location AS sourceSchoolLocation,
            period.grade_level AS gradeLevel, period.section_name AS sectionName,
            period.academic_year AS academicYear, period.semester,
            period.rank_value AS sectionRank, period.conduct,
            period.attachment_file_name AS attachmentFileName,
            subject.subject AS subjectName, subject.total_100 AS total100
     FROM prior_school_transcript_periods period
     LEFT JOIN prior_school_transcript_subjects subject ON subject.period_id = period.id
     WHERE period.school_id = ? AND period.student_id = ?
     ORDER BY period.academic_year DESC, period.grade_level, period.semester, subject.subject`,
    [schoolId, studentId]
  )
  const throughYearStart = getAcademicYearStart(throughAcademicYear)
  const throughYearName = typeof throughAcademicYear === 'string' ? throughAcademicYear : null
  const records = new Map()
  for (const row of rows) {
    const recordYearStart = getAcademicYearStart(row.academicYear)
    if (throughYearName) {
      if (throughYearStart === null
        ? row.academicYear !== throughYearName
        : recordYearStart === null || recordYearStart > throughYearStart) continue
    }
    const id = Number(row.id)
    if (!records.has(id)) {
      const extension = path.extname(row.attachmentFileName || '').toLowerCase()
      records.set(id, {
        id,
        gradeLevel: row.gradeLevel,
        sectionName: row.sectionName || '',
        academicYear: row.academicYear,
        semester: row.semester,
        sourceSchoolName: row.sourceSchoolName,
        sourceSchoolIdentifier: row.sourceSchoolIdentifier,
        sourceSchoolLocation: row.sourceSchoolLocation,
        isPriorSchoolRecord: true,
        sectionRank: row.sectionRank === null ? null : Number(row.sectionRank),
        annualRank: null,
        conduct: row.conduct || '',
        attachmentAvailable: Boolean(row.attachmentFileName),
        attachmentUrl: row.attachmentFileName
          ? `/api/registrar/prior-school-records/${id}/attachment`
          : null,
        attachmentExtension: extension,
        subjects: [],
      })
    }
    if (row.subjectName) {
      records.get(id).subjects.push({
        name: row.subjectName,
        total100: row.total100 === null ? null : Number(row.total100),
      })
    }
  }
  return [...records.values()]
}

async function loadResultTransferSourcePeriods(executor, schoolId, studentId, selectors = null) {
  const selectorSql = selectors?.length
    ? `AND (${selectors.map(() => `(
        record.academic_year_id = ? AND record.term_id = ? AND record.grade_level = ?
      )`).join(' OR ')})`
    : ''
  const selectorValues = selectors?.flatMap((period) => [
    period.academicYearId,
    period.termId,
    period.gradeLevel,
  ]) || []
  const [rows] = await executor.execute(
    `SELECT record.academic_year_id AS academicYearId,
            record.term_id AS termId, record.grade_level AS gradeLevel,
            record.section_name AS sectionName, record.academic_year AS academicYear,
            record.semester, record.subject, record.total_100 AS total100
     FROM permanent_academic_records record
     WHERE record.school_id = ? AND record.student_id = ? ${selectorSql}
     ORDER BY record.archived_at DESC, record.id DESC`,
    [schoolId, studentId, ...selectorValues]
  )
  const periods = new Map()
  for (const row of rows) {
    const key = `${row.academicYearId}:${row.termId}:${row.gradeLevel}`
    if (!periods.has(key)) {
      periods.set(key, {
        academicYearId: Number(row.academicYearId),
        termId: Number(row.termId),
        gradeLevel: row.gradeLevel,
        sectionName: row.sectionName || '',
        academicYear: row.academicYear,
        semester: row.semester,
        subjects: [],
        subjectNames: new Set(),
      })
    }
    const period = periods.get(key)
    const subjectName = String(row.subject || '').trim()
    const normalizedSubject = subjectName.toLowerCase()
    if (!subjectName || period.subjectNames.has(normalizedSubject)) continue
    period.subjectNames.add(normalizedSubject)
    period.subjects.push({
      name: subjectName,
      total100: row.total100 === null ? null : Number(row.total100),
    })
  }
  return [...periods.values()].map(({ subjectNames, ...period }) => period)
}

export async function getRegistrarResultTransferOptions(req, res, next) {
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const [[sourceSchool], [recipientSchools], [students]] = await Promise.all([
      pool.execute(
        'SELECT id, name, code FROM schools WHERE id = ? LIMIT 1',
        [schoolId]
      ),
      pool.execute(
        `SELECT id, name, code FROM schools
         WHERE status = 'active' AND id <> ? ORDER BY name`,
        [schoolId]
      ),
      pool.execute(
        `SELECT student.id, student.full_name AS fullName,
                COALESCE(student.grade, student.grade_level) AS gradeLevel,
                student.section, account.student_number AS studentCode
         FROM students student
         JOIN users account ON account.id = student.user_id
           AND account.school_id = student.school_id AND account.role = 'Student'
         WHERE student.school_id = ?
           AND student.status IN ('Active', 'Unassigned')
           AND account.is_active = TRUE
           AND LOWER(TRIM(COALESCE(student.academic_status, '')))
             NOT IN ('transferred', 'transferred out')
           AND LOWER(TRIM(COALESCE(student.section_status, '')))
             NOT IN ('transferred', 'transferred out')
         ORDER BY student.full_name, account.student_number, student.id`,
        [schoolId]
      ),
    ])
    return res.json({ sourceSchool, recipientSchools, students })
  } catch (error) {
    console.error('Unable to load Registrar result transfer options:', error.message)
    return next(error)
  }
}

export async function getRegistrarResultTransferStudentPeriods(req, res, next) {
  if (!validId(req.params.studentId)) return res.status(400).json({ message: 'Provide a valid student ID.' })
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const [[student]] = await pool.execute(
      `SELECT student.id, student.full_name AS fullName,
              COALESCE(student.grade, student.grade_level) AS gradeLevel,
              account.student_number AS studentCode
       FROM students student
       JOIN users account ON account.id = student.user_id
         AND account.school_id = student.school_id AND account.role = 'Student'
       WHERE student.school_id = ? AND (student.id = ? OR student.user_id = ?)
         AND student.status IN ('Active', 'Unassigned')
         AND account.is_active = TRUE
         AND LOWER(TRIM(COALESCE(student.academic_status, '')))
           NOT IN ('transferred', 'transferred out')
         AND LOWER(TRIM(COALESCE(student.section_status, '')))
           NOT IN ('transferred', 'transferred out')
       ORDER BY (student.id = ?) DESC
       LIMIT 1`,
      [schoolId, req.params.studentId, req.params.studentId, req.params.studentId]
    )
    if (!student) return res.status(404).json({ message: 'Student record not found.' })
    const periods = await loadResultTransferSourcePeriods(pool, schoolId, student.id)
    return res.json({ student, periods })
  } catch (error) {
    console.error('Unable to load archived marks for transfer:', error.message)
    return next(error)
  }
}

async function markStudentTransferredOut(connection, schoolId, student) {
  const studentEmail = String(student.email || '').trim()
  const studentUsername = String(student.username || '').trim()
  const studentNumber = String(student.studentNumber || '').trim()
  const accountMatch = `(
    account.id = ?
    OR (NULLIF(TRIM(?), '') IS NOT NULL
      AND LOWER(TRIM(account.email)) = LOWER(TRIM(?)))
    OR (NULLIF(TRIM(?), '') IS NOT NULL
      AND LOWER(TRIM(account.username)) = LOWER(TRIM(?)))
    OR (NULLIF(TRIM(?), '') IS NOT NULL
      AND LOWER(TRIM(account.student_number)) = LOWER(TRIM(?)))
    OR (NULLIF(TRIM(?), '') IS NOT NULL
      AND LOWER(TRIM(account.username)) = LOWER(TRIM(?)))
  )`
  const accountMatchValues = [
    student.userId || 0,
    studentEmail, studentEmail,
    studentUsername, studentUsername,
    studentNumber, studentNumber,
    studentNumber, studentNumber,
  ]
  await connection.execute(
    `UPDATE students
     SET academic_status = 'Transferred', status = 'Archived', section = NULL,
         section_id = NULL, section_status = 'Transferred Out', enrollment_year_id = NULL
     WHERE id = ? AND school_id = ?`,
    [student.id, schoolId]
  )
  await connection.execute(
    `UPDATE student_records profile
     JOIN users account ON account.id = profile.user_id
     SET profile.status = 'Archived', profile.section = NULL
     WHERE account.school_id = ? AND LOWER(TRIM(account.role)) = 'student'
       AND ${accountMatch}`,
    [schoolId, ...accountMatchValues]
  )
  await connection.execute(
    `UPDATE users
     SET is_active = FALSE, token_version = token_version + 1,
         failed_login_attempts = 0, locked_until = NULL
     WHERE school_id = ? AND LOWER(TRIM(role)) = 'student'
       AND ${accountMatch.replace(/\baccount\./g, '')}`,
    [schoolId, ...accountMatchValues]
  )
}

export async function sendRegistrarStudentResults(req, res, next) {
  const parsed = validateResultTransferPayload(req.body)
  if (parsed.error) return res.status(400).json({ message: parsed.error })
  const payload = parsed.value
  let connection
  let committed = false
  let transferPhotoFilePath = null
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[recipientSchool]] = await connection.execute(
      `SELECT id, name FROM schools WHERE id = ? AND status = 'active' LIMIT 1 FOR UPDATE`,
      [payload.recipientSchoolId]
    )
    if (!recipientSchool) {
      await connection.rollback()
      return res.status(404).json({ message: 'The receiving school is not active or no longer exists.' })
    }
    if (Number(recipientSchool.id) === Number(schoolId)) {
      await connection.rollback()
      return res.status(400).json({ message: 'Choose a different receiving school.' })
    }
    const [[sourceSchool]] = await connection.execute(
      'SELECT name, code FROM schools WHERE id = ? LIMIT 1',
      [schoolId]
    )
    const [[student]] = await connection.execute(
      `SELECT student.id, student.user_id AS userId, student.full_name AS fullName,
              student.email, account.username,
              account.student_number AS studentNumber,
              student.photo_path AS photoUrl, student.gender,
              COALESCE(student.date_of_birth, student.dob, student.birth_date) AS dateOfBirth,
              student.birth_year AS birthYear, student.age,
              COALESCE(NULLIF(student.phone_number, ''), student.phone) AS phone,
              student.address, student.guardian_name AS guardianName,
              student.guardian_phone AS guardianPhone,
              student.registration_date AS initialAdmissionDate
       FROM students student
       JOIN users account ON account.id = student.user_id
         AND account.school_id = student.school_id AND account.role = 'Student'
       WHERE student.school_id = ? AND (student.id = ? OR student.user_id = ?)
         AND student.status IN ('Active', 'Unassigned')
         AND account.is_active = TRUE
         AND LOWER(TRIM(COALESCE(student.academic_status, '')))
           NOT IN ('transferred', 'transferred out')
         AND LOWER(TRIM(COALESCE(student.section_status, '')))
           NOT IN ('transferred', 'transferred out')
       ORDER BY (student.id = ?) DESC
       LIMIT 1 FOR UPDATE`,
      [schoolId, payload.studentId, payload.studentId, payload.studentId]
    )
    if (!student) {
      await connection.rollback()
      return res.status(404).json({ message: 'Sending student was not found in your school.' })
    }
    const periods = await loadResultTransferSourcePeriods(
      connection,
      schoolId,
      student.id,
      payload.periods
    )
    if (periods.length !== payload.periods.length || periods.some((period) => !period.subjects.length)) {
      await connection.rollback()
      return res.status(400).json({ message: 'One or more selected periods have no archived marks to send.' })
    }
    const photoSnapshot = await copyTransferStudentPhoto(student.photoUrl, 'transfer')
    transferPhotoFilePath = photoSnapshot.filePath
    const storedBirthYear = Number(student.birthYear)
    let birthYear = Number.isSafeInteger(storedBirthYear) && storedBirthYear > 0
      ? storedBirthYear
      : parseFlexibleDate(student.dateOfBirth).ethiopianYear
    const storedAge = Number(student.age)
    const age = student.age !== null && student.age !== undefined
      && Number.isSafeInteger(storedAge) && storedAge >= 0
      ? storedAge
      : getStudentAge(student.dateOfBirth)
    const sourceDateOfBirth = deriveStudentDateOfBirth(student.dateOfBirth, birthYear, age)
    if (!birthYear) birthYear = parseFlexibleDate(sourceDateOfBirth).ethiopianYear
    const [transferInsert] = await connection.execute(
      `INSERT INTO registrar_student_result_transfers
        (sender_school_id, recipient_school_id, source_student_id,
         source_student_name, source_student_number, source_student_photo_url,
         source_student_gender, source_student_date_of_birth, source_student_phone,
         source_student_birth_year, source_student_age,
         source_student_address, source_student_guardian_name, source_student_guardian_phone,
         source_student_initial_admission_date, source_school_name, source_school_identifier, sent_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [schoolId, recipientSchool.id, student.id, student.fullName,
        student.studentNumber || null, photoSnapshot.url, student.gender || null,
        sourceDateOfBirth, student.phone || null, birthYear, age,
        student.address || null, student.guardianName || null, student.guardianPhone || null,
        student.initialAdmissionDate || null, sourceSchool.name,
        sourceSchool.code || null, req.user.id]
    )
    const transferId = Number(transferInsert.insertId)
    for (const period of periods) {
      const [periodInsert] = await connection.execute(
        `INSERT INTO registrar_student_result_transfer_periods
          (transfer_id, grade_level, section_name, academic_year, semester)
         VALUES (?, ?, ?, ?, ?)`,
        [transferId, period.gradeLevel, period.sectionName || null,
          period.academicYear, period.semester]
      )
      for (const subject of period.subjects) {
        await connection.execute(
          `INSERT INTO registrar_student_result_transfer_subjects
            (period_id, subject, total_100) VALUES (?, ?, ?)`,
          [periodInsert.insertId, subject.name, subject.total100]
        )
      }
    }
    await markStudentTransferredOut(connection, schoolId, student)
    await connection.commit()
    committed = true
    return res.status(201).json({
      message: `Student marks sent to ${recipientSchool.name || 'the receiving school'}.`,
      transferId,
    })
  } catch (error) {
    if (connection && !committed) {
      try {
        await connection.rollback()
      } catch (rollbackError) {
        console.error('Unable to roll back Registrar result transfer:', rollbackError.message)
      }
    }
    if (!committed) await removeTransferStudentPhoto(transferPhotoFilePath)
    console.error('Unable to send Registrar student results:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function listRegistrarIncomingResultTransfers(req, res, next) {
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const [rows] = await pool.execute(
      `SELECT transfer.id AS transferId, transfer.status,
              transfer.source_student_name AS sourceStudentName,
              transfer.source_student_number AS sourceStudentNumber,
              transfer.source_student_photo_url AS sourceStudentPhotoUrl,
              transfer.source_student_gender AS sourceStudentGender,
              transfer.source_student_date_of_birth AS sourceStudentDateOfBirth,
              transfer.source_student_phone AS sourceStudentPhone,
              transfer.source_student_birth_year AS sourceStudentBirthYear,
              transfer.source_student_age AS sourceStudentAge,
              transfer.source_student_address AS sourceStudentAddress,
              transfer.source_student_guardian_name AS sourceStudentGuardianName,
              transfer.source_student_guardian_phone AS sourceStudentGuardianPhone,
              transfer.source_student_initial_admission_date AS sourceStudentInitialAdmissionDate,
              transfer.source_school_name AS sourceSchoolName,
              transfer.source_school_identifier AS sourceSchoolIdentifier,
              transfer.sent_at AS sentAt,
              transfer.accepted_at AS acceptedAt,
              recipientStudent.full_name AS recipientStudentName,
              recipientAccount.student_number AS recipientStudentNumber,
              period.id AS periodId, period.grade_level AS gradeLevel,
              period.section_name AS sectionName, period.academic_year AS academicYear,
              period.semester, subject.subject AS subjectName,
              subject.total_100 AS total100
       FROM registrar_student_result_transfers transfer
       LEFT JOIN students recipientStudent ON recipientStudent.id = transfer.recipient_student_id
         AND recipientStudent.school_id = transfer.recipient_school_id
       LEFT JOIN users recipientAccount ON recipientAccount.id = recipientStudent.user_id
       LEFT JOIN registrar_student_result_transfer_periods period
         ON period.transfer_id = transfer.id
       LEFT JOIN registrar_student_result_transfer_subjects subject
         ON subject.period_id = period.id
       WHERE transfer.recipient_school_id = ?
       ORDER BY transfer.sent_at DESC, transfer.id DESC,
                period.academic_year DESC, period.grade_level, period.semester,
                subject.subject`,
      [schoolId]
    )
    const transfers = new Map()
    for (const row of rows) {
      const transferId = Number(row.transferId)
      if (!transfers.has(transferId)) {
        const sourceStudentBirthYear = row.sourceStudentBirthYear === null
          || row.sourceStudentBirthYear === undefined
          ? null
          : Number(row.sourceStudentBirthYear)
        const sourceStudentAge = row.sourceStudentAge === null || row.sourceStudentAge === undefined
          ? null
          : Number(row.sourceStudentAge)
        transfers.set(transferId, {
          id: transferId,
          status: row.status,
          sourceStudentName: row.sourceStudentName,
          sourceStudentNumber: row.sourceStudentNumber || '',
          sourceStudentPhotoUrl: row.sourceStudentPhotoUrl || '',
          sourceStudentGender: row.sourceStudentGender || '',
          sourceStudentDateOfBirth: deriveStudentDateOfBirth(
            row.sourceStudentDateOfBirth,
            sourceStudentBirthYear,
            sourceStudentAge
          ),
          sourceStudentPhone: row.sourceStudentPhone || '',
          sourceStudentBirthYear,
          sourceStudentAge,
          sourceStudentAddress: row.sourceStudentAddress || '',
          sourceStudentGuardianName: row.sourceStudentGuardianName || '',
          sourceStudentGuardianPhone: row.sourceStudentGuardianPhone || '',
          sourceStudentInitialAdmissionDate: row.sourceStudentInitialAdmissionDate,
          sourceSchoolName: row.sourceSchoolName,
          sourceSchoolIdentifier: row.sourceSchoolIdentifier || '',
          sentAt: row.sentAt,
          acceptedAt: row.acceptedAt,
          recipientStudentName: row.recipientStudentName || '',
          recipientStudentNumber: row.recipientStudentNumber || '',
          periods: new Map(),
        })
      }
      const transfer = transfers.get(transferId)
      if (row.periodId === null) continue
      const periodId = Number(row.periodId)
      if (!transfer.periods.has(periodId)) {
        transfer.periods.set(periodId, {
          id: periodId,
          gradeLevel: row.gradeLevel,
          sectionName: row.sectionName || '',
          academicYear: row.academicYear,
          semester: row.semester,
          subjects: [],
        })
      }
      if (row.subjectName) {
        transfer.periods.get(periodId).subjects.push({
          name: row.subjectName,
          total100: row.total100 === null ? null : Number(row.total100),
        })
      }
    }
    return res.json({
      transfers: [...transfers.values()].map((transfer) => ({
        ...transfer,
        periods: [...transfer.periods.values()],
      })),
    })
  } catch (error) {
    console.error('Unable to list incoming Registrar result transfers:', error.message)
    return next(error)
  }
}

export async function deleteRegistrarIncomingResultTransfer(req, res, next) {
  let connection
  let transactionStarted = false
  let committed = false
  try {
    if (!validId(req.params.transferId)) {
      return res.status(400).json({ message: 'Choose a valid incoming transfer request.' })
    }
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    transactionStarted = true
    const [[transfer]] = await connection.execute(
      `SELECT id, status FROM registrar_student_result_transfers
       WHERE id = ? AND recipient_school_id = ? LIMIT 1 FOR UPDATE`,
      [req.params.transferId, schoolId]
    )
    if (!transfer) {
      await connection.rollback()
      transactionStarted = false
      return res.status(404).json({ message: 'Incoming result transfer not found.' })
    }
    if (transfer.status !== 'Pending') {
      await connection.rollback()
      transactionStarted = false
      return res.status(409).json({ message: 'Only pending incoming transfer requests can be deleted.' })
    }
    const [result] = await connection.execute(
      `DELETE FROM registrar_student_result_transfers
       WHERE id = ? AND recipient_school_id = ? AND status = 'Pending'`,
      [req.params.transferId, schoolId]
    )
    if (result.affectedRows !== 1) {
      await connection.rollback()
      transactionStarted = false
      return res.status(409).json({ message: 'The incoming transfer request could not be deleted.' })
    }
    await connection.commit()
    committed = true
    transactionStarted = false
    return res.json({
      message: 'Pending incoming transfer request deleted.',
      transferId: Number(transfer.id),
    })
  } catch (error) {
    if (connection && transactionStarted && !committed) {
      try {
        await connection.rollback()
      } catch (rollbackError) {
        console.error('Unable to roll back incoming transfer deletion:', rollbackError.message)
      }
    }
    console.error('Unable to delete incoming Registrar result transfer:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}

async function createIncomingTransferStudent(
  connection,
  schoolId,
  profile,
  localGuardian,
  photoUrl,
  parentPhotoUrl,
  transfer,
  periods,
  createdBy
) {
  const academicPeriod = await getActiveAcademicPeriod(
    connection,
    schoolId,
    {},
    { requireTerm: false }
  )
  if (!academicPeriod) {
    return { error: 'Set an active academic year in this school before registering a transfer student.' }
  }
  const grade = periods
    .map((period) => period.gradeLevel)
    .sort((left, right) => Number(right.match(/\d+/)?.[0] || 0) - Number(left.match(/\d+/)?.[0] || 0))[0]
  if (!['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'].includes(grade)) {
    return { error: 'The incoming transfer does not include a valid Grade 9–12 period.' }
  }

  let studentCode = null
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `TR-${schoolId}-${crypto.randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`
    const [[existingCode]] = await connection.execute(
      'SELECT id FROM users WHERE student_number = ? LIMIT 1',
      [candidate]
    )
    if (!existingCode) {
      studentCode = candidate
      break
    }
  }
  if (!studentCode) throw new Error('Unable to generate a unique receiving-school student code.')

  const loginEmail = `student_${crypto.randomUUID().replaceAll('-', '')}@school.local`
  const passwordHash = await bcrypt.hash(DEFAULT_TEMPORARY_PASSWORD, 10)
  const [userInsert] = await connection.execute(
    `INSERT INTO users
      (full_name, email, password, role, grade_level, registration_source,
       registered_by, school_id, must_change_password, student_number)
     VALUES (?, ?, ?, 'Student', ?, 'registrar', ?, ?, TRUE, ?)`,
    [profile.fullName, loginEmail, passwordHash, grade, createdBy, schoolId, studentCode]
  )
  const registrationDate = profile.initialAdmissionDate || new Date().toISOString().slice(0, 10)
  const academicStatus = grade === 'Grade 9' ? 'Active' : 'Enrolled'
  const [studentInsert] = await connection.execute(
    `INSERT INTO students (
       user_id, school_id, full_name, email, dob, date_of_birth, gender, age, birth_year, grade,
       grade_level, section, section_id, previous_school, region, zone, woreda, kebele, house_no,
       phone_number, phone, guardian_name, guardian_relation, relationship,
       guardian_phone, guardian_email, emergency_contact_name, emergency_contact_phone,
       emergency_contact, address, photo_path, parent_photo_url, academic_year, registration_date, status,
       academic_status, section_status, enrollment_year_id
     ) VALUES (${Array(38).fill('?').join(', ')})`,
    [
      userInsert.insertId,
      schoolId,
      profile.fullName,
      profile.email || null,
      profile.dateOfBirth,
      profile.dateOfBirth,
      profile.gender,
      profile.age ?? getStudentAge(profile.dateOfBirth),
      profile.birthYear || null,
      grade,
      grade,
      null,
      null,
      profile.sourceSchoolName,
      profile.region,
      profile.zone,
      profile.woreda,
      profile.kebele,
      profile.houseNo || null,
      profile.phone,
      profile.phone,
      localGuardian.guardianName,
      localGuardian.relationship,
      localGuardian.relationship,
      localGuardian.guardianPhone,
      profile.guardianEmail || null,
      profile.emergencyContactName,
      profile.emergencyContactPhone,
      localGuardian.guardianPhone,
      localGuardian.address,
      photoUrl,
      parentPhotoUrl,
      academicPeriod.academicYear,
      registrationDate,
      'Unassigned',
      academicStatus,
      'Pending Check-In',
      academicPeriod.academicYearId,
    ]
  )
  await connection.execute(
    `INSERT INTO student_records (
       user_id, date_of_birth, gender, phone, guardian_name, relationship,
       guardian_phone, guardian_email, address, section, academic_year, photo_path, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'Unassigned')`,
    [
      userInsert.insertId,
      profile.dateOfBirth,
      profile.gender,
      profile.phone,
      localGuardian.guardianName,
      localGuardian.relationship,
      localGuardian.guardianPhone,
      profile.guardianEmail || null,
      localGuardian.address,
      academicPeriod.academicYear,
      photoUrl,
    ]
  )
  return {
    student: {
      id: Number(studentInsert.insertId),
      fullName: profile.fullName,
      studentCode,
      gradeLevel: grade,
      section: '',
    },
  }
}

function parseTransferAcceptanceBody(body) {
  let value = body
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

export async function acceptRegistrarIncomingResultTransfer(req, res, next) {
  let connection
  let committed = false
  let keepStudentPhoto = false
  let keepParentPhoto = false
  let transferPhotoFilePath = null
  try {
    const body = parseTransferAcceptanceBody(req.body)
    if (!body) return res.status(400).json({ message: 'Provide valid transfer acceptance details.' })
    const mode = body.mode || 'match'
    if (!validId(req.params.transferId)
      || !['match', 'register'].includes(mode)
      || (mode === 'match' && !validId(body.studentId))) {
      return res.status(400).json({ message: 'Choose a valid incoming transfer and acceptance mode.' })
    }
    const localGuardian = mode === 'register'
      ? validateReceivingTransferGuardian({
        guardianName: body.guardianName,
        guardianPhone: body.guardianPhone,
        relationship: body.guardianRelationship,
        address: body.localAddress,
      })
      : null
    if (localGuardian?.error) return res.status(400).json({ message: localGuardian.error })
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[transfer]] = await connection.execute(
      `SELECT id, sender_school_id AS senderSchoolId,
              source_student_id AS sourceStudentId,
              source_student_name AS sourceStudentName,
              source_student_photo_url AS sourceStudentPhotoUrl,
              source_student_gender AS sourceStudentGender,
              source_student_date_of_birth AS sourceStudentDateOfBirth,
              source_student_phone AS sourceStudentPhone,
              source_student_birth_year AS sourceStudentBirthYear,
              source_student_address AS sourceStudentAddress,
              source_student_guardian_name AS sourceStudentGuardianName,
              source_student_guardian_phone AS sourceStudentGuardianPhone,
              source_student_initial_admission_date AS sourceStudentInitialAdmissionDate,
              source_school_name AS sourceSchoolName,
              source_school_identifier AS sourceSchoolIdentifier, status
       FROM registrar_student_result_transfers
       WHERE id = ? AND recipient_school_id = ? LIMIT 1 FOR UPDATE`,
      [req.params.transferId, schoolId]
    )
    if (!transfer) {
      await connection.rollback()
      return res.status(404).json({ message: 'Incoming result transfer not found.' })
    }
    if (transfer.status !== 'Pending') {
      await connection.rollback()
      return res.status(409).json({ message: 'This result transfer has already been accepted.' })
    }
    const [rows] = await connection.execute(
      `SELECT period.id AS periodId, period.grade_level AS gradeLevel,
              period.section_name AS sectionName, period.academic_year AS academicYear,
              period.semester, subject.subject AS subjectName, subject.total_100 AS total100
       FROM registrar_student_result_transfer_periods period
       LEFT JOIN registrar_student_result_transfer_subjects subject
         ON subject.period_id = period.id
       WHERE period.transfer_id = ?
       ORDER BY period.academic_year, period.grade_level, period.semester, subject.subject`,
      [transfer.id]
    )
    const periods = new Map()
    for (const row of rows) {
      const periodId = Number(row.periodId)
      if (!periods.has(periodId)) {
        periods.set(periodId, {
          gradeLevel: row.gradeLevel,
          sectionName: row.sectionName || null,
          academicYear: row.academicYear,
          semester: row.semester,
          subjects: [],
        })
      }
      if (row.subjectName) {
        periods.get(periodId).subjects.push({
          name: row.subjectName,
          total100: row.total100 === null ? null : Number(row.total100),
        })
      }
    }
    if (!periods.size || [...periods.values()].some((period) => !period.subjects.length)) {
      await connection.rollback()
      return res.status(409).json({ message: 'The incoming transfer contains no complete result periods.' })
    }
    let student
    if (mode === 'match') {
      const [[matchedStudent]] = await connection.execute(
        `SELECT student.id, student.full_name AS fullName,
                account.student_number AS studentCode
         FROM students student
         JOIN users account ON account.id = student.user_id AND account.role = 'Student'
         WHERE student.id = ? AND student.school_id = ? LIMIT 1 FOR UPDATE`,
        [body.studentId, schoolId]
      )
      if (!matchedStudent) {
        await connection.rollback()
        return res.status(404).json({ message: 'Receiving student was not found in your school.' })
      }
      student = matchedStudent
    } else {
      const profile = validateTransferStudentProfile({
        fullName: transfer.sourceStudentName || body.fullName,
        gender: transfer.sourceStudentGender || body.gender,
        dateOfBirth: transfer.sourceStudentDateOfBirth || body.dateOfBirth,
        phone: body.studentPhone || (
          isValidEthiopianMobilePhone(transfer.sourceStudentPhone)
            ? transfer.sourceStudentPhone
            : ''
        ),
        birthYear: transfer.sourceStudentBirthYear,
        age: transfer.sourceStudentAge,
        email: body.email,
        guardianEmail: body.guardianEmail,
        region: body.region,
        zone: body.zone,
        woreda: body.woreda,
        kebele: body.kebele,
        houseNo: body.houseNo,
        emergencyContactName: body.emergencyContactName,
        emergencyContactPhone: body.emergencyContactPhone,
        sourceSchoolName: transfer.sourceSchoolName,
        initialAdmissionDate: transfer.sourceStudentInitialAdmissionDate,
      })
      if (profile.error) {
        await connection.rollback()
        return res.status(400).json({ message: profile.error })
      }
      const photoSnapshot = req.file?.filename
        ? { url: `/uploads/students/${path.basename(req.file.filename)}`, filePath: null }
        : await copyTransferStudentPhoto(transfer.sourceStudentPhotoUrl, 'incoming')
      transferPhotoFilePath = photoSnapshot.filePath
      const parentPhotoUrl = req.parentPhotoFile?.filename
        ? `/uploads/students/${path.basename(req.parentPhotoFile.filename)}`
        : null
      const created = await createIncomingTransferStudent(
        connection,
        schoolId,
        profile.value,
        localGuardian.value,
        photoSnapshot.url,
        parentPhotoUrl,
        transfer,
        [...periods.values()],
        req.user.id
      )
      if (created.error) {
        await connection.rollback()
        return res.status(409).json({ message: created.error })
      }
      student = created.student
    }
    for (const period of periods.values()) {
      const [[existingArchived]] = await connection.execute(
        `SELECT id FROM permanent_academic_records
         WHERE school_id = ? AND student_id = ? AND grade_level = ?
           AND academic_year = ? AND semester = ?
         LIMIT 1 FOR UPDATE`,
        [schoolId, student.id, period.gradeLevel, period.academicYear, period.semester]
      )
      const [[existing]] = await connection.execute(
        `SELECT id FROM prior_school_transcript_periods
         WHERE school_id = ? AND student_id = ? AND grade_level = ?
           AND academic_year = ? AND semester = ?
         LIMIT 1 FOR UPDATE`,
        [schoolId, student.id, period.gradeLevel, period.academicYear, period.semester]
      )
      if (existingArchived || existing) {
        await connection.rollback()
        return res.status(409).json({
           message: `A result record already exists for ${period.gradeLevel}, ${period.academicYear}, ${period.semester}.`,
        })
      }
      const [periodInsert] = await connection.execute(
        `INSERT INTO prior_school_transcript_periods
          (school_id, student_id, source_school_name, source_school_identifier,
           grade_level, section_name, academic_year, semester, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [schoolId, student.id, transfer.sourceSchoolName, transfer.sourceSchoolIdentifier,
          period.gradeLevel, period.sectionName, period.academicYear, period.semester,
          req.user.id, req.user.id]
      )
      for (const subject of period.subjects) {
        await connection.execute(
          `INSERT INTO prior_school_transcript_subjects (period_id, subject, total_100)
           VALUES (?, ?, ?)`,
          [periodInsert.insertId, subject.name, subject.total100]
        )
      }
    }
    await connection.execute(
      `UPDATE registrar_student_result_transfers
       SET status = 'Accepted', recipient_student_id = ?, accepted_by = ?, accepted_at = CURRENT_TIMESTAMP
       WHERE id = ? AND recipient_school_id = ? AND status = 'Pending'`,
      [student.id, req.user.id, transfer.id, schoolId]
    )
    if (validId(transfer.sourceStudentId)) {
      const [[sourceStudent]] = await connection.execute(
          `SELECT student.id, student.user_id AS userId, student.email,
                  account.username, account.student_number AS studentNumber
           FROM students student
           LEFT JOIN users account ON account.id = student.user_id
             AND account.school_id = student.school_id
             AND LOWER(TRIM(account.role)) = 'student'
           WHERE student.school_id = ?
             AND (student.id = ? OR student.user_id = ?)
           ORDER BY (student.id = ?) DESC
           LIMIT 1 FOR UPDATE`,
            [transfer.senderSchoolId, transfer.sourceStudentId,
              transfer.sourceStudentId, transfer.sourceStudentId]
      )
      if (sourceStudent) {
        await markStudentTransferredOut(connection, transfer.senderSchoolId, sourceStudent)
      }
    }
    await connection.commit()
    committed = true
    keepStudentPhoto = mode === 'register' && Boolean(req.file || transferPhotoFilePath)
    keepParentPhoto = mode === 'register' && Boolean(req.parentPhotoFile)
    return res.json({
      message: mode === 'register'
        ? 'The new student was registered and transferred marks were added to the transcript.'
        : 'Transferred marks were added to the student transcript.',
      student: {
        id: Number(student.id),
        fullName: student.fullName,
        studentCode: student.studentCode || '',
        gradeLevel: student.gradeLevel || '',
        section: student.section || '',
      },
    })
  } catch (error) {
    if (connection && !committed) {
      try {
        await connection.rollback()
      } catch (rollbackError) {
        console.error('Unable to roll back incoming result transfer:', rollbackError.message)
      }
    }
    console.error('Unable to accept incoming Registrar result transfer:', error.message)
    return next(error)
  } finally {
    connection?.release()
    if (!keepStudentPhoto) {
      await removeTransferStudentPhoto(req.file?.path)
      await removeTransferStudentPhoto(transferPhotoFilePath)
    }
    if (!keepParentPhoto) await removeTransferStudentPhoto(req.parentPhotoFile?.path)
  }
}

async function removePriorSchoolAttachment(fileName) {
  if (!fileName) return
  try {
    await deleteUploadedFile(`private_uploads/prior-school-transcripts/${path.basename(fileName)}`)
  } catch (error) {
    console.error('Unable to remove a prior-school transcript attachment:', error.message)
  }
}

export async function saveRegistrarPriorSchoolTranscriptRecord(req, res, next) {
  if (!validId(req.params.studentId)) return res.status(400).json({ message: 'Provide a valid student ID.' })
  let payload
  try {
    const parsed = validatePriorSchoolTranscriptPayload(req.body?.record)
    if (parsed.error) return res.status(400).json({ message: parsed.error })
    payload = parsed.value
  } catch {
    return res.status(400).json({ message: 'Provide a valid prior-school transcript record.' })
  }
  const attachment = validatePriorTranscriptAttachment(req.file)
  if (!attachment.valid) return res.status(400).json({ message: attachment.error })
  if (!payload.subjects.some((subject) => subject.total100 !== null)) {
    return res.status(400).json({ message: 'Enter at least one prior-school subject mark.' })
  }

  let connection
  let newAttachmentName = null
  let replacedAttachmentName = null
  let committed = false
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const [[student]] = await pool.execute(
      `SELECT id FROM students
       WHERE school_id = ? AND (id = ? OR user_id = ?)
       ORDER BY (id = ?) DESC LIMIT 1`,
      [schoolId, req.params.studentId, req.params.studentId, req.params.studentId]
    )
    if (!student) return res.status(404).json({ message: 'Student record not found.' })

    if (req.file) {
      newAttachmentName = `${crypto.randomUUID()}${attachment.extension}`
      await saveUploadedFile(`private_uploads/prior-school-transcripts/${newAttachmentName}`, req.file)
    }

    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[existing]] = await connection.execute(
      `SELECT id, attachment_file_name AS attachmentFileName
       FROM prior_school_transcript_periods
       WHERE school_id = ? AND student_id = ? AND grade_level = ?
         AND academic_year = ? AND semester = ?
       LIMIT 1 FOR UPDATE`,
      [schoolId, student.id, payload.gradeLevel, payload.academicYear, payload.semester]
    )
    let periodId
    if (existing) {
      periodId = Number(existing.id)
      replacedAttachmentName = newAttachmentName ? existing.attachmentFileName : null
      await connection.execute(
        `UPDATE prior_school_transcript_periods
         SET source_school_name = ?, source_school_location = ?, section_name = ?,
             rank_value = ?, conduct = ?,
             attachment_file_name = COALESCE(?, attachment_file_name),
             attachment_mime_type = COALESCE(?, attachment_mime_type), updated_by = ?
         WHERE id = ? AND school_id = ?`,
        [payload.sourceSchoolName, payload.sourceSchoolLocation, payload.sectionName,
          payload.rank, payload.conduct, newAttachmentName, newAttachmentName ? attachment.mimeType : null,
          req.user.id, periodId, schoolId]
      )
      await connection.execute('DELETE FROM prior_school_transcript_subjects WHERE period_id = ?', [periodId])
    } else {
      const [inserted] = await connection.execute(
        `INSERT INTO prior_school_transcript_periods
          (school_id, student_id, source_school_name, source_school_location,
           grade_level, section_name, academic_year, semester, rank_value, conduct,
           attachment_file_name, attachment_mime_type, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [schoolId, student.id, payload.sourceSchoolName, payload.sourceSchoolLocation,
          payload.gradeLevel, payload.sectionName, payload.academicYear, payload.semester,
          payload.rank, payload.conduct, newAttachmentName, newAttachmentName ? attachment.mimeType : null,
          req.user.id, req.user.id]
      )
      periodId = Number(inserted.insertId)
    }
    for (const subject of payload.subjects) {
      await connection.execute(
        `INSERT INTO prior_school_transcript_subjects (period_id, subject, total_100)
         VALUES (?, ?, ?)`,
        [periodId, subject.name, subject.total100]
      )
    }
    await connection.commit()
    committed = true
    if (replacedAttachmentName) await removePriorSchoolAttachment(replacedAttachmentName)
    const priorRecord = {
      id: periodId,
      gradeLevel: payload.gradeLevel,
      sectionName: payload.sectionName || '',
      academicYear: payload.academicYear,
      semester: payload.semester,
      sourceSchoolName: payload.sourceSchoolName,
      sourceSchoolLocation: payload.sourceSchoolLocation,
      isPriorSchoolRecord: true,
      sectionRank: payload.rank,
      annualRank: null,
      conduct: payload.conduct || '',
      attachmentAvailable: Boolean(newAttachmentName || existing?.attachmentFileName),
      attachmentUrl: newAttachmentName || existing?.attachmentFileName
        ? `/api/registrar/prior-school-records/${periodId}/attachment`
        : null,
      subjects: payload.subjects,
    }
    return res.status(existing ? 200 : 201).json({
      message: 'Prior-school transcript record saved.',
      priorRecord,
    })
  } catch (error) {
    if (connection && !committed) {
      try {
        await connection.rollback()
      } catch (rollbackError) {
        console.error('Unable to roll back prior-school transcript save:', rollbackError.message)
      }
    }
    if (!committed && newAttachmentName) await removePriorSchoolAttachment(newAttachmentName)
    console.error('Unable to save prior-school transcript record:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function deleteRegistrarPriorSchoolTranscriptRecord(req, res, next) {
  if (!validId(req.params.studentId) || !validId(req.params.recordId)) {
    return res.status(400).json({ message: 'Provide valid student and transcript record IDs.' })
  }
  let connection
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const [[student]] = await pool.execute(
      `SELECT id FROM students
       WHERE school_id = ? AND (id = ? OR user_id = ?)
       ORDER BY (id = ?) DESC LIMIT 1`,
      [schoolId, req.params.studentId, req.params.studentId, req.params.studentId]
    )
    if (!student) return res.status(404).json({ message: 'Student record not found.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[record]] = await connection.execute(
      `SELECT attachment_file_name AS attachmentFileName
       FROM prior_school_transcript_periods
       WHERE id = ? AND school_id = ? AND student_id = ? FOR UPDATE`,
      [req.params.recordId, schoolId, student.id]
    )
    if (!record) {
      await connection.rollback()
      return res.status(404).json({ message: 'Prior-school transcript record not found.' })
    }
    await connection.execute(
      `DELETE FROM prior_school_transcript_periods
       WHERE id = ? AND school_id = ? AND student_id = ?`,
      [req.params.recordId, schoolId, student.id]
    )
    await connection.commit()
    await removePriorSchoolAttachment(record.attachmentFileName)
    return res.json({ message: 'Prior-school transcript record deleted.' })
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback()
      } catch (rollbackError) {
        console.error('Unable to roll back prior-school transcript deletion:', rollbackError.message)
      }
    }
    console.error('Unable to delete prior-school transcript record:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function downloadRegistrarPriorSchoolTranscriptAttachment(req, res, next) {
  if (!validId(req.params.recordId)) return res.status(400).json({ message: 'Provide a valid transcript record ID.' })
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const [[record]] = await pool.execute(
      `SELECT attachment_file_name AS attachmentFileName,
              attachment_mime_type AS attachmentMimeType
       FROM prior_school_transcript_periods
       WHERE id = ? AND school_id = ? LIMIT 1`,
      [req.params.recordId, schoolId]
    )
    if (!record?.attachmentFileName) {
      return res.status(404).json({ message: 'No prior-school transcript attachment was found.' })
    }
    const fileName = path.basename(record.attachmentFileName)
    if (fileName !== record.attachmentFileName || !/^[\da-f-]{36}\.(?:pdf|jpe?g|png)$/i.test(fileName)) {
      return res.status(404).json({ message: 'Prior-school transcript attachment was not found.' })
    }
    const file = await getUploadedFile(`private_uploads/prior-school-transcripts/${fileName}`)
    if (!file) return res.status(404).json({ message: 'Prior-school transcript attachment was not found.' })
    const extension = path.extname(fileName)
    res.set({
      'Content-Type': record.attachmentMimeType || file.mimeType || 'application/octet-stream',
      'Content-Length': String(file.content.length),
      'Content-Disposition': `attachment; filename="prior-school-transcript${extension}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    return res.send(file.content)
  } catch (error) {
    console.error('Unable to download prior-school transcript attachment:', error.message)
    return next(error)
  }
}

async function hasTranscriptEligibility(executor, student) {
  if (['Transferred', 'Transferred Out', 'Completed Grade 12'].includes(student.academicStatus)) return true
  if (student.gradeLevel !== 'Grade 12' || student.academicStatus === 'Repeating Grade 12') return false
  const [[completion]] = await executor.execute(
    `SELECT semester FROM permanent_academic_records
     WHERE school_id = ? AND student_id = ? AND grade_level = 'Grade 12'
     ORDER BY academic_year_id DESC, term_id DESC LIMIT 1`,
    [student.schoolId, student.id]
  )
  return normalizeSemesterName(completion?.semester) === 'semester 2'
}

export async function getMyPermanentAcademicRecords(req, res, next) {
  try {
    const [[student]] = await pool.execute(
      `SELECT student.id, student.school_id AS schoolId,
              student.full_name AS name,
              account.student_number AS studentNumber,
              COALESCE(student.grade, student.grade_level) AS gradeLevel,
              student.academic_status AS academicStatus,
              student.gender AS sex,
              COALESCE(student.date_of_birth, student.dob) AS dateOfBirth,
              student.registration_date AS admissionDate,
              studentProfile.graduated_at AS leavingDate,
              student.guardian_name AS guardianName,
              student.guardian_phone AS guardianPhone,
              student.address, student.photo_path AS photoUrl
       FROM students student
       JOIN users account ON account.id = student.user_id
       LEFT JOIN student_records studentProfile ON studentProfile.user_id = student.user_id
       WHERE student.user_id = ? LIMIT 1`,
      [req.user.id]
    )
    if (!student) return res.status(404).json({ message: 'Your student record was not found.' })
    if (!await hasTranscriptEligibility(pool, student)) {
      return res.status(403).json({ message: 'The official Grade 9–12 transcript is available after Grade 12 completion or an official transfer out.' })
    }
    const [records, priorRecords, signatories] = await Promise.all([
      loadPermanentRecords(student.schoolId, student.id),
      loadPriorSchoolTranscriptRecords(pool, student.schoolId, student.id),
      getActiveSchoolSignatories(pool, student.schoolId),
    ])
    const [[school]] = await pool.execute(
      `SELECT name AS school_name, code AS school_code, address, region, zone, wereda,
              contact, contact_details, logo_path,
              COALESCE(school_stamp_url, stamp_path, stamp_url) AS school_stamp_url
       FROM schools WHERE id = ? LIMIT 1`,
      [student.schoolId]
    )
    return res.json({
      student,
      school: school ? { ...school, signatories } : null,
      records,
      priorRecords,
    })
  } catch (error) {
    console.error('Unable to load student academic archive:', error.message)
    return next(error)
  }
}

async function loadRegistrarAcademicYearOptions(schoolId) {
  const [completionYearRows] = await pool.execute(
    `SELECT DISTINCT completion.academic_year AS name,
            academicYear.start_date AS startDate
     FROM permanent_academic_records completion
     LEFT JOIN academic_years academicYear
       ON academicYear.id = completion.academic_year_id
       AND academicYear.school_id = completion.school_id
     WHERE completion.school_id = ? AND completion.grade_level = 'Grade 12'
       AND LOWER(REPLACE(TRIM(completion.semester), ' ', ''))
         IN ('semester2', 'term2', 'semister2')
       AND EXISTS (
         SELECT 1 FROM approved_student_term_summaries completionSummary
         WHERE completionSummary.school_id = completion.school_id
           AND completionSummary.student_id = completion.student_id
           AND completionSummary.academic_year_id = completion.academic_year_id
           AND completionSummary.term_id = completion.term_id
           AND completionSummary.grade_level = completion.grade_level
           AND completionSummary.promotion_status = 'Promoted'
       )`,
    [schoolId]
  )
  return mergeAcademicYearOptions(completionYearRows)
}

export async function searchRegistrarTranscriptStudents(req, res, next) {
  const academicYear = typeof req.query.academicYear === 'string'
    ? req.query.academicYear.trim() : ''
  const legacyAcademicYearId = req.query.academicYearId
  const searchValue = req.query.search ?? req.query.q ?? req.query.name
  const search = typeof searchValue === 'string' ? searchValue.trim() : ''
  const section = typeof req.query.section === 'string' ? req.query.section.trim() : ''
  if (academicYear.length > 30
    || section.length > 30
    || (legacyAcademicYearId !== undefined && !validId(legacyAcademicYearId))) {
    return res.status(400).json({ message: 'Choose a valid academic year.' })
  }
  if (search.length > 100) return res.status(400).json({ message: 'Student search must be 100 characters or fewer.' })
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const academicYears = await loadRegistrarAcademicYearOptions(schoolId)
    let selectedAcademicYear = academicYear
    if (legacyAcademicYearId !== undefined) {
      const [[legacyYear]] = await pool.execute(
        'SELECT name FROM academic_years WHERE id = ? AND school_id = ? LIMIT 1',
        [legacyAcademicYearId, schoolId]
      )
      if (!legacyYear) return res.status(404).json({ message: 'Academic year not found.' })
      selectedAcademicYear = legacyYear.name
    }
    if (selectedAcademicYear && !academicYears.some((year) => year.name === selectedAcademicYear)) {
      return res.status(404).json({ message: 'Academic year not found.' })
    }
    let sections = []
    let students = []
    if (selectedAcademicYear) {
      const completionRecordFilter = `completion.school_id = ? AND completion.grade_level = 'Grade 12'
        AND completion.academic_year = ?
        AND LOWER(REPLACE(TRIM(completion.semester), ' ', ''))
          IN ('semester2', 'term2', 'semister2')
        AND EXISTS (
          SELECT 1 FROM approved_student_term_summaries completionSummary
          WHERE completionSummary.school_id = completion.school_id
            AND completionSummary.student_id = completion.student_id
            AND completionSummary.academic_year_id = completion.academic_year_id
            AND completionSummary.term_id = completion.term_id
            AND completionSummary.grade_level = completion.grade_level
            AND completionSummary.promotion_status = 'Promoted'
        )`
      const [sectionRows] = await pool.execute(
        `SELECT DISTINCT completion.section_name AS section
         FROM permanent_academic_records completion
         WHERE ${completionRecordFilter}
         ORDER BY completion.section_name`,
        [schoolId, selectedAcademicYear]
      )
      sections = sectionRows.map((row) => row.section).filter(Boolean)

      const sectionFilter = section ? 'AND completion.section_name = ?' : ''
      const searchFilter = search ? `AND (
        student.full_name LIKE ?
        OR CAST(student.id AS CHAR) LIKE ?
        OR account.student_number LIKE ?
        OR student.email LIKE ?
        OR student.guardian_name LIKE ?
        OR student.guardian_phone LIKE ?
        OR student.guardian_email LIKE ?
        OR student.phone_number LIKE ?
        OR student.phone LIKE ?
        OR student.emergency_contact_name LIKE ?
        OR student.emergency_contact_phone LIKE ?
        OR student.emergency_contact LIKE ?
        OR account.email LIKE ?
      )` : ''
      const searchPattern = `%${search}%`
      const [matches] = await pool.execute(
        `SELECT DISTINCT student.id,
                student.full_name AS fullName,
                student.full_name AS name,
                completion.section_name AS section,
                completion.section_name AS sectionName,
                (SELECT historySection.stream
                 FROM school_sections historySection
                 WHERE historySection.school_id = completion.school_id
                   AND historySection.grade_level = completion.grade_level
                   AND historySection.section_name = completion.section_name
                   AND (historySection.academic_year_label = completion.academic_year
                     OR historySection.academic_year_id = completion.academic_year_id)
                 ORDER BY (historySection.academic_year_label = completion.academic_year) DESC,
                          (historySection.academic_year_id = completion.academic_year_id) DESC,
                          historySection.id DESC
                 LIMIT 1) AS stream,
                account.student_number AS studentCode,
                account.student_number AS studentNumber,
                completion.academic_year AS endAcademicYear,
                'Grade 12' AS gradeLevel,
                student.gender AS sex
         FROM students student
         JOIN users account ON account.id = student.user_id AND account.role = 'Student'
         JOIN permanent_academic_records completion
           ON completion.school_id = student.school_id
           AND completion.student_id = student.id
         WHERE student.school_id = ? AND ${completionRecordFilter}
           ${sectionFilter} ${searchFilter}
         ORDER BY student.full_name, completion.section_name, student.id`,
        [
          schoolId,
          schoolId,
          selectedAcademicYear,
          ...(section ? [section] : []),
          ...(search ? Array(13).fill(searchPattern) : []),
        ]
      )
      students = matches
    }
    return res.json({ academicYears, sections, students })
  } catch (error) {
    console.error('Unable to search Registrar transcript students:', error.message)
    return next(error)
  }
}

export async function getRegistrarStudentAcademicRecords(req, res, next) {
  if (!validId(req.params.studentId)) return res.status(400).json({ message: 'Provide a valid student ID.' })
  const academicYear = typeof req.query.academicYear === 'string'
    ? req.query.academicYear.trim() : ''
  const legacyAcademicYearId = req.query.academicYearId
  if (academicYear.length > 30
    || (legacyAcademicYearId !== undefined && !validId(legacyAcademicYearId))) {
    return res.status(400).json({ message: 'Choose a valid academic year.' })
  }
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const academicYears = await loadRegistrarAcademicYearOptions(schoolId)
    let selectedAcademicYear = academicYear
    if (legacyAcademicYearId !== undefined) {
      const [[legacyYear]] = await pool.execute(
        'SELECT name FROM academic_years WHERE id = ? AND school_id = ? LIMIT 1',
        [legacyAcademicYearId, schoolId]
      )
      if (!legacyYear) return res.status(404).json({ message: 'Academic year not found.' })
      selectedAcademicYear = legacyYear.name
    }
    if (selectedAcademicYear && !academicYears.some((year) => year.name === selectedAcademicYear)) {
      return res.status(404).json({ message: 'Academic year not found.' })
    }
    const [[student]] = await pool.execute(
      `SELECT student.id, student.school_id AS schoolId,
              student.full_name AS name, account.student_number AS studentNumber,
              COALESCE(student.grade, student.grade_level) AS gradeLevel,
              student.gender AS sex,
              COALESCE(student.date_of_birth, student.dob) AS dateOfBirth,
              student.registration_date AS admissionDate,
              student.guardian_name AS guardianName,
              student.guardian_phone AS guardianPhone,
              student.address,
              student.photo_path AS photoUrl,
              studentProfile.graduated_at AS leavingDate,
              student.academic_status AS academicStatus, student.status,
              student.section
       FROM students student
       JOIN users account ON account.id = student.user_id AND account.role = 'Student'
       LEFT JOIN student_records studentProfile ON studentProfile.user_id = student.user_id
       WHERE student.school_id = ? AND (student.id = ? OR student.user_id = ?)
       ORDER BY (student.user_id = ?) DESC LIMIT 1`,
      [schoolId, req.params.studentId, req.params.studentId, req.params.studentId]
    )
    if (!student) return res.status(404).json({ message: 'Student record not found.' })
    const [[school]] = await pool.execute(
      `SELECT name AS school_name, code AS school_code, address, region, zone, wereda,
              contact, contact_details, logo_path,
              COALESCE(school_stamp_url, stamp_path, stamp_url) AS school_stamp_url
       FROM schools
       WHERE id = ? LIMIT 1`,
      [schoolId]
    )
    const records = selectedAcademicYear
      ? await loadPermanentRecords(schoolId, student.id, selectedAcademicYear)
      : await loadPermanentRecords(schoolId, student.id)
    const [priorRecords, signatories] = await Promise.all([
      loadPriorSchoolTranscriptRecords(pool, schoolId, student.id, selectedAcademicYear || null),
      getActiveSchoolSignatories(pool, schoolId),
    ])
    return res.json({
      student,
      school: school ? { ...school, signatories } : null,
      academicYear: selectedAcademicYear || null,
      records,
      priorRecords,
    })
  } catch (error) {
    console.error('Unable to load Registrar academic archive:', error.message)
    return next(error)
  }
}

export async function markRegistrarStudentTransferredOut(req, res, next) {
  if (!validId(req.params.studentId)) return res.status(400).json({ message: 'Provide a valid student ID.' })
  let connection
  try {
    const schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[student]] = await connection.execute(
      `SELECT student.id, student.user_id AS userId
       FROM students student
       JOIN users account ON account.id = student.user_id
         AND account.school_id = student.school_id AND account.role = 'Student'
       WHERE student.school_id = ? AND (student.id = ? OR student.user_id = ?)
       ORDER BY (student.id = ?) DESC LIMIT 1 FOR UPDATE`,
      [schoolId, req.params.studentId, req.params.studentId, req.params.studentId]
    )
    if (!student) {
      await connection.rollback()
      return res.status(404).json({ message: 'Student record not found.' })
    }
    await markStudentTransferredOut(connection, schoolId, student)
    await connection.commit()
    return res.json({ message: 'Student marked as officially transferred out.' })
  } catch (error) {
    if (connection) await connection.rollback()
    console.error('Unable to mark Registrar student as transferred out:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function publishRegistrarSectionSubmission(req, res) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid submission ID.' })
  let connection
  let schoolId
  try {
    schoolId = await getRegistrarSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[submission]] = await connection.execute(
      `SELECT submission.id, submission.status, submission.section_id AS sectionId,
              submission.academic_year_id AS academicYearId, submission.term_id AS termId,
              submission.approved_by AS approvedBy, submission.approved_at AS approvedAt,
              submission.approved_by_role AS approvedByRole,
              submission.delegated_by_user_id AS delegatedByUserId,
              submission.approval_delegation_id AS approvalDelegationId,
              submission.approval_context AS approvalContext,
              submission.approval_school_code AS schoolCode,
              submission.approval_school_address AS schoolAddress,
              submission.approval_school_region AS schoolRegion,
              submission.approval_school_zone AS schoolZone,
              submission.approval_school_wereda AS schoolWereda,
              submission.approval_school_contact AS schoolContact,
              COALESCE(submission.approved_by_name, submission.approval_name) AS approvedByName,
              submission.approval_name AS principalName,
              EXISTS (
                SELECT 1 FROM section_result_approval_history approvalHistory
                WHERE approvalHistory.submission_id = submission.id
                  AND approvalHistory.school_id = submission.school_id
              ) AS hasApprovalHistory,
              COALESCE(submission.approval_school_name, school.name) AS schoolName, year.name AS academicYear,
              term.name AS semester
       FROM section_result_submissions submission
       JOIN schools school ON school.id = submission.school_id
       JOIN academic_years year ON year.id = submission.academic_year_id
       JOIN academic_terms term ON term.id = submission.term_id
       JOIN users submitter ON submitter.id = submission.submitted_by
         AND ${sectionResultSubmitterScope}
       WHERE submission.id = ? AND submission.school_id = ? FOR UPDATE`,
      [req.params.id, schoolId]
    )
    if (!submission) {
      await connection.rollback()
      return res.status(404).json({ message: 'Submitted section results not found.' })
    }
    if (!canTransitionSectionResultStatus(submission.status, 'published')
      || !submission.approvedBy || !submission.approvedAt
      || !['Principal', 'Vice Principal'].includes(submission.approvedByRole)
      || !submission.hasApprovalHistory) {
      await connection.rollback()
      return res.status(409).json({ message: 'Principal approval is required before the Registrar can archive these results.' })
    }
    const bundle = await loadSectionResultBundle(
      connection, submission.sectionId, schoolId,
      submission.academicYearId, submission.termId
    )
    if (!bundle?.complete) {
      await connection.rollback()
      return res.status(409).json({ message: 'These section results are incomplete and cannot be archived.' })
    }
    await saveRegistrarTermSummaries(connection, schoolId, submission, bundle)
    const subjectByAssignment = new Map(bundle.subjects.map((subject) => [
      Number(subject.assignmentId), subject.subject,
    ]))
    const recordsByStudent = bundle.students.map((student) => {
      const studentResults = student.results.map((result) => {
        const total = Number(result.total100)
        const gradePoint = total >= 90 ? 4 : total >= 80 ? 3 : total >= 70 ? 2 : total >= 60 ? 1 : 0
        return { ...result, gradePoint, subject: subjectByAssignment.get(Number(result.assignmentId)) }
      })
      return {
        student,
        results: studentResults,
        pointsTotal: studentResults.reduce((sum, result) => sum + result.gradePoint, 0),
      }
    })
    for (const { student, results, pointsTotal } of recordsByStudent) {
      const [[history]] = await connection.execute(
        `SELECT COALESCE(SUM(grade_point), 0) AS pointTotal, COUNT(*) AS courseCount
         FROM permanent_academic_records
         WHERE school_id = ? AND student_id = ?`,
        [schoolId, student.id]
      )
      const sgpa = Math.round(pointsTotal / results.length * 100) / 100
      const cgpa = Math.round(
        (Number(history.pointTotal) + pointsTotal)
          / (Number(history.courseCount) + results.length) * 100
      ) / 100
      for (const result of results) {
        await connection.execute(
          `INSERT INTO permanent_academic_records
            (school_id, student_id, student_name, student_number, grade_level, section_name,
             assignment_id, subject, academic_year_id, term_id, academic_year, semester,
             assessment_40, final_60, total_100, grade_point, sgpa, cgpa, school_name,
             school_code, school_address, school_region, school_zone, school_wereda, school_contact,
             principal_name, approved_by_name, homeroom_teacher_name, approved_by, approved_at,
             approved_by_role, delegated_by_user_id, approval_delegation_id, approval_context,
             source_submission_id, archived_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [schoolId, student.id, student.name, student.studentNumber || null,
            bundle.section.gradeLevel, bundle.section.sectionName, result.assignmentId,
            result.subject, submission.academicYearId, submission.termId,
            submission.academicYear, submission.semester, result.assessment40,
            result.final60, result.total100, result.gradePoint, sgpa, cgpa,
            submission.schoolName, submission.schoolCode, submission.schoolAddress,
            submission.schoolRegion, submission.schoolZone, submission.schoolWereda,
            submission.schoolContact,
            submission.principalName || null, submission.approvedByName || null,
            bundle.section.homeroomTeacherName || null,
            submission.approvedBy, submission.approvedAt,
            submission.approvedByRole, submission.delegatedByUserId,
            submission.approvalDelegationId, submission.approvalContext,
            submission.id, req.user.id]
        )
      }
    }
    let promotedCount = 0
    const [[finalTerm]] = await connection.execute(
      `SELECT id FROM academic_terms
       WHERE school_id = ? AND academic_year_id = ?
         AND LOWER(REPLACE(TRIM(name), ' ', '')) IN ('semester2', 'term2', 'semister2')
       ORDER BY start_date DESC, id DESC LIMIT 1`,
      [schoolId, submission.academicYearId]
    )
    if (Number(finalTerm?.id) === Number(submission.termId)) {
      const nextGradeByGrade = { 'Grade 9': 'Grade 10', 'Grade 10': 'Grade 11', 'Grade 11': 'Grade 12' }
      for (const { student } of recordsByStudent) {
        const [[annual]] = await connection.execute(
          `SELECT annual_average_100 AS average, promotion_status AS promotionStatus
           FROM approved_student_term_summaries
           WHERE school_id = ? AND student_id = ? AND academic_year_id = ?
             AND term_id = ? LIMIT 1`,
          [schoolId, student.id, submission.academicYearId, submission.termId]
        )
        if (!annual || !['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'].includes(bundle.section.gradeLevel)) continue
        const promoted = annual.promotionStatus === 'Promoted'
        if (bundle.section.gradeLevel === 'Grade 12') {
          if (promoted) {
            await connection.execute(
              `UPDATE students
               SET academic_status = 'Completed Grade 12', status = 'Archived',
                   section = NULL, section_id = NULL, section_status = 'Completed Grade 12',
                   enrollment_year_id = NULL
               WHERE id = ? AND school_id = ?`,
              [student.id, schoolId]
            )
          } else {
            await connection.execute(
              `UPDATE students
               SET academic_status = 'Repeating Grade 12', section = NULL, section_id = NULL,
                   status = 'Unassigned', section_status = 'Pending Re-Enrollment',
                   enrollment_year_id = NULL, promoted_from_year_id = ?
               WHERE id = ? AND school_id = ?`,
              [submission.academicYearId, student.id, schoolId]
            )
          }
        } else {
          const nextGrade = promoted
            ? nextGradeByGrade[bundle.section.gradeLevel]
            : bundle.section.gradeLevel
          const academicStatus = promoted ? `Promoted to ${nextGrade}` : `Repeating ${bundle.section.gradeLevel}`
          await connection.execute(
            `UPDATE students
             SET grade = ?, grade_level = ?, section = NULL, section_id = NULL,
                 status = 'Unassigned', academic_status = ?,
                 section_status = 'Pending Re-Enrollment',
                 enrollment_year_id = NULL, promoted_from_year_id = ?
             WHERE id = ? AND school_id = ?`,
            [nextGrade, nextGrade, academicStatus, submission.academicYearId, student.id, schoolId]
          )
          await connection.execute(
            `UPDATE users SET grade_level = ? WHERE id = ? AND school_id = ? AND role = 'Student'`,
            [nextGrade, student.userId, schoolId]
          )
          await connection.execute(
            `UPDATE student_records
             SET section = NULL, status = 'Unassigned'
             WHERE user_id = ?`,
            [student.userId]
          )
        }
        if (promoted && bundle.section.gradeLevel !== 'Grade 12') promotedCount += 1
      }
    }
    await connection.execute(
      `UPDATE section_result_submissions
       SET status = 'published', published_by = ?, published_at = CURRENT_TIMESTAMP
       WHERE id = ? AND school_id = ?`,
      [req.user.id, submission.id, schoolId]
    )
    await connection.commit()
    return res.json({
      message: 'Results permanently archived and GPA calculated.',
      status: 'published',
      studentCount: recordsByStudent.length,
      recordCount: recordsByStudent.reduce((count, item) => count + item.results.length, 0),
      promotedCount,
    })
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback()
      } catch (rollbackError) {
        console.error('Unable to roll back Registrar section archival transaction:', {
          code: rollbackError.code,
          errno: rollbackError.errno,
          sqlState: rollbackError.sqlState,
          message: rollbackError.message,
          stack: rollbackError.stack,
        })
      }
    }
    console.error('Unable to publish Registrar section results:', {
      submissionId: req.params.id,
      schoolId,
      code: error.code,
      errno: error.errno,
      sqlState: error.sqlState,
      message: error.message,
      stack: error.stack,
    })
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        message: 'Some results for this section have already been archived. Refresh the Registrar results list before retrying.',
      })
    }
    if (error.code === 'ER_BAD_FIELD_ERROR' || error.code === 'ER_NO_SUCH_TABLE') {
      return res.status(503).json({
        message: 'The results archive is missing a required database update. Please contact your system administrator.',
      })
    }
    if (error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT' || error.code === 'PROTOCOL_CONNECTION_LOST') {
      return res.status(503).json({
        message: 'The database could not be reached. No results were archived; please try again.',
      })
    }
    return res.status(500).json({
      message: 'Unable to archive these results. Refresh the results list before retrying or contact your system administrator.',
    })
  } finally {
    connection?.release()
  }
}

export async function saveTeacherClassGrades(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid assigned class ID.' })
  const rows = req.body?.grades
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) {
    return res.status(400).json({ message: 'Submit between 1 and 500 student marks rows.' })
  }
  const studentIds = rows.map((row) => row?.studentId)
  if (studentIds.some((id) => !validId(id)) || new Set(studentIds.map(Number)).size !== studentIds.length) {
    return res.status(400).json({ message: 'Each marks row must have a unique valid student ID.' })
  }
  const scores = rows.map((row) => ({
    studentId: Number(row.studentId),
    assessment40: parseMark(row.assessment40, 40),
    final60: parseMark(row.final60, 60),
  }))
  if (scores.some((row) => row.assessment40 === null || row.final60 === null)) {
    return res.status(400).json({
      message: 'Assessment marks must be 0–40 and Final marks must be 0–60, with at most two decimal places.',
    })
  }
  if (scores.some((row) => !isValidMarkPair(row.assessment40, row.final60))) {
    return res.status(400).json({ message: 'Total marks must not exceed 100.' })
  }

  let connection
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context) return res.status(403).json({ message: 'Your teacher account is not assigned to a school.' })
    if (!context.period) return res.status(409).json({ message: 'An active academic year and term must be configured before marks entry.' })
    const classAssignment = await getTeacherClassAssignment(
      pool, context, req.params.id
    )
    if (!classAssignment) return res.status(404).json({ message: 'Assigned class not found.' })
    if (!await canUnitLeaderAccessSection(context, req.user.id, classAssignment.sectionId)) {
      return res.status(403).json({ message: 'This class is not assigned to you as Unit Leader.' })
    }
    const sectionNameAliases = getSectionNameAliases(classAssignment.gradeLevel, classAssignment.sectionName)
    const sectionNamePlaceholders = sectionNameAliases.map(() => '?').join(', ')
    const sectionMembers = await getSectionYearMembers(
      pool, context.schoolId, context.period, classAssignment
    )
    const carriedStudentIds = sectionMembers.map((student) => Number(student.studentId))
    const carriedStudentClause = carriedStudentIds.length
      ? `OR student.id IN (${carriedStudentIds.map(() => '?').join(', ')})`
      : ''
    const placeholders = studentIds.map(() => '?').join(', ')
    connection = await pool.getConnection()
    await connection.beginTransaction()
    if (!await canUnitLeaderAccessSection(context, req.user.id, classAssignment.sectionId, connection, true)) {
      await connection.rollback()
      return res.status(403).json({ message: 'This class is not assigned to you as Unit Leader.' })
    }
    await connection.execute(
      'SELECT id FROM school_sections WHERE id = ? AND school_id = ? FOR UPDATE',
      [classAssignment.sectionId, context.schoolId]
    )
    const [[currentAssignment]] = await connection.execute(
      `SELECT id FROM section_subject_teachers
       WHERE school_id = ? AND academic_year_id = ? AND section_id = ?
         AND subject_id = ? AND teacher_id = ? FOR UPDATE`,
      [context.schoolId, context.period.academicYearId, classAssignment.assignmentSectionId,
        classAssignment.subjectId, context.teacherId]
    )
    if (!currentAssignment) {
      await connection.rollback()
      return res.status(404).json({ message: 'This subject is no longer assigned to you for the active academic year.' })
    }
    const workflow = await getTeacherMarksWorkflow(connection, classAssignment, context)
    if (workflow.locked || workflow.isSubmittedToUnitLeader) {
      await connection.rollback()
      return res.status(423).json({
        message: `Marks are locked: ${workflow.workflowStatus}.`,
        workflowStatus: workflow.workflowStatus,
      })
    }
    const [enrolledStudents] = await connection.execute(
      `SELECT student.id AS id
       FROM students student
       JOIN users account ON account.id = student.user_id
         AND account.role = 'Student' AND account.is_active = TRUE
       WHERE student.school_id = ? AND (
         (student.status = 'Active'
           AND student.section_status = 'Confirmed / Enrolled'
           AND student.enrollment_year_id = ?
           AND ${normalizeGradeSql('COALESCE(student.grade, student.grade_level)')} = ${normalizeGradeSql('?')}
           AND (student.section_id = ? OR student.section IN (${sectionNamePlaceholders})))
         ${carriedStudentClause}
       )
         AND student.id IN (${placeholders})`,
      [context.schoolId, context.period?.academicYearId ?? null,
        classAssignment.gradeLevel, classAssignment.sectionId, ...sectionNameAliases,
        ...carriedStudentIds, ...studentIds]
    )
    if (enrolledStudents.length !== studentIds.length) {
      await connection.rollback()
      return res.status(400).json({ message: 'One or more students are not active members of this assigned class.' })
    }
    let marksChanged = false
    for (const grade of scores) {
      const total100 = Math.round((grade.assessment40 + grade.final60) * 100) / 100
      const [[existingGrade]] = await connection.execute(
        `SELECT assessment_40 AS assessment40, final_60 AS final60
         FROM student_grades
         WHERE assignment_id = ? AND student_id = ? AND school_id = ?
           AND academic_year_id = ? AND term_id = ?
         FOR UPDATE`,
        [
          classAssignment.id,
          grade.studentId,
          context.schoolId,
          context.period.academicYearId,
          context.period.termId,
        ]
      )
      if (!existingGrade
        || existingGrade.assessment40 === null
        || existingGrade.final60 === null
        || Number(existingGrade.assessment40) !== grade.assessment40
        || Number(existingGrade.final60) !== grade.final60) {
        marksChanged = true
      }
      await connection.execute(
        `INSERT INTO student_grades
          (assignment_id, student_id, school_id, academic_year_id, term_id,
           assessment_40, final_60, total_100, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE assessment_40 = VALUES(assessment_40),
           final_60 = VALUES(final_60), total_100 = VALUES(total_100), updated_by = VALUES(updated_by)`,
        [classAssignment.id, grade.studentId, context.schoolId,
          context.period.academicYearId, context.period.termId,
          grade.assessment40, grade.final60, total100, req.user.id]
      )
    }
    if (marksChanged) {
      await markSubjectSubmissionNeedsResubmission(connection, classAssignment, context)
    }
    await connection.commit()
    return res.json({ saved: scores.length, academicYear: context.period.academicYear, semester: context.period.semester })
  } catch (error) {
    if (connection) await connection.rollback()
    console.error('Unable to save teacher grades:', error.message)
    return res.status(503).json({ message: 'Unable to save marks. Check the teacher workspace database setup and try again.' })
  } finally {
    connection?.release()
  }
}

export async function deleteTeacherClassGrade(req, res, next) {
  if (!validId(req.params.id) || !validId(req.params.studentId)) {
    return res.status(400).json({ message: 'Provide a valid assigned class ID and student ID.' })
  }
  let connection
  try {
    const context = await getTeacherContext(req.user, req)
    if (!context) return res.status(403).json({ message: 'Your teacher account is not assigned to a school.' })
    if (!context.period) return res.status(409).json({ message: 'An active academic year and term must be configured before managing marks.' })
    const classAssignment = await getTeacherClassAssignment(
      pool, context, req.params.id
    )
    if (!classAssignment) return res.status(404).json({ message: 'Assigned class not found.' })
    if (!await canUnitLeaderAccessSection(context, req.user.id, classAssignment.sectionId)) {
      return res.status(403).json({ message: 'This class is not assigned to you as Unit Leader.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    if (!await canUnitLeaderAccessSection(context, req.user.id, classAssignment.sectionId, connection, true)) {
      await connection.rollback()
      return res.status(403).json({ message: 'This class is not assigned to you as Unit Leader.' })
    }
    await connection.execute(
      'SELECT id FROM school_sections WHERE id = ? AND school_id = ? FOR UPDATE',
      [classAssignment.sectionId, context.schoolId]
    )
    const [[currentAssignment]] = await connection.execute(
      `SELECT id FROM section_subject_teachers
       WHERE school_id = ? AND academic_year_id = ? AND section_id = ?
         AND subject_id = ? AND teacher_id = ? FOR UPDATE`,
      [context.schoolId, context.period.academicYearId, classAssignment.assignmentSectionId,
        classAssignment.subjectId, context.teacherId]
    )
    if (!currentAssignment) {
      await connection.rollback()
      return res.status(404).json({ message: 'This subject is no longer assigned to you for the active academic year.' })
    }
    const workflow = await getTeacherMarksWorkflow(connection, classAssignment, context)
    if (workflow.locked || workflow.isSubmittedToUnitLeader) {
      await connection.rollback()
      return res.status(423).json({
        message: `Marks are locked: ${workflow.workflowStatus}.`,
        workflowStatus: workflow.workflowStatus,
      })
    }
    const [result] = await connection.execute(
      `DELETE FROM student_grades
       WHERE assignment_id = ? AND student_id = ? AND school_id = ?
         AND academic_year_id = ? AND term_id = ?`,
      [classAssignment.id, req.params.studentId, context.schoolId,
        context.period.academicYearId, context.period.termId]
    )
    if (!result.affectedRows) {
      await connection.rollback()
      return res.status(404).json({ message: 'No result exists for this student in the active semester.' })
    }
    await markSubjectSubmissionNeedsResubmission(connection, classAssignment, context)
    await connection.commit()
    return res.json({ message: 'Student result deleted.' })
  } catch (error) {
    if (connection) await connection.rollback()
    console.error('Unable to delete teacher grade:', error.message)
    return next(error)
  } finally {
    connection?.release()
  }
}