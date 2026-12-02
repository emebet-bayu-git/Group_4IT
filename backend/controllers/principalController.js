import { pool } from '../config/db.js'
import { evaluateAnnualPromotion, evaluatePromotion } from '../../shared/promotionRules.js'
import {
  getAcademicPeriodHint,
  getActiveAcademicPeriod,
  normalizeSemesterNumber,
} from '../utils/activeAcademicPeriod.js'

const normalizeGradeSql = (expression) =>
  `REPLACE(REPLACE(UPPER(TRIM(${expression})), 'GRADE', ''), ' ', '')`

async function getPrincipalSchoolId(user) {
  const actingSchoolId = Number(user?.schoolId)
  if (user?.hasActingPrincipalAuthority
    && Number.isSafeInteger(actingSchoolId) && actingSchoolId > 0) {
    return actingSchoolId
  }
  const [[principal]] = await pool.execute(
    `SELECT school_id AS schoolId
     FROM users
     WHERE id = ? AND is_active = TRUE
       AND (role = 'Principal' OR EXISTS (
         SELECT 1 FROM user_roles assignedRole
         WHERE assignedRole.user_id = users.id
           AND assignedRole.role = 'Principal' AND assignedRole.is_active = TRUE
       ))
     LIMIT 1`,
    [user?.id]
  )
  return principal?.schoolId || null
}

export async function getPrincipalWorkspaceOverview(req, res, next) {
  try {
    const schoolId = await getPrincipalSchoolId(req.user)
    if (!schoolId) {
      return res.status(403).json({ message: 'Your Principal account is not assigned to a school.' })
    }

    const [users] = await pool.execute(
      `SELECT account.id, account.full_name AS name, account.email,
              account.username, account.employee_id AS employeeId,
              account.student_number AS studentNumber, account.role,
              account.is_active AS isActive
       FROM users account
       WHERE (account.school_id = ?
          OR EXISTS (
            SELECT 1 FROM school_admin_assignments membership
            WHERE membership.user_id = account.id AND membership.school_id = ?
          ))
         AND account.role <> 'School Admin'
       ORDER BY account.role, account.full_name, account.id`,
      [schoolId, schoolId]
    )
    const roleCounts = new Map()
    for (const user of users) {
      roleCounts.set(user.role, (roleCounts.get(user.role) || 0) + 1)
      user.identifier = user.email || user.username || user.employeeId
        || user.studentNumber || `ID ${user.id}`
      user.isActive = Boolean(user.isActive)
    }

    return res.json({
      summary: {
        allStudents: roleCounts.get('Student') || 0,
        allTeachers: roleCounts.get('Teacher') || 0,
        totalUsers: users.length,
      },
      roles: [...roleCounts.entries()]
        .map(([role, count]) => ({ role, count }))
        .sort((left, right) => left.role.localeCompare(right.role)),
      users,
    })
  } catch (error) {
    console.error('Unable to load Principal workspace overview:', error.message)
    return next(error)
  }
}

function normalizeSemesterMode(value) {
  const normalized = String(value || '').trim().toLowerCase().replace(/[\s_-]/g, '')
  if (!normalized) return null
  if (normalized === 'annual') return 'annual'
  const semesterNumber = normalizeSemesterNumber(value)
  if (semesterNumber === 1) return 'semester1'
  if (semesterNumber === 2) return 'semester2'
  return undefined
}

async function getActiveSemesterMode(schoolId, request) {
  const period = await getActiveAcademicPeriod(
    pool, schoolId, getAcademicPeriodHint(request)
  )
  if (period?.semesterNumber === 1) return 'semester1'
  if (period?.semesterNumber === 2) return 'semester2'
  return 'annual'
}

