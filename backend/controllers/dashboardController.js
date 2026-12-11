import bcrypt from 'bcryptjs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { Readable } from 'node:stream'
import ExcelJS from 'exceljs'
import { pool } from '../config/db.js'
import { deletePublicUpload, deleteUploadedFile } from '../utils/uploadedFileStorage.js'
import { DEFAULT_TEMPORARY_PASSWORD } from '../utils/accountDefaults.js'
import { getAcademicPeriodWorkflowState } from '../utils/academicPeriodWorkflow.js'
import { getActiveAcademicPeriod } from '../utils/activeAcademicPeriod.js'
import { recordActivity } from '../utils/activityLog.js'
import { hasActingPrincipalAuthority } from './resultApprovalController.js'
import { getCurrentYearSectionAssignments } from '../utils/currentYearSectionAssignments.js'
import {
  selectAcademicSemester,
  selectPreviousArchivedAcademicYear,
  selectPreviousAcademicYearPeriod,
} from '../utils/reEnrollmentAcademicPeriod.js'
import {
  getArchivedReEnrollmentProgression,
  getReEnrollmentProgression,
  nextGradeByGrade,
} from '../utils/reEnrollmentProgression.js'
import { evaluateAnnualPromotion } from '../../shared/promotionRules.js'
import { normalizeStudentBirthDetails } from '../../shared/studentAge.js'
import { parseFlexibleDate } from '../../shared/ethiopianCalendar.js'

const studentGrades = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']
const confirmedEnrollmentSql = `LOWER(TRIM(CONVERT(section_status USING utf8mb4) COLLATE utf8mb4_unicode_ci))
  COLLATE utf8mb4_unicode_ci IN ('confirmed / enrolled', 'confirmed', 'enrolled')`
const transferredOutStatusSql = `LOWER(TRIM(COALESCE(CONVERT(student.academic_status USING utf8mb4)
  COLLATE utf8mb4_unicode_ci, ''))) IN ('transferred', 'transferred out')
  OR LOWER(TRIM(COALESCE(CONVERT(student.section_status USING utf8mb4)
  COLLATE utf8mb4_unicode_ci, ''))) IN ('transferred', 'transferred out')`
const academicTransitionWarning = 'School Admin must first set and activate the new Academic Year and Semester 1 in Academic Infrastructure before student re-enrollment or section allocation can proceed.'
const semesterOneWorkflowMessage = 'New student check-in and section allocation are available in Semester 1. Existing section assignments remain active across semesters in the same academic year.'

function isTransferredOut(student) {
  return ['transferred', 'transferred out'].includes(
    String(student?.academicStatus || '').trim().toLowerCase()
  ) || ['transferred', 'transferred out'].includes(
    String(student?.sectionStatus || '').trim().toLowerCase()
  )
}

function normalizedGradeSql(expression) {
  const value = `CONVERT(${expression} USING utf8mb4) COLLATE utf8mb4_unicode_ci`
  return `CONVERT(CASE UPPER(TRIM(${value}))
    WHEN '9' THEN 'Grade 9' WHEN 'GRADE 9' THEN 'Grade 9'
    WHEN '10' THEN 'Grade 10' WHEN 'GRADE 10' THEN 'Grade 10'
    WHEN '11' THEN 'Grade 11' WHEN 'GRADE 11' THEN 'Grade 11'
    WHEN '12' THEN 'Grade 12' WHEN 'GRADE 12' THEN 'Grade 12'
    ELSE TRIM(${value}) END USING utf8mb4) COLLATE utf8mb4_unicode_ci`
}

function collatedTextSql(expression) {
  return `CONVERT(${expression} USING utf8mb4) COLLATE utf8mb4_unicode_ci`
}

function normalizedTextSql(expression) {
  return `LOWER(TRIM(${collatedTextSql(expression)}))`
}

function finalizedSubmissionStatusSql(alias = 'submission') {
  return `${normalizedTextSql(`${alias}.status`)}
    IN ('published', 'principal_approved', 'archived')`
}

function sameGradeLevel(left, right) {
  const normalize = (value) => String(value ?? '')
    .trim().toLowerCase().replace(/^grade\s*/, '')
  return normalize(left) === normalize(right)
}

function studentGradeExpression(alias = 'student', fallbackExpression = null) {
  const grade = collatedTextSql(`${alias}.grade`)
  const gradeLevel = collatedTextSql(`${alias}.grade_level`)
  const fallback = fallbackExpression ? `, ${collatedTextSql(fallbackExpression)}` : ''
  return `COALESCE(NULLIF(${grade}, _utf8mb4'' COLLATE utf8mb4_unicode_ci), ${gradeLevel}${fallback})`
}

function currentTermSections(rows, termId) {
  const sectionsByName = new Map()
  for (const section of rows) {
    const key = `${section.gradeLevel}\u0000${section.sectionName}`
    const current = sectionsByName.get(key)
    const isCurrentTerm = Number(section.academicTermId) === Number(termId)
    const currentIsCurrentTerm = Number(current?.academicTermId) === Number(termId)
    if (!current || (isCurrentTerm && !currentIsCurrentTerm)
      || (isCurrentTerm === currentIsCurrentTerm && Number(section.id) > Number(current.id))) {
      sectionsByName.set(key, section)
    }
  }
  return [...sectionsByName.values()]
}

async function getConfiguredAcademicOptions(executor = pool, schoolId = null) {
  const yearScope = schoolId ? ' WHERE school_id = ?' : ''
  const scopeValues = schoolId ? [schoolId] : []
  const [configuredYears] = await executor.execute(
    `SELECT name FROM academic_years${yearScope}
     ORDER BY is_active DESC, start_date DESC`,
    scopeValues
  )
  const activePeriod = schoolId ? await getCurrentAcademicPeriod(executor, schoolId) : null
  const [activeSections] = await executor.execute(
    `SELECT id, grade_level AS gradeLevel, section_name AS sectionName,
            academic_term_id AS academicTermId
     FROM school_sections WHERE is_active = TRUE AND school_id = ? AND academic_year_id = ?
     ORDER BY grade_level, section_name, academic_term_id DESC, id DESC`,
    activePeriod ? [schoolId, activePeriod.academicYearId] : [schoolId, -1]
  )
  return {
    years: configuredYears.map((row) => row.name),
    sections: activePeriod ? currentTermSections(activeSections, activePeriod.termId)
      .map(({ gradeLevel, sectionName }) => ({ gradeLevel, sectionName })) : [],
  }
}

async function getActiveSectionId(executor, schoolId, grade, sectionName, preferredSectionId = null) {
  if (!sectionName) return null
  const period = await getCurrentAcademicPeriod(executor, schoolId)
  if (!period) return null
  const [[section]] = await executor.execute(
    `SELECT section.id FROM school_sections section
     WHERE section.school_id = ?
       AND ${collatedTextSql('section.grade_level')} = ${collatedTextSql('?')}
       AND ${collatedTextSql('section.section_name')} = ${collatedTextSql('?')}
       AND section.is_active = TRUE AND section.academic_year_id = ?
     ORDER BY (section.academic_term_id = ?) DESC,
              (section.id = ?) DESC, section.academic_term_id DESC, section.id DESC
     LIMIT 1`,
    [schoolId, grade, sectionName, period.academicYearId, period.termId, preferredSectionId]
  )
  return section?.id ?? null
}

async function getCurrentAcademicPeriod(executor, schoolId) {
  return getActiveAcademicPeriod(executor, schoolId)
}

function isSemesterOne(period) {
  return getAcademicPeriodWorkflowState(period).semesterOneWorkflowOpen
}

function hasConfirmedCurrentYearCheckIn(student, period) {
  const confirmed = ['confirmed / enrolled', 'confirmed', 'enrolled']
    .includes(String(student?.sectionStatus || '').trim().toLowerCase())
  return confirmed && (student?.gradeLevel === 'Grade 9'
    || Number(student?.promotedFromYearId) !== Number(period?.academicYearId))
}

async function getPreviousAcademicYear(executor, schoolId, period) {
  const [periodColumns] = await executor.execute(
    `SELECT LOWER(CONVERT(table_name USING utf8mb4)) COLLATE utf8mb4_unicode_ci AS tableName,
            LOWER(CONVERT(column_name USING utf8mb4)) COLLATE utf8mb4_unicode_ci AS columnName
     FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND LOWER(CONVERT(table_name USING utf8mb4)) COLLATE utf8mb4_unicode_ci
         IN ('academic_years', 'academic_terms')
       AND LOWER(CONVERT(column_name USING utf8mb4)) COLLATE utf8mb4_unicode_ci
         IN ('start_year', 'end_year', 'semester_number')`
  )
  const columnsByTable = new Map()
  for (const column of periodColumns) {
    const columns = columnsByTable.get(column.tableName) || new Set()
    columns.add(column.columnName)
    columnsByTable.set(column.tableName, columns)
  }
  const yearColumns = columnsByTable.get('academic_years') || new Set()
  const termColumns = columnsByTable.get('academic_terms') || new Set()
  const yearNumberColumns = [
    ...(yearColumns.has('start_year') ? [', start_year AS startYear'] : []),
    ...(yearColumns.has('end_year') ? [', end_year AS endYear'] : []),
  ].join('')
  const [years] = await executor.execute(
    `SELECT id, name, start_date AS startDate, end_date AS endDate${yearNumberColumns}
     FROM academic_years
     WHERE school_id = ?
     ORDER BY start_date DESC, id DESC`,
    [schoolId]
  )
  const semesterNumberColumn = termColumns.has('semester_number')
    ? ', term.semester_number AS semesterNumber' : ''
  const [terms] = await executor.execute(
    `SELECT term.id, term.name, term.academic_year_id AS academicYearId,
            term.start_date AS startDate, year.name AS academicYear,
            year.start_date AS academicYearStartDate, year.end_date AS academicYearEndDate
            ${semesterNumberColumn}
     FROM academic_terms term
     JOIN academic_years year
       ON year.id = term.academic_year_id AND year.school_id = term.school_id
     WHERE term.school_id = ?
     ORDER BY term.start_date, term.id`,
    [schoolId]
  )
  const academicYearPeriod = selectPreviousAcademicYearPeriod(years, terms, period)
  if (academicYearPeriod?.termId) return academicYearPeriod

  const [archivedTerms] = await executor.execute(
    `SELECT academic_year AS academicYear, academic_year_id AS academicYearId,
            term_id AS termId, semester
     FROM permanent_academic_records
     WHERE school_id = ?
     GROUP BY academic_year, academic_year_id, term_id, semester
     ORDER BY academic_year, term_id`,
    [schoolId]
  )
  const archivedYear = selectPreviousArchivedAcademicYear(
    archivedTerms.map((term) => ({
      name: term.academicYear,
      academicYearId: Number(term.academicYearId),
    })),
    period
  )
  if (!archivedYear) return academicYearPeriod
  const archivedYearTerms = archivedTerms
    .filter((term) => term.academicYear === archivedYear.name)
    .map((term) => ({ id: Number(term.termId), name: term.semester }))
  const semesterOne = selectAcademicSemester(archivedYearTerms, 1)
  const semesterTwo = selectAcademicSemester(archivedYearTerms, 2)
  return {
    ...archivedYear,
    id: Number(archivedYear.academicYearId),
    semesterOneTermId: semesterOne ? Number(semesterOne.id) : null,
    termId: semesterTwo ? Number(semesterTwo.id) : null,
    semesterTwoStartDate: null,
  }
}

async function getPriorYearPromotionDecision(executor, schoolId, previousYear, studentId) {
  const decisions = await getPriorYearPromotionDecisions(executor, schoolId, previousYear)
  return decisions.get(Number(studentId)) || null
}

async function getPriorYearPromotionDecisions(executor, schoolId, previousYear) {
  const [summaries] = await executor.execute(
    `SELECT summary.student_id AS studentId,
            ${normalizedGradeSql('summary.grade_level')} AS priorGradeLevel,
            CASE ${normalizedTextSql('summary.promotion_status')}
              WHEN 'promoted' THEN 'Promoted'
              WHEN 'retained' THEN 'Retained'
            END AS promotionStatus,
            summary.annual_average_100 AS priorYearAverage
     FROM approved_student_term_summaries summary
     JOIN section_result_submissions submission
       ON submission.id = summary.submission_id
      AND submission.school_id = summary.school_id
      AND ${finalizedSubmissionStatusSql()}
     WHERE summary.school_id = ? AND summary.academic_year_id = ?
       AND summary.term_id = ?
       AND EXISTS (
         SELECT 1 FROM permanent_academic_records archived
         WHERE archived.school_id = summary.school_id
           AND archived.student_id = summary.student_id
           AND archived.source_submission_id = summary.submission_id
           AND ${collatedTextSql('archived.academic_year')}
             = ${collatedTextSql('?')}
       )`,
    [schoolId, previousYear.id, previousYear.termId, previousYear.name]
  )
  const [archivedMarks] = await executor.execute(
    `SELECT record.student_id AS studentId,
            record.term_id AS termId,
            ${normalizedGradeSql('record.grade_level')} AS priorGradeLevel,
            subject.id AS subjectId,
            AVG(record.total_100) AS total
     FROM permanent_academic_records record
     JOIN section_result_submissions submission
       ON submission.id = record.source_submission_id
      AND submission.school_id = record.school_id
      AND ${finalizedSubmissionStatusSql()}
     JOIN school_subjects subject
       ON subject.school_id = record.school_id
      AND ${normalizedTextSql('subject.name')} = ${normalizedTextSql('record.subject')}
     WHERE record.school_id = ? AND record.academic_year_id = ?
       AND record.term_id IN (?, ?)
       AND ${collatedTextSql('record.academic_year')} = ${collatedTextSql('?')}
     GROUP BY record.student_id, record.term_id,
              ${normalizedGradeSql('record.grade_level')}, subject.id`,
    [schoolId, previousYear.id, previousYear.semesterOneTermId,
      previousYear.termId, previousYear.name]
  )
  const decisions = new Map()
  for (const summary of summaries) {
    decisions.set(Number(summary.studentId), {
      priorGradeLevel: summary.priorGradeLevel,
      promotionStatus: summary.promotionStatus,
      priorYearAverage: summary.priorYearAverage === null
        || summary.priorYearAverage === undefined
        || summary.priorYearAverage === ''
        ? null : Number(summary.priorYearAverage),
      marksBySubject: new Map(),
    })
  }
  for (const mark of archivedMarks) {
    const studentId = Number(mark.studentId)
    const decision = decisions.get(studentId) || {
      priorGradeLevel: null,
      promotionStatus: null,
      priorYearAverage: null,
      marksBySubject: new Map(),
    }
    if (!decision.priorGradeLevel || Number(mark.termId) === Number(previousYear.termId)) {
      decision.priorGradeLevel = mark.priorGradeLevel
    }
    const subjectMarks = decision.marksBySubject.get(Number(mark.subjectId)) || {}
    if (Number(mark.termId) === Number(previousYear.semesterOneTermId)) {
      subjectMarks.semester1 = Number(mark.total)
    } else if (Number(mark.termId) === Number(previousYear.termId)) {
      subjectMarks.semester2 = Number(mark.total)
    }
    decision.marksBySubject.set(Number(mark.subjectId), subjectMarks)
    decisions.set(studentId, decision)
  }
  for (const [studentId, decision] of decisions) {
    const grade = String(decision.priorGradeLevel || '')
    if (!studentGrades.includes(grade)) {
      decisions.delete(studentId)
      continue
    }
    const annualDecision = evaluateAnnualPromotion([...decision.marksBySubject.values()])
    if (annualDecision.complete) {
      if (!['Promoted', 'Retained'].includes(decision.promotionStatus)) {
        decision.promotionStatus = annualDecision.promotionStatus
      }
      if (!Number.isFinite(decision.priorYearAverage)) {
        decision.priorYearAverage = annualDecision.average
      }
    }
    if (!['Promoted', 'Retained'].includes(decision.promotionStatus)
      || (decision.promotionStatus === 'Promoted' && grade === 'Grade 12')) {
      decisions.delete(studentId)
      continue
    }
    decision.targetGradeLevel = decision.promotionStatus === 'Promoted'
      ? nextGradeByGrade[grade] : grade
    decision.academicStatus = decision.promotionStatus === 'Promoted'
      ? `Promoted to ${nextGradeByGrade[grade]}`
      : `Repeating ${grade}`
    delete decision.marksBySubject
  }
  return decisions
}

