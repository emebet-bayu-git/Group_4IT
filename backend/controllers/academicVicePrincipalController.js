import { pool } from '../config/db.js'
import { getActiveAcademicPeriod, matchesAcademicPeriod } from '../utils/activeAcademicPeriod.js'
import { normalizeAcademicYearName } from '../../shared/ethiopianCalendar.js'

const grades = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']
const streams = ['Natural Science', 'Social Science']
const normalizeGrade = (value) => {
  const match = String(value ?? '').trim().toLowerCase().match(/^(?:grade\s*)?(\d+)$/)
  return match ? grades.find((grade) => grade.endsWith(match[1])) || '' : ''
}
const normalizedGradeSql = (expression) =>
  `TRIM(REPLACE(LOWER(TRIM(${expression})), 'grade', ''))`
const isValidWeeklyPeriodCount = (value) =>
  Number.isInteger(value) && value >= 1 && value <= 7
const requiresStream = (gradeLevel) => gradeLevel === 'Grade 11' || gradeLevel === 'Grade 12'
const normalizeStream = (value) => {
  const normalized = String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
  if (normalized === 'natural science') return 'Natural Science'
  if (normalized === 'social science') return 'Social Science'
  return ''
}
const normalizeCurriculumStream = (value) =>
  String(value || '').trim().toLowerCase() === 'both' ? 'Both' : normalizeStream(value)
const curriculumStreamsFor = (gradeLevel, stream) => {
  if (!requiresStream(gradeLevel)) return ['General']
  return stream === 'Both' ? streams : [stream]
}
const isLegacyStream = (stream) => !normalizeStream(stream)
const validId = (value) => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0
const collatedTextSql = (expression) =>
  `CONVERT(${expression} USING utf8mb4) COLLATE utf8mb4_unicode_ci`
const normalizeAcademicYearLabel = (value) => {
  const text = String(value ?? '').trim()
  const ethiopianYear = /^(\d{4})\s*(?:e\.?\s*c\.?|ethiopian calendar)$/i.exec(text)
  const comparable = ethiopianYear
    ? `${ethiopianYear[1]}/${Number(ethiopianYear[1]) + 1}`
    : text
  return normalizeAcademicYearName(comparable)?.toLowerCase()
    || comparable.toLowerCase().replace(/\s+/g, ' ')
}

function matchesAcademicYearIdentity(record, period) {
  if (!validId(period?.academicYearId)) return false
  const yearId = record?.academicYearId ?? record?.academic_year_id
  const yearLabel = record?.academicYearLabel ?? record?.academic_year_label
  const hasYearId = yearId !== null && yearId !== undefined && String(yearId).trim() !== ''
  const hasYearLabel = yearLabel !== null && yearLabel !== undefined && String(yearLabel).trim() !== ''
  if (hasYearId && Number(yearId) !== Number(period.academicYearId)) return false
  if (hasYearLabel
    && normalizeAcademicYearLabel(yearLabel) !== normalizeAcademicYearLabel(period.academicYear)) {
    return false
  }
  return hasYearId || hasYearLabel
}

function matchesAcademicWorkspacePeriod(record, period) {
  return matchesAcademicYearIdentity(record, period) && matchesAcademicPeriod(record, period)
}

export async function getSchoolId(userId, role = 'Vice Principal') {
  if (role === 'School Admin') {
    const [[user]] = await pool.execute(
      `SELECT school_id AS schoolId FROM users
       WHERE id = ? AND role = 'School Admin' AND is_active = TRUE LIMIT 1`,
      [userId]
    )
    if (validId(user?.schoolId)) return user.schoolId
    const [[assignment]] = await pool.execute(
      `SELECT school_id AS schoolId FROM school_admin_assignments
       WHERE user_id = ? ORDER BY assigned_at DESC LIMIT 1`,
      [userId]
    )
    return assignment?.schoolId
  }
  const [[user]] = await pool.execute(
    `SELECT school_id AS schoolId FROM users
     WHERE id = ? AND is_active = TRUE
       AND (role = ? OR EXISTS (SELECT 1 FROM user_roles assignedRole
                                WHERE assignedRole.user_id = users.id
                                  AND assignedRole.role = ? AND assignedRole.is_active = TRUE))
     LIMIT 1`,
    [userId, role, role]
  )
  return user?.schoolId
}

export async function getActiveAcademicYear(executor, schoolId) {
  return getActiveAcademicPeriod(executor, schoolId, {}, { requireTerm: false })
}