async function getAnnualPromotionStudents(schoolId) {
  const [annualStudents] = await pool.execute(
    `SELECT secondSummary.student_id AS studentId,
            secondSummary.academic_year_id AS academicYearId,
           secondSummary.section_id AS sectionId,
           firstSummary.section_id AS semester1SectionId,
            firstSummary.term_id AS semester1TermId,
            secondSummary.term_id AS semester2TermId,
            secondSummary.grade_level AS gradeLevel,
            secondSummary.section_name AS sectionName,
            secondSection.stream AS stream,
            academicYear.name AS academicYear,
            student.full_name AS name,
            COALESCE(NULLIF(account.student_number, ''), CAST(student.id AS CHAR)) AS studentNumber
     FROM approved_student_term_summaries secondSummary
     JOIN academic_terms secondTerm ON secondTerm.id = secondSummary.term_id
       AND secondTerm.school_id = secondSummary.school_id
       AND LOWER(REPLACE(secondTerm.name, ' ', '')) IN ('semester2', 'term2', 'semister2')
     JOIN section_result_submissions secondSubmission
       ON secondSubmission.id = secondSummary.submission_id
       AND secondSubmission.school_id = secondSummary.school_id
       AND secondSubmission.status IN ('approved_by_principal', 'published')
     JOIN approved_student_term_summaries firstSummary
       ON firstSummary.school_id = secondSummary.school_id
       AND firstSummary.student_id = secondSummary.student_id
       AND firstSummary.academic_year_id = secondSummary.academic_year_id
       AND ${normalizeGradeSql('firstSummary.grade_level')} = ${normalizeGradeSql('secondSummary.grade_level')}
     JOIN academic_terms firstTerm ON firstTerm.id = firstSummary.term_id
       AND firstTerm.school_id = firstSummary.school_id
       AND LOWER(REPLACE(firstTerm.name, ' ', '')) IN ('semester1', 'term1', 'semister1')
     JOIN section_result_submissions firstSubmission
       ON firstSubmission.id = firstSummary.submission_id
       AND firstSubmission.school_id = firstSummary.school_id
       AND firstSubmission.status IN ('approved_by_principal', 'published')
     JOIN school_sections firstSection ON firstSection.id = firstSummary.section_id
       AND firstSection.school_id = firstSummary.school_id
     JOIN school_sections secondSection ON secondSection.id = secondSummary.section_id
       AND secondSection.school_id = secondSummary.school_id
     JOIN academic_years academicYear ON academicYear.id = secondSummary.academic_year_id
       AND academicYear.school_id = secondSummary.school_id
     JOIN students student ON student.id = secondSummary.student_id
       AND student.school_id = secondSummary.school_id
     JOIN users account ON account.id = student.user_id
       AND account.school_id = student.school_id AND account.role = 'Student'
     WHERE secondSummary.school_id = ?
       AND (${normalizeGradeSql('secondSummary.grade_level')} NOT IN ('11', '12')
         OR firstSection.stream COLLATE utf8mb4_unicode_ci
           <=> secondSection.stream COLLATE utf8mb4_unicode_ci)
     ORDER BY academicYear.start_date DESC, secondSummary.grade_level,
       secondSummary.section_name, student.full_name`,
    [schoolId]
  )

  if (!annualStudents.length) return []

  const termIdsByStudentYear = new Map(annualStudents.map((student) => [
    `${Number(student.studentId)}:${Number(student.academicYearId)}`,
    {
      semester1TermId: Number(student.semester1TermId),
      semester2TermId: Number(student.semester2TermId),
    },
  ]))
  const academicYearIds = [...new Set(annualStudents.map((student) => Number(student.academicYearId)))]
  const yearPlaceholders = academicYearIds.map(() => '?').join(', ')
  const sectionIds = [...new Set(annualStudents.flatMap((student) => [
    Number(student.sectionId), Number(student.semester1SectionId),
  ]))]
  const sectionPlaceholders = sectionIds.map(() => '?').join(', ')
  const [expectedSubjects] = sectionIds.length
    ? await pool.execute(
      `SELECT assignment.section_id AS sectionId, subject.id AS subjectId,
              subject.name, subject.department
       FROM section_subject_teachers assignment
       JOIN school_subjects subject ON subject.id = assignment.subject_id
         AND subject.school_id = assignment.school_id
       WHERE assignment.school_id = ? AND assignment.academic_year_id IN (${yearPlaceholders})
         AND assignment.section_id IN (${sectionPlaceholders})`,
      [schoolId, ...academicYearIds, ...sectionIds]
    )
    : [[]]
  const expectedSubjectsBySection = new Map()
  for (const subject of expectedSubjects) {
    const subjects = expectedSubjectsBySection.get(Number(subject.sectionId)) || new Map()
    subjects.set(Number(subject.subjectId), {
      subjectId: Number(subject.subjectId),
      name: subject.name,
      department: subject.department || null,
    })
    expectedSubjectsBySection.set(Number(subject.sectionId), subjects)
  }
  const [scoreRows] = await pool.execute(
    `SELECT grade.student_id AS studentId,
            grade.academic_year_id AS academicYearId,
            grade.term_id AS termId, subject.id AS subjectId,
            assignment.subject, subject.department, grade.total_100 AS total
     FROM student_grades grade
     JOIN approved_student_term_summaries summary
       ON summary.school_id = grade.school_id
       AND summary.student_id = grade.student_id
       AND summary.academic_year_id = grade.academic_year_id
       AND summary.term_id = grade.term_id
     JOIN section_result_submissions submission
       ON submission.id = summary.submission_id
       AND submission.school_id = summary.school_id
       AND submission.status IN ('approved_by_principal', 'published')
     JOIN academic_terms term ON term.id = grade.term_id
       AND term.school_id = grade.school_id
       AND LOWER(REPLACE(term.name, ' ', '')) IN ('semester1', 'term1', 'semister1',
         'semester2', 'term2', 'semister2')
     JOIN teacher_class_assignments assignment
       ON assignment.id = grade.assignment_id AND assignment.school_id = grade.school_id
       AND assignment.section_id = summary.section_id
     JOIN school_subjects subject
       ON subject.school_id = assignment.school_id
       AND subject.name COLLATE utf8mb4_unicode_ci = assignment.subject COLLATE utf8mb4_unicode_ci
     WHERE grade.school_id = ? AND grade.academic_year_id IN (${yearPlaceholders})`,
    [schoolId, ...academicYearIds]
  )

  const marksByStudentYear = new Map()
  for (const row of scoreRows) {
    const key = `${Number(row.studentId)}:${Number(row.academicYearId)}`
    const termIds = termIdsByStudentYear.get(key)
    const termId = Number(row.termId)
    if (!termIds || (termId !== termIds.semester1TermId && termId !== termIds.semester2TermId)) continue
    const subjects = marksByStudentYear.get(key) || new Map()
    const subjectKey = Number(row.subjectId)
    const subjectMarks = subjects.get(subjectKey) || {
      subjectId: subjectKey,
      name: row.subject,
      department: row.department || null,
      semester1: null,
      semester2: null,
    }
    if (termId === termIds.semester1TermId) subjectMarks.semester1 = Number(row.total)
    else subjectMarks.semester2 = Number(row.total)
    subjects.set(subjectKey, subjectMarks)
    marksByStudentYear.set(key, subjects)
  }

  const students = []
  for (const student of annualStudents) {
    const key = `${Number(student.studentId)}:${Number(student.academicYearId)}`
    const subjectMarks = marksByStudentYear.get(key) || new Map()
    const expectedById = new Map([
      ...(expectedSubjectsBySection.get(Number(student.semester1SectionId))?.entries() || []),
      ...(expectedSubjectsBySection.get(Number(student.sectionId))?.entries() || []),
    ])
    const expected = [...expectedById.values()]
    const annualDecision = evaluateAnnualPromotion(expected.map((subject) => ({
      ...subject,
      semester1: subjectMarks.get(Number(subject.subjectId))?.semester1 ?? null,
      semester2: subjectMarks.get(Number(subject.subjectId))?.semester2 ?? null,
    })))
    if (!annualDecision.complete) continue
    const subjects = annualDecision.subjects.map((subject) => ({
      name: subject.name,
      department: subject.department,
      average: subject.annualMark,
      isFailing: subject.isFailing,
    }))
    const decision = annualDecision
    if (!decision.promotionStatus) continue
    const failedSubjects = subjects
      .filter((subject) => subject.isFailing)
      .map((subject) => subject.name)

    students.push({
      id: Number(student.studentId),
      name: student.name,
      studentNumber: student.studentNumber,
      gradeLevel: student.gradeLevel,
      sectionName: student.sectionName,
      stream: student.stream,
      academicYear: student.academicYear,
      average: decision.average,
      failedSubjectCount: decision.failedSubjectCount,
      failedSubjects,
      promotionStatus: decision.promotionStatus,
      subjects: subjects.sort((left, right) => left.name.localeCompare(right.name)),
    })
  }
  return students
}