function sendAcademicTransitionRequired(res, period) {
  return res.status(409).json({
    code: 'ACADEMIC_TRANSITION_REQUIRED',
    message: academicTransitionWarning,
    academicPeriodAvailable: false,
    semesterOneWorkflowOpen: false,
    academicYear: period?.academicYear ?? null,
    semester: period?.semester ?? null,
  })
}

function sendSemesterOneWorkflowRequired(res, period) {
  return res.status(409).json({
    code: 'SEMESTER_ONE_REQUIRED',
    message: semesterOneWorkflowMessage,
    academicPeriodAvailable: true,
    semesterOneWorkflowOpen: false,
    academicYear: period?.academicYear ?? null,
    semester: period?.semester ?? null,
  })
}

async function removeUploadedPhoto(file) {
  if (!file) return
  try {
    await deleteUploadedFile(file.storageKey || file.path)
  } catch (error) {
    console.error('Unable to remove unreferenced student photo:', error.message)
  }
}

async function removeStoredStudentPhoto(photoUrl) {
  try {
    await deletePublicUpload(photoUrl)
  } catch (error) {
    console.error('Unable to remove unreferenced student photo:', error.message)
  }
}

async function getAccountSchoolId(userId) {
  const [[user]] = await pool.execute(
    'SELECT school_id, role FROM users WHERE id = ? AND is_active = TRUE LIMIT 1',
    [userId]
  )
  if (user?.school_id) return user.school_id
  if (user?.role !== 'School Admin') return null
  const [assignments] = await pool.execute(
    'SELECT school_id FROM school_admin_assignments WHERE user_id = ? ORDER BY assigned_at DESC LIMIT 1',
    [userId]
  )
  return assignments[0]?.school_id
}

function validId(value) {
  return /^\d+$/.test(String(value)) && Number(value) > 0 && Number.isSafeInteger(Number(value))
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function sectionSuffix(index) {
  let value = index + 1
  let suffix = ''
  while (value > 0) {
    value -= 1
    suffix = String.fromCharCode(65 + (value % 26)) + suffix
    value = Math.floor(value / 26)
  }
  return suffix
}

function compareSectionNames(left, right) {
  const sectionIndex = (name) => {
    const suffix = /^Section\s+([A-Z]+)$/i.exec(name)?.[1]?.toUpperCase()
    if (!suffix) return null
    return [...suffix].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0)
  }
  const leftIndex = sectionIndex(left)
  const rightIndex = sectionIndex(right)
  if (leftIndex !== null && rightIndex !== null) return leftIndex - rightIndex
  if (leftIndex !== null) return -1
  if (rightIndex !== null) return 1
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' })
}

function sortAllocationStudents(students, order) {
  const alphabetical = (left, right) => (
    left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }) || Number(left.userId) - Number(right.userId)
  )
  if (order === 'studentId') {
    return [...students].sort((left, right) => {
      const leftId = String(left.studentNumber || left.userId).trim()
      const rightId = String(right.studentNumber || right.userId).trim()
      if (/^\d+$/.test(leftId) && /^\d+$/.test(rightId)) {
        const leftNumber = BigInt(leftId)
        const rightNumber = BigInt(rightId)
        return leftNumber < rightNumber ? -1 : leftNumber > rightNumber ? 1 : 0
      }
      return leftId.localeCompare(rightId, undefined, { numeric: true, sensitivity: 'base' })
    })
  }
  if (order !== 'gender') return [...students].sort(alphabetical)

  const female = students.filter((student) => student.gender === 'Female').sort(alphabetical)
  const male = students.filter((student) => student.gender === 'Male').sort(alphabetical)
  const unknown = students.filter((student) => !['Female', 'Male'].includes(student.gender)).sort(alphabetical)
  const balanced = []
  for (let femaleIndex = 0, maleIndex = 0; femaleIndex < female.length || maleIndex < male.length;) {
    if (femaleIndex < female.length) balanced.push(female[femaleIndex++])
    if (maleIndex < male.length) balanced.push(male[maleIndex++])
  }
  return balanced.concat(unknown)
}

export async function listStudents(req, res, next) {
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const period = await getCurrentAcademicPeriod(pool, schoolId)
    const currentGrade = normalizedGradeSql(studentGradeExpression())
    const sectionYearScope = period
      ? `AND section.academic_year_id = ?
         AND ${normalizedGradeSql('section.grade_level')} = ${currentGrade}`
      : 'AND 1 = 0'
    const previousYear = period
      ? await getPreviousAcademicYear(pool, schoolId, period)
      : null
    const priorYearDecisions = previousYear?.termId
      ? await getPriorYearPromotionDecisions(pool, schoolId, previousYear)
      : new Map()
    const [rows] = await pool.execute(
      `SELECT student.user_id AS id, student.id AS studentId,
                  student.full_name AS name, student.email,
                  ${studentGradeExpression('student', 'section.grade_level')} AS className,
                  CASE WHEN section.id IS NOT NULL THEN section.section_name ELSE NULL END AS section,
                  section.grade_level AS sectionGradeLevel,
                  student.gender AS gender,
                  COALESCE(student.phone_number, student.phone) AS phone,
                  COALESCE(student.phone_number, student.phone) AS phoneNumber,
                  COALESCE(student.dob, student.date_of_birth) AS dateOfBirth,
                  student.age, student.birth_year AS birthYear,
                  student.previous_school AS previousSchool,
                  student.previous_grade AS previousGrade,
                  student.previous_transcript_ref AS previousTranscriptRef,
                  student.region, student.zone, student.woreda, student.kebele,
                  student.house_no AS houseNo,
                  student.guardian_occupation AS guardianOccupation,
                  student.guardian_home_phone AS guardianHomePhone,
                  student.guardian_kebele AS guardianKebele,
                  student.guardian_name AS guardianName,
                  COALESCE(student.guardian_relation, student.relationship) AS guardianRelationship,
                  student.guardian_phone AS guardianPhone,
                  student.guardian_email AS guardianEmail, student.address, student.photo_path AS photoUrl,
                  student.parent_photo_url AS parentPhotoUrl,
                  student.academic_year AS academicYear,
                  student.academic_status AS academicStatus,
                  student.section_status AS sectionStatus,
                  section.id AS sectionId,
                  homeroom.full_name AS homeroomTeacherName,
                  COALESCE(student.emergency_contact_phone, student.emergency_contact) AS emergencyContact,
                  COALESCE(student.emergency_contact_phone, student.emergency_contact) AS emergencyContactPhone,
                  student.emergency_contact_name AS emergencyContactName,
                  student.emergency_contact_woreda AS emergencyContactWoreda,
                  student.emergency_contact_kebele AS emergencyContactKebele,
                  student.emergency_contact_home_phone AS emergencyContactHomePhone,
                  student.emergency_contact_work_phone AS emergencyContactWorkPhone,
                  student.registration_date AS registrationDate,
                  student.status, student.created_at AS createdAt
           FROM students student
          LEFT JOIN users account ON account.id = student.user_id AND account.school_id = student.school_id
          LEFT JOIN school_sections section ON section.id = student.section_id
            AND section.school_id = student.school_id ${sectionYearScope}
          LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
           WHERE student.school_id = ?
           ORDER BY student.created_at DESC`,
      period
        ? [period.academicYearId, schoolId]
        : [schoolId]
    )
    const assignments = await getCurrentYearSectionAssignments(pool, schoolId, period)
    const assignmentByUserId = new Map(assignments.map((assignment) => [Number(assignment.userId), assignment]))
    return res.json(rows.map((row) => {
      const assignment = assignmentByUserId.get(Number(row.id))
      const { studentId, sectionGradeLevel, ...directoryRow } = row
      const decision = priorYearDecisions.get(Number(studentId))
      const isTransferred = isTransferredOut(row)
      if (isTransferred) {
        return {
          ...directoryRow,
          status: 'Archived',
          academicStatus: 'Transferred',
          sectionStatus: 'Transferred Out',
          section: null,
          sectionId: null,
          homeroomTeacherName: null,
        }
      }
      const canApplyDecision = decision
        && ['Active', 'Unassigned'].includes(String(row.status))
        && !['Transferred', 'Withdrawn'].includes(String(row.academicStatus || ''))
      if (canApplyDecision) {
        const assignedGradeLevel = assignment?.sectionGradeLevel || sectionGradeLevel
        const sectionMatchesDecision = sameGradeLevel(
          assignedGradeLevel, decision.targetGradeLevel
        )
        return {
          ...directoryRow,
          status: assignment && sectionMatchesDecision ? 'Active' : row.status,
          sectionStatus: assignment && sectionMatchesDecision
            ? 'Confirmed / Enrolled' : row.sectionStatus,
          className: decision.targetGradeLevel,
          academicStatus: decision.academicStatus,
          promotionStatus: decision.promotionStatus,
          section: sectionMatchesDecision
            ? assignment?.sectionName || row.section || null : null,
          sectionId: sectionMatchesDecision
            ? assignment?.sectionId || row.sectionId || null : null,
          homeroomTeacherName: sectionMatchesDecision
            ? assignment?.homeroomTeacherName || row.homeroomTeacherName || null : null,
        }
      }
      return assignment
        ? {
          ...directoryRow,
          status: 'Active',
          sectionStatus: 'Confirmed / Enrolled',
          className: assignment.sectionGradeLevel || row.className,
          section: assignment.sectionName,
          sectionId: assignment.sectionId,
          homeroomTeacherName: assignment.homeroomTeacherName || null,
        }
        : directoryRow
    }))
  } catch (error) {
    return next(error)
  }
}

export async function getRegistrarSectionAllocation(req, res, next) {
  const grade = typeof req.query.grade === 'string' ? req.query.grade : ''
  if (!studentGrades.includes(grade)) return res.status(400).json({ message: 'Select a valid grade level.' })
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const period = await getCurrentAcademicPeriod(pool, schoolId)
    if (!period) return sendAcademicTransitionRequired(res, period)
    const [sectionRows] = await pool.execute(
      `SELECT section.id, section.grade_level AS gradeLevel,
              section.section_name AS sectionName,
              section.academic_term_id AS academicTermId
       FROM school_sections section
       WHERE section.school_id = ?
         AND ${collatedTextSql('section.grade_level')} = ${collatedTextSql('?')}
         AND section.is_active = TRUE AND section.academic_year_id = ?
       ORDER BY section.section_name, section.academic_term_id DESC, section.id DESC`,
      [schoolId, grade, period.academicYearId]
    )
    const activeSections = currentTermSections(sectionRows, period.termId)
    const sectionAssignments = await getCurrentYearSectionAssignments(pool, schoolId, period)
    const assignmentsByUserId = new Map(sectionAssignments.map((assignment) => [
      Number(assignment.userId),
      assignment,
    ]))
    const studentsByGrade = new Map(studentGrades.map((gradeLevel) => [gradeLevel, []]))
    const candidateGrade = normalizedGradeSql(studentGradeExpression())
    const [candidateRows] = await pool.execute(
      `SELECT student.id, student.user_id AS userId,
              account.student_number AS studentNumber,
              student.full_name AS name, student.gender,
              ${candidateGrade} AS gradeLevel,
              student.academic_status AS academicStatus,
              student.section_status AS sectionStatus,
              student.promoted_from_year_id AS promotedFromYearId
       FROM students student
       JOIN users account ON account.id = student.user_id
         AND account.school_id = student.school_id
       WHERE student.school_id = ?
         AND ${collatedTextSql('student.status')} = 'Unassigned' COLLATE utf8mb4_unicode_ci
         AND account.is_active = TRUE
         AND NOT (${transferredOutStatusSql})
         AND (student.enrollment_year_id = ?
           OR (student.enrollment_year_id IS NULL
             AND ${collatedTextSql('student.academic_year')} = ${collatedTextSql('?')}))
         AND (${candidateGrade} = 'Grade 9'
           OR (${confirmedEnrollmentSql}
             AND (student.promoted_from_year_id IS NULL OR student.promoted_from_year_id <> ?)))
       ORDER BY student.full_name, student.user_id`,
      [schoolId, period.academicYearId, period.academicYear, period.academicYearId]
    )
    const unassignedCandidates = candidateRows.filter((student) => (
      !isTransferredOut(student)
      && !assignmentsByUserId.has(Number(student.userId))
      && (student.gradeLevel === 'Grade 9' || hasConfirmedCurrentYearCheckIn(student, period))
    ))
    for (const student of unassignedCandidates) {
      studentsByGrade.get(student.gradeLevel)?.push(student)
    }
    const sectionCounts = new Map()
    for (const assignment of sectionAssignments) {
      sectionCounts.set(
        Number(assignment.sectionId),
        (sectionCounts.get(Number(assignment.sectionId)) || 0) + 1
      )
    }
    const sections = activeSections
      .sort((left, right) => compareSectionNames(left.sectionName, right.sectionName))
      .map((section) => ({
        ...section,
        studentCount: sectionCounts.get(Number(section.id)) || 0,
      }))
    const assignedStudents = sectionAssignments
      .filter((student) => student.gradeLevel === grade)
      .map((student) => ({
        id: student.studentId,
        userId: student.userId,
        name: student.name,
        gender: student.gender,
        sectionId: student.sectionId,
        sectionName: student.sectionName,
        status: 'Active',
        sectionStatus: 'Confirmed / Enrolled',
        promotedFromYearId: student.promotedFromYearId,
      }))
      .sort((left, right) => compareSectionNames(left.sectionName, right.sectionName)
        || String(left.name).localeCompare(String(right.name)))
    const workflowState = getAcademicPeriodWorkflowState(period)
    return res.json({
      sections,
      students: studentsByGrade.get(grade) || [],
      assignedStudents,
      academicYear: period.academicYear,
      academicYearId: period.academicYearId,
      semester: period.semester,
      transitionReady: workflowState.semesterOneWorkflowOpen,
      ...workflowState,
      transitionWarning: null,
      gradeCounts: studentGrades.map((gradeLevel) => ({
        gradeLevel,
        studentCount: studentsByGrade.get(gradeLevel)?.length || 0,
      })),
    })
  } catch (error) {
    console.error('Unable to load Registrar section allocation:', error.message)
    return next(error)
  }
}