export async function getActiveSections(executor, schoolId, period, gradeLevel = '') {
  if (!period?.academicYear) return []
  const selectedGrade = gradeLevel ? normalizeGrade(gradeLevel) : ''
  if (gradeLevel && !selectedGrade) return []
  const values = [schoolId, period.academicYearId]
  const termFilter = period.termId
    ? 'AND (section.academic_term_id = ? OR section.academic_term_id IS NULL)'
    : ''
  if (period.termId) values.push(period.termId)
  const gradeFilter = selectedGrade
    ? `AND ${normalizedGradeSql('section.grade_level')} = ?`
    : ''
  if (selectedGrade) values.push(selectedGrade.replace(/^Grade\s+/i, ''))
  const [configuredSections] = await executor.execute(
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
     LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
       AND homeroom.school_id = section.school_id
     LEFT JOIN academic_terms term ON term.id = section.academic_term_id
       AND term.school_id = section.school_id
     WHERE section.school_id = ? AND section.is_active = TRUE
       AND (
         section.academic_year_id = ?
         OR section.academic_year_id IS NULL
       )
       ${termFilter}
       ${gradeFilter}
     ORDER BY (section.academic_term_id = ?) DESC,
              (section.academic_term_id IS NULL) DESC,
              term.start_date DESC, section.id DESC`,
    [...values, period.termId ?? null]
  )
  let sections = configuredSections.filter((section) => matchesAcademicWorkspacePeriod(section, period))
  if (!sections.length) {
    const allocatedGrade = normalizedGradeSql(
      `COALESCE(NULLIF(student.grade, ''), student.grade_level)`
    )
    const allocatedGradeFilter = selectedGrade
      ? `AND ${allocatedGrade} = ?`
      : ''
    const [allocatedSections] = await executor.execute(
      `SELECT DISTINCT section.id, section.grade_level AS gradeLevel,
              section.section_name AS sectionName,
              section.academic_year_id AS academicYearId,
              section.academic_year_label AS academicYearLabel,
              section.academic_term_id AS academicTermId,
              section.stream,
              section.homeroom_teacher_id AS homeroomTeacherId,
              homeroom.full_name AS homeroomTeacherName,
              term.start_date AS termStartDate
       FROM students student
       JOIN school_sections section ON section.id = student.section_id
         AND section.school_id = student.school_id
       LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
         AND homeroom.school_id = section.school_id
       LEFT JOIN academic_terms term ON term.id = section.academic_term_id
         AND term.school_id = section.school_id
       WHERE student.school_id = ?
         AND student.section_id IS NOT NULL
         AND student.status IN ('Active', 'Unassigned')
         AND LOWER(TRIM(COALESCE(student.academic_status, '')))
           NOT IN ('transferred', 'transferred out', 'withdrawn')
         AND LOWER(TRIM(COALESCE(student.section_status, '')))
           NOT IN ('transferred', 'transferred out')
         AND (student.enrollment_year_id = ? OR student.enrollment_year_id IS NULL)
         AND (
           section.academic_year_id = ?
           OR section.academic_year_id IS NULL
         )
         ${period.termId ? 'AND (section.academic_term_id = ? OR section.academic_term_id IS NULL)' : ''}
         AND ${normalizedGradeSql('section.grade_level')} = ${allocatedGrade}
         ${allocatedGradeFilter}
       ORDER BY (section.academic_term_id = ?) DESC,
                section.grade_level, section.section_name, section.id DESC`,
      [
        schoolId,
        period.academicYearId,
        period.academicYearId,
        ...(period.termId ? [period.termId] : []),
        ...(selectedGrade ? [selectedGrade.replace(/^Grade\s+/i, '')] : []),
        period.termId ?? null,
      ]
    )
    sections = allocatedSections.filter((section) => matchesAcademicWorkspacePeriod(section, period))
  }
  const normalize = (value) => String(value ?? '').trim().toLowerCase()
  const normalizeSection = (value) => normalize(value).replace(/^section\s*/, '')
  const uniqueSections = new Map()
  for (const section of sections) {
    const grade = normalizeGrade(section.gradeLevel) || normalize(section.gradeLevel)
    const stream = ['Grade 11', 'Grade 12'].includes(grade) ? normalize(section.stream) : ''
    const key = [
      grade,
      normalizeSection(section.sectionName),
      stream,
    ].join('\u0000')
    if (!uniqueSections.has(key)) uniqueSections.set(key, section)
    else {
      const current = uniqueSections.get(key)
      if (!current.homeroomTeacherId && section.homeroomTeacherId) {
        uniqueSections.set(key, {
          ...current,
          homeroomTeacherId: section.homeroomTeacherId,
          homeroomTeacherName: section.homeroomTeacherName,
        })
      }
    }
  }
  return [...uniqueSections.values()].map((section) => {
    const result = { ...section }
    delete result.academicTermId
    delete result.termStartDate
    return {
      ...result,
      academicYearId: Number(section.academicYearId ?? period.academicYearId),
      gradeLevel: normalizeGrade(section.gradeLevel) || section.gradeLevel,
      sectionName: /^[a-z]$/i.test(String(section.sectionName).trim())
        ? String(section.sectionName).trim().toUpperCase()
        : section.sectionName,
    }
  })
}

export async function getAcademicVicePrincipalWorkspace(req, res, next) {
  res.set('Cache-Control', 'no-store')
  try {
    const schoolId = await getSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    }
    const activePeriod = await getActiveAcademicYear(pool, schoolId)
    if (!activePeriod) {
      return res.status(409).json({ message: 'Configure an active academic year before managing teaching assignments.' })
    }
    const [yearRows] = await pool.execute(
      `SELECT id, name, is_active AS isActive
       FROM academic_years WHERE school_id = ?
       ORDER BY start_date DESC, id DESC`,
      [schoolId]
    )
    const [termRows] = await pool.execute(
      `SELECT id, academic_year_id AS academicYearId, name,
              is_current AS isCurrent
       FROM academic_terms WHERE school_id = ?
       ORDER BY start_date, id`,
      [schoolId]
    )
    const academicYears = yearRows.map((year) => ({
      id: Number(year.id),
      name: year.name,
      isActive: Boolean(year.isActive),
      terms: termRows
        .filter((term) => Number(term.academicYearId) === Number(year.id))
        .map((term) => ({
          id: Number(term.id),
          name: term.name,
          isCurrent: Boolean(term.isCurrent),
        })),
    }))
    const selectedAcademicYearId = req.query.academicYearId === undefined
      ? Number(activePeriod.academicYearId)
      : validId(req.query.academicYearId) ? Number(req.query.academicYearId) : null
    const selectedAcademicYear = academicYears.find((year) => year.id === selectedAcademicYearId)
    if (!selectedAcademicYear) {
      return res.status(400).json({ message: 'Choose a valid academic year for the teacher assignments.' })
    }
    const requestedTermId = req.query.termId === undefined
      ? (selectedAcademicYear.id === Number(activePeriod.academicYearId) && activePeriod.termId
        ? Number(activePeriod.termId)
        : null)
      : req.query.termId === 'all' ? null
        : validId(req.query.termId) ? Number(req.query.termId) : null
    const selectedTerm = requestedTermId === null
      ? null
      : selectedAcademicYear.terms.find((term) => term.id === requestedTermId)
    if (requestedTermId !== null && !selectedTerm) {
      return res.status(400).json({ message: 'Choose a semester in the selected academic year.' })
    }
    const period = {
      academicYearId: selectedAcademicYear.id,
      academicYear: selectedAcademicYear.name,
      termId: selectedTerm?.id || null,
      semester: selectedTerm?.name || null,
    }
    const rawSelectedGrade = typeof req.query.grade === 'string' ? req.query.grade : ''
    const selectedGrade = rawSelectedGrade ? normalizeGrade(rawSelectedGrade) : ''
    if (rawSelectedGrade && !selectedGrade) {
      return res.status(400).json({ message: 'Choose a valid grade level.' })
    }
    if (process.env.NODE_ENV === 'development') {
      console.debug('Loading Vice Principal sections for active academic period:', {
        schoolId: Number(schoolId),
        academicYearId: Number(period.academicYearId),
        academicYear: period.academicYear,
        semesterId: period.termId,
        semester: period.semester,
        gradeLevel: selectedGrade || null,
      })
    }
    const sections = await getActiveSections(pool, schoolId, period, selectedGrade)
    const periodSections = selectedGrade
      ? await getActiveSections(pool, schoolId, period)
      : sections
    const periodSectionIds = periodSections.map((section) => Number(section.id))
    const periodSectionScope = periodSectionIds.length
      ? `AND section.id IN (${periodSectionIds.map(() => '?').join(', ')})`
      : 'AND 1 = 0'
    const allocatedSectionTermFilter = period.termId
      ? 'AND (section.academic_term_id = ? OR section.academic_term_id IS NULL)'
      : ''
    const [allocatedSectionRows] = await pool.execute(
      `SELECT section.id, section.grade_level AS gradeLevel,
              section.section_name AS sectionName,
              section.academic_year_id AS academicYearId,
              section.academic_year_label AS academicYearLabel,
              section.academic_term_id AS academicTermId
       FROM school_sections section
       WHERE section.school_id = ?
         AND (section.academic_year_id = ? OR section.academic_year_id IS NULL)
         AND section.is_active = TRUE
         ${allocatedSectionTermFilter}
       ORDER BY section.grade_level, section.section_name`,
      [schoolId, period.academicYearId,
        ...(period.termId ? [period.termId] : [])]
    )
    const allocatedSections = allocatedSectionRows
      .filter((section) => matchesAcademicWorkspacePeriod(section, period))
      .map(({ gradeLevel, sectionName }) => ({ gradeLevel, sectionName }))
    const [[settings]] = await pool.execute(
      'SELECT max_weekly_periods AS maxWeeklyPeriods FROM school_academic_settings WHERE school_id = ?',
      [schoolId]
    )
    const maxWeeklyPeriods = Number(settings?.maxWeeklyPeriods || 24)
    const semesterLoadFilter = period.termId
      ? 'AND (section.academic_term_id = ? OR section.academic_term_id IS NULL)'
      : ''
    const [teachers] = await pool.execute(
      `SELECT account.id, account.full_name AS name,
              COALESCE(NULLIF(profile.specialization, ''), account.department) AS specialization,
              COALESCE(assignment.currentPeriods, 0) AS currentPeriods
       FROM users account
       LEFT JOIN teachers profile ON profile.id = account.id AND profile.school_id = account.school_id
       LEFT JOIN (
         SELECT logicalAssignment.teacher_id, SUM(logicalAssignment.weeklyPeriods) AS currentPeriods
         FROM (
           SELECT assignment.teacher_id, section.grade_level, section.section_name,
                  section.stream, assignment.subject_id,
                  MAX(assignment.weekly_periods) AS weeklyPeriods
           FROM section_subject_teachers assignment
           JOIN school_sections section ON section.id = assignment.section_id
             AND section.school_id = assignment.school_id
           JOIN school_grade_curriculum curriculum
             ON curriculum.school_id = assignment.school_id
             AND curriculum.grade_level COLLATE utf8mb4_unicode_ci = section.grade_level COLLATE utf8mb4_unicode_ci
             AND curriculum.subject_id = assignment.subject_id
             AND curriculum.stream COLLATE utf8mb4_unicode_ci = (CASE
               WHEN section.grade_level IN ('Grade 11', 'Grade 12') THEN section.stream
               ELSE 'General'
             END) COLLATE utf8mb4_unicode_ci
           WHERE assignment.school_id = ?
             AND assignment.academic_year_id = ?
             ${periodSectionScope}
             AND section.is_active = TRUE
             AND assignment.teacher_id IS NOT NULL
             ${semesterLoadFilter}
           GROUP BY assignment.teacher_id, section.grade_level, section.section_name,
                    section.stream, assignment.subject_id
         ) logicalAssignment
         GROUP BY logicalAssignment.teacher_id
       ) assignment ON assignment.teacher_id = account.id
       WHERE account.school_id = ? AND account.is_active = TRUE
         AND (account.role = 'Teacher' OR account.previous_role = 'Teacher'
           OR EXISTS (SELECT 1 FROM user_roles assignedRole
                      WHERE assignedRole.user_id = account.id
                        AND assignedRole.role = 'Teacher' AND assignedRole.is_active = TRUE)
           OR (account.role = 'Unit Leader' AND account.previous_role = 'Teacher'))
       ORDER BY account.full_name`,
      [schoolId, period.academicYearId, ...periodSectionIds,
        ...(period.termId ? [period.termId] : []), schoolId]
    )
    const [loads] = await pool.execute(
      `SELECT assignment.teacher_id AS teacherId,
              section.grade_level AS gradeLevel, section.section_name AS sectionName,
              assignment.academic_year_id AS sectionAcademicYearId,
              section.stream,
              subject.name AS subject, MAX(assignment.weekly_periods) AS weeklyPeriods
       FROM section_subject_teachers assignment
       JOIN school_sections section ON section.id = assignment.section_id
         AND section.school_id = assignment.school_id
       JOIN school_grade_curriculum curriculum
         ON curriculum.school_id = assignment.school_id
         AND curriculum.grade_level COLLATE utf8mb4_unicode_ci = section.grade_level COLLATE utf8mb4_unicode_ci
         AND curriculum.subject_id = assignment.subject_id
         AND curriculum.stream COLLATE utf8mb4_unicode_ci = (CASE
           WHEN section.grade_level IN ('Grade 11', 'Grade 12') THEN section.stream
           ELSE 'General'
         END) COLLATE utf8mb4_unicode_ci
       JOIN school_subjects subject ON subject.id = assignment.subject_id
         AND subject.school_id = assignment.school_id
       WHERE assignment.school_id = ?
         AND assignment.academic_year_id = ?
         ${periodSectionScope}
         AND section.is_active = TRUE
         AND assignment.teacher_id IS NOT NULL
         ${semesterLoadFilter}
       GROUP BY assignment.teacher_id, section.grade_level, section.section_name,
                section.academic_year_id, section.stream,
                assignment.subject_id, subject.name
       ORDER BY section.grade_level, section.section_name, subject.name`,
      [
        schoolId,
        period.academicYearId,
        ...periodSectionIds,
        ...(period.termId ? [period.termId] : []),
      ]
    )
    const sectionIds = sections.map((section) => Number(section.id))
    const [slotCountRows] = sectionIds.length
      ? await pool.execute(
        `SELECT COUNT(*) AS totalSlots,
                SUM(assignment.teacher_id IS NOT NULL) AS assignedSlots
         FROM school_sections section
         JOIN school_grade_curriculum curriculum ON curriculum.school_id = section.school_id
           AND curriculum.grade_level COLLATE utf8mb4_unicode_ci = section.grade_level COLLATE utf8mb4_unicode_ci
           AND curriculum.stream COLLATE utf8mb4_unicode_ci = (CASE
             WHEN section.grade_level IN ('Grade 11', 'Grade 12') THEN section.stream
             ELSE 'General'
           END) COLLATE utf8mb4_unicode_ci
         LEFT JOIN section_subject_teachers assignment
           ON assignment.school_id = section.school_id
           AND assignment.academic_year_id = ?
           AND assignment.section_id = section.id
           AND assignment.subject_id = curriculum.subject_id
         WHERE section.school_id = ? AND section.id IN (${sectionIds.map(() => '?').join(', ')})`,
        [period.academicYearId, schoolId, ...sectionIds]
      )
      : [[{ totalSlots: 0, assignedSlots: 0 }]]
    const [registeredSubjects] = await pool.execute(
      `SELECT curriculum.grade_level AS gradeLevel, curriculum.stream,
               subject.id AS subjectId, subject.name
        FROM school_grade_curriculum curriculum
        JOIN school_subjects subject ON subject.id = curriculum.subject_id
          AND subject.school_id = curriculum.school_id
        WHERE curriculum.school_id = ?
        ORDER BY subject.name, curriculum.grade_level, curriculum.stream`,
      [schoolId]
    )
    const slotCounts = slotCountRows[0]
    const nearLimitTeachers = teachers.filter((teacher) => (
      Number(teacher.currentPeriods) >= maxWeeklyPeriods * 0.8
    )).length
    const selectedSectionId = validId(req.query.sectionId) ? Number(req.query.sectionId) : null
    const includeCurriculum = req.query.includeCurriculum === 'true'
    const rawStream = typeof req.query.stream === 'string' ? req.query.stream : ''
    const requestedStream = normalizeStream(rawStream)
    if (includeCurriculum && requiresStream(selectedGrade) && rawStream.trim() && !requestedStream) {
      return res.status(400).json({ message: 'Select Natural Science or Social Science before viewing Grade 11 or Grade 12 subjects.' })
    }
    const selectedStream = requiresStream(selectedGrade)
      ? requestedStream || streams[0]
      : 'General'
    const requestedSectionName = typeof req.query.section === 'string'
      ? req.query.section.trim().replace(/^section\s+/i, '').toUpperCase()
      : ''
    const [curriculumSubjects] = includeCurriculum && selectedGrade
      ? await pool.execute(
        `SELECT curriculum.subject_id AS subjectId, subject.name,
                subject.department, curriculum.weekly_periods AS weeklyPeriods,
                curriculum.stream
         FROM school_grade_curriculum curriculum
         JOIN school_subjects subject ON subject.id = curriculum.subject_id
           AND subject.school_id = curriculum.school_id
         WHERE curriculum.school_id = ? AND curriculum.grade_level = ?
           AND curriculum.stream = ?
         ORDER BY subject.name`,
        [schoolId, selectedGrade, selectedStream]
      )
      : [[]]
    let subjectSlots = []
    let homeroomCandidates = []
    let section = selectedSectionId
      ? sections.find((item) => Number(item.id) === selectedSectionId)
      : null
    if (section && selectedGrade && selectedGrade !== section.gradeLevel) section = null
    if (!section && selectedGrade && requestedSectionName) {
      section = sections.find((item) => (
        item.gradeLevel === selectedGrade && item.sectionName === requestedSectionName
      )) || null
    }
    if (includeCurriculum && selectedGrade && requiresStream(selectedGrade)) {
      const candidates = section
        ? sections.filter((item) => (
          item.gradeLevel === section.gradeLevel && item.sectionName === section.sectionName
        ))
        : requestedSectionName
          ? sections.filter((item) => (
            item.gradeLevel === selectedGrade && item.sectionName === requestedSectionName
          ))
          : []
      section = candidates.find((item) => item.stream === selectedStream)
        || candidates.find((item) => isLegacyStream(item.stream))
        || null
    }
    if (selectedSectionId && !section && !includeCurriculum) {
      return res.status(404).json({ message: 'Choose a section in the active academic year.' })
    }
    if (includeCurriculum && selectedGrade) {
      const [slots] = await pool.execute(
        `SELECT curriculum.subject_id AS subjectId, subject.name,
                subject.department, curriculum.weekly_periods AS weeklyPeriods,
                curriculum.stream,
                assignment.teacher_id AS teacherId,
                assigned.full_name AS teacherName
         FROM school_grade_curriculum curriculum
         JOIN school_subjects subject ON subject.id = curriculum.subject_id
           AND subject.school_id = curriculum.school_id
         LEFT JOIN section_subject_teachers assignment ON assignment.school_id = curriculum.school_id
           AND assignment.academic_year_id = ? AND assignment.section_id = ?
           AND assignment.subject_id = curriculum.subject_id
         LEFT JOIN users assigned ON assigned.id = assignment.teacher_id
           AND assigned.school_id = assignment.school_id
         WHERE curriculum.school_id = ? AND curriculum.grade_level = ?
           AND curriculum.stream = ?
         ORDER BY subject.name`,
        [period.academicYearId, section?.id || 0, schoolId, selectedGrade, selectedStream]
      )
      subjectSlots = slots
    }
    if (section) {
      const [candidates] = await pool.execute(
        `SELECT teacher.id, teacher.full_name AS name,
                COALESCE(NULLIF(profile.specialization, ''), teacher.department) AS specialization
         FROM users teacher
         LEFT JOIN teachers profile ON profile.id = teacher.id AND profile.school_id = teacher.school_id
         WHERE teacher.school_id = ? AND teacher.is_active = TRUE
           AND (teacher.role IN ('Teacher', 'Unit Leader') OR teacher.previous_role = 'Teacher'
             OR EXISTS (SELECT 1 FROM user_roles assignedRole
                        WHERE assignedRole.user_id = teacher.id
                          AND assignedRole.role IN ('Teacher', 'Unit Leader')
                          AND assignedRole.is_active = TRUE))
         ORDER BY teacher.full_name`,
        [schoolId]
      )
      homeroomCandidates = candidates
    }
    const totalSections = sections.length
    return res.json({
      academicYearId: Number(period.academicYearId),
      academicYear: period.academicYear,
      semesterId: period.termId ? Number(period.termId) : null,
      semester: period.semester,
      activeAcademicYearId: Number(activePeriod.academicYearId),
      academicYears,
      maxWeeklyPeriods,
      sections,
      allocatedSections,
      teachers: teachers.map((teacher) => ({
        ...teacher,
        id: Number(teacher.id),
        currentPeriods: Number(teacher.currentPeriods),
      })),
      loads: loads.map((load) => ({ ...load, weeklyPeriods: Number(load.weeklyPeriods) })),
      registeredSubjects: registeredSubjects.map((subject) => ({
        ...subject,
        subjectId: Number(subject.subjectId),
      })),
      subjectSlots,
      curriculumSubjects: curriculumSubjects.map((subject) => ({
        ...subject,
        subjectId: Number(subject.subjectId),
        weeklyPeriods: Number(subject.weeklyPeriods),
      })),
      homeroomCandidates,
      stats: {
        totalSections,
        unassignedSubjectSlots: Math.max(0, Number(slotCounts.totalSlots || 0) - Number(slotCounts.assignedSlots || 0)),
        teachersNearPeriodLimit: nearLimitTeachers,
        sectionsWithoutHomeroomTeachers: sections.filter((section) => !section.homeroomTeacherId).length,
      },
    })
  } catch (error) {
    return next(error)
  }
}

export async function getSchoolAdminCurriculum(req, res, next) {
  const gradeLevel = typeof req.query.grade === 'string' ? req.query.grade : ''
  const requestedStream = normalizeCurriculumStream(req.query.stream)
  if (!grades.includes(gradeLevel)) {
    return res.status(400).json({ message: 'Choose a valid grade level.' })
  }
  const curriculumStream = requiresStream(gradeLevel) ? requestedStream : 'General'
  try {
    const schoolId = await getSchoolId(req.user.id, req.user.role)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your School Admin account is not assigned to a school.' })
    }
    const activePeriod = await getActiveAcademicYear(pool, schoolId)
    const streamValues = curriculumStream === 'Both' ? streams : [curriculumStream]
    const [curriculumRows] = curriculumStream
      ? await pool.execute(
        `SELECT curriculum.subject_id AS subjectId, subject.name,
                subject.department, curriculum.weekly_periods AS weeklyPeriods,
                curriculum.stream
         FROM school_grade_curriculum curriculum
         JOIN school_subjects subject ON subject.id = curriculum.subject_id
           AND subject.school_id = curriculum.school_id
         WHERE curriculum.school_id = ? AND curriculum.grade_level = ?
           AND curriculum.stream IN (${streamValues.map(() => '?').join(', ')})
         ORDER BY subject.name`,
        [schoolId, gradeLevel, ...streamValues]
      )
      : [[]]
    const curriculumSubjects = curriculumStream === 'Both'
      ? [...curriculumRows.reduce((subjects, subject) => {
        const key = Number(subject.subjectId)
        const existing = subjects.get(key)
        if (existing) {
          existing.streams.add(subject.stream)
        } else {
          subjects.set(key, { ...subject, streams: new Set([subject.stream]) })
        }
        return subjects
      }, new Map()).values()].map(({ streams: subjectStreams, ...subject }) => ({
        ...subject,
        stream: subjectStreams.size > 1 ? 'Both' : [...subjectStreams][0],
      }))
      : curriculumRows
    return res.json({
      academicYearId: activePeriod ? Number(activePeriod.academicYearId) : null,
      academicYear: activePeriod?.academicYear || '',
      semester: activePeriod?.semester || null,
      activeAcademicYearId: activePeriod ? Number(activePeriod.academicYearId) : null,
      sections: [],
      curriculumSubjects: curriculumSubjects.map((subject) => ({
        ...subject,
        subjectId: Number(subject.subjectId),
        weeklyPeriods: Number(subject.weeklyPeriods),
      })),
    })
  } catch (error) {
    return next(error)
  }
}

export async function createAcademicSection(req, res, next) {
  const { gradeLevel } = req.body ?? {}
  const rawStream = typeof req.body?.stream === 'string' ? req.body.stream : ''
  const requestedStream = normalizeStream(rawStream)
  const sectionStream = requiresStream(gradeLevel) ? requestedStream : 'General'
  const sectionName = typeof req.body?.sectionName === 'string'
    ? req.body.sectionName.trim().toUpperCase()
    : ''
  if (!grades.includes(gradeLevel) || !/^[A-Z]$/.test(sectionName)) {
    return res.status(400).json({ message: 'Choose a valid grade and section letter from A to Z.' })
  }
  if (requiresStream(gradeLevel) && !sectionStream
    || !requiresStream(gradeLevel) && rawStream && rawStream.trim().toLowerCase() !== 'general') {
    return res.status(400).json({ message: 'Select Natural Science or Social Science for Grade 11 or Grade 12 sections.' })
  }
  let connection
  try {
    const schoolId = await getSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    await connection.execute('SELECT id FROM schools WHERE id = ? FOR UPDATE', [schoolId])
    const period = await getActiveAcademicYear(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return res.status(409).json({ message: 'Configure an active academic year before adding sections.' })
    }
    const sections = await getActiveSections(connection, schoolId, period)
    const sameNameSections = sections.filter((section) => (
      section.gradeLevel === gradeLevel && section.sectionName === sectionName
    ))
    let existing = requiresStream(gradeLevel)
      ? sameNameSections.find((section) => section.stream === sectionStream)
      : sameNameSections[0]
    if (!existing && requiresStream(gradeLevel)) {
      existing = sameNameSections.find((section) => isLegacyStream(section.stream))
      if (existing) {
        await connection.execute(
          'UPDATE school_sections SET stream = ? WHERE school_id = ? AND id = ?',
          [sectionStream, schoolId, existing.id]
        )
        existing.stream = sectionStream
      }
    }
    if (existing) {
      await connection.commit()
      return res.json({ section: existing, created: false })
    }
    await connection.execute(
      `INSERT INTO school_sections
         (grade_level, section_name, is_active, school_id, academic_year_id,
          academic_year_label, academic_term_id, stream)
       VALUES (?, ?, TRUE, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE is_active = TRUE`,
      [gradeLevel, sectionName, schoolId, period.academicYearId,
        period.academicYear, period.termId, sectionStream]
    )
    const [[section]] = await connection.execute(
      `SELECT section.id, section.grade_level AS gradeLevel,
              section.section_name AS sectionName,
              section.stream,
              section.homeroom_teacher_id AS homeroomTeacherId,
              homeroom.full_name AS homeroomTeacherName
       FROM school_sections section
       LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
       WHERE section.school_id = ? AND section.grade_level = ?
         AND section.section_name = ? AND section.academic_year_id = ?
         AND section.academic_year_label = ?
         AND section.academic_term_id <=> ? AND section.stream = ?
       ORDER BY section.id DESC LIMIT 1 FOR UPDATE`,
      [schoolId, gradeLevel, sectionName, period.academicYearId,
        period.academicYear, period.termId, sectionStream]
    )
    if (!section) throw new Error('Unable to create the requested school section.')
    await connection.commit()
    return res.status(201).json({
      section: { ...section, sectionName: sectionName },
      created: true,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function saveAcademicSectionStream(req, res, next) {
  const { sectionId } = req.params
  const stream = normalizeStream(req.body?.stream)
  if (!validId(sectionId) || !streams.includes(stream)) {
    return res.status(400).json({ message: 'Choose Natural Science or Social Science for this section.' })
  }
  let connection
  try {
    const schoolId = await getSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    await connection.execute('SELECT id FROM schools WHERE id = ? FOR UPDATE', [schoolId])
    const period = await getActiveAcademicYear(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return res.status(409).json({ message: 'Configure an active academic year before setting a section stream.' })
    }
    const [[section]] = await connection.execute(
      `SELECT id, grade_level AS gradeLevel, section_name AS sectionName,
              academic_year_id AS academicYearId, academic_term_id AS academicTermId,
              stream AS currentStream
       FROM school_sections
       WHERE id = ? AND school_id = ? AND is_active = TRUE
         AND academic_year_id = ? AND academic_year_label = ?
       FOR UPDATE`,
      [sectionId, schoolId, period.academicYearId, period.academicYear]
    )
    if (!section || !requiresStream(section.gradeLevel)) {
      await connection.rollback()
      return res.status(404).json({ message: 'Choose an active Grade 11 or Grade 12 section.' })
    }
    const [equivalentSections] = await connection.execute(
      `SELECT id, stream FROM school_sections
       WHERE school_id = ? AND is_active = TRUE
         AND ${collatedTextSql('grade_level')} = ${collatedTextSql('?')}
         AND ${collatedTextSql('section_name')} = ${collatedTextSql('?')}
         AND academic_year_id = ? AND academic_year_label = ?
       ORDER BY id FOR UPDATE`,
      [schoolId, section.gradeLevel, section.sectionName,
        period.academicYearId, period.academicYear]
    )
    if (!equivalentSections.some((item) => Number(item.id) === Number(sectionId))) {
      await connection.rollback()
      return res.status(404).json({ message: 'Choose an active section in the current academic year.' })
    }
    const streamSection = equivalentSections.find((item) => item.stream === stream)
    if (streamSection) {
      await connection.commit()
      return res.json({ sectionId: Number(streamSection.id), stream, created: false })
    }
    const legacySection = equivalentSections.find((item) => isLegacyStream(item.stream))
    if (legacySection) {
      await connection.execute(
        'UPDATE school_sections SET stream = ? WHERE school_id = ? AND id = ?',
        [stream, schoolId, legacySection.id]
      )
      await connection.commit()
      return res.json({ sectionId: Number(legacySection.id), stream, created: false })
    }
    await connection.execute(
      `INSERT INTO school_sections
         (grade_level, section_name, is_active, school_id, academic_year_id,
          academic_year_label, academic_term_id, stream)
       VALUES (?, ?, TRUE, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE is_active = TRUE`,
      [section.gradeLevel, section.sectionName, schoolId,
        period.academicYearId, period.academicYear, period.termId, stream]
    )
    const [[createdSection]] = await connection.execute(
      `SELECT id FROM school_sections
       WHERE school_id = ? AND is_active = TRUE
         AND ${collatedTextSql('grade_level')} = ${collatedTextSql('?')}
         AND ${collatedTextSql('section_name')} = ${collatedTextSql('?')}
         AND academic_year_id = ? AND academic_year_label = ?
         AND academic_term_id <=> ?
         AND ${collatedTextSql('stream')} = ${collatedTextSql('?')}
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [schoolId, section.gradeLevel, section.sectionName,
        period.academicYearId, period.academicYear, period.termId, stream]
    )
    if (!createdSection) throw new Error('Unable to create the requested stream-specific section.')
    await connection.commit()
    return res.json({ sectionId: Number(createdSection.id), stream, created: true })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function saveAcademicCurriculumSubject(req, res, next) {
  const { gradeLevel, subjectName, department } = req.body ?? {}
  const rawStream = typeof req.body?.stream === 'string' ? req.body.stream : ''
  const requestedStream = normalizeCurriculumStream(rawStream)
  const curriculumStream = requiresStream(gradeLevel) ? requestedStream : 'General'
  const targetStreams = curriculumStreamsFor(gradeLevel, curriculumStream)
  const weeklyPeriods = Number(req.body?.weeklyPeriods)
  if (!grades.includes(gradeLevel) || typeof subjectName !== 'string'
    || !subjectName.trim() || subjectName.trim().length > 100
    || !isValidWeeklyPeriodCount(weeklyPeriods)
    || requiresStream(gradeLevel) && ![...streams, 'Both'].includes(curriculumStream)
    || !requiresStream(gradeLevel) && rawStream && rawStream.trim().toLowerCase() !== 'general'
    || department != null && (typeof department !== 'string' || department.trim().length > 100)) {
    return res.status(400).json({ message: 'Weekly periods must be an integer between 1 and 7, with valid grade, stream, subject, and department.' })
  }
  let connection
  try {
    const schoolId = await getSchoolId(req.user.id, req.user.role)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your School Admin account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await getActiveAcademicYear(connection, schoolId)
    const [subjectRows] = await connection.execute(
      `INSERT INTO school_subjects (school_id, name, department)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id),
         department = COALESCE(VALUES(department), department)`,
      [schoolId, subjectName.trim(), department?.trim() || null]
    )
    const subjectId = Number(subjectRows.insertId)
    for (const stream of targetStreams) {
      await connection.execute(
        `INSERT INTO school_grade_curriculum
           (school_id, grade_level, stream, subject_id, weekly_periods)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE weekly_periods = VALUES(weekly_periods)`,
        [schoolId, gradeLevel, stream, subjectId, weeklyPeriods]
      )
    }
    if (period) {
      for (const stream of targetStreams) {
        await connection.execute(
          `UPDATE section_subject_teachers assignment
           JOIN school_sections section ON section.id = assignment.section_id
             AND section.school_id = assignment.school_id
           SET assignment.weekly_periods = ?
           WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
             AND section.academic_year_label = ?
             AND assignment.subject_id = ? AND section.grade_level = ?
             AND (
               (section.grade_level IN ('Grade 9', 'Grade 10') AND ? = 'General')
               OR (section.grade_level IN ('Grade 11', 'Grade 12') AND section.stream = ?)
             )`,
          [weeklyPeriods, schoolId, period.academicYearId, period.academicYear,
            subjectId, gradeLevel, stream, stream]
        )
      }
    }
    await connection.commit()
    return res.json({
      message: 'Curriculum subject saved.',
      subjectId,
      name: subjectName.trim(),
      department: department?.trim() || null,
      stream: curriculumStream,
      weeklyPeriods,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function updateAcademicCurriculumSubject(req, res, next) {
  const subjectId = Number(req.params.subjectId)
  const { gradeLevel, subjectName, department } = req.body ?? {}
  const rawStream = typeof req.body?.stream === 'string' ? req.body.stream : ''
  const requestedStream = normalizeCurriculumStream(rawStream)
  const curriculumStream = requiresStream(gradeLevel) ? requestedStream : 'General'
  const targetStreams = curriculumStreamsFor(gradeLevel, curriculumStream)
  const weeklyPeriods = Number(req.body?.weeklyPeriods)
  if (!validId(subjectId) || !grades.includes(gradeLevel)
    || typeof subjectName !== 'string' || !subjectName.trim() || subjectName.trim().length > 100
    || !isValidWeeklyPeriodCount(weeklyPeriods)
    || requiresStream(gradeLevel) && ![...streams, 'Both'].includes(curriculumStream)
    || !requiresStream(gradeLevel) && rawStream && rawStream.trim().toLowerCase() !== 'general'
    || department != null && (typeof department !== 'string' || department.trim().length > 100)) {
    return res.status(400).json({ message: 'Weekly periods must be an integer between 1 and 7, with valid grade, stream, subject, and department.' })
  }
  let connection
  try {
    const schoolId = await getSchoolId(req.user.id, req.user.role)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your School Admin account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [curriculumRows] = await connection.execute(
      `SELECT curriculum.subject_id AS subjectId, curriculum.stream
       FROM school_grade_curriculum curriculum
       JOIN school_subjects subject ON subject.id = curriculum.subject_id
         AND subject.school_id = curriculum.school_id
       WHERE curriculum.school_id = ? AND curriculum.grade_level = ?
         AND curriculum.subject_id = ?
       FOR UPDATE`,
      [schoolId, gradeLevel, subjectId]
    )
    if (!curriculumRows.length) {
      await connection.rollback()
      return res.status(404).json({ message: 'The curriculum subject was not found for this grade and stream.' })
    }
    const [[duplicate]] = await connection.execute(
      `SELECT id FROM school_subjects
       WHERE school_id = ? AND name = ? AND id <> ? LIMIT 1 FOR UPDATE`,
      [schoolId, subjectName.trim(), subjectId]
    )
    if (duplicate) {
      await connection.rollback()
      return res.status(409).json({ message: 'A subject with that name is already registered for this school.' })
    }
    await connection.execute(
      `UPDATE school_subjects SET name = ?, department = ?
       WHERE id = ? AND school_id = ?`,
      [subjectName.trim(), department?.trim() || null, subjectId, schoolId]
    )
    const period = await getActiveAcademicYear(connection, schoolId)
    const obsoleteStreams = curriculumRows
      .map((row) => row.stream)
      .filter((stream) => !targetStreams.includes(stream))
    if (obsoleteStreams.length && period) {
      const placeholders = obsoleteStreams.map(() => '?').join(', ')
      await connection.execute(
        `DELETE assignment FROM section_subject_teachers assignment
         JOIN school_sections section ON section.id = assignment.section_id
           AND section.school_id = assignment.school_id
         WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
           AND section.academic_year_label = ? AND section.grade_level = ?
           AND section.stream IN (${placeholders}) AND assignment.subject_id = ?`,
        [schoolId, period.academicYearId, period.academicYear, gradeLevel,
          ...obsoleteStreams, subjectId]
      )
      await connection.execute(
        `DELETE assignment FROM teacher_subject_assignments assignment
         JOIN school_sections section ON section.id = assignment.section_id
           AND section.school_id = assignment.school_id
         WHERE assignment.school_id = ? AND section.academic_year_label = ?
           AND section.grade_level = ? AND section.stream IN (${placeholders})
           AND assignment.subject_id = ?`,
        [schoolId, period.academicYear, gradeLevel, ...obsoleteStreams, subjectId]
      )
    }
    if (obsoleteStreams.length) {
      const placeholders = obsoleteStreams.map(() => '?').join(', ')
      await connection.execute(
        `DELETE FROM school_grade_curriculum
         WHERE school_id = ? AND grade_level = ? AND subject_id = ?
           AND stream IN (${placeholders})`,
        [schoolId, gradeLevel, subjectId, ...obsoleteStreams]
      )
    }
    for (const stream of targetStreams) {
      await connection.execute(
        `INSERT INTO school_grade_curriculum
           (school_id, grade_level, stream, subject_id, weekly_periods)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE weekly_periods = VALUES(weekly_periods)`,
        [schoolId, gradeLevel, stream, subjectId, weeklyPeriods]
      )
    }
    if (period) {
      for (const stream of targetStreams) {
        await connection.execute(
          `UPDATE section_subject_teachers assignment
           JOIN school_sections section ON section.id = assignment.section_id
             AND section.school_id = assignment.school_id
           SET assignment.weekly_periods = ?
           WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
             AND section.academic_year_label = ?
             AND assignment.subject_id = ? AND section.grade_level = ?
             AND (
               (section.grade_level IN ('Grade 9', 'Grade 10') AND ? = 'General')
               OR (section.grade_level IN ('Grade 11', 'Grade 12') AND section.stream = ?)
             )`,
          [weeklyPeriods, schoolId, period.academicYearId, period.academicYear,
            subjectId, gradeLevel, stream, stream]
        )
      }
    }
    await connection.commit()
    return res.json({
      message: 'Curriculum subject saved.',
      subjectId,
      name: subjectName.trim(),
      department: department?.trim() || null,
      stream: curriculumStream,
      weeklyPeriods,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'A subject with that name is already registered for this school.' })
    }
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function deleteAcademicCurriculumSubject(req, res, next) {
  const subjectId = Number(req.params.subjectId)
  const gradeLevel = req.body?.gradeLevel
  const rawStream = typeof req.body?.stream === 'string' ? req.body.stream : ''
  const requestedStream = normalizeCurriculumStream(rawStream)
  const curriculumStream = requiresStream(gradeLevel) ? requestedStream : 'General'
  const targetStreams = curriculumStreamsFor(gradeLevel, curriculumStream)
  if (!validId(subjectId) || !grades.includes(gradeLevel)
    || requiresStream(gradeLevel) && ![...streams, 'Both'].includes(curriculumStream)
    || !requiresStream(gradeLevel) && rawStream && rawStream.trim().toLowerCase() !== 'general') {
    return res.status(400).json({ message: 'Provide a valid curriculum subject, grade, and stream.' })
  }
  let connection
  try {
    const schoolId = await getSchoolId(req.user.id, req.user.role)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your School Admin account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const streamPlaceholders = targetStreams.map(() => '?').join(', ')
    const [curriculumRows] = await connection.execute(
      `SELECT curriculum.subject_id AS subjectId, subject.name
       FROM school_grade_curriculum curriculum
       JOIN school_subjects subject ON subject.id = curriculum.subject_id
         AND subject.school_id = curriculum.school_id
       WHERE curriculum.school_id = ? AND curriculum.grade_level = ?
         AND curriculum.stream IN (${streamPlaceholders}) AND curriculum.subject_id = ?
       FOR UPDATE`,
      [schoolId, gradeLevel, ...targetStreams, subjectId]
    )
    if (!curriculumRows.length) {
      await connection.rollback()
      return res.status(404).json({ message: 'The curriculum subject was not found for this grade and stream.' })
    }
    const curriculum = curriculumRows[0]
    const period = await getActiveAcademicYear(connection, schoolId)
    if (period) {
      for (const stream of targetStreams) {
        const [sections] = await connection.execute(
          `SELECT id FROM school_sections
           WHERE school_id = ? AND is_active = TRUE AND grade_level = ?
             AND academic_year_label = ?
             AND (academic_year_id = ? OR academic_year_id IS NULL)
             AND (? = 'General' OR stream = ?)
           ORDER BY id FOR UPDATE`,
          [schoolId, gradeLevel, period.academicYear, period.academicYearId, stream, stream]
        )
        const sectionIds = sections.map((section) => Number(section.id))
        if (sectionIds.length) {
          const sectionIdPlaceholders = sectionIds.map(() => '?').join(', ')
          const [assignments] = await connection.execute(
            `SELECT id FROM teacher_class_assignments
             WHERE school_id = ? AND section_id IN (${sectionIdPlaceholders}) AND subject = ?
             ORDER BY id FOR UPDATE`,
            [schoolId, ...sectionIds, curriculum.name]
          )
          for (const assignment of assignments) {
            const [[unarchivedGrade]] = await connection.execute(
              `SELECT grade.id FROM student_grades grade
               LEFT JOIN permanent_academic_records archived
                 ON archived.assignment_id = grade.assignment_id
                 AND archived.student_id = grade.student_id
                 AND archived.academic_year_id = grade.academic_year_id
                 AND archived.term_id = grade.term_id
               WHERE grade.assignment_id = ? AND grade.academic_year_id = ?
                 AND archived.id IS NULL LIMIT 1`,
              [assignment.id, period.academicYearId]
            )
            if (unarchivedGrade) {
              await connection.rollback()
              return res.status(409).json({
                message: 'Finalize unarchived results for this subject before deleting it from the curriculum.',
              })
            }
          }
          await connection.execute(
            `DELETE FROM section_subject_teachers
             WHERE school_id = ? AND academic_year_id = ?
               AND section_id IN (${sectionIdPlaceholders}) AND subject_id = ?`,
            [schoolId, period.academicYearId, ...sectionIds, subjectId]
          )
          await connection.execute(
            `DELETE FROM teacher_subject_assignments
             WHERE school_id = ? AND section_id IN (${sectionIdPlaceholders}) AND subject_id = ?`,
            [schoolId, ...sectionIds, subjectId]
          )
        }
      }
    }
    await connection.execute(
      `DELETE FROM school_grade_curriculum
       WHERE school_id = ? AND grade_level = ? AND stream IN (${streamPlaceholders})
         AND subject_id = ?`,
      [schoolId, gradeLevel, ...targetStreams, subjectId]
    )
    await connection.execute(
      `INSERT INTO activity_logs
         (actor_id, actor_role, ip_address, action, module, details)
       VALUES (?, ?, ?, 'curriculum.subject_deleted', 'curriculum', ?)`,
      [req.user.id, req.user.role, req.ip, JSON.stringify({
        schoolId,
        gradeLevel,
        stream: curriculumStream,
        subjectId,
        subject: curriculum.name,
      })]
    )
    await connection.commit()
    return res.json({ message: 'Curriculum subject deleted.' })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function initializeAcademicCurriculum(req, res, next) {
  const subjects = [
    { name: 'Mathematics', department: 'Mathematics' },
    { name: 'English', department: 'English' },
    { name: 'Physics', department: 'Physics' },
    { name: 'Chemistry', department: 'Chemistry' },
    { name: 'Biology', department: 'Biology' },
    { name: 'Geography', department: 'Geography' },
    { name: 'History', department: 'History' },
    { name: 'Civics', department: 'Civics' },
    { name: 'Information Technology', department: 'Information Technology' },
    { name: 'Amharic', department: 'Amharic' },
    { name: 'Health/Physical Education', department: 'Health/Physical Education' },
  ]
  let connection
  try {
    const schoolId = await getSchoolId(req.user.id, req.user.role)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your School Admin account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    for (const subject of subjects) {
      const [subjectRows] = await connection.execute(
        `INSERT INTO school_subjects (school_id, name, department)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id),
           department = COALESCE(department, VALUES(department))`,
        [schoolId, subject.name, subject.department]
      )
      const subjectId = Number(subjectRows.insertId)
      for (const gradeLevel of grades.slice(0, 2)) {
        await connection.execute(
          `INSERT IGNORE INTO school_grade_curriculum
             (school_id, grade_level, stream, subject_id, weekly_periods)
           VALUES (?, ?, 'General', ?, 4)`,
          [schoolId, gradeLevel, subjectId]
        )
      }
    }
    await connection.commit()
    return res.json({
      message: 'Default curriculum subjects initialized for Grades 9–10. Register Grade 11–12 subjects separately for each stream.',
      subjectCount: subjects.length,
      gradeCount: 2,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function saveAcademicSubjectTeacher(req, res, next) {
  const { sectionId, subjectId } = req.params
  const teacherId = req.body?.teacherId === '' || req.body?.teacherId == null
    ? null
    : Number(req.body.teacherId)
  const requestedStream = normalizeStream(req.body?.stream)
  if (!validId(sectionId) || !validId(subjectId)
    || teacherId !== null && !validId(teacherId)) {
    return res.status(400).json({ message: 'Choose a valid section, subject, and teacher.' })
  }
  let connection
  try {
    const schoolId = await getSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    await connection.execute('SELECT id FROM schools WHERE id = ? FOR UPDATE', [schoolId])
    const period = await getActiveAcademicYear(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return res.status(409).json({ message: 'Configure an active academic year before managing teaching assignments.' })
    }
    const [sectionRows] = await connection.execute(
      `SELECT id, grade_level AS gradeLevel, section_name AS sectionName,
              academic_year_id AS academicYearId,
              academic_year_label AS academicYearLabel,
              academic_term_id AS academicTermId, is_active AS isActive, stream
       FROM school_sections
       WHERE id = ? AND school_id = ?
       FOR UPDATE`,
      [sectionId, schoolId]
    )
    let section = sectionRows[0]
    if (!section) {
      await connection.rollback()
      return res.status(404).json({ message: 'The selected section was not found in your school.' })
    }
    if (Number(section.isActive) !== 1) {
      await connection.rollback()
      return res.status(409).json({ message: 'The selected section is inactive.' })
    }
    if (!matchesAcademicWorkspacePeriod(section, period)) {
      await connection.rollback()
      return res.status(404).json({ message: 'Choose a section in the active academic year.' })
    }
    let assignmentStream = requiresStream(section.gradeLevel) ? normalizeStream(section.stream) : 'General'
    if (requiresStream(section.gradeLevel) && !streams.includes(assignmentStream)) {
      if (!streams.includes(requestedStream)) {
        await connection.rollback()
        return res.status(409).json({ message: 'Choose Natural Science or Social Science before assigning this section.' })
      }
      const [[matchingSection]] = await connection.execute(
        `SELECT id, grade_level AS gradeLevel, section_name AS sectionName,
                academic_year_id AS academicYearId,
                academic_year_label AS academicYearLabel,
                academic_term_id AS academicTermId, stream
         FROM school_sections
         WHERE school_id = ? AND is_active = TRUE
           AND ${collatedTextSql('grade_level')} = ${collatedTextSql('?')}
           AND ${collatedTextSql('section_name')} = ${collatedTextSql('?')}
           AND ${collatedTextSql('stream')} = ${collatedTextSql('?')}
           AND (academic_year_id = ? OR academic_year_id IS NULL)
         ORDER BY id LIMIT 1 FOR UPDATE`,
        [schoolId, section.gradeLevel, section.sectionName, requestedStream,
          period.academicYearId]
      )
      if (matchingSection && matchesAcademicYearIdentity(matchingSection, period)) {
        section = matchingSection
      } else {
        await connection.execute(
          'UPDATE school_sections SET stream = ? WHERE school_id = ? AND id = ?',
          [requestedStream, schoolId, section.id]
        )
        section.stream = requestedStream
      }
      assignmentStream = requestedStream
    }
    const [[curriculum]] = await connection.execute(
      `SELECT curriculum.weekly_periods AS weeklyPeriods, subject.name
       FROM school_grade_curriculum curriculum
       JOIN school_subjects subject ON subject.id = curriculum.subject_id
       WHERE curriculum.school_id = ?
         AND ${collatedTextSql('curriculum.grade_level')} = ${collatedTextSql('?')}
         AND curriculum.subject_id = ?
         AND ${collatedTextSql('curriculum.stream')} = ${collatedTextSql('?')}
       LIMIT 1 FOR UPDATE`,
      [schoolId, section.gradeLevel, subjectId, assignmentStream]
    )
    if (!curriculum) {
      await connection.rollback()
      return res.status(404).json({ message: 'The section or curriculum subject is not available in the active academic year.' })
    }
    const [equivalentSections] = await connection.execute(
      `SELECT section.id,
              section.academic_year_id AS academicYearId,
              section.academic_year_label AS academicYearLabel
       FROM school_sections section
       WHERE section.school_id = ? AND section.is_active = TRUE
         AND ${collatedTextSql('section.grade_level')} = ${collatedTextSql('?')}
         AND ${collatedTextSql('section.section_name')} = ${collatedTextSql('?')}
         AND (section.academic_year_id = ? OR section.academic_year_id IS NULL)
         AND ${requiresStream(section.gradeLevel)
           ? `${collatedTextSql('section.stream')} = ${collatedTextSql('?')}`
           : `(section.stream IS NULL OR ${collatedTextSql('section.stream')} = ${collatedTextSql("'General'")})`}
       ORDER BY section.id FOR UPDATE`,
      [schoolId, section.gradeLevel, section.sectionName,
        period.academicYearId,
        ...(requiresStream(section.gradeLevel) ? [assignmentStream] : [])]
    )
    const sectionIds = equivalentSections
      .filter((item) => matchesAcademicYearIdentity(item, period))
      .map((item) => Number(item.id))
    if (!sectionIds.includes(Number(section.id))) {
      await connection.rollback()
      return res.status(404).json({ message: 'Choose a section in the active academic year.' })
    }
    const sectionPlaceholders = sectionIds.map(() => '?').join(', ')
    const [currentAssignments] = await connection.execute(
      `SELECT teacher_id AS teacherId FROM section_subject_teachers
       WHERE school_id = ? AND academic_year_id = ? AND section_id IN (${sectionPlaceholders})
         AND subject_id = ? FOR UPDATE`,
      [schoolId, period.academicYearId, ...sectionIds, subjectId]
    )
    const [legacyAssignments] = await connection.execute(
      `SELECT id, teacher_id AS teacherId FROM teacher_class_assignments
       WHERE school_id = ? AND section_id IN (${sectionPlaceholders}) AND subject = ?
       ORDER BY id FOR UPDATE`,
      [schoolId, ...sectionIds, curriculum.name]
    )
    if (teacherId !== null) {
      const [teacherSectionSubjects] = await connection.execute(
        `SELECT subject.name AS subjectName
         FROM section_subject_teachers assignment
         JOIN school_subjects subject ON subject.id = assignment.subject_id
           AND subject.school_id = assignment.school_id
         WHERE assignment.teacher_id = ? AND assignment.school_id = ?
           AND assignment.academic_year_id = ?
           AND assignment.section_id IN (${sectionPlaceholders})`,
        [teacherId, schoolId, period.academicYearId, ...sectionIds]
      )
      const assignedSubjectNames = new Set(teacherSectionSubjects
        .map((item) => String(item.subjectName || '').trim().toLowerCase())
        .filter(Boolean))
      const requestedSubjectName = String(curriculum.name || '').trim().toLowerCase()
      if (assignedSubjectNames.size >= 2 && !assignedSubjectNames.has(requestedSubjectName)) {
        await connection.rollback()
        return res.status(409).json({
          message: 'A teacher can be assigned at most 2 subjects in the same section.',
        })
      }
    }
    const previousTeacherIds = [...new Set(
      [...currentAssignments, ...legacyAssignments]
        .map((assignment) => Number(assignment.teacherId))
        .filter(validId)
    )]
    if (teacherId !== null && legacyAssignments.some((item) => Number(item.teacherId) !== teacherId)) {
      for (const legacyAssignment of legacyAssignments) {
        const [[unarchivedGrade]] = await connection.execute(
          `SELECT grade.id FROM student_grades grade
           LEFT JOIN permanent_academic_records archived
             ON archived.assignment_id = grade.assignment_id
             AND archived.student_id = grade.student_id
             AND archived.academic_year_id = grade.academic_year_id
             AND archived.term_id = grade.term_id
           WHERE grade.assignment_id = ? AND grade.academic_year_id = ?
             AND archived.id IS NULL LIMIT 1`,
          [legacyAssignment.id, period.academicYearId]
        )
        if (unarchivedGrade) {
          await connection.rollback()
          return res.status(409).json({
            message: 'This subject has unarchived student results. Finalize them before changing or removing the assignment.',
          })
        }
      }
    }
    let assignedTeacher = null
    if (teacherId !== null) {
      const [teacherRows] = await connection.execute(
        `SELECT id, full_name AS name, role FROM users
         WHERE id = ? AND school_id = ? AND is_active = TRUE
           AND (role IN ('Teacher', 'Unit Leader') OR previous_role = 'Teacher'
             OR EXISTS (SELECT 1 FROM user_roles assignedRole
                        WHERE assignedRole.user_id = users.id
                          AND assignedRole.role = 'Teacher' AND assignedRole.is_active = TRUE))
         FOR UPDATE`,
        [teacherId, schoolId]
      )
      assignedTeacher = teacherRows[0]
      if (!assignedTeacher) {
        await connection.rollback()
        return res.status(404).json({ message: 'Choose an active teacher in your school.' })
      }
      for (const equivalentSectionId of sectionIds) {
        await connection.execute(
          `INSERT INTO section_subject_teachers
             (school_id, academic_year_id, section_id, subject_id, teacher_id, weekly_periods)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE teacher_id = VALUES(teacher_id),
             weekly_periods = VALUES(weekly_periods)`,
          [schoolId, period.academicYearId, equivalentSectionId, subjectId, teacherId, curriculum.weeklyPeriods]
        )
        await connection.execute(
          `DELETE FROM teacher_subject_assignments
           WHERE school_id = ? AND section_id = ? AND subject_id = ?`,
          [schoolId, equivalentSectionId, subjectId]
        )
        await connection.execute(
          `INSERT INTO teacher_subject_assignments
             (teacher_id, school_id, subject_id, grade_level, section_id)
           VALUES (?, ?, ?, ?, ?)`,
          [teacherId, schoolId, subjectId, section.gradeLevel, equivalentSectionId]
        )
        const [legacyAssignments] = await connection.execute(
          `SELECT id FROM teacher_class_assignments
           WHERE school_id = ? AND section_id = ? AND subject = ?
           ORDER BY (teacher_id = ?) DESC, id FOR UPDATE`,
          [schoolId, equivalentSectionId, curriculum.name, teacherId]
        )
        if (legacyAssignments.length) {
          await connection.execute(
            'UPDATE teacher_class_assignments SET teacher_id = ? WHERE id = ?',
            [teacherId, legacyAssignments[0].id]
          )
        } else {
          await connection.execute(
            `INSERT INTO teacher_class_assignments (teacher_id, school_id, section_id, subject)
             VALUES (?, ?, ?, ?)`,
            [teacherId, schoolId, equivalentSectionId, curriculum.name]
          )
        }
      }
    } else {
      await connection.execute(
        `UPDATE section_subject_teachers SET teacher_id = NULL
         WHERE school_id = ? AND academic_year_id = ? AND section_id IN (${sectionPlaceholders})
           AND subject_id = ?`,
        [schoolId, period.academicYearId, ...sectionIds, subjectId]
      )
      await connection.execute(
        `DELETE FROM teacher_subject_assignments
         WHERE school_id = ? AND section_id IN (${sectionPlaceholders}) AND subject_id = ?`,
        [schoolId, ...sectionIds, subjectId]
      )
    }
    const assignmentChanged = teacherId === null
      ? previousTeacherIds.length > 0
      : currentAssignments.length !== sectionIds.length
        || currentAssignments.some((assignment) => Number(assignment.teacherId) !== teacherId)
        || legacyAssignments.some((assignment) => Number(assignment.teacherId) !== teacherId)
        || previousTeacherIds.length !== 1
    if (assignmentChanged) {
      const [previousTeachers] = previousTeacherIds.length
        ? await connection.execute(
          `SELECT id, full_name AS name, role FROM users
           WHERE school_id = ? AND id IN (${previousTeacherIds.map(() => '?').join(', ')})`,
          [schoolId, ...previousTeacherIds]
        )
        : [[]]
      const targetTeacher = teacherId === null ? previousTeachers[0] : assignedTeacher
      await connection.execute(
        `INSERT INTO activity_logs
           (actor_id, actor_role, ip_address, action, module, details)
         VALUES (?, ?, ?, ?, 'teachers', ?)`,
        [
          req.user.id,
          req.user.role,
          req.ip,
          teacherId === null ? 'teacher.subject_unassigned' : 'teacher.subject_assigned',
          JSON.stringify({
            teacherId: targetTeacher?.id ?? null,
            targetName: targetTeacher?.name ?? null,
            targetRole: targetTeacher?.role ?? null,
            schoolId,
            academicYearId: Number(period.academicYearId),
            gradeLevel: section.gradeLevel,
            stream: assignmentStream,
            sectionName: section.sectionName,
            subject: curriculum.name,
            weeklyPeriods: Number(curriculum.weeklyPeriods),
            previousTeachers: previousTeachers.map(({ id, name }) => ({ id: Number(id), name })),
          }),
        ]
      )
    }
    await connection.commit()
    return res.json({
      message: teacherId ? 'Subject teacher assigned.' : 'Subject assignment removed.',
      sectionId: Number(section.id),
      stream: assignmentStream,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'This section already has a teacher assigned to that subject.' })
    }
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function saveAcademicSubjectWeeklyPeriods(req, res, next) {
  const { sectionId, subjectId } = req.params
  const weeklyPeriods = Number(req.body?.weeklyPeriods)
  const requestedStream = normalizeStream(req.body?.stream)
  if (!validId(sectionId) || !validId(subjectId)
    || !isValidWeeklyPeriodCount(weeklyPeriods)) {
    return res.status(400).json({ message: 'Weekly periods must be an integer between 1 and 7.' })
  }
  let connection
  try {
    const schoolId = await getSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    await connection.execute('SELECT id FROM schools WHERE id = ? FOR UPDATE', [schoolId])
    const period = await getActiveAcademicYear(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return res.status(409).json({ message: 'Configure an active academic year before updating weekly periods.' })
    }
    const [[section]] = await connection.execute(
      `SELECT id, grade_level AS gradeLevel, academic_year_id AS academicYearId,
              academic_year_label AS academicYearLabel,
              academic_term_id AS academicTermId, is_active AS isActive, stream
       FROM school_sections
       WHERE id = ? AND school_id = ?
       FOR UPDATE`,
      [sectionId, schoolId]
    )
    if (!section) {
      await connection.rollback()
      return res.status(404).json({ message: 'The selected section was not found in your school.' })
    }
    if (Number(section.isActive) !== 1) {
      await connection.rollback()
      return res.status(409).json({ message: 'The selected section is inactive.' })
    }
    if (!matchesAcademicWorkspacePeriod(section, period)) {
      await connection.rollback()
      return res.status(404).json({ message: 'Choose a section in the active academic year.' })
    }
    const curriculumStream = requiresStream(section.gradeLevel)
      ? normalizeStream(section.stream) || requestedStream
      : 'General'
    if (requiresStream(section.gradeLevel) && !streams.includes(curriculumStream)) {
      await connection.rollback()
      return res.status(409).json({ message: 'Choose Natural Science or Social Science before updating weekly periods.' })
    }
    const [[curriculum]] = await connection.execute(
      `SELECT subject_id AS subjectId
       FROM school_grade_curriculum
       WHERE school_id = ?
         AND ${collatedTextSql('grade_level')} = ${collatedTextSql('?')}
         AND subject_id = ?
         AND ${collatedTextSql('stream')} = ${collatedTextSql('?')}
       FOR UPDATE`,
      [schoolId, section.gradeLevel, subjectId, curriculumStream]
    )
    if (!curriculum) {
      await connection.rollback()
      return res.status(404).json({ message: 'The subject is not configured for this section’s grade and stream.' })
    }
    await connection.execute(
      `UPDATE school_grade_curriculum
       SET weekly_periods = ?
       WHERE school_id = ?
         AND ${collatedTextSql('grade_level')} = ${collatedTextSql('?')}
         AND subject_id = ?
         AND ${collatedTextSql('stream')} = ${collatedTextSql('?')}`,
      [weeklyPeriods, schoolId, section.gradeLevel, subjectId, curriculumStream]
    )
    const assignmentStreamCondition = requiresStream(section.gradeLevel)
      ? `${collatedTextSql('section.stream')} = ${collatedTextSql('?')}`
      : `(section.stream IS NULL OR ${collatedTextSql('section.stream')} = ${collatedTextSql("'General'")})`
    const [equivalentSectionRows] = await connection.execute(
      `SELECT section.id,
              section.academic_year_id AS academicYearId,
              section.academic_year_label AS academicYearLabel
       FROM school_sections section
       WHERE section.school_id = ? AND section.is_active = TRUE
         AND ${collatedTextSql('section.grade_level')} = ${collatedTextSql('?')}
         AND ${collatedTextSql('section.section_name')} = ${collatedTextSql('?')}
         AND (section.academic_year_id = ? OR section.academic_year_id IS NULL)
         AND ${assignmentStreamCondition}
       ORDER BY section.id FOR UPDATE`,
      [schoolId, section.gradeLevel, section.sectionName, period.academicYearId,
        ...(requiresStream(section.gradeLevel) ? [curriculumStream] : [])]
    )
    const equivalentSectionIds = equivalentSectionRows
      .filter((item) => matchesAcademicYearIdentity(item, period))
      .map((item) => Number(item.id))
    if (!equivalentSectionIds.includes(Number(section.id))) {
      await connection.rollback()
      return res.status(404).json({ message: 'Choose a section in the active academic year.' })
    }
    const sectionPlaceholders = equivalentSectionIds.map(() => '?').join(', ')
    await connection.execute(
      `UPDATE section_subject_teachers assignment
       SET assignment.weekly_periods = ?
       WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
         AND assignment.section_id IN (${sectionPlaceholders})
         AND assignment.subject_id = ?`,
      [weeklyPeriods, schoolId, period.academicYearId,
        ...equivalentSectionIds, subjectId]
    )
    await connection.commit()
    return res.json({ message: 'Weekly periods saved.', weeklyPeriods })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function saveAcademicHomeroomTeacher(req, res, next) {
  const { sectionId } = req.params
  const body = req.body || {}
  const hasTeacherId = Object.prototype.hasOwnProperty.call(body, 'teacherId')
  const teacherId = body.teacherId === '' || body.teacherId === null
    ? null
    : Number(body.teacherId)
  const failValidation = (statusCode, code, message, details = {}) => {
    if (process.env.NODE_ENV === 'development') {
      console.warn('Homeroom teacher assignment validation failed:', {
        code,
        sectionId,
        schoolId: req.user?.schoolId ?? null,
        ...details,
      })
    }
    return res.status(statusCode).json({ code, message })
  }
  if (!validId(sectionId)) {
    return failValidation(400, 'INVALID_SECTION_ID', 'Choose a valid section.')
  }
  if (!hasTeacherId) {
    return failValidation(400, 'MISSING_TEACHER_ID', 'Choose a homeroom teacher or explicitly clear the assignment.')
  }
  if (teacherId !== null && !validId(teacherId)) {
    return failValidation(400, 'INVALID_TEACHER_ID', 'Choose a valid homeroom teacher.')
  }
  if (body.academicYearId !== undefined && !validId(body.academicYearId)) {
    return failValidation(400, 'INVALID_ACADEMIC_YEAR_ID', 'Refresh the active academic period and try again.')
  }
  let connection
  try {
    const schoolId = await getSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await getActiveAcademicYear(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return failValidation(409, 'NO_ACTIVE_ACADEMIC_YEAR', 'No active academic year is configured for your school.')
    }
    if (body.academicYearId !== undefined
      && Number(body.academicYearId) !== Number(period.academicYearId)) {
      await connection.rollback()
      return failValidation(409, 'ACADEMIC_YEAR_CHANGED', 'The active academic year changed. Refresh the page and try again.', {
        requestedAcademicYearId: Number(body.academicYearId),
        activeAcademicYearId: Number(period.academicYearId),
      })
    }
    if (body.academicYear !== undefined
      && String(body.academicYear).trim() !== String(period.academicYear).trim()) {
      await connection.rollback()
      return failValidation(409, 'ACADEMIC_YEAR_CHANGED', 'The active academic year changed. Refresh the page and try again.', {
        requestedAcademicYear: body.academicYear,
        activeAcademicYear: period.academicYear,
      })
    }
    if (body.semesterId !== undefined && body.semesterId !== null && body.semesterId !== ''
      && (!validId(body.semesterId) || Number(body.semesterId) !== Number(period.termId))) {
      await connection.rollback()
      return failValidation(409, 'ACADEMIC_SEMESTER_CHANGED', 'The active semester changed. Refresh the page and try again.', {
        requestedSemesterId: body.semesterId,
        activeSemesterId: period.termId,
      })
    }
    const [[section]] = await connection.execute(
      `SELECT section.id, section.grade_level AS gradeLevel,
              section.section_name AS sectionName,
              section.academic_year_id AS academicYearId,
              section.academic_year_label AS academicYearLabel,
              section.academic_term_id AS academicTermId,
              section.is_active AS isActive
       FROM school_sections section
       WHERE section.id = ? AND section.school_id = ?
       FOR UPDATE`,
      [sectionId, schoolId]
    )
    if (!section) {
      await connection.rollback()
      return failValidation(404, 'SECTION_NOT_FOUND', 'The selected section was not found in your school.')
    }
    if (Number(section.isActive) !== 1) {
      await connection.rollback()
      return failValidation(409, 'SECTION_INACTIVE', 'The selected section is inactive.')
    }
    if (!matchesAcademicWorkspacePeriod(section, period)) {
      await connection.rollback()
      return failValidation(409, 'SECTION_OUTSIDE_ACTIVE_ACADEMIC_PERIOD', 'The selected section is not in the active academic period.', {
        sectionAcademicYearId: section.academicYearId ?? null,
        sectionAcademicYear: section.academicYearLabel ?? null,
        sectionSemesterId: section.academicTermId ?? null,
        activeAcademicYearId: Number(period.academicYearId),
        activeAcademicYear: period.academicYear,
        activeSemesterId: period.termId ?? null,
        activeSemester: period.semester ?? null,
      })
    }
    const [affectedSectionRows] = await connection.execute(
      `SELECT id, homeroom_teacher_id AS teacherId,
              academic_year_id AS academicYearId,
              academic_year_label AS academicYearLabel
       FROM school_sections
       WHERE school_id = ?
         AND ${collatedTextSql('grade_level')} = ${collatedTextSql('?')}
         AND ${collatedTextSql('section_name')} = ${collatedTextSql('?')}
         AND (academic_year_id = ? OR academic_year_id IS NULL)
       FOR UPDATE`,
      [schoolId, section.gradeLevel, section.sectionName,
        period.academicYearId]
    )
    const affectedSections = affectedSectionRows
      .filter((item) => matchesAcademicYearIdentity(item, period))
    const affectedSectionIds = affectedSections.map((item) => Number(item.id))
    if (!affectedSectionIds.includes(Number(section.id))) {
      await connection.rollback()
      return failValidation(404, 'SECTION_OUTSIDE_ACTIVE_ACADEMIC_PERIOD', 'The selected section is not in the active academic period.')
    }
    const previousTeacherIds = [...new Set(
      affectedSections.map((item) => Number(item.teacherId)).filter(validId)
    )]
    const [previousTeachers] = previousTeacherIds.length
      ? await connection.execute(
        `SELECT id, full_name AS name, role FROM users
         WHERE school_id = ? AND id IN (${previousTeacherIds.map(() => '?').join(', ')})`,
        [schoolId, ...previousTeacherIds]
      )
      : [[]]
    let assignedTeacher = null
    if (teacherId !== null) {
      const [teacherRows] = await connection.execute(
        `SELECT id, full_name AS name, role FROM users
         WHERE id = ? AND school_id = ? AND is_active = TRUE
           AND (role IN ('Teacher', 'Unit Leader') OR previous_role = 'Teacher'
             OR EXISTS (SELECT 1 FROM user_roles assignedRole
                        WHERE assignedRole.user_id = users.id
                          AND assignedRole.role IN ('Teacher', 'Unit Leader')
                          AND assignedRole.is_active = TRUE))
         FOR UPDATE`,
        [teacherId, schoolId]
      )
      assignedTeacher = teacherRows[0]
      if (!assignedTeacher) {
        await connection.rollback()
        return res.status(400).json({ message: 'Choose an active teacher in your school.' })
      }
    }
    const affectedSectionPlaceholders = affectedSectionIds.map(() => '?').join(', ')
    await connection.execute(
      `UPDATE school_sections SET homeroom_teacher_id = ?
       WHERE school_id = ? AND id IN (${affectedSectionPlaceholders})`,
      [teacherId, schoolId, ...affectedSectionIds]
    )
    const homeroomChanged = teacherId === null
      ? previousTeacherIds.length > 0
      : affectedSections.length === 0
        || affectedSections.some((item) => Number(item.teacherId) !== teacherId)
    if (homeroomChanged) {
      const targetTeacher = teacherId === null ? previousTeachers[0] : assignedTeacher
      await connection.execute(
        `INSERT INTO activity_logs
           (actor_id, actor_role, ip_address, action, module, details)
         VALUES (?, ?, ?, ?, 'teachers', ?)`,
        [
          req.user.id,
          req.user.role,
          req.ip,
          teacherId === null ? 'teacher.homeroom_unassigned' : 'teacher.homeroom_assigned',
          JSON.stringify({
            teacherId: targetTeacher?.id ?? null,
            targetName: targetTeacher?.name ?? null,
            targetRole: targetTeacher?.role ?? null,
            schoolId,
            academicYearId: Number(period.academicYearId),
            gradeLevel: section.gradeLevel,
            sectionName: section.sectionName,
            previousTeachers: previousTeachers.map(({ id, name }) => ({ id: Number(id), name })),
          }),
        ]
      )
    }
    await connection.commit()
    return res.json({
      message: 'Homeroom teacher assignment saved.',
      sectionId: Number(sectionId),
      homeroomTeacher: assignedTeacher
        ? { id: Number(assignedTeacher.id), name: assignedTeacher.name }
        : null,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.status) return res.status(error.status).json({ message: error.message })
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function getAcademicHomeroomTeacher(req, res, next) {
  res.set('Cache-Control', 'no-store')
  const { sectionId } = req.params
  if (!validId(sectionId)) {
    return res.status(400).json({ message: 'Choose a valid section.' })
  }
  try {
    const schoolId = await getSchoolId(req.user.id, req.user.role)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    }
    const period = await getActiveAcademicYear(pool, schoolId)
    if (!period) {
      return res.json({ sectionId: Number(sectionId), homeroomTeacher: null })
    }
    const termFilter = period.termId
      ? 'AND (section.academic_term_id = ? OR section.academic_term_id IS NULL)'
      : ''
    const [sections] = await pool.execute(
      `SELECT section.id, section.homeroom_teacher_id AS teacherId,
              teacher.full_name AS teacherName,
              section.academic_year_id AS academicYearId,
              section.academic_year_label AS academicYearLabel,
              section.academic_term_id AS academicTermId
       FROM school_sections section
       LEFT JOIN users teacher ON teacher.id = section.homeroom_teacher_id
         AND teacher.school_id = section.school_id AND teacher.is_active = TRUE
       WHERE section.id = ? AND section.school_id = ? AND section.is_active = TRUE
          AND (section.academic_year_id = ? OR section.academic_year_id IS NULL)
         ${termFilter}
       LIMIT 1`,
      [
        sectionId,
        schoolId,
        period.academicYearId,
        ...(period.termId ? [period.termId] : []),
      ]
    )
    const section = sections.find((item) => matchesAcademicWorkspacePeriod(item, period))
    const homeroomTeacher = section?.teacherId && section.teacherName
      ? { id: Number(section.teacherId), name: section.teacherName }
      : null
    return res.json({ sectionId: Number(sectionId), homeroomTeacher })
  } catch (error) {
    return next(error)
  }
}