async function getSemesterPromotionStudents(schoolId, semesterMode) {
  const semesterNames = semesterMode === 'semester1'
    ? ['semester1', 'term1', 'semister1']
    : ['semester2', 'term2', 'semister2']
  const placeholders = semesterNames.map(() => '?').join(', ')
  const [scoreRows] = await pool.execute(
    `SELECT grade.student_id AS studentId,
            grade.academic_year_id AS academicYearId,
            grade.term_id AS termId,
            year.name AS academicYear,
            section.grade_level AS gradeLevel,
            section.section_name AS sectionName,
            section.stream AS stream,
            student.full_name AS name,
            COALESCE(NULLIF(account.student_number, ''), CAST(student.id AS CHAR)) AS studentNumber,
            assignment.subject,
            subject.department,
            grade.total_100 AS total
     FROM student_grades grade
     JOIN teacher_class_assignments assignment
       ON assignment.id = grade.assignment_id AND assignment.school_id = grade.school_id
     JOIN school_sections section
       ON section.id = assignment.section_id AND section.school_id = assignment.school_id
     JOIN academic_terms term ON term.id = grade.term_id
       AND term.school_id = grade.school_id
       AND LOWER(REPLACE(term.name, ' ', '')) IN (${placeholders})
     JOIN academic_years year ON year.id = grade.academic_year_id
       AND year.school_id = grade.school_id
     JOIN students student ON student.id = grade.student_id
       AND student.school_id = grade.school_id
     JOIN users account ON account.id = student.user_id
       AND account.school_id = student.school_id AND account.role = 'Student'
     LEFT JOIN school_subjects subject
       ON subject.school_id = assignment.school_id
       AND subject.name COLLATE utf8mb4_unicode_ci = assignment.subject COLLATE utf8mb4_unicode_ci
     WHERE grade.school_id = ?
     ORDER BY year.start_date DESC, section.grade_level, section.section_name,
       student.full_name, assignment.subject`,
    [...semesterNames, schoolId]
  )

  const groups = new Map()
  for (const row of scoreRows) {
    const key = `${Number(row.studentId)}:${Number(row.academicYearId)}:${Number(row.termId)}`
    const group = groups.get(key) || {
      id: Number(row.studentId),
      academicYearId: Number(row.academicYearId),
      name: row.name,
      studentNumber: row.studentNumber,
      gradeLevel: row.gradeLevel,
      sectionName: row.sectionName,
      stream: row.stream,
      academicYear: row.academicYear,
      subjectsByName: new Map(),
    }
    const subjectKey = String(row.subject).trim().toLowerCase()
    group.subjectsByName.set(subjectKey, {
      name: row.subject,
      department: row.department || null,
      average: Number(row.total),
    })
    groups.set(key, group)
  }

  return [...groups.values()].flatMap((group) => {
    const subjects = [...group.subjectsByName.values()]
    const decision = evaluatePromotion(subjects.map((subject) => subject.average))
    if (!decision.promotionStatus) return []
    const failedSubjects = subjects
      .filter((subject) => subject.average < 50)
      .map((subject) => subject.name)
    return [{
      id: group.id,
      name: group.name,
      studentNumber: group.studentNumber,
      gradeLevel: group.gradeLevel,
      sectionName: group.sectionName,
      stream: group.stream,
      academicYear: group.academicYear,
      average: decision.average,
      failedSubjectCount: decision.failedSubjectCount,
      failedSubjects,
      promotionStatus: decision.promotionStatus,
      subjects: subjects.sort((left, right) => left.name.localeCompare(right.name)),
    }]
  })
}