export async function listRegistrarReEnrollment(req, res, next) {
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : ''
  const lastYearGradeFilter = typeof req.query.lastYearGrade === 'string'
    ? req.query.lastYearGrade.trim() : ''
  const lastYearSectionFilter = typeof req.query.lastYearSection === 'string'
    ? req.query.lastYearSection.trim() : ''
  const rawPromotionFilter = typeof req.query.promotionStatus === 'string'
    ? req.query.promotionStatus.trim().toLowerCase() : ''
  const promotionStatusFilter = rawPromotionFilter === 'promoted' ? 'Promoted'
    : rawPromotionFilter === 'retained' ? 'Retained' : ''
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const period = await getCurrentAcademicPeriod(pool, schoolId)
    const workflowState = getAcademicPeriodWorkflowState(period)
    let students = []
    let filterOptions = { lastYearGrades: [], lastYearSections: [] }
    let previousYear = null
    let priorYearCandidateCount = 0
    let checkedInCount = 0
    if (period && isSemesterOne(period)) {
      const [markedStudents] = await pool.execute(
        `SELECT student.user_id AS id, student.full_name AS name,
                account.student_number AS studentNumber,
                ${normalizedGradeSql(studentGradeExpression())} AS gradeLevel,
                student.academic_status AS academicStatus,
                student.section_status AS sectionStatus,
                student.academic_year AS previousAcademicYear,
                student.promoted_from_year_id AS promotedFromYearId,
                NULL AS lastYearSection
         FROM students student
         JOIN users account ON account.id = student.user_id
           AND account.school_id = student.school_id AND account.role = 'Student'
           AND account.is_active = TRUE
         WHERE student.school_id = ?
           AND ${collatedTextSql('student.status')} = 'Unassigned' COLLATE utf8mb4_unicode_ci
           AND ${normalizedGradeSql(studentGradeExpression())}
             IN ('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12')
           AND ${collatedTextSql('student.section_status')}
             IN ('Pending Check-In', 'Pending Re-Enrollment')
           AND COALESCE(${collatedTextSql('student.academic_status')}, '') NOT IN ('Transferred', 'Withdrawn')
           AND student.promoted_from_year_id IS NOT NULL
           AND (${collatedTextSql('student.academic_status')} LIKE 'Promoted to %'
             OR ${collatedTextSql('student.academic_status')} LIKE 'Repeating Grade %')
           AND (student.enrollment_year_id IS NULL OR student.enrollment_year_id <> ?)
           AND NOT EXISTS (
             SELECT 1 FROM school_sections assignedSection
             WHERE assignedSection.id = student.section_id
               AND assignedSection.school_id = student.school_id
               AND assignedSection.academic_year_id = ?
           )
         ORDER BY student.grade_level, student.full_name, student.user_id`,
        [schoolId, period.academicYearId, period.academicYearId]
      )
      const markedCandidatesById = new Map(markedStudents
        .map(getReEnrollmentProgression)
        .map((student) => [Number(student.id), student]))
      const candidatesById = new Map()
      const priorYearStudentsByUserId = new Map()

      previousYear = await getPreviousAcademicYear(pool, schoolId, period)
      if (previousYear?.termId) {
        const normalizedPriorGrade = normalizedGradeSql('summary.grade_level')
        const normalizedPromotionStatus = normalizedTextSql('summary.promotion_status')
        const [priorYearStudents] = await pool.execute(
          `SELECT student.user_id AS id, student.id AS studentId, student.full_name AS name,
                  account.student_number AS studentNumber,
                  ${normalizedPriorGrade} AS priorGradeLevel,
                  summary.section_name AS lastYearSection,
                  summary.annual_average_100 AS priorYearAverage,
                  CASE
                    WHEN ${normalizedPromotionStatus} = 'promoted' AND ${normalizedPriorGrade} = 'Grade 9' THEN 'Grade 10'
                    WHEN ${normalizedPromotionStatus} = 'promoted' AND ${normalizedPriorGrade} = 'Grade 10' THEN 'Grade 11'
                    WHEN ${normalizedPromotionStatus} = 'promoted' AND ${normalizedPriorGrade} = 'Grade 11' THEN 'Grade 12'
                    ELSE ${normalizedPriorGrade}
                  END AS targetGradeLevel,
                  CASE ${normalizedPromotionStatus}
                    WHEN 'promoted' THEN 'Promoted'
                    WHEN 'retained' THEN 'Retained'
                  END AS promotionStatus,
                  CASE
                    WHEN ${normalizedPromotionStatus} = 'promoted' AND ${normalizedPriorGrade} = 'Grade 9' THEN 'Promoted to Grade 10'
                    WHEN ${normalizedPromotionStatus} = 'promoted' AND ${normalizedPriorGrade} = 'Grade 10' THEN 'Promoted to Grade 11'
                    WHEN ${normalizedPromotionStatus} = 'promoted' AND ${normalizedPriorGrade} = 'Grade 11' THEN 'Promoted to Grade 12'
                    WHEN ${normalizedPromotionStatus} = 'retained' THEN CONCAT('Repeating ', ${normalizedPriorGrade})
                    ELSE ''
                  END AS academicStatus,
                  'Pending Re-Enrollment' AS sectionStatus,
                  ? AS previousAcademicYear,
                  ? AS promotedFromYearId,
                  CASE
                    WHEN student.enrollment_year_id = ?
                      OR EXISTS (
                        SELECT 1 FROM school_sections assignedSection
                        WHERE assignedSection.id = student.section_id
                          AND assignedSection.school_id = student.school_id
                          AND assignedSection.academic_year_id = ?
                      )
                    THEN 1 ELSE 0
                  END AS checkedInForActiveYear
           FROM approved_student_term_summaries summary
           JOIN section_result_submissions submission
             ON submission.id = summary.submission_id
            AND submission.school_id = summary.school_id
            AND ${finalizedSubmissionStatusSql()}
           JOIN students student
             ON student.id = summary.student_id AND student.school_id = summary.school_id
           JOIN users account ON account.id = student.user_id
             AND account.school_id = student.school_id AND account.role = 'Student'
             AND account.is_active = TRUE
           WHERE summary.school_id = ? AND summary.academic_year_id = ?
             AND summary.term_id = ?
             AND EXISTS (
               SELECT 1 FROM permanent_academic_records archived
               WHERE archived.school_id = summary.school_id
                 AND archived.student_id = summary.student_id
                 AND archived.source_submission_id = summary.submission_id
                 AND ${collatedTextSql('archived.academic_year')}
                   = ${collatedTextSql('?')}
             )
             AND ${normalizedPriorGrade}
               IN ('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12')
             AND ${collatedTextSql('student.status')} IN ('Active', 'Unassigned')
             AND COALESCE(${collatedTextSql('student.academic_status')}, '') NOT IN ('Transferred', 'Withdrawn')
           ORDER BY ${normalizedPriorGrade}, student.full_name, student.user_id`,
          [previousYear.name, previousYear.id, period.academicYearId, period.academicYearId,
            schoolId, previousYear.id, previousYear.termId, previousYear.name]
        )
        const [archivedStudents] = await pool.execute(
          `SELECT DISTINCT student.user_id AS id, student.id AS studentId,
                  student.full_name AS name, account.student_number AS studentNumber,
                  ${normalizedGradeSql('record.grade_level')} AS priorGradeLevel,
                  record.section_name AS lastYearSection,
                  NULL AS priorYearAverage,
                  ${normalizedGradeSql('record.grade_level')} AS targetGradeLevel,
                  NULL AS promotionStatus, '' AS academicStatus,
                  'Pending Re-Enrollment' AS sectionStatus,
                  ? AS previousAcademicYear,
                  ? AS promotedFromYearId,
                  CASE
                    WHEN student.enrollment_year_id = ?
                      OR EXISTS (
                        SELECT 1 FROM school_sections assignedSection
                        WHERE assignedSection.id = student.section_id
                          AND assignedSection.school_id = student.school_id
                          AND assignedSection.academic_year_id = ?
                      )
                    THEN 1 ELSE 0
                  END AS checkedInForActiveYear
           FROM permanent_academic_records record
           JOIN section_result_submissions submission
             ON submission.id = record.source_submission_id
            AND submission.school_id = record.school_id
            AND ${finalizedSubmissionStatusSql()}
           JOIN students student
             ON student.id = record.student_id AND student.school_id = record.school_id
           JOIN users account ON account.id = student.user_id
             AND account.school_id = student.school_id AND account.role = 'Student'
             AND account.is_active = TRUE
           WHERE record.school_id = ? AND record.academic_year_id = ?
             AND record.term_id = ?
             AND ${collatedTextSql('record.academic_year')} = ${collatedTextSql('?')}
             AND ${normalizedGradeSql('record.grade_level')}
               IN ('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12')
             AND ${collatedTextSql('student.status')} IN ('Active', 'Unassigned')
             AND COALESCE(${collatedTextSql('student.academic_status')}, '') NOT IN ('Transferred', 'Withdrawn')`,
          [previousYear.name, previousYear.id, period.academicYearId, period.academicYearId,
            schoolId, previousYear.id, previousYear.termId, previousYear.name]
        )
        const priorCandidatesByStudentId = new Map(
          priorYearStudents.map((student) => [Number(student.studentId), student])
        )
        for (const student of archivedStudents) {
          if (!priorCandidatesByStudentId.has(Number(student.studentId))) {
            priorCandidatesByStudentId.set(Number(student.studentId), student)
          }
        }
        const priorCandidates = [...priorCandidatesByStudentId.values()]
        for (const student of priorCandidates) {
          priorYearStudentsByUserId.set(Number(student.id), student)
        }
        const priorYearDecisions = await getPriorYearPromotionDecisions(
          pool, schoolId, previousYear
        )
        priorYearCandidateCount = priorCandidates.length
        checkedInCount = priorCandidates.filter(
          (student) => Number(student.checkedInForActiveYear) === 1
        ).length
        for (const student of priorCandidates) {
          if (Number(student.checkedInForActiveYear) === 1) continue
          const id = Number(student.id)
          let candidate = getReEnrollmentProgression(student)
          const decision = priorYearDecisions.get(Number(student.studentId))
          if (!decision) continue
          candidate = { ...candidate, ...decision }
          if (!candidate.promotionStatus
            || (candidate.promotionStatus === 'Promoted' && candidate.priorGradeLevel === 'Grade 12')) {
            continue
          }
          const existingCandidate = markedCandidatesById.get(id)
          candidatesById.set(id, existingCandidate
            ? {
              ...existingCandidate,
              ...candidate,
              priorGradeLevel: candidate.priorGradeLevel || existingCandidate.priorGradeLevel,
              lastYearSection: candidate.lastYearSection || existingCandidate.lastYearSection,
            }
            : candidate)
        }
      }
      for (const student of markedCandidatesById.values()) {
        const id = Number(student.id)
        if (candidatesById.has(id)) continue
        const progression = getArchivedReEnrollmentProgression(student, previousYear?.id)
        if (!progression) continue
        const priorYearRecord = priorYearStudentsByUserId.get(id)
        candidatesById.set(id, {
          ...progression,
          previousAcademicYear: previousYear.name,
          priorYearAverage: priorYearRecord?.priorYearAverage ?? null,
          lastYearSection: priorYearRecord?.lastYearSection ?? null,
        })
      }
      const allStudents = [...candidatesById.values()].sort((left, right) => (
        studentGrades.indexOf(left.priorGradeLevel) - studentGrades.indexOf(right.priorGradeLevel)
        || String(left.name).localeCompare(String(right.name))
        || Number(left.id) - Number(right.id)
      ))
      filterOptions = {
        lastYearGrades: [...new Set(allStudents.map((student) => student.priorGradeLevel)
          .filter((grade) => studentGrades.includes(grade)))]
          .sort((left, right) => studentGrades.indexOf(left) - studentGrades.indexOf(right)),
        lastYearSections: [...new Set(allStudents.map((student) => student.lastYearSection)
          .filter((section) => typeof section === 'string' && section.trim()))]
          .sort((left, right) => left.localeCompare(right)),
      }
      const normalizedFilter = (value) => String(value ?? '').trim().toLowerCase()
      students = allStudents.filter((student) => {
        const searchableText = [student.name, student.id, student.studentNumber]
          .map((value) => String(value ?? '').toLowerCase())
          .join(' ')
        return (!search || searchableText.includes(search.toLowerCase()))
          && (!lastYearGradeFilter
            || normalizedFilter(student.priorGradeLevel) === normalizedFilter(lastYearGradeFilter))
          && (!lastYearSectionFilter
            || normalizedFilter(student.lastYearSection) === normalizedFilter(lastYearSectionFilter))
          && (!promotionStatusFilter || student.promotionStatus === promotionStatusFilter)
      })
      console.info('Registrar re-enrollment prior-year queue:', {
        schoolId: Number(schoolId),
        activeAcademicYearId: Number(period.academicYearId),
        activeAcademicYear: period.academicYear,
        priorAcademicYearId: previousYear?.id ?? null,
        priorAcademicYear: previousYear?.name ?? null,
        priorSemesterTwoTermId: previousYear?.termId ?? null,
        priorSemesterTwoStartDate: previousYear?.semesterTwoStartDate ?? null,
        priorSemesterTwoTermInActiveYear: Boolean(
          previousYear && Number(previousYear.id) === Number(period.academicYearId)
        ),
        candidateCount: priorYearCandidateCount,
        checkedInCount,
        finalReturnedCount: students.length,
      })
    }
    return res.json({
      academicYear: period?.academicYear ?? null,
      academicYearId: period?.academicYearId ?? null,
      semester: period?.semester ?? null,
      transitionReady: workflowState.semesterOneWorkflowOpen,
      ...workflowState,
      transitionWarning: workflowState.academicSetupRequired ? academicTransitionWarning : null,
      filterOptions,
      students,
    })
  } catch (error) {
    console.error('Unable to load Registrar re-enrollment list:', {
      endpoint: 'GET /api/registrar/re-enrollment',
      code: error.code || null,
      sqlMessage: error.sqlMessage || null,
      message: error.message,
    })
    return next(error)
  }
}

