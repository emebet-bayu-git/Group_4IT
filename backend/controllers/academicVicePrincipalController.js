import { pool } from '../config/db.js'

const grades = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']
const streams = ['Natural Science', 'Social Science']
const requiresStream = (gradeLevel) => gradeLevel === 'Grade 11' || gradeLevel === 'Grade 12'
const normalizeStream = (value) => {
  const normalized = String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
  if (normalized === 'natural science') return 'Natural Science'
  if (normalized === 'social science') return 'Social Science'
  return ''
}
const isLegacyStream = (stream) => !normalizeStream(stream)
const validId = (value) => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0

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
  const [[period]] = await executor.execute(
    `SELECT year.id AS academicYearId, year.name AS academicYear,
            term.id AS termId, term.name AS semester
     FROM academic_years year
     LEFT JOIN academic_terms term ON term.academic_year_id = year.id
       AND term.school_id = year.school_id AND term.is_current = TRUE
     WHERE year.school_id = ? AND year.is_active = TRUE
     ORDER BY year.start_date DESC, term.start_date DESC LIMIT 1`,
    [schoolId]
  )
  return period
}

export async function getActiveSections(executor, schoolId, academicYearId, termId) {
  const [sections] = await executor.execute(
    `SELECT section.id, section.grade_level AS gradeLevel,
            section.section_name AS sectionName,
            section.academic_year_id AS academicYearId,
            section.stream,
            section.homeroom_teacher_id AS homeroomTeacherId,
            homeroom.full_name AS homeroomTeacherName
     FROM school_sections section
     LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
     WHERE section.school_id = ? AND section.is_active = TRUE
       AND (
         (section.academic_year_id = ? AND (
           section.academic_term_id = ?
           OR (section.academic_term_id IS NULL AND NOT EXISTS (
             SELECT 1 FROM school_sections currentTerm
             WHERE currentTerm.school_id = section.school_id
               AND currentTerm.academic_year_id = section.academic_year_id
               AND currentTerm.academic_term_id = ?
               AND currentTerm.grade_level COLLATE utf8mb4_unicode_ci = section.grade_level COLLATE utf8mb4_unicode_ci
               AND currentTerm.section_name COLLATE utf8mb4_unicode_ci = section.section_name COLLATE utf8mb4_unicode_ci
               AND currentTerm.stream COLLATE utf8mb4_unicode_ci <=> section.stream COLLATE utf8mb4_unicode_ci
               AND currentTerm.is_active = TRUE
           ))
           OR (? IS NULL AND section.academic_term_id IS NULL)
         ))
         OR (section.academic_year_id IS NULL AND section.academic_term_id IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM school_sections currentYear
             WHERE currentYear.school_id = section.school_id
               AND currentYear.academic_year_id = ?
               AND (currentYear.academic_term_id = ? OR currentYear.academic_term_id IS NULL)
               AND currentYear.grade_level COLLATE utf8mb4_unicode_ci = section.grade_level COLLATE utf8mb4_unicode_ci
               AND currentYear.section_name COLLATE utf8mb4_unicode_ci = section.section_name COLLATE utf8mb4_unicode_ci
               AND currentYear.stream COLLATE utf8mb4_unicode_ci <=> section.stream COLLATE utf8mb4_unicode_ci
               AND currentYear.is_active = TRUE
           ))
       )
     ORDER BY section.grade_level, section.section_name, section.stream`,
    [schoolId, academicYearId, termId, termId, termId, academicYearId, termId]
  )
  return sections.map((section) => ({
    ...section,
    sectionName: /^[a-z]$/i.test(String(section.sectionName).trim())
      ? String(section.sectionName).trim().toUpperCase()
      : section.sectionName,
  }))
}