export async function getPrincipalPromotionStatus(req, res, next) {
  try {
    const schoolId = await getPrincipalSchoolId(req.user)
    if (!schoolId) {
      return res.status(403).json({ message: 'Your Principal account is not assigned to a school.' })
    }

    const requestedMode = normalizeSemesterMode(req.query.semester)
    if (requestedMode === undefined) {
      return res.status(400).json({ message: 'Choose Annual, Semester 1, or Semester 2.' })
    }
    const activeSemester = await getActiveSemesterMode(schoolId, req)
    let semester = requestedMode || activeSemester
    let students = semester === 'annual'
      ? await getAnnualPromotionStudents(schoolId)
      : await getSemesterPromotionStudents(schoolId, semester)

    if (!requestedMode && !students.length && semester !== 'annual') {
      const otherSemester = semester === 'semester1' ? 'semester2' : 'semester1'
      const otherSemesterStudents = await getSemesterPromotionStudents(schoolId, otherSemester)
      if (otherSemesterStudents.length) {
        semester = otherSemester
        students = otherSemesterStudents
      }
    }

    const [schoolSubjects] = await pool.execute(
      'SELECT name FROM school_subjects WHERE school_id = ? ORDER BY name',
      [schoolId]
    )
    const subjectNames = new Map(schoolSubjects.map((subject) => [
      String(subject.name).trim().toLowerCase(),
      subject.name,
    ]))
    for (const student of students) {
      for (const subject of student.subjects) {
        const key = String(subject.name).trim().toLowerCase()
        if (!subjectNames.has(key)) subjectNames.set(key, subject.name)
      }
    }

    return res.json({
      semester,
      activeSemester,
      subjects: [...subjectNames.values()],
      students,
    })
  } catch (error) {
    console.error('Unable to load Principal promotion results:', error.message)
    return next(error)
  }
}