export async function checkInRegistrarStudent(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid student ID.' })
  let connection
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await getCurrentAcademicPeriod(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return sendAcademicTransitionRequired(res, period)
    }
    if (!isSemesterOne(period)) {
      await connection.rollback()
      return sendSemesterOneWorkflowRequired(res, period)
    }
    const [rows] = await connection.execute(
      `SELECT student.user_id AS id, student.id AS studentId,
              ${normalizedGradeSql(studentGradeExpression())} AS gradeLevel,
              student.status AS status,
              student.section_status AS sectionStatus,
              student.academic_status AS academicStatus,
              student.promoted_from_year_id AS promotedFromYearId,
              student.enrollment_year_id AS enrollmentYearId
       FROM students student
       JOIN users account ON account.id = student.user_id
         AND account.school_id = student.school_id AND account.role = 'Student'
         AND account.is_active = TRUE
       WHERE student.user_id = ? AND student.school_id = ?
         AND ${collatedTextSql('student.status')} IN ('Active', 'Unassigned')
         AND ${normalizedGradeSql(studentGradeExpression())}
           IN ('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12')
         AND COALESCE(${collatedTextSql('student.academic_status')}, '') NOT IN ('Transferred', 'Withdrawn')
       FOR UPDATE`,
      [req.params.id, schoolId]
    )
    const student = rows[0]
    if (!student) {
      await connection.rollback()
      return res.status(404).json({ message: 'Student not found in your school.' })
    }
    if (Number(student.enrollmentYearId) === Number(period.academicYearId)
      && ['confirmed / enrolled', 'confirmed', 'enrolled']
        .includes(String(student.sectionStatus || '').trim().toLowerCase())) {
      await connection.rollback()
      return res.status(409).json({ message: 'This student is already checked in for the active academic year.' })
    }

    let progression = null
    let promotedFromYearId = student.promotedFromYearId
    const previousYear = await getPreviousAcademicYear(connection, schoolId, period)
    const priorDecision = previousYear?.termId
      ? await getPriorYearPromotionDecision(
        connection, schoolId, previousYear, student.studentId
      )
      : null
    if (priorDecision) {
      progression = priorDecision
      promotedFromYearId = Number(previousYear.id) === Number(period.academicYearId)
        ? null : previousYear.id
    } else {
      progression = getArchivedReEnrollmentProgression(student, previousYear?.id)
      if (progression) promotedFromYearId = previousYear.id
    }
    if (!progression?.targetGradeLevel
      || !['Promoted', 'Retained'].includes(progression.promotionStatus)) {
      await connection.rollback()
      return res.status(409).json({ message: 'This student is not awaiting check-in based on a published prior-year promotion decision.' })
    }
    await connection.execute(
      `UPDATE students
       SET grade = ?, grade_level = ?, academic_status = ?,
           section = NULL, section_id = NULL, status = 'Unassigned',
           section_status = 'Confirmed / Enrolled',
           enrollment_year_id = ?, academic_year = ?, promoted_from_year_id = ?
       WHERE user_id = ? AND school_id = ?`,
      [progression.targetGradeLevel, progression.targetGradeLevel, progression.academicStatus,
        period.academicYearId, period.academicYear, promotedFromYearId, req.params.id, schoolId]
    )
    await connection.execute(
      `UPDATE users SET grade_level = ? WHERE id = ? AND school_id = ? AND role = 'Student'`,
      [progression.targetGradeLevel, req.params.id, schoolId]
    )
    await connection.execute(
      `UPDATE student_records
       SET section = NULL, status = 'Unassigned', academic_year = ?
       WHERE user_id = ?`,
      [period.academicYear, req.params.id]
    )
    await connection.commit()
    return res.json({
      message: 'Student checked in for the active academic year.',
      studentId: Number(req.params.id),
      gradeLevel: progression.targetGradeLevel,
      priorGradeLevel: progression.priorGradeLevel,
      promotionStatus: progression.promotionStatus,
      academicYear: period.academicYear,
      sectionStatus: 'Confirmed / Enrolled',
    })
  } catch (error) {
    if (connection) await connection.rollback()
    console.error('Unable to check in Registrar student:', {
      endpoint: 'POST /api/registrar/re-enrollment/:id/check-in',
      code: error.code || null,
      sqlMessage: error.sqlMessage || null,
      message: error.message,
    })
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function previewRegistrarSections(req, res, next) {
  const body = req.body ?? {}
  const grade = typeof body.grade === 'string' ? body.grade : ''
  const capacity = Number(body.capacity)
  const sortBy = body.sortBy || 'alphabetical'
  if (!studentGrades.includes(grade)
    || !Number.isInteger(capacity) || capacity < 1 || capacity > 200
    || !['alphabetical', 'studentId', 'gender'].includes(sortBy)
  ) {
    return res.status(400).json({ message: 'Choose a valid grade, capacity, and allocation order.' })
  }
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    const period = await getCurrentAcademicPeriod(pool, schoolId)
    if (!period) return sendAcademicTransitionRequired(res, period)
    if (!isSemesterOne(period)) return sendSemesterOneWorkflowRequired(res, period)
    const [sectionRows] = await pool.execute(
      `SELECT section.id, section.grade_level AS gradeLevel,
              section.section_name AS sectionName,
              section.academic_term_id AS academicTermId
       FROM school_sections section
       WHERE section.school_id = ?
         AND ${collatedTextSql('section.grade_level')} = ${collatedTextSql('?')}
         AND section.is_active = TRUE
         AND section.academic_year_id = ?
       ORDER BY section.section_name, section.academic_term_id DESC, section.id DESC`,
      [schoolId, grade, period.academicYearId]
    )
    const sections = currentTermSections(sectionRows, period.termId)
    const sectionAssignments = await getCurrentYearSectionAssignments(pool, schoolId, period)
    const assignmentByUserId = new Map(sectionAssignments.map((assignment) => [
      Number(assignment.userId),
      assignment,
    ]))
    const candidateGrade = normalizedGradeSql(studentGradeExpression())
    const [candidateRows] = await pool.execute(
      `SELECT student.id, student.user_id AS userId,
              account.student_number AS studentNumber, student.full_name AS name, student.gender,
              ${candidateGrade} AS gradeLevel,
              student.academic_status AS academicStatus,
              student.section_status AS sectionStatus,
              student.promoted_from_year_id AS promotedFromYearId
       FROM students student
       JOIN users account ON account.id = student.user_id AND account.school_id = student.school_id
       WHERE student.school_id = ?
         AND (student.enrollment_year_id = ?
           OR (student.enrollment_year_id IS NULL
             AND ${collatedTextSql('student.academic_year')} = ${collatedTextSql('?')}))
         AND ${collatedTextSql('student.status')} = 'Unassigned' COLLATE utf8mb4_unicode_ci
         AND account.is_active = TRUE
         AND NOT (${transferredOutStatusSql})
         AND (${candidateGrade} = 'Grade 9'
           OR (${confirmedEnrollmentSql}
             AND (student.promoted_from_year_id IS NULL
               OR student.promoted_from_year_id <> ?)))
       ORDER BY student.full_name, student.user_id`,
      [schoolId, period.academicYearId, period.academicYear, period.academicYearId]
    )
    const students = candidateRows.filter((student) => (
      !isTransferredOut(student)
      && student.gradeLevel === grade
      && !assignmentByUserId.has(Number(student.userId))
      && (grade === 'Grade 9' || hasConfirmedCurrentYearCheckIn(student, period))
    ))
    const assignedCountBySection = new Map()
    for (const assignment of sectionAssignments) {
      const count = assignedCountBySection.get(Number(assignment.sectionId)) || { assigned: 0, Female: 0, Male: 0 }
      count.assigned += 1
      if (assignment.gender === 'Female' || assignment.gender === 'Male') count[assignment.gender] += 1
      assignedCountBySection.set(Number(assignment.sectionId), count)
    }
    let planningSections = sections.map((section) => ({
      ...section,
      assigned: assignedCountBySection.get(Number(section.id))?.assigned || 0,
      isNew: false,
    }))
    const capacityAvailable = () => planningSections.reduce(
      (total, section) => total + Math.max(0, capacity - section.assigned), 0
    )
    const neededSections = Math.ceil(Math.max(0, students.length - capacityAvailable()) / capacity)
    if (neededSections) {
      const [usedRows] = await pool.execute(
        `SELECT section.section_name AS sectionName
         FROM school_sections section
         WHERE section.school_id = ?
           AND ${collatedTextSql('section.grade_level')} = ${collatedTextSql('?')}
           AND section.academic_year_id = ?`,
        [schoolId, grade, period.academicYearId]
      )
      const usedNames = new Set(usedRows.map((row) => row.sectionName.toLowerCase()))
      let suffix = 0
      while (planningSections.filter((section) => section.isNew).length < neededSections) {
        const sectionName = `Section ${sectionSuffix(suffix++)}`
        if (usedNames.has(sectionName.toLowerCase())) continue
        planningSections.push({
          id: null, sectionName, assigned: 0, Female: 0, Male: 0, isNew: true,
        })
        usedNames.add(sectionName.toLowerCase())
      }
    }
    planningSections.sort((a, b) => compareSectionNames(a.sectionName, b.sectionName))

    const ordered = sortAllocationStudents(students, sortBy)

    const assignments = []
    for (const student of ordered) {
      const destination = planningSections.find((section) => section.assigned < capacity)
      if (!destination) break
      destination.assigned += 1
      assignments.push({
        studentId: student.id,
        userId: student.userId,
        studentNumber: student.studentNumber,
        name: student.name,
        gender: student.gender,
        sectionId: destination.id,
        sectionName: destination.sectionName,
        isNewSection: destination.isNew,
      })
    }
    return res.json({
      academicYear: period.academicYear,
      semester: period.semester,
      grade,
      capacity,
      sortBy,
      assignments,
      sections: planningSections.map(({ id, sectionName, assigned, isNew }) => ({
        id, sectionName, assigned, isNew, capacity,
      })),
    })
  } catch (error) {
    return next(error)
  }
}