export async function getAcademicVicePrincipalWorkspace(req, res, next) {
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
      ? (activePeriod.termId ? Number(activePeriod.termId) : null)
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
    const sections = await getActiveSections(pool, schoolId, period.academicYearId, period.termId)
    const allocatedSectionTermFilter = period.termId
      ? 'AND (section.academic_term_id = ? OR section.academic_term_id IS NULL)'
      : ''
    const [allocatedSections] = await pool.execute(
      `SELECT section.grade_level AS gradeLevel,
              section.section_name AS sectionName
       FROM school_sections section
       WHERE section.school_id = ? AND section.academic_year_id = ?
         AND section.is_active = TRUE
         ${allocatedSectionTermFilter}
       ORDER BY section.grade_level, section.section_name`,
      [schoolId, period.academicYearId, ...(period.termId ? [period.termId] : [])]
    )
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
           WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
             AND section.academic_year_id = ? AND section.is_active = TRUE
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
      [schoolId, period.academicYearId, period.academicYearId,
        ...(period.termId ? [period.termId] : []), schoolId]
    )
    const [loads] = await pool.execute(
      `SELECT assignment.teacher_id AS teacherId,
              section.grade_level AS gradeLevel, section.section_name AS sectionName,
              section.academic_year_id AS sectionAcademicYearId,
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
       WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
         AND section.academic_year_id = ? AND section.is_active = TRUE
         AND assignment.teacher_id IS NOT NULL
         ${semesterLoadFilter}
       GROUP BY assignment.teacher_id, section.grade_level, section.section_name,
                section.academic_year_id, section.stream,
                assignment.subject_id, subject.name
       ORDER BY section.grade_level, section.section_name, subject.name`,
      [
        schoolId,
        period.academicYearId,
        period.academicYearId,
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
    const selectedGrade = typeof req.query.grade === 'string' && grades.includes(req.query.grade)
      ? req.query.grade
      : ''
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
  const requestedStream = normalizeStream(req.query.stream)
  if (!grades.includes(gradeLevel)) {
    return res.status(400).json({ message: 'Choose a valid grade level.' })
  }
  const curriculumStream = requiresStream(gradeLevel)
    ? requestedStream
    : 'General'
  try {
    const schoolId = await getSchoolId(req.user.id, req.user.role)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your School Admin account is not assigned to a school.' })
    }
    const activePeriod = await getActiveAcademicYear(pool, schoolId)
    const [curriculumSubjects] = curriculumStream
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
        [schoolId, gradeLevel, curriculumStream]
      )
      : [[]]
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
    const sections = await getActiveSections(
      connection, schoolId, period.academicYearId, period.termId
    )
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
         (grade_level, section_name, is_active, school_id, academic_year_id, academic_term_id, stream)
       VALUES (?, ?, TRUE, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE is_active = TRUE`,
      [gradeLevel, sectionName, schoolId, period.academicYearId, period.termId,
        sectionStream]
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
         AND section.academic_term_id <=> ? AND section.stream = ?
       ORDER BY section.id DESC LIMIT 1 FOR UPDATE`,
      [schoolId, gradeLevel, sectionName, period.academicYearId, period.termId, sectionStream]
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
         AND ((academic_year_id = ? AND (? IS NULL OR academic_term_id = ? OR academic_term_id IS NULL))
           OR (academic_year_id IS NULL AND academic_term_id IS NULL))
       FOR UPDATE`,
      [sectionId, schoolId, period.academicYearId, period.termId, period.termId]
    )
    if (!section || !requiresStream(section.gradeLevel)) {
      await connection.rollback()
      return res.status(404).json({ message: 'Choose an active Grade 11 or Grade 12 section.' })
    }
    const [equivalentSections] = await connection.execute(
      `SELECT id, stream FROM school_sections
       WHERE school_id = ? AND is_active = TRUE
         AND grade_level = ? AND section_name = ?
         AND (
           (academic_year_id = ? AND (? IS NULL OR academic_term_id = ? OR academic_term_id IS NULL))
           OR (academic_year_id IS NULL AND academic_term_id IS NULL)
         )
       ORDER BY id FOR UPDATE`,
      [schoolId, section.gradeLevel, section.sectionName,
        period.academicYearId, period.termId, period.termId]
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
         (grade_level, section_name, is_active, school_id, academic_year_id, academic_term_id, stream)
       VALUES (?, ?, TRUE, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE is_active = TRUE`,
      [section.gradeLevel, section.sectionName, schoolId,
        period.academicYearId, period.termId, stream]
    )
    const [[createdSection]] = await connection.execute(
      `SELECT id FROM school_sections
       WHERE school_id = ? AND is_active = TRUE AND grade_level = ? AND section_name = ?
         AND academic_year_id = ? AND academic_term_id <=> ? AND stream = ?
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [schoolId, section.gradeLevel, section.sectionName,
        period.academicYearId, period.termId, stream]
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
  const requestedStream = normalizeStream(rawStream)
  const curriculumStream = requiresStream(gradeLevel) ? requestedStream : 'General'
  const weeklyPeriods = Number(req.body?.weeklyPeriods)
  if (!grades.includes(gradeLevel) || typeof subjectName !== 'string'
    || !subjectName.trim() || subjectName.trim().length > 100
    || !Number.isInteger(weeklyPeriods) || weeklyPeriods < 1 || weeklyPeriods > 40
    || requiresStream(gradeLevel) && !streams.includes(curriculumStream)
    || !requiresStream(gradeLevel) && rawStream && rawStream.trim().toLowerCase() !== 'general'
    || department != null && (typeof department !== 'string' || department.trim().length > 100)) {
    return res.status(400).json({ message: 'Provide a valid grade, stream for Grade 11 or 12, subject, department, and weekly period count (1–40).' })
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
    await connection.execute(
      `INSERT INTO school_grade_curriculum
         (school_id, grade_level, stream, subject_id, weekly_periods)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE weekly_periods = VALUES(weekly_periods)`,
      [schoolId, gradeLevel, curriculumStream, subjectId, weeklyPeriods]
    )
    if (period) {
      await connection.execute(
        `UPDATE section_subject_teachers assignment
         JOIN school_sections section ON section.id = assignment.section_id
           AND section.school_id = assignment.school_id
         SET assignment.weekly_periods = ?
         WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
           AND assignment.subject_id = ? AND section.grade_level = ?
           AND (
             (section.grade_level IN ('Grade 9', 'Grade 10') AND ? = 'General')
             OR (section.grade_level IN ('Grade 11', 'Grade 12') AND section.stream = ?)
           )`,
        [weeklyPeriods, schoolId, period.academicYearId, subjectId, gradeLevel,
          curriculumStream, curriculumStream]
      )
    }
    await connection.commit()
    return res.json({ message: 'Curriculum subject saved.' })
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
  const requestedStream = normalizeStream(rawStream)
  const curriculumStream = requiresStream(gradeLevel) ? requestedStream : 'General'
  const weeklyPeriods = Number(req.body?.weeklyPeriods)
  if (!validId(subjectId) || !grades.includes(gradeLevel)
    || typeof subjectName !== 'string' || !subjectName.trim() || subjectName.trim().length > 100
    || !Number.isInteger(weeklyPeriods) || weeklyPeriods < 1 || weeklyPeriods > 40
    || requiresStream(gradeLevel) && !streams.includes(curriculumStream)
    || !requiresStream(gradeLevel) && rawStream && rawStream.trim().toLowerCase() !== 'general'
    || department != null && (typeof department !== 'string' || department.trim().length > 100)) {
    return res.status(400).json({ message: 'Provide a valid grade, stream for Grade 11 or 12, subject, department, and weekly period count (1–40).' })
  }
  let connection
  try {
    const schoolId = await getSchoolId(req.user.id, req.user.role)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your School Admin account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[curriculum]] = await connection.execute(
      `SELECT curriculum.subject_id AS subjectId
       FROM school_grade_curriculum curriculum
       JOIN school_subjects subject ON subject.id = curriculum.subject_id
         AND subject.school_id = curriculum.school_id
       WHERE curriculum.school_id = ? AND curriculum.grade_level = ?
         AND curriculum.stream = ? AND curriculum.subject_id = ?
       FOR UPDATE`,
      [schoolId, gradeLevel, curriculumStream, subjectId]
    )
    if (!curriculum) {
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
    await connection.execute(
      `UPDATE school_grade_curriculum
       SET weekly_periods = ?
       WHERE school_id = ? AND grade_level = ? AND stream = ? AND subject_id = ?`,
      [weeklyPeriods, schoolId, gradeLevel, curriculumStream, subjectId]
    )
    const period = await getActiveAcademicYear(connection, schoolId)
    if (period) {
      await connection.execute(
        `UPDATE section_subject_teachers assignment
         JOIN school_sections section ON section.id = assignment.section_id
           AND section.school_id = assignment.school_id
         SET assignment.weekly_periods = ?
         WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
           AND assignment.subject_id = ? AND section.grade_level = ?
           AND (
             (section.grade_level IN ('Grade 9', 'Grade 10') AND ? = 'General')
             OR (section.grade_level IN ('Grade 11', 'Grade 12') AND section.stream = ?)
           )`,
        [weeklyPeriods, schoolId, period.academicYearId, subjectId, gradeLevel,
          curriculumStream, curriculumStream]
      )
    }
    await connection.commit()
    return res.json({ message: 'Curriculum subject saved.' })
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
  const requestedStream = normalizeStream(rawStream)
  const curriculumStream = requiresStream(gradeLevel) ? requestedStream : 'General'
  if (!validId(subjectId) || !grades.includes(gradeLevel)
    || requiresStream(gradeLevel) && !streams.includes(curriculumStream)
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
    const [[curriculum]] = await connection.execute(
      `SELECT curriculum.subject_id AS subjectId, subject.name
       FROM school_grade_curriculum curriculum
       JOIN school_subjects subject ON subject.id = curriculum.subject_id
         AND subject.school_id = curriculum.school_id
       WHERE curriculum.school_id = ? AND curriculum.grade_level = ?
         AND curriculum.stream = ? AND curriculum.subject_id = ?
       FOR UPDATE`,
      [schoolId, gradeLevel, curriculumStream, subjectId]
    )
    if (!curriculum) {
      await connection.rollback()
      return res.status(404).json({ message: 'The curriculum subject was not found for this grade and stream.' })
    }
    const period = await getActiveAcademicYear(connection, schoolId)
    let sectionIds = []
    let legacyAssignments = []
    if (period) {
      const [sections] = await connection.execute(
        `SELECT id FROM school_sections
         WHERE school_id = ? AND is_active = TRUE AND grade_level = ?
           AND (academic_year_id = ? OR academic_year_id IS NULL)
           AND (? = 'General' OR stream = ?)
         ORDER BY id FOR UPDATE`,
        [schoolId, gradeLevel, period.academicYearId, curriculumStream, curriculumStream]
      )
      sectionIds = sections.map((section) => Number(section.id))
      if (sectionIds.length) {
        const sectionPlaceholders = sectionIds.map(() => '?').join(', ')
        const [assignments] = await connection.execute(
          `SELECT id FROM teacher_class_assignments
           WHERE school_id = ? AND section_id IN (${sectionPlaceholders}) AND subject = ?
           ORDER BY id FOR UPDATE`,
          [schoolId, ...sectionIds, curriculum.name]
        )
        legacyAssignments = assignments
        for (const assignment of legacyAssignments) {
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
             AND section_id IN (${sectionPlaceholders}) AND subject_id = ?`,
          [schoolId, period.academicYearId, ...sectionIds, subjectId]
        )
        await connection.execute(
          `DELETE FROM teacher_subject_assignments
           WHERE school_id = ? AND section_id IN (${sectionPlaceholders}) AND subject_id = ?`,
          [schoolId, ...sectionIds, subjectId]
        )
      }
    }
    await connection.execute(
      `DELETE FROM school_grade_curriculum
       WHERE school_id = ? AND grade_level = ? AND stream = ? AND subject_id = ?`,
      [schoolId, gradeLevel, curriculumStream, subjectId]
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
              academic_year_id AS academicYearId, academic_term_id AS academicTermId, stream
       FROM school_sections
       WHERE id = ? AND school_id = ? AND is_active = TRUE
         AND academic_year_id = ?
         AND (? IS NULL OR academic_term_id = ? OR academic_term_id IS NULL)`,
      [sectionId, schoolId, period.academicYearId, period.termId, period.termId]
    )
    let section = sectionRows[0]
    if (!section) {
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
                academic_year_id AS academicYearId, academic_term_id AS academicTermId, stream
         FROM school_sections
         WHERE school_id = ? AND is_active = TRUE AND grade_level = ?
           AND section_name = ? AND stream = ?
           AND academic_year_id = ?
           AND (? IS NULL OR academic_term_id = ? OR academic_term_id IS NULL)
         ORDER BY id LIMIT 1 FOR UPDATE`,
        [schoolId, section.gradeLevel, section.sectionName, requestedStream,
          period.academicYearId, period.termId, period.termId]
      )
      if (matchingSection) {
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
       WHERE curriculum.school_id = ? AND curriculum.grade_level = ?
         AND curriculum.subject_id = ? AND curriculum.stream = ?
       LIMIT 1 FOR UPDATE`,
      [schoolId, section.gradeLevel, subjectId, assignmentStream]
    )
    if (!curriculum) {
      await connection.rollback()
      return res.status(404).json({ message: 'The section or curriculum subject is not available in the active academic year.' })
    }
    const [equivalentSections] = await connection.execute(
      `SELECT id FROM school_sections
       WHERE school_id = ? AND is_active = TRUE AND grade_level = ? AND section_name = ?
         AND academic_year_id = ?
         AND stream = ?
       ORDER BY id FOR UPDATE`,
      [schoolId, section.gradeLevel, section.sectionName, period.academicYearId,
        assignmentStream]
    )
    const sectionIds = equivalentSections.map((item) => Number(item.id))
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

export async function saveAcademicHomeroomTeacher(req, res, next) {
  const { sectionId } = req.params
  const teacherId = req.body?.teacherId === '' || req.body?.teacherId == null
    ? null
    : Number(req.body.teacherId)
  if (!validId(sectionId) || teacherId !== null && !validId(teacherId)) {
    return res.status(400).json({ message: 'Choose a valid section and homeroom teacher.' })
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
      return res.status(409).json({ message: 'Configure an active academic year before assigning homeroom teachers.' })
    }
    const [[section]] = await connection.execute(
      `SELECT section.id, section.grade_level AS gradeLevel,
              section.section_name AS sectionName,
              section.academic_year_id AS academicYearId
       FROM school_sections section
       WHERE section.id = ? AND section.school_id = ? AND section.is_active = TRUE
         AND ((section.academic_year_id = ? AND (? IS NULL OR section.academic_term_id = ? OR section.academic_term_id IS NULL))
           OR (section.academic_year_id IS NULL AND section.academic_term_id IS NULL))
       FOR UPDATE`,
      [sectionId, schoolId, period.academicYearId, period.termId, period.termId]
    )
    if (!section) {
      await connection.rollback()
      return res.status(404).json({ message: 'Choose a section in the active academic year.' })
    }
    const [affectedSections] = await connection.execute(
      `SELECT id, homeroom_teacher_id AS teacherId
       FROM school_sections
       WHERE school_id = ? AND grade_level = ? AND section_name = ?
         AND ((? IS NOT NULL AND academic_year_id = ?)
           OR (? IS NULL AND academic_year_id IS NULL))
       FOR UPDATE`,
      [schoolId, section.gradeLevel, section.sectionName,
        section.academicYearId, period.academicYearId, section.academicYearId]
    )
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
    await connection.execute(
      `UPDATE school_sections SET homeroom_teacher_id = ?
       WHERE school_id = ? AND grade_level = ? AND section_name = ?
         AND ((? IS NOT NULL AND academic_year_id = ?)
           OR (? IS NULL AND academic_year_id IS NULL))`,
      [teacherId, schoolId, section.gradeLevel, section.sectionName,
        section.academicYearId, period.academicYearId, section.academicYearId]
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
    return res.json({ message: 'Homeroom teacher assignment saved.' })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.status) return res.status(error.status).json({ message: error.message })
    return next(error)
  } finally {
    connection?.release()
  }
}