export async function transferRegistrarStudent(req, res, next) {
  if (!validId(req.params.studentId)) return res.status(400).json({ message: 'Provide a valid student ID.' })
  const { sectionId, capacity } = req.body ?? {}
  if (!validId(sectionId) || !Number.isInteger(Number(capacity)) || Number(capacity) < 1 || Number(capacity) > 200) {
    return res.status(400).json({ message: 'Choose a valid target section and capacity.' })
  }
  let connection
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await getCurrentAcademicPeriod(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return sendAcademicTransitionRequired(res, period)
    }
    if (!isSemesterOne(period)) {
      await connection.rollback()
      return sendSemesterOneWorkflowRequired(res, period)
    }
    const currentAssignments = await getCurrentYearSectionAssignments(connection, schoolId, period)
    const currentAssignment = currentAssignments.find(
      (assignment) => Number(assignment.userId) === Number(req.params.studentId)
    )
    const [[student]] = await connection.execute(
      `SELECT id, user_id AS userId, COALESCE(grade, grade_level) AS gradeLevel,
              section_id AS sectionId
       FROM students WHERE user_id = ? AND school_id = ? AND status = 'Active'
         AND ${confirmedEnrollmentSql} AND enrollment_year_id = ? FOR UPDATE`,
      [req.params.studentId, schoolId, period.academicYearId]
    )
    if (!student || !currentAssignment) {
      await connection.rollback()
      return res.status(404).json({ message: 'Student is not assigned in your school for the active academic year.' })
    }
    student.sectionId = currentAssignment.sectionId
    const [[section]] = await connection.execute(
      `SELECT id, section_name AS sectionName FROM school_sections
       WHERE id = ? AND school_id = ? AND grade_level = ? AND is_active = TRUE
         AND academic_year_id = ?
       LIMIT 1 FOR UPDATE`,
      [sectionId, schoolId, student.gradeLevel, period.academicYearId]
    )
    if (!section) {
      await connection.rollback()
      return res.status(404).json({ message: 'Student or target section is not available in the active academic period.' })
    }
    if (Number(student.sectionId) === Number(section.id)) {
      await connection.rollback()
      return res.status(400).json({ message: 'Choose a different section for the transfer.' })
    }
    const currentCount = currentAssignments.filter(
      (assignment) => Number(assignment.sectionId) === Number(section.id)
    ).length
    if (currentCount >= Number(capacity)) {
      await connection.rollback()
      return res.status(409).json({ message: 'The target section has no available seats.' })
    }
    await connection.execute(
      `UPDATE students SET section_id = ?, section = ? WHERE id = ? AND school_id = ?`,
      [section.id, section.sectionName, student.id, schoolId]
    )
    await connection.execute(
      `UPDATE student_records SET section = ? WHERE user_id = ?`,
      [section.sectionName, student.userId]
    )
    await connection.commit()
    return res.json({
      message: 'Student transferred successfully.',
      studentId: Number(student.userId),
      sectionId: Number(section.id),
      sectionName: section.sectionName,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function unassignRegistrarSection(req, res, next) {
  if (!validId(req.params.studentId)) return res.status(400).json({ message: 'Provide a valid student ID.' })
  let connection
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await getCurrentAcademicPeriod(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return sendAcademicTransitionRequired(res, period)
    }
    const [[student]] = await connection.execute(
      `SELECT student.id, student.user_id AS userId,
              ${normalizedGradeSql(studentGradeExpression())} AS gradeLevel,
              student.section_id AS sectionId, student.section_status AS sectionStatus,
              student.promoted_from_year_id AS promotedFromYearId
       FROM students student
       JOIN school_sections section ON section.id = student.section_id
         AND section.school_id = student.school_id
       WHERE student.user_id = ? AND student.school_id = ?
         AND student.section_id IS NOT NULL
         AND student.status IN ('Active', 'Unassigned')
         AND student.academic_status NOT IN ('Transferred', 'Withdrawn')
         AND (student.enrollment_year_id = ?
           OR (student.enrollment_year_id IS NULL
             AND ${collatedTextSql('student.academic_year')} = ${collatedTextSql('?')}))
         AND section.academic_year_id = ?
       LIMIT 1 FOR UPDATE`,
      [req.params.studentId, schoolId, period.academicYearId, period.academicYear,
          period.academicYearId]
    )
    if (!student) {
      await connection.rollback()
      return res.status(404).json({ message: 'Student is not assigned to a section in the active academic period.' })
    }
    const confirmed = hasConfirmedCurrentYearCheckIn(student, period)
    const sectionStatus = confirmed
      ? 'Confirmed / Enrolled'
      : ['Pending Check-In', 'Pending Re-Enrollment'].includes(student.sectionStatus)
        ? student.sectionStatus
        : student.gradeLevel === 'Grade 9' ? 'Pending Check-In' : 'Pending Re-Enrollment'
    await connection.execute(
      `UPDATE students
       SET section_id = NULL, section = NULL, status = 'Unassigned',
           section_status = ?, enrollment_year_id = ?
       WHERE id = ? AND school_id = ?`,
      [sectionStatus, confirmed ? period.academicYearId : null, student.id, schoolId]
    )
    await connection.execute(
      `UPDATE student_records SET section = NULL, status = 'Unassigned'
       WHERE user_id = ?`,
      [student.userId]
    )
    await connection.commit()
    return res.json({
      message: confirmed
        ? 'Student section removed. The student remains checked in for this academic year.'
        : 'Student section removed. The student is back in the Re-Enrollment / Check-In queue.',
      studentId: Number(student.userId),
      returnedToCheckInQueue: !confirmed,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function cleanupPrematureGrade10Sections(req, res, next) {
  let connection
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await getCurrentAcademicPeriod(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return sendAcademicTransitionRequired(res, period)
    }
    if (!isSemesterOne(period)) {
      await connection.rollback()
      return sendSemesterOneWorkflowRequired(res, period)
    }
    const [students] = await connection.execute(
      `SELECT student.id, student.user_id AS userId
       FROM students student
       JOIN school_sections section ON section.id = student.section_id
         AND section.school_id = student.school_id
       WHERE student.school_id = ?
         AND student.status IN ('Active', 'Unassigned')
         AND student.academic_status NOT IN ('Transferred', 'Withdrawn')
         AND ${normalizedGradeSql(studentGradeExpression())} = 'Grade 10'
         AND student.section_id IS NOT NULL
         AND (student.enrollment_year_id = ?
           OR (student.enrollment_year_id IS NULL
             AND ${collatedTextSql('student.academic_year')} = ${collatedTextSql('?')}))
         AND (student.promoted_from_year_id = ?
           OR LOWER(TRIM(COALESCE(student.section_status, ''))) NOT IN
             ('confirmed / enrolled', 'confirmed', 'enrolled'))
         AND section.academic_year_id = ?
       FOR UPDATE`,
      [schoolId, period.academicYearId, period.academicYear, period.academicYearId,
        period.academicYearId]
    )
    if (students.length) {
      const studentIds = students.map((student) => Number(student.id))
      const userIds = students.map((student) => Number(student.userId))
      const studentPlaceholders = studentIds.map(() => '?').join(', ')
      const userPlaceholders = userIds.map(() => '?').join(', ')
      await connection.execute(
        `UPDATE students
         SET section_id = NULL, section = NULL, status = 'Unassigned',
             section_status = 'Pending Re-Enrollment', enrollment_year_id = NULL
         WHERE school_id = ? AND id IN (${studentPlaceholders})`,
        [schoolId, ...studentIds]
      )
      await connection.execute(
        `UPDATE student_records
         SET section = NULL, status = 'Unassigned'
         WHERE user_id IN (${userPlaceholders})`,
        userIds
      )
    }
    await connection.commit()
    return res.json({
      message: 'Unconfirmed Grade 10 section allocations were reset; student profiles and historical grades were preserved.',
      resetCount: students.length,
      academicYear: period.academicYear,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function assignRegistrarSections(req, res, next) {
  const body = req.body ?? {}
  const grade = typeof body.grade === 'string' ? body.grade : ''
  const mode = body.mode
  const studentIds = body.studentIds
  if (!studentGrades.includes(grade) || !['manual', 'batch'].includes(mode)
    || !Array.isArray(studentIds) && mode === 'manual') {
    return res.status(400).json({ message: 'Provide a valid grade, allocation mode, and student list.' })
  }
  const capacity = Number(body.capacity)
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) {
    return res.status(400).json({ message: 'Choose a section capacity from 1 to 200 students.' })
  }
  if (mode === 'manual' && (studentIds.length < 1 || studentIds.some((id) => !validId(id))
    || new Set(studentIds.map(Number)).size !== studentIds.length)) {
    return res.status(400).json({ message: 'Select one or more valid, unique student records.' })
  }
  if (mode === 'manual' && !validId(body.sectionId)) {
    return res.status(400).json({ message: 'Choose a valid target section.' })
  }
  const sortBy = body.sortBy || 'alphabetical'
  if (mode === 'batch' && !['alphabetical', 'studentId', 'gender'].includes(sortBy)) {
    return res.status(400).json({ message: 'Choose a supported automatic allocation order.' })
  }

  let connection
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your Registrar account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [schools] = await connection.execute('SELECT id FROM schools WHERE id = ? FOR UPDATE', [schoolId])
    if (!schools.length) {
      await connection.rollback()
      return res.status(403).json({ message: 'Your Registrar account is not assigned to an active school.' })
    }
    const period = await getCurrentAcademicPeriod(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return sendAcademicTransitionRequired(res, period)
    }
    if (!isSemesterOne(period)) {
      await connection.rollback()
      return sendSemesterOneWorkflowRequired(res, period)
    }
    const [sectionRows] = await connection.execute(
      `SELECT section.id, section.grade_level AS gradeLevel,
              section.section_name AS sectionName,
              section.academic_term_id AS academicTermId
       FROM school_sections section
       WHERE section.school_id = ?
         AND ${collatedTextSql('section.grade_level')} = ${collatedTextSql('?')}
         AND section.is_active = TRUE
         AND section.academic_year_id = ?
       ORDER BY section.section_name, section.academic_term_id DESC, section.id DESC FOR UPDATE`,
      [schoolId, grade, period.academicYearId]
    )
    const sections = currentTermSections(sectionRows, period.termId)
    if (!sections.length && mode === 'manual') {
      await connection.rollback()
      return res.status(409).json({ message: 'Create active sections for this grade before manual assignment.' })
    }
    const sectionAssignments = await getCurrentYearSectionAssignments(connection, schoolId, period)
    const assignmentByUserId = new Map(sectionAssignments.map((assignment) => [
      Number(assignment.userId),
      assignment,
    ]))
    const countBySection = new Map()
    for (const assignment of sectionAssignments) {
      const count = countBySection.get(Number(assignment.sectionId)) || { total: 0, Female: 0, Male: 0 }
      count.total += 1
      if (assignment.gender === 'Female' || assignment.gender === 'Male') count[assignment.gender] += 1
      countBySection.set(Number(assignment.sectionId), count)
    }

    const candidateGrade = normalizedGradeSql(studentGradeExpression())
    const [candidateRows] = await connection.execute(
      `SELECT student.id, student.user_id AS userId,
             account.student_number AS studentNumber, student.full_name AS name, student.gender,
             ${candidateGrade} AS gradeLevel,
             student.academic_status AS academicStatus,
             student.section_status AS sectionStatus,
             student.promoted_from_year_id AS promotedFromYearId
      FROM students student
      JOIN users account ON account.id = student.user_id AND account.school_id = student.school_id
      WHERE student.school_id = ?
       AND (student.enrollment_year_id = ?
         OR (student.enrollment_year_id IS NULL
           AND ${collatedTextSql('student.academic_year')} = ${collatedTextSql('?')}))
       AND ${collatedTextSql('student.status')} = 'Unassigned' COLLATE utf8mb4_unicode_ci
       AND account.is_active = TRUE
       AND NOT (${transferredOutStatusSql})
       AND (${candidateGrade} = 'Grade 9'
         OR (${confirmedEnrollmentSql}
           AND (student.promoted_from_year_id IS NULL
             OR student.promoted_from_year_id <> ?)))
       AND ${candidateGrade} = ?
      ORDER BY student.full_name, student.user_id FOR UPDATE`,
      [schoolId, period.academicYearId, period.academicYear, period.academicYearId, grade]
    )
    const students = candidateRows.filter((student) => (
      !isTransferredOut(student)
      && !assignmentByUserId.has(Number(student.userId))
      && (grade === 'Grade 9' || hasConfirmedCurrentYearCheckIn(student, period))
    ))
    const byId = new Map(students.map((student) => [Number(student.id), student]))
    let assignments = []
    let targetSection = null

    if (mode === 'manual') {
      targetSection = sections.find((section) => Number(section.id) === Number(body.sectionId))
      if (!targetSection) {
        await connection.rollback()
        return res.status(400).json({ message: 'The selected section is not active in this grade.' })
      }
      const selectedStudents = studentIds.map((id) => byId.get(Number(id)))
      if (selectedStudents.some((student) => !student)) {
        await connection.rollback()
        return res.status(409).json({ message: 'One or more selected students are no longer unassigned in this grade. Refresh and try again.' })
      }
      const existingCount = countBySection.get(Number(targetSection.id))?.total || 0
      if (existingCount + selectedStudents.length > capacity) {
        await connection.rollback()
        return res.status(409).json({ message: 'The selected students exceed this section’s available capacity.' })
      }
      assignments = selectedStudents.map((student) => ({ student, section: targetSection }))
    } else {
      const activeSections = sections.map((section) => ({
        ...section,
        assigned: countBySection.get(Number(section.id))?.total || 0,
      }))
      const totalCapacity = () => activeSections.reduce(
        (sum, section) => sum + Math.max(0, capacity - section.assigned), 0
      )
      const sectionsToCreate = Math.ceil(Math.max(0, students.length - totalCapacity()) / capacity)
      if (sectionsToCreate) {
        const [existingSectionNames] = await connection.execute(
          `SELECT section.section_name AS sectionName
           FROM school_sections section
           WHERE section.school_id = ?
             AND ${collatedTextSql('section.grade_level')} = ${collatedTextSql('?')}
             AND section.academic_year_id = ?
             AND section.academic_year_label = ? FOR UPDATE`,
          [schoolId, grade, period.academicYearId, period.academicYear]
        )
        const usedNames = new Set(existingSectionNames.map(({ sectionName }) => sectionName.toLowerCase()))
        let suffixIndex = 0
        let created = 0
        while (created < sectionsToCreate) {
          const sectionName = `Section ${sectionSuffix(suffixIndex++)}`
          if (usedNames.has(sectionName.toLowerCase())) continue
          const [result] = await connection.execute(
            `INSERT INTO school_sections
               (grade_level, section_name, is_active, school_id, academic_year_id,
                academic_year_label, academic_term_id)
             VALUES (?, ?, TRUE, ?, ?, ?, ?)`,
            [grade, sectionName, schoolId, period.academicYearId,
              period.academicYear, period.termId]
          )
          const section = { id: Number(result.insertId), sectionName }
          activeSections.push({ ...section, assigned: 0 })
          sections.push(section)
          countBySection.set(section.id, { total: 0, Female: 0, Male: 0 })
          usedNames.add(sectionName.toLowerCase())
          created += 1
        }
      }
      activeSections.sort((a, b) => compareSectionNames(a.sectionName, b.sectionName))
      const ordered = sortAllocationStudents(students, sortBy)
      for (const student of ordered) {
        const section = activeSections.find((item) => item.assigned < capacity)
        if (!section) break
        section.assigned += 1
        assignments.push({ student, section })
      }
    }

    const assignmentsBySection = new Map()
    for (const assignment of assignments) {
      const key = Number(assignment.section.id)
      if (!assignmentsBySection.has(key)) assignmentsBySection.set(key, [])
      assignmentsBySection.get(key).push(assignment)
    }
    for (const [sectionId, sectionAssignments] of assignmentsBySection) {
      const section = sectionAssignments[0].section
      const studentIdsForSection = sectionAssignments.map(({ student }) => Number(student.id))
      const studentUserIds = sectionAssignments.map(({ student }) => Number(student.userId))
      const studentPlaceholders = studentIdsForSection.map(() => '?').join(', ')
      const userPlaceholders = studentUserIds.map(() => '?').join(', ')
      const currentStudentGrade = normalizedGradeSql(studentGradeExpression('students'))
      const [updated] = await connection.execute(
        `UPDATE students SET section_id = ?, section = ?, status = 'Active'
         WHERE id IN (${studentPlaceholders}) AND school_id = ?
           AND (section_id IS NULL OR NOT EXISTS (
             SELECT 1 FROM school_sections assignedSection
             WHERE assignedSection.id = students.section_id
               AND assignedSection.school_id = students.school_id
               AND assignedSection.academic_year_id = ?
               AND ${normalizedGradeSql('assignedSection.grade_level')} = ${currentStudentGrade}
           ))
           AND (enrollment_year_id = ?
             OR (enrollment_year_id IS NULL
               AND ${collatedTextSql('students.academic_year')} = ${collatedTextSql('?')}))
           AND ${currentStudentGrade} = ?`,
        [sectionId, section.sectionName, ...studentIdsForSection, schoolId,
          period.academicYearId, period.academicYearId, period.academicYear, grade]
      )
      if (Number(updated.affectedRows) !== studentIdsForSection.length) {
        await connection.rollback()
        return res.status(409).json({ message: 'Student assignments changed while this allocation was being saved. Refresh and try again.' })
      }
      await connection.execute(
        `UPDATE student_records SET section = ?, status = 'Active' WHERE user_id IN (${userPlaceholders})`,
        [section.sectionName, ...studentUserIds]
      )
    }
    await connection.commit()
    return res.json({
      message: 'Student sections assigned successfully.',
      assigned: assignments.length,
      assignments: assignments.map(({ student, section }) => ({
        studentId: student.id, sectionId: section.id, sectionName: section.sectionName,
      })),
    })
  } catch (error) {
    if (connection) await connection.rollback()
    console.error('Unable to assign Registrar student sections:', {
      code: error.code || null,
      sqlState: error.sqlState || null,
      sqlMessage: error.sqlMessage || null,
      message: error.message,
    })
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function getStudent(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid student ID.' })
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const period = await getCurrentAcademicPeriod(pool, schoolId)
    const currentGrade = normalizedGradeSql(studentGradeExpression())
    const sectionYearScope = period
      ? `AND section.academic_year_id = ?
         AND ${normalizedGradeSql('section.grade_level')} = ${currentGrade}`
      : 'AND 1 = 0'
    const [rows] = await pool.execute(
      `SELECT student.user_id AS id, student.full_name AS fullName, student.email,
              COALESCE(student.dob, student.date_of_birth) AS dob,
              student.age, student.birth_year AS birthYear, student.gender,
              ${studentGradeExpression('student', 'section.grade_level')} AS grade,
              CASE WHEN section.id IS NOT NULL THEN section.section_name ELSE NULL END AS section,
              section.id AS sectionId,
              student.previous_school AS previousSchool, student.region, student.zone,
              student.woreda, student.kebele, student.house_no AS houseNo,
              COALESCE(student.phone_number, student.phone) AS phoneNumber,
              student.guardian_name AS guardianName,
              COALESCE(student.guardian_relation, student.relationship) AS guardianRelation,
              student.guardian_phone AS guardianPhone, student.guardian_email AS guardianEmail,
              student.emergency_contact_name AS emergencyContactName,
              COALESCE(student.emergency_contact_phone, student.emergency_contact) AS emergencyContactPhone,
              student.address, student.photo_path AS photoUrl,
              student.parent_photo_url AS parentPhotoUrl,
              student.academic_year AS academicYear, student.registration_date AS registrationDate,
              student.status, student.academic_status AS academicStatus,
              student.section_status AS sectionStatus
       FROM students student
       LEFT JOIN school_sections section ON section.id = student.section_id
         AND section.school_id = student.school_id ${sectionYearScope}
       WHERE student.user_id = ? AND student.school_id = ?
       LIMIT 1`,
      period
        ? [period.academicYearId, req.params.id, schoolId]
        : [req.params.id, schoolId]
    )
    if (!rows.length) return res.status(404).json({ message: 'Student not found in your school.' })
    const assignments = await getCurrentYearSectionAssignments(pool, schoolId, period)
    const assignment = assignments.find((row) => Number(row.userId) === Number(rows[0].id))
    const student = assignment
      ? {
          ...rows[0],
          status: 'Active',
          sectionStatus: 'Confirmed / Enrolled',
          grade: assignment.sectionGradeLevel || rows[0].grade,
          section: assignment.sectionName,
          sectionId: assignment.sectionId,
        }
      : rows[0]
    return res.json({ ...student, studentId: String(student.id) })
  } catch (error) {
    return next(error)
  }
}

export async function updateStudent(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid student ID.' })
  const cleanupUploadedPhotos = () => Promise.all([req.file, req.parentPhotoFile].filter(Boolean).map(removeUploadedPhoto))
  let connection
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) {
      await cleanupUploadedPhotos()
      return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    }
    const [existingRows] = await pool.execute(
      `SELECT student.*, account.full_name AS accountName
       FROM students student
       JOIN users account ON account.id = student.user_id AND account.school_id = student.school_id
       WHERE student.user_id = ? AND student.school_id = ? AND account.role = 'Student'
       LIMIT 1`,
      [req.params.id, schoolId]
    )
    if (!existingRows.length) {
      await cleanupUploadedPhotos()
      return res.status(404).json({ message: 'Student not found in your school.' })
    }
    const existing = existingRows[0]
    const body = req.body ?? {}
    const field = (name, oldValue, fallback = '') => (
      typeof body[name] === 'string' ? body[name].trim() : String(existing[oldValue] ?? fallback)
    )
    const fullName = field('fullName', 'full_name', existing.accountName)
    const dobInput = typeof body.dob === 'string' || typeof body.dob === 'number'
      ? String(body.dob).trim()
      : typeof body.date_of_birth === 'string' || typeof body.date_of_birth === 'number'
        ? String(body.date_of_birth).trim()
        : existing.dob || existing.date_of_birth || ''
    const birthYearInput = typeof body.birthYear === 'string' || typeof body.birthYear === 'number'
      ? String(body.birthYear).trim()
      : typeof body.birth_year === 'string' || typeof body.birth_year === 'number'
        ? String(body.birth_year).trim()
        : String(existing.birth_year ?? '')
    const birthDetails = normalizeStudentBirthDetails(dobInput, birthYearInput)
    const dob = birthDetails.dateOfBirth
    const gender = field('gender', 'gender')
    const grade = field('grade', 'grade', existing.grade_level)
    const section = field('section', 'section')
    const previousSchool = field('previousSchool', 'previous_school')
    const region = field('region', 'region')
    const zone = field('zone', 'zone')
    const woreda = field('woreda', 'woreda')
    const kebele = field('kebele', 'kebele')
    const houseNo = field('houseNo', 'house_no')
    const phoneNumber = field('phoneNumber', 'phone_number', existing.phone)
    const guardianName = field('guardianName', 'guardian_name')
    const guardianRelation = field('guardianRelation', 'guardian_relation', existing.relationship)
    const guardianPhone = field('guardianPhone', 'guardian_phone')
    const guardianEmail = field('guardianEmail', 'guardian_email')
    const emergencyContactName = field('emergencyContactName', 'emergency_contact_name')
    const emergencyContactPhone = field('emergencyContactPhone', 'emergency_contact_phone', existing.emergency_contact)
    const academicYear = field('academicYear', 'academic_year')
    const registrationDateInput = typeof body.registrationDate === 'string'
      ? body.registrationDate.trim()
      : typeof body.registration_date === 'string'
        ? body.registration_date.trim()
        : existing.registration_date || new Date(existing.created_at).toISOString().slice(0, 10)
    const registrationDateDetails = parseFlexibleDate(registrationDateInput)
    const registrationDate = registrationDateDetails.date
    const email = field('email', 'email')
    const address = [region, zone, woreda, kebele, houseNo].filter(Boolean).join(', ') || existing.address || ''
    const password = typeof body.password === 'string' ? body.password : ''
    const requiredFields = [fullName, gender, grade, previousSchool, region, zone, woreda, kebele,
      phoneNumber, guardianName, guardianRelation, guardianPhone, emergencyContactName, emergencyContactPhone,
      academicYear, registrationDateInput]
    if (requiredFields.some((value) => !value)) {
      await cleanupUploadedPhotos()
      return res.status(400).json({ message: 'Complete all required student and guardian fields.' })
    }
    if (fullName.length > 100 || previousSchool.length > 200 || houseNo.length > 40
      || [region, zone, woreda, kebele].some((value) => value.length > 100)
      || [phoneNumber, guardianPhone, emergencyContactPhone].some((value) => value.length > 40 || value.replace(/\D/g, '').length < 7)
      || guardianName.length > 150 || guardianRelation.length > 50 || guardianEmail.length > 100
      || emergencyContactName.length > 150 || section.length > 30 || academicYear.length > 20
      || email.length > 100 || address.length > 1000) {
      await cleanupUploadedPhotos()
      return res.status(400).json({ message: 'One or more student details exceed the allowed length or format.' })
    }
    if ((email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      || (guardianEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardianEmail))) {
      await cleanupUploadedPhotos()
      return res.status(400).json({ message: 'Enter valid student and guardian email addresses.' })
    }
    const academicOptions = await getConfiguredAcademicOptions(pool, schoolId)
    if (!studentGrades.includes(grade) || !['Female', 'Male'].includes(gender)
      || (section && !academicOptions.sections.some((item) => item.gradeLevel === grade && item.sectionName === section))
      || !academicOptions.years.includes(academicYear)) {
      await cleanupUploadedPhotos()
      return res.status(400).json({ message: 'Select a valid grade and academic year, and a valid section if assigning one.' })
    }
    const parsedDob = dob ? new Date(`${dob}T00:00:00Z`) : null
    const parsedRegistrationDate = registrationDate ? new Date(`${registrationDate}T00:00:00Z`) : null
    if (!birthDetails.valid
      || (dob && (!validDate(dob) || Number.isNaN(parsedDob.getTime()) || parsedDob.toISOString().slice(0, 10) !== dob))
      || !registrationDateDetails.valid || !registrationDate || !validDate(registrationDate)
      || Number.isNaN(parsedRegistrationDate.getTime())
      || parsedRegistrationDate.toISOString().slice(0, 10) !== registrationDate) {
      await cleanupUploadedPhotos()
      return res.status(400).json({ message: 'Enter a valid date of birth or birth year and registration date.' })
    }
    let passwordHash
    if (password) {
      const policies = await pool.execute(
        'SELECT min_password_length, require_password_mixed_case, require_password_number FROM system_security_policy WHERE id = 1'
      )
      const policy = policies[0][0] ?? { min_password_length: 8, require_password_mixed_case: false, require_password_number: false }
      const passwordValid = password.length >= policy.min_password_length && password.length <= 72
        && (!policy.require_password_mixed_case || (/[a-z]/.test(password) && /[A-Z]/.test(password)))
        && (!policy.require_password_number || /\d/.test(password))
      if (!passwordValid) {
        await cleanupUploadedPhotos()
        return res.status(400).json({ message: `Student password must be at least ${policy.min_password_length} characters and meet the configured security policy.` })
      }
      passwordHash = await bcrypt.hash(password, 10)
    }
    const photoPath = req.file ? `/uploads/students/${req.file.filename}` : existing.photo_path
    const parentPhotoUrl = req.parentPhotoFile
      ? `/uploads/students/${req.parentPhotoFile.filename}`
      : existing.parent_photo_url
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const sectionId = await getActiveSectionId(connection, schoolId, grade, section, existing.section_id)
    const sectionName = sectionId ? section : null
    await connection.execute(
      `UPDATE users SET full_name = ?, grade_level = ?${passwordHash ? ', password = ?' : ''}
       WHERE id = ? AND school_id = ? AND role = 'Student'`,
      passwordHash
        ? [fullName, grade, passwordHash, req.params.id, schoolId]
        : [fullName, grade, req.params.id, schoolId]
    )
    await connection.execute(
      `UPDATE students SET full_name = ?, email = ?, dob = ?, date_of_birth = ?, age = ?, birth_year = ?, gender = ?,
         grade = ?, grade_level = ?, section = ?, section_id = ?, previous_school = ?, region = ?, zone = ?,
         woreda = ?, kebele = ?, house_no = ?, phone_number = ?, phone = ?, guardian_name = ?,
         guardian_relation = ?, relationship = ?, guardian_phone = ?, guardian_email = ?,
         emergency_contact_name = ?, emergency_contact_phone = ?, emergency_contact = ?,
         address = ?, photo_path = ?, parent_photo_url = ?, academic_year = ?, registration_date = ?
       WHERE user_id = ? AND school_id = ?`,
      [fullName, email || null, dob, dob, birthDetails.age, birthDetails.birthYear,
        gender, grade, grade, sectionName, sectionId, previousSchool,
        region, zone, woreda, kebele, houseNo || null, phoneNumber, phoneNumber, guardianName,
        guardianRelation, guardianRelation, guardianPhone, guardianEmail || null,
        emergencyContactName, emergencyContactPhone, emergencyContactPhone, address,
        photoPath, parentPhotoUrl, academicYear, registrationDate, req.params.id, schoolId]
    )
    await connection.execute(
      `UPDATE student_records SET date_of_birth = ?, gender = ?, phone = ?, guardian_name = ?,
         relationship = ?, guardian_phone = ?, guardian_email = ?, address = ?, section = ?,
         academic_year = ?, photo_path = ? WHERE user_id = ?`,
      [dob, gender, phoneNumber, guardianName, guardianRelation, guardianPhone, guardianEmail || null,
        address, sectionName, academicYear, photoPath, req.params.id]
    )
    await connection.commit()
    if (req.file && existing.photo_path) await removeStoredStudentPhoto(existing.photo_path)
    if (req.parentPhotoFile && existing.parent_photo_url) await removeStoredStudentPhoto(existing.parent_photo_url)
    return res.json({ id: Number(req.params.id), studentId: String(req.params.id), name: fullName, className: grade, section: sectionName, gender, status: sectionName ? existing.status : 'Unassigned' })
  } catch (error) {
    if (connection) await connection.rollback()
    await cleanupUploadedPhotos()
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'A user with this email address already exists.' })
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function deleteStudent(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid student ID.' })
  let connection
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [students] = await connection.execute(
      `SELECT photo_path AS photoPath, parent_photo_url AS parentPhotoUrl
       FROM students WHERE user_id = ? AND school_id = ? LIMIT 1 FOR UPDATE`,
      [req.params.id, schoolId]
    )
    if (!students.length) {
      await connection.rollback()
      return res.status(404).json({ message: 'Student not found in your school.' })
    }
    const [result] = await connection.execute(
      "DELETE FROM users WHERE id = ? AND school_id = ? AND role = 'Student'",
      [req.params.id, schoolId]
    )
    if (!result.affectedRows) {
      await connection.rollback()
      return res.status(404).json({ message: 'Student account not found in your school.' })
    }
    await connection.commit()
    await Promise.all([students[0].photoPath, students[0].parentPhotoUrl].map(removeStoredStudentPhoto))
    return res.json({ message: 'Student deleted.' })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function getAcademicOptions(req, res, next) {
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const options = await getConfiguredAcademicOptions(pool, schoolId)
    return res.json(options)
  } catch (error) { next(error) }
}

export async function getStudentProfile(req, res, next) {
  if (req.user.role !== 'Student') {
    return res.status(403).json({ message: 'Student profile access is only available to student accounts.' })
  }
  try {
    const [rows] = await pool.execute(
      `SELECT u.id, u.full_name AS name, u.email,
              ${studentGradeExpression('currentStudent', 'u.grade_level')} AS className,
              s.section, s.gender, s.phone, s.date_of_birth AS dateOfBirth,
              s.guardian_name AS guardianName, s.relationship AS guardianRelationship,
              s.guardian_phone AS guardianPhone, s.guardian_email AS guardianEmail,
              s.address, s.photo_path AS photoUrl, s.academic_year AS academicYear,
              COALESCE(currentStudent.status, s.status, 'Active') AS status,
              currentStudent.academic_status AS academicStatus,
              (currentStudent.academic_status IN ('Transferred', 'Transferred Out', 'Completed Grade 12')
                OR (currentStudent.academic_status <> 'Repeating Grade 12'
                  AND ${normalizedGradeSql(studentGradeExpression('currentStudent', 'u.grade_level'))} = 'Grade 12'
                  AND EXISTS (
                    SELECT 1 FROM permanent_academic_records transcript
                    WHERE transcript.school_id = currentStudent.school_id
                      AND transcript.student_id = currentStudent.id
                      AND transcript.grade_level = 'Grade 12'
                      AND LOWER(REPLACE(transcript.semester, ' ', '')) IN ('semester2', 'term2', 'semister2')
                      AND transcript.academic_year_id = (
                        SELECT MAX(latest.academic_year_id)
                        FROM permanent_academic_records latest
                        WHERE latest.school_id = currentStudent.school_id
                          AND latest.student_id = currentStudent.id
                          AND latest.grade_level = 'Grade 12'
                      )
                  ))) AS transcriptAvailable
       FROM users u
       LEFT JOIN student_records s ON s.user_id = u.id
       LEFT JOIN students currentStudent ON currentStudent.user_id = u.id
         AND currentStudent.school_id = u.school_id
       WHERE u.id = ? AND u.role = 'Student'
       LIMIT 1`,
      [req.user.id]
    )
    if (!rows.length) return res.status(404).json({ message: 'Student profile not found.' })
    return res.json(rows[0])
  } catch (error) {
    return next(error)
  }
}

export async function registerStudent(req, res, next) {
  const body = req.body ?? {}
  const cleanupUploadedPhotos = () => Promise.all([req.file, req.parentPhotoFile].filter(Boolean).map(removeUploadedPhoto))
  const fields = [
    'fullName', 'firstName', 'lastName', 'dob', 'gender', 'email', 'phoneNumber', 'phone',
    'previousSchool', 'guardianName', 'guardianRelation', 'relationship', 'guardianPhone',
    'guardianEmail', 'emergencyContactName', 'emergencyContactPhone', 'emergencyContact',
    'region', 'zone', 'woreda', 'kebele', 'houseNo', 'address', 'grade', 'className',
    'section', 'academicYear', 'registrationDate', 'birthYear', 'birth_year',
  ]
  const values = Object.fromEntries(fields.map((field) => [
    field,
    typeof body[field] === 'string'
      ? body[field].trim()
      : '',
  ]))
  values.dob ||= typeof body.dob === 'number'
    ? String(body.dob)
    : typeof body.date_of_birth === 'number'
      ? String(body.date_of_birth)
      : typeof body.date_of_birth === 'string' ? body.date_of_birth.trim() : ''
  const suppliedBirthYear = body.birthYear ?? body.birth_year
  if (!values.birthYear && typeof suppliedBirthYear === 'number') values.birthYear = String(suppliedBirthYear)
  values.birthYear ||= values.birth_year
  const birthDetails = normalizeStudentBirthDetails(values.dob, values.birthYear)
  const fullName = values.fullName || [values.firstName, values.lastName].filter(Boolean).join(' ')
  const grade = values.grade || values.className
  const phoneNumber = values.phoneNumber || values.phone
  const guardianRelation = values.guardianRelation || values.relationship
  const emergencyContactPhone = values.emergencyContactPhone || values.emergencyContact
  const registrationDateInput = values.registrationDate || new Date().toISOString().slice(0, 10)
  const registrationDateDetails = parseFlexibleDate(registrationDateInput)
  const registrationDate = registrationDateDetails.date
  const address = values.address || [values.region, values.zone, values.woreda, values.kebele, values.houseNo].filter(Boolean).join(', ')
  const requiredFields = [
    fullName, values.gender, phoneNumber, values.previousSchool,
    values.guardianName, guardianRelation, values.guardianPhone,
    values.emergencyContactName, emergencyContactPhone,
    values.region, values.zone, values.woreda, values.kebele,
    grade, ...(req.user.role === 'Registrar' ? [] : [values.section]),
    values.academicYear, registrationDate,
  ]
  if (requiredFields.some((field) => !field)) {
    await cleanupUploadedPhotos()
    return res.status(400).json({ message: 'Complete all required student details.' })
  }
  const maximumLengths = {
    email: 100, phoneNumber: 40, previousSchool: 200, guardianName: 150,
    guardianRelation: 50, relationship: 50, guardianPhone: 40, guardianEmail: 100,
    emergencyContactName: 150, emergencyContactPhone: 40, emergencyContact: 40,
    region: 100, zone: 100, woreda: 100, kebele: 100, houseNo: 40, address: 1000,
    section: 30, academicYear: 20,
  }
  if (Object.entries(maximumLengths).some(([field, limit]) => values[field].length > limit)) {
    await cleanupUploadedPhotos()
    return res.status(400).json({ message: 'One or more student details exceed the allowed length.' })
  }
  if (fullName.length > 100
    || [phoneNumber, values.guardianPhone, emergencyContactPhone].some((phone) => phone.replace(/\D/g, '').length < 7)) {
    await cleanupUploadedPhotos()
    return res.status(400).json({ message: 'Enter a full name of at most 100 characters and valid contact numbers.' })
  }
  if ((values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email))
    || (values.guardianEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.guardianEmail))) {
    await cleanupUploadedPhotos()
    return res.status(400).json({ message: 'Enter valid student and guardian email addresses.' })
  }
  let academicOptions
  let schoolId
  try {
    schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) {
      await cleanupUploadedPhotos()
      return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    }
    academicOptions = await getConfiguredAcademicOptions(pool, schoolId)
  } catch (error) {
    await cleanupUploadedPhotos()
    return next(error)
  }
  if (!['Female', 'Male'].includes(values.gender)
    || !studentGrades.includes(grade)
    || (values.section && !academicOptions.sections.some((section) => section.gradeLevel === grade && section.sectionName === values.section))
    || !academicOptions.years.includes(values.academicYear)
    || !/^\d{4}\/\d{4}$/.test(values.academicYear)) {
    await cleanupUploadedPhotos()
    return res.status(400).json({ message: 'Select a valid grade and gender.' })
  }
  const dob = birthDetails.dateOfBirth
  const parsedDate = dob ? new Date(`${dob}T00:00:00Z`) : null
  const parsedRegistrationDate = registrationDate ? new Date(`${registrationDate}T00:00:00Z`) : null
  if (!birthDetails.valid
    || (dob && (!validDate(dob) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== dob))
    || !registrationDateDetails.valid || !registrationDate || !validDate(registrationDate)
    || Number.isNaN(parsedRegistrationDate.getTime()) || parsedRegistrationDate.toISOString().slice(0, 10) !== registrationDate) {
    await cleanupUploadedPhotos()
    return res.status(400).json({ message: 'Enter a valid date of birth or birth year and registration date.' })
  }

  let connection
  try {
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await getCurrentAcademicPeriod(connection, schoolId)
    const requiresCheckIn = req.user.role === 'Registrar'
    const sectionId = requiresCheckIn
      ? null
      : await getActiveSectionId(connection, schoolId, grade, values.section)
    const sectionName = sectionId ? values.section : null
    const studentStatus = sectionId ? 'Active' : 'Unassigned'
    const academicStatus = grade === 'Grade 9' ? 'Active' : 'Enrolled'
    const enrolledForActiveYear = Boolean(period && values.academicYear === period.academicYear)
    const sectionStatus = enrolledForActiveYear || (sectionId && !requiresCheckIn)
      ? 'Confirmed / Enrolled'
      : 'Pending Check-In'
    const passwordHash = await bcrypt.hash(DEFAULT_TEMPORARY_PASSWORD, 10)
    const loginEmail = `student_${randomUUID().replaceAll('-', '')}@school.local`
    const [result] = await connection.execute(
      `INSERT INTO users
        (full_name, email, password, role, grade_level, registration_source, registered_by, school_id, must_change_password)
             VALUES (?, ?, ?, 'Student', ?, ?, ?, ?, TRUE)`,
      [
        fullName,
        loginEmail,
        passwordHash,
        grade,
        req.user.role === 'Registrar' ? 'registrar' : 'admin',
        req.user.id,
        schoolId,
      ]
    )
    await connection.execute(
      `INSERT INTO students (
         user_id, school_id, full_name, email, dob, date_of_birth, age, birth_year, gender, grade,
         grade_level, section, section_id, previous_school, region, zone, woreda, kebele, house_no,
         phone_number, phone, guardian_name, guardian_relation, relationship,
         guardian_phone, guardian_email, emergency_contact_name, emergency_contact_phone,
         emergency_contact, address, photo_path, parent_photo_url, academic_year, registration_date, status,
         academic_status, section_status, enrollment_year_id
       ) VALUES (${Array(38).fill('?').join(', ')})`,
      [
        result.insertId,
        schoolId,
        fullName,
        values.email || null,
        dob,
        dob,
        birthDetails.age,
        birthDetails.birthYear,
        values.gender,
        grade,
        grade,
        sectionName,
        sectionId,
        values.previousSchool,
        values.region,
        values.zone,
        values.woreda,
        values.kebele,
        values.houseNo || null,
        phoneNumber,
        phoneNumber,
        values.guardianName,
        guardianRelation,
        guardianRelation,
        values.guardianPhone,
        values.guardianEmail || null,
        values.emergencyContactName,
        emergencyContactPhone,
        emergencyContactPhone,
        address,
        req.file ? `/uploads/students/${req.file.filename}` : null,
        req.parentPhotoFile ? `/uploads/students/${req.parentPhotoFile.filename}` : null,
        values.academicYear,
        registrationDate,
        studentStatus,
        academicStatus,
        sectionStatus,
        enrolledForActiveYear ? period.academicYearId : null,
      ]
    )
    await connection.execute(
      `INSERT INTO student_records (
         user_id, date_of_birth, gender, phone, guardian_name, relationship,
         guardian_phone, guardian_email, address, section, academic_year, photo_path, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        result.insertId,
        dob,
        values.gender,
        phoneNumber,
        values.guardianName,
        guardianRelation,
        values.guardianPhone,
        values.guardianEmail || null,
        address,
        sectionName,
        values.academicYear,
        req.file ? `/uploads/students/${req.file.filename}` : null,
        studentStatus,
      ]
    )
    await recordActivity(connection, req, {
      action: 'student.registered',
      module: 'students',
      details: {
        studentId: result.insertId,
        targetName: fullName,
        targetRole: 'Student',
        grade,
        section: sectionName,
        schoolId,
      },
    })
    await connection.commit()
    return res.status(201).json({
      id: result.insertId,
      studentId: String(result.insertId),
      name: fullName,
      email: values.email || null,
      className: grade,
      section: sectionName,
      gender: values.gender,
      status: studentStatus,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    await cleanupUploadedPhotos()
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'A user with this email address already exists.' })
    }
    return next(error)
  } finally {
    connection?.release()
  }
}

const bulkTemplateFields = [
  { header: 'Full Name', key: 'full_name', width: 28 },
  { header: 'Gender (Female/Male)', key: 'gender', width: 22 },
  { header: 'Age (optional)', key: 'age', width: 14 },
  { header: 'Date of Birth (Ethiopian or ISO Gregorian)', key: 'dob', width: 38 },
  { header: 'Birth Year (optional)', key: 'birth_year', width: 20 },
  { header: 'Previous School', key: 'previous_school', width: 28 },
  { header: 'Previous Grade (optional)', key: 'previous_grade', width: 24 },
  { header: 'Enrolled Grade', key: 'grade', width: 18 },
  { header: 'Previous Transcript Reference (optional)', key: 'previous_transcript_ref', width: 38 },
  { header: 'Address (optional)', key: 'address', width: 32 },
  { header: 'Region', key: 'region', width: 18 },
  { header: 'Zone', key: 'zone', width: 18 },
  { header: 'Woreda', key: 'woreda', width: 18 },
  { header: 'Kebele', key: 'kebele', width: 18 },
  { header: 'House Number (optional)', key: 'house_no', width: 22 },
  { header: 'Phone Number', key: 'phone_number', width: 20 },
  { header: 'Email (optional)', key: 'email', width: 28 },
  { header: 'Guardian Name', key: 'guardian_name', width: 28 },
  { header: 'Guardian Occupation (optional)', key: 'guardian_occupation', width: 30 },
  { header: 'Guardian Relation', key: 'guardian_relation', width: 22 },
  { header: 'Guardian Phone', key: 'guardian_phone', width: 20 },
  { header: 'Guardian Home Phone (optional)', key: 'guardian_home_phone', width: 30 },
  { header: 'Guardian Kebele (optional)', key: 'guardian_kebele', width: 26 },
  { header: 'Guardian Email (optional)', key: 'guardian_email', width: 30 },
  { header: 'Emergency Contact Name', key: 'emergency_contact_name', width: 30 },
  { header: 'Emergency Contact Woreda (optional)', key: 'emergency_contact_woreda', width: 34 },
  { header: 'Emergency Contact Kebele (optional)', key: 'emergency_contact_kebele', width: 32 },
  { header: 'Emergency Contact Phone', key: 'emergency_contact_phone', width: 28 },
  { header: 'Emergency Contact Home Phone (optional)', key: 'emergency_contact_home_phone', width: 38 },
  { header: 'Emergency Contact Work Phone (optional)', key: 'emergency_contact_work_phone', width: 38 },
  { header: 'Registration Date (Ethiopian or ISO Gregorian)', key: 'registration_date', width: 40 },
  { header: 'Academic Year', key: 'academic_year', width: 18 },
  { header: 'Section (optional)', key: 'section', width: 18 },
]

const bulkHeaderAliases = {
  name: 'full_name',
  student_name: 'full_name',
  full_student_name: 'full_name',
  date_of_birth: 'dob',
  birth_date: 'dob',
  enrolled_grade: 'grade',
  grade_enrolled_grade: 'grade',
  previous_transcript_reference: 'previous_transcript_ref',
  transcript_ref: 'previous_transcript_ref',
  address_origin: 'address',
  phone: 'phone_number',
  parent_name: 'guardian_name',
  parent_relation: 'guardian_relation',
  parent_phone: 'guardian_phone',
  parent_home_phone: 'guardian_home_phone',
  emergency_name: 'emergency_contact_name',
  emergency_phone: 'emergency_contact_phone',
  emergency_home_phone: 'emergency_contact_home_phone',
  emergency_work_phone: 'emergency_contact_work_phone',
}

function normalizeBulkHeader(value) {
  const normalized = String(value ?? '').trim().toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
  return bulkHeaderAliases[normalized] || normalized
}

function bulkCellText(value) {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    if (value.result !== undefined) return bulkCellText(value.result)
    if (value.text !== undefined) return String(value.text).trim()
    if (Array.isArray(value.richText)) return value.richText.map((item) => item.text).join('').trim()
  }
  return String(value).trim()
}

function readBulkDate(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (Number.isInteger(value) && value >= 1900 && value <= new Date().getUTCFullYear()) return String(value)
    return new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400000)).toISOString().slice(0, 10)
  }
  return bulkCellText(value)
}

const requiredBulkHeaders = [
  'full_name', 'dob', 'gender', 'grade', 'previous_school', 'region', 'zone',
  'woreda', 'kebele', 'phone_number', 'guardian_name', 'guardian_relation',
  'guardian_phone', 'emergency_contact_name', 'emergency_contact_phone', 'academic_year',
]

export async function parseStudentBulkFile(file) {
  const extension = path.extname(file.originalname).toLowerCase()
  const workbook = new ExcelJS.Workbook()
  if (extension === '.xlsx') await workbook.xlsx.load(file.buffer)
  else if (extension === '.csv') {
    await workbook.csv.read(Readable.from([file.buffer]), {
      map: (value) => value === '' ? null : value,
    })
  }
  else throw Object.assign(new Error('Choose an .xlsx or .csv student registration file.'), { status: 400 })

  const worksheet = workbook.worksheets[0]
  if (!worksheet || worksheet.rowCount < 1) {
    throw Object.assign(new Error('The uploaded file does not contain a header row.'), { status: 400 })
  }
  if (worksheet.rowCount > 1001) {
    throw Object.assign(new Error('Bulk import is limited to 1,000 student rows per file.'), { status: 400 })
  }
  const headerIndexes = new Map()
  worksheet.getRow(1).eachCell((cell, column) => {
    const key = normalizeBulkHeader(cell.value)
    if (key) headerIndexes.set(key, column)
  })
  const missingHeaders = requiredBulkHeaders.filter((header) => !headerIndexes.has(header))
  if (missingHeaders.length) {
    throw Object.assign(new Error(`Template is missing required columns: ${missingHeaders.join(', ')}.`), { status: 400 })
  }

  const rows = []
  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber)
    const raw = Object.fromEntries(bulkTemplateFields.map(({ key }) => [key, '']))
    for (const [key, column] of headerIndexes) {
      raw[key] = ['dob', 'registration_date'].includes(key)
        ? readBulkDate(row.getCell(column).value)
        : bulkCellText(row.getCell(column).value)
    }
    if (Object.values(raw).some(Boolean)) rows.push({ row: rowNumber, raw })
  }
  return rows
}

export function validateStudentBulkRow(input, { academicOptions, activeAcademicYear, role = 'Registrar' }) {
  const raw = Object.fromEntries(bulkTemplateFields.map(({ key }) => [
    key,
    String(input?.[key] ?? ''),
  ]))
  const errors = []
  const registrationDateInput = raw.registration_date || new Date().toISOString().slice(0, 10)
  const registrationDateDetails = parseFlexibleDate(registrationDateInput)
  const address = raw.address || [raw.region, raw.zone, raw.woreda, raw.kebele, raw.house_no].filter(Boolean).join(', ')
  const gender = ({ female: 'Female', f: 'Female', male: 'Male', m: 'Male' })[raw.gender.toLowerCase()] || raw.gender
  const birthDetails = normalizeStudentBirthDetails(raw.dob, raw.birth_year)
  const age = birthDetails.age
  const suppliedAge = raw.age ? Number(raw.age) : null
  const digitsOnly = (value) => value.replace(/\D/g, '')
  const validPhone = (value) => /^\d{7,40}$/.test(digitsOnly(value))

  if (!raw.full_name || raw.full_name.length > 100) errors.push('Full Name is required and must be at most 100 characters.')
  if (!birthDetails.valid) errors.push('Provide a valid Date of Birth or Birth Year.')
  if (!['Female', 'Male'].includes(gender)) errors.push('Gender must be Female or Male.')
  if (!Number.isInteger(age) || age < 0 || age > 120
    || (suppliedAge !== null && (!Number.isInteger(suppliedAge) || suppliedAge !== age))) {
    errors.push('Age must be a whole number from 0 to 120 and match Date of Birth or Birth Year.')
  }
  if (!studentGrades.includes(raw.grade)) errors.push('Enrolled Grade must be Grade 9, Grade 10, Grade 11, or Grade 12.')
  if (role !== 'Registrar' && raw.section
    && !academicOptions.sections.some((section) => section.gradeLevel === raw.grade && section.sectionName === raw.section)) {
    errors.push('Section is not active for this grade at your school.')
  }
  if (!activeAcademicYear || raw.academic_year !== activeAcademicYear
    || !academicOptions.years.includes(raw.academic_year)) {
    errors.push('Academic Year must be the active academic year for your school.')
  }
  if (!raw.previous_school || raw.previous_school.length > 200) errors.push('Previous School is required and must be at most 200 characters.')
  if ([raw.region, raw.zone, raw.woreda, raw.kebele].some((value) => !value || value.length > 100)) {
    errors.push('Region, Zone, Woreda, and Kebele are required and limited to 100 characters each.')
  }
  if (raw.house_no.length > 40 || (raw.previous_grade && raw.previous_grade.length > 40)
    || (raw.previous_transcript_ref && raw.previous_transcript_ref.length > 100)) {
    errors.push('House Number, Previous Grade, or Previous Transcript Reference exceeds the allowed length.')
  }
  if (!validPhone(raw.phone_number)) errors.push('Phone Number must contain at least 7 digits.')
  if (raw.email && (raw.email.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.email))) errors.push('Email must be valid and at most 100 characters.')
  if (!raw.guardian_name || raw.guardian_name.length > 150) errors.push('Guardian Name is required and must be at most 150 characters.')
  if (!raw.guardian_relation || raw.guardian_relation.length > 50) errors.push('Guardian Relation is required and must be at most 50 characters.')
  if (!validPhone(raw.guardian_phone)) errors.push('Guardian Phone must contain at least 7 digits.')
  if (raw.guardian_email && (raw.guardian_email.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.guardian_email))) errors.push('Guardian Email must be valid and at most 100 characters.')
  if (!raw.emergency_contact_name || raw.emergency_contact_name.length > 150) errors.push('Emergency Contact Name is required and must be at most 150 characters.')
  if (!validPhone(raw.emergency_contact_phone)) errors.push('Emergency Contact Phone must contain at least 7 digits.')
  if (!registrationDateDetails.valid || !registrationDateDetails.date) {
    errors.push('Registration Date must be a valid Ethiopian or ISO Gregorian date.')
  }
  if (address.length > 1000 || (raw.guardian_occupation && raw.guardian_occupation.length > 150)
    || (raw.guardian_kebele && raw.guardian_kebele.length > 100)
    || [raw.emergency_contact_woreda, raw.emergency_contact_kebele].some((value) => value && value.length > 100)) {
    errors.push('Address or guardian/emergency contact details exceed the allowed length.')
  }
  const optionalPhones = [
    raw.guardian_home_phone, raw.emergency_contact_home_phone, raw.emergency_contact_work_phone,
  ]
  if (optionalPhones.some((value) => value && !validPhone(value))) {
    errors.push('Optional home and work phone numbers must contain at least 7 digits.')
  }

  return {
    errors,
    student: {
      ...raw,
      dob: birthDetails.dateOfBirth,
      gender,
      age,
      birth_year: birthDetails.birthYear,
      registration_date: registrationDateDetails.date,
      address,
    },
  }
}

export async function downloadStudentImportTemplate(req, res, next) {
  try {
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      const csvHeader = bulkTemplateFields
        .map(({ header }) => `"${header.replaceAll('"', '""')}"`)
        .join(',')
      res.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="student-registration-template.csv"',
      })
      return res.send(`\uFEFF${csvHeader}\r\n`)
    }
    const workbook = new ExcelJS.Workbook()
    workbook.creator = 'School SIMS'
    const worksheet = workbook.addWorksheet('Student Registration')
    worksheet.columns = bulkTemplateFields.map(({ header, key, width }) => ({
      header,
      key,
      width,
      style: [
        'dob', 'registration_date', 'house_no', 'phone_number', 'email', 'guardian_phone',
        'guardian_home_phone', 'guardian_kebele', 'guardian_email', 'emergency_contact_phone',
        'emergency_contact_home_phone', 'emergency_contact_work_phone',
      ].includes(key) ? { numFmt: '@' } : undefined,
    }))
    worksheet.views = [{ state: 'frozen', ySplit: 1 }]
    worksheet.autoFilter = { from: 'A1', to: `${worksheet.getColumn(bulkTemplateFields.length).letter}1` }
    worksheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
    worksheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF173A63' } }
    const buffer = await workbook.xlsx.writeBuffer()
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="student-registration-template.xlsx"',
    })
    return res.send(Buffer.from(buffer))
  } catch (error) {
    return next(error)
  }
}

export async function previewStudentBulkImport(req, res, next) {
  if (!req.file || !['.xlsx', '.csv'].includes(path.extname(req.file.originalname).toLowerCase())) {
    return res.status(400).json({ message: 'Choose an .xlsx or .csv student registration file.' })
  }
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const activePeriod = await getCurrentAcademicPeriod(pool, schoolId)
    if (!activePeriod) return res.status(409).json({ message: 'Configure and activate an academic year before importing students.' })
    const academicOptions = await getConfiguredAcademicOptions(pool, schoolId)
    const parsedRows = await parseStudentBulkFile(req.file)
    const rows = parsedRows.map(({ row, raw }) => {
      const { student, errors } = validateStudentBulkRow(raw, {
        academicOptions,
        activeAcademicYear: activePeriod.academicYear,
        role: req.user.role,
      })
      return {
        row,
        fullName: student.full_name,
        gender: student.gender,
        age: student.age,
        grade: student.grade,
        academicYear: student.academic_year,
        valid: errors.length === 0,
        errors,
      }
    })
    return res.json({
      activeAcademicYear: activePeriod.academicYear,
      validCount: rows.filter((row) => row.valid).length,
      invalidCount: rows.filter((row) => !row.valid).length,
      rows,
    })
  } catch (error) {
    return next(error)
  }
}

export async function bulkImportStudents(req, res, next) {
  if (!req.file || !['.xlsx', '.csv'].includes(path.extname(req.file.originalname).toLowerCase())) {
    return res.status(400).json({ message: 'Choose an .xlsx or .csv student registration file.' })
  }
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const activePeriod = await getCurrentAcademicPeriod(pool, schoolId)
    if (!activePeriod) return res.status(409).json({ message: 'Configure and activate an academic year before importing students.' })
    const academicOptions = await getConfiguredAcademicOptions(pool, schoolId)
    const parsedRows = await parseStudentBulkFile(req.file)
    const rowResults = []
    let importedCount = 0

    for (const { row, raw } of parsedRows) {
      const { student, errors } = validateStudentBulkRow(raw, {
        academicOptions,
        activeAcademicYear: activePeriod.academicYear,
        role: req.user.role,
      })
      if (errors.length) {
        rowResults.push({ row, status: 'skipped', message: errors.join(' ') })
        continue
      }

      let connection
      try {
        connection = await pool.getConnection()
        await connection.beginTransaction()
        const transactionPeriod = await getCurrentAcademicPeriod(connection, schoolId)
        if (!transactionPeriod || Number(transactionPeriod.academicYearId) !== Number(activePeriod.academicYearId)) {
          throw Object.assign(new Error('The active academic year changed during import.'), { code: 'ACTIVE_YEAR_CHANGED' })
        }
        const sectionId = req.user.role !== 'Registrar' && student.section
          ? await getActiveSectionId(connection, schoolId, student.grade, student.section)
          : null
        const sectionName = sectionId ? student.section : null
        const studentStatus = sectionId ? 'Active' : 'Unassigned'
        const sectionStatus = 'Confirmed / Enrolled'
        const academicStatus = student.grade === 'Grade 9' ? 'Active' : 'Enrolled'
        const passwordHash = await bcrypt.hash(DEFAULT_TEMPORARY_PASSWORD, 10)
        const loginEmail = `student_${randomUUID().replaceAll('-', '')}@school.local`
        const [userResult] = await connection.execute(
          `INSERT INTO users
            (full_name, email, password, role, grade_level, registration_source, registered_by, school_id, must_change_password)
           VALUES (?, ?, ?, 'Student', ?, ?, ?, ?, TRUE)`,
          [student.full_name, loginEmail, passwordHash, student.grade,
            req.user.role === 'Registrar' ? 'registrar' : 'admin', req.user.id, schoolId]
        )
        const studentColumns = [
          'user_id', 'school_id', 'full_name', 'email', 'dob', 'date_of_birth', 'gender', 'grade',
          'grade_level', 'section', 'section_id', 'previous_school', 'previous_grade',
          'previous_transcript_ref', 'age', 'birth_year', 'region', 'zone', 'woreda', 'kebele',
          'house_no', 'phone_number', 'phone', 'guardian_name', 'guardian_relation', 'relationship',
          'guardian_phone', 'guardian_home_phone', 'guardian_kebele', 'guardian_occupation',
          'guardian_email', 'emergency_contact_name', 'emergency_contact_woreda',
          'emergency_contact_kebele', 'emergency_contact_phone', 'emergency_contact_home_phone',
          'emergency_contact_work_phone', 'emergency_contact', 'address', 'photo_path',
          'parent_photo_url', 'academic_year', 'registration_date', 'status', 'academic_status',
          'section_status', 'enrollment_year_id',
        ]
        const studentValues = [
          userResult.insertId, schoolId, student.full_name, student.email || null, student.dob,
          student.dob, student.gender, student.grade, student.grade, sectionName, sectionId,
          student.previous_school, student.previous_grade || null, student.previous_transcript_ref || null,
          student.age, student.birth_year, student.region, student.zone, student.woreda, student.kebele,
          student.house_no || null, student.phone_number, student.phone_number, student.guardian_name,
          student.guardian_relation, student.guardian_relation, student.guardian_phone,
          student.guardian_home_phone || null, student.guardian_kebele || null,
          student.guardian_occupation || null, student.guardian_email || null,
          student.emergency_contact_name, student.emergency_contact_woreda || null,
          student.emergency_contact_kebele || null, student.emergency_contact_phone,
          student.emergency_contact_home_phone || null, student.emergency_contact_work_phone || null,
          student.emergency_contact_phone, student.address, null, null, student.academic_year,
          student.registration_date, studentStatus, academicStatus, sectionStatus,
          activePeriod.academicYearId,
        ]
        await connection.execute(
          `INSERT INTO students (${studentColumns.join(', ')})
           VALUES (${studentColumns.map(() => '?').join(', ')})`,
          studentValues
        )
        await connection.execute(
          `INSERT INTO student_records (
             user_id, date_of_birth, gender, phone, guardian_name, relationship,
             guardian_phone, guardian_email, address, section, academic_year, photo_path, status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
          [userResult.insertId, student.dob, student.gender, student.phone_number, student.guardian_name,
            student.guardian_relation, student.guardian_phone, student.guardian_email || null,
            student.address, sectionName, student.academic_year, studentStatus]
        )
        await recordActivity(connection, req, {
          action: 'student.registered',
          module: 'students',
          details: {
            studentId: userResult.insertId,
            targetName: student.full_name,
            targetRole: 'Student',
            grade: student.grade,
            section: sectionName,
            schoolId,
            academicYear: student.academic_year,
            bulkImport: true,
          },
        })
        await connection.commit()
        importedCount += 1
        rowResults.push({ row, status: 'inserted', studentId: String(userResult.insertId), name: student.full_name })
      } catch (error) {
        if (connection) await connection.rollback()
        const reason = error.code === 'ER_DUP_ENTRY'
          ? 'A database uniqueness conflict prevented this row.'
          : error.code === 'ACTIVE_YEAR_CHANGED'
            ? error.message
            : 'Database insert failed for this row.'
        rowResults.push({ row, status: 'skipped', message: reason })
      } finally {
        connection?.release()
      }
    }

    const failedRows = rowResults
      .filter((result) => result.status === 'skipped')
      .map(({ row, message }) => ({ row, reason: message }))
    const skipped = failedRows.length
    return res.status(200).json({
      importedCount,
      failedRows,
      inserted: importedCount,
      skipped,
      results: rowResults,
    })
  } catch (error) {
    return next(error)
  }
}

export async function getHomeImages(_req, res, next) {
  try {
    const [rows] = await pool.execute(
      'SELECT id, title, description, image_path AS imageUrl, category, created_at AS createdAt FROM gallery_images WHERE is_featured_home = TRUE AND is_active = TRUE ORDER BY created_at DESC'
    )
    res.json(rows)
  } catch (error) {
    next(error)
  }
}

export async function getPublicSchoolProfile(_req, res, next) {
  try {
    const [rows] = await pool.execute(
      `SELECT setting_key AS settingKey, setting_value AS settingValue
       FROM school_settings
       WHERE setting_key IN (
         'school_id', 'school_name', 'address', 'region', 'zone', 'wereda',
         'campus_city', 'campus_latitude', 'campus_longitude',
         'contact', 'contact_details', 'logo_path', 'stamp_path',
         'principal_signature_url', 'vice_principal_signature_url',
         'registrar_signature_url', 'teacher_signature_url'
       )`
    )
    const profile = Object.fromEntries(rows.map((row) => [row.settingKey, row.settingValue]))
    const schoolId = /^\d+$/.test(String(profile.school_id || '')) ? Number(profile.school_id) : 1
    const [schools] = await pool.execute(
      `SELECT id AS school_id, name AS school_name, address, region, zone, wereda,
              contact, contact_details, logo_path
       FROM schools WHERE id = ? AND is_active = TRUE LIMIT 1`,
      [schoolId]
    )
    const school = schools[0]
    res.json(school ? {
      ...profile,
      ...school,
      address: school.address || profile.address || '',
      region: school.region || profile.region || '',
      zone: school.zone || profile.zone || '',
      wereda: school.wereda || profile.wereda || '',
      contact: school.contact || profile.contact || '',
      contact_details: school.contact_details || profile.contact_details || '',
      logo_path: school.logo_path || profile.logo_path || '',
    } : profile)
  } catch (error) { next(error) }
}

export async function getWorkspaceAcademicPeriod(req, res, next) {
  try {
    const schoolId = await getAccountSchoolId(req.user.id)
    if (!schoolId) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const period = await getCurrentAcademicPeriod(pool, schoolId)
    const actingPrincipalAuthority = req.user.role === 'Vice Principal'
      ? await hasActingPrincipalAuthority(pool, schoolId, req.user.id)
      : false
    res.json({
      academicYear: period?.academicYear ?? null,
      semester: period?.semester ?? null,
      hasActingPrincipalAuthority: actingPrincipalAuthority,
    })
  } catch (error) { next(error) }
}

export async function uploadHomeImage(req, res, next) {
  let uploadedFileReferenced = false
  try {
    const { title, description = '', category = 'Events', is_featured_home = false } = req.body
    if (!req.file) return res.status(400).json({ message: 'An image file is required.' })
    if (!title?.trim()) {
      await removeUploadedPhoto(req.file)
      return res.status(400).json({ message: 'Title is required.' })
    }

    const imagePath = `/uploads/gallery/${req.file.filename}`
    const [result] = await pool.execute(
      `INSERT INTO gallery_images (title, description, image_path, category, is_featured_home)
       VALUES (?, ?, ?, ?, ?)`,
      [title.trim(), description.trim(), imagePath, category.trim(), Boolean(is_featured_home === true || is_featured_home === 'true')]
    )
    uploadedFileReferenced = true
    res.status(201).json({ id: result.insertId, title: title.trim(), description, imagePath, category })
  } catch (error) {
    if (!uploadedFileReferenced && req.file) await removeUploadedPhoto(req.file)
    next(error)
  }
}
