import { pool } from '../config/db.js'
import { getStaffAttendanceLocalClock } from '../utils/staffAttendancePolicy.js'
import { getActiveAcademicPeriod } from '../utils/activeAcademicPeriod.js'

const statuses = new Set(['Present', 'Absent', 'Late', 'Excused/Permission'])
const normalizeGradeSql = (expression) =>
  `REPLACE(REPLACE(UPPER(TRIM(${expression})) COLLATE utf8mb4_unicode_ci, 'GRADE', ''), ' ', '')`
const normalizeSectionSql = (expression) =>
  `REPLACE(REPLACE(REPLACE(UPPER(TRIM(${expression})) COLLATE utf8mb4_unicode_ci, 'SECTION', ''), ' ', ''), '·', '')`

function validId(value) {
  return Number.isSafeInteger(Number(value)) && Number(value) > 0
}

function validDate(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
}

function dateOnly(value) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10)
}

function validationError(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

function sendError(res, error, next) {
  if (error?.status && error.status < 500) {
    return res.status(error.status).json({ message: error.message })
  }
  return next(error)
}

function requireUnitLeader(user) {
  if (user?.role !== 'Unit Leader' && !user?.assignedRoles?.includes('Unit Leader')) {
    throw validationError('Teacher attendance recording is limited to assigned Unit Leaders.', 403)
  }
}

function requireReportReader(user) {
  if (!['Principal', 'School Admin'].includes(user?.role)
    && !user?.assignedRoles?.some((role) => ['Principal', 'School Admin'].includes(role))) {
    throw validationError('Teacher attendance reports are limited to Principal and School Admin.', 403)
  }
}

async function getSchoolId(executor, user) {
  let schoolId = Number(user?.schoolId)
  if (!Number.isSafeInteger(schoolId) || schoolId < 1) {
    if (user?.role !== 'School Admin') return null
    const [[assignment]] = await executor.execute(
      `SELECT school_id AS schoolId FROM school_admin_assignments
       WHERE user_id = ? ORDER BY assigned_at DESC, id DESC LIMIT 1`,
      [user.id]
    )
    schoolId = Number(assignment?.schoolId)
  }
  if (!Number.isSafeInteger(schoolId) || schoolId < 1) return null
  const [[school]] = await executor.execute(
    'SELECT id FROM schools WHERE id = ? LIMIT 1',
    [schoolId]
  )
  return school ? schoolId : null
}

async function loadPeriod(executor, schoolId, { academicYearId, termId, date }) {
  if (!validId(academicYearId) || !validId(termId)) {
    throw validationError('Choose a valid academic year and semester.')
  }
  const activePeriod = await getActiveAcademicPeriod(executor, schoolId)
  if (Number(activePeriod?.academicYearId) !== Number(academicYearId)
    || Number(activePeriod?.termId) !== Number(termId)) {
    throw validationError('Teacher attendance can only be recorded for the active academic year and semester.', 409)
  }
  const [[year]] = await executor.execute(
    `SELECT id, name, start_date AS startDate, end_date AS endDate
     FROM academic_years WHERE id = ? AND school_id = ? LIMIT 1`,
    [academicYearId, schoolId]
  )
  const [[term]] = await executor.execute(
    `SELECT id, name, academic_year_id AS academicYearId,
            start_date AS startDate, end_date AS endDate
     FROM academic_terms
     WHERE id = ? AND academic_year_id = ? AND school_id = ? LIMIT 1`,
    [termId, academicYearId, schoolId]
  )
  if (!year || !term) {
    throw validationError('The selected semester does not belong to this school and academic year.')
  }
  if (date && (!validDate(date) || date < dateOnly(term.startDate) || date > dateOnly(term.endDate))) {
    throw validationError('Choose an attendance date within the selected semester.')
  }
  return { year, term }
}

async function loadAssignedSection(executor, user, schoolId, period, sectionId) {
  if (!validId(sectionId)) throw validationError('Choose a valid assigned section.')
  const [[section]] = await executor.execute(
    `SELECT section.id, section.grade_level AS gradeLevel,
            section.section_name AS sectionName, section.stream,
            section.academic_year_id AS academicYearId,
            section.academic_year_label AS academicYearLabel,
            section.academic_term_id AS academicTermId
     FROM school_sections section
     JOIN unit_leader_section_assignments assignment
       ON assignment.school_id = section.school_id
       AND assignment.unit_leader_id = ?
       AND assignment.academic_year_id = ?
     JOIN school_sections assignedSection
       ON assignedSection.id = assignment.section_id
       AND assignedSection.school_id = assignment.school_id
     WHERE section.id = ? AND section.school_id = ? AND section.is_active = TRUE
       AND (section.academic_year_id = ? OR (
         section.academic_year_id IS NULL
         AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
       ))
       AND COALESCE(assignedSection.is_active, 0) = 1
       AND (assignedSection.academic_year_id = ? OR (
         assignedSection.academic_year_id IS NULL
         AND (assignedSection.academic_year_label IS NULL OR assignedSection.academic_year_label = ?)
       ))
       AND ${normalizeGradeSql('assignedSection.grade_level')} = ${normalizeGradeSql('section.grade_level')}
       AND ${normalizeSectionSql('assignedSection.section_name')} = ${normalizeSectionSql('section.section_name')}
       AND assignedSection.stream COLLATE utf8mb4_unicode_ci
         <=> section.stream COLLATE utf8mb4_unicode_ci
     LIMIT 1`,
    [user.id, period.year.id, sectionId, schoolId, period.year.id, period.year.name,
      period.year.id, period.year.name]
  )
  if (!section) {
    throw validationError('The selected section is not assigned to you for this academic period.', 403)
  }
  return { ...section, id: Number(section.id) }
}

async function loadAssignedTeachers(executor, schoolId, period, sectionId, date) {
  const [rows] = await executor.execute(
    `SELECT account.id AS teacherId, account.full_name AS fullName,
            account.employee_id AS employeeId, account.phone,
            attendance.status, attendance.remarks,
            attendance.submission_status AS submissionStatus
     FROM users account
     LEFT JOIN teacher_attendance attendance
       ON attendance.school_id = account.school_id
       AND attendance.academic_year_id = ?
       AND attendance.term_id = ? AND attendance.section_id = ?
       AND attendance.teacher_id = account.id AND attendance.attendance_date = ?
     WHERE account.school_id = ? AND account.is_active = TRUE
       AND (account.role = 'Teacher' OR account.previous_role = 'Teacher'
         OR EXISTS (SELECT 1 FROM user_roles assignedRole
                    WHERE assignedRole.user_id = account.id
                      AND assignedRole.role = 'Teacher' AND assignedRole.is_active = TRUE))
       AND account.id IN (
         SELECT assignment.teacher_id
         FROM section_subject_teachers assignment
         JOIN school_sections assignedSection ON assignedSection.id = assignment.section_id
           AND assignedSection.school_id = assignment.school_id
         JOIN school_sections currentSection ON currentSection.id = ?
           AND currentSection.school_id = assignment.school_id
           AND ${normalizeGradeSql('assignedSection.grade_level')} = ${normalizeGradeSql('currentSection.grade_level')}
           AND ${normalizeSectionSql('assignedSection.section_name')} = ${normalizeSectionSql('currentSection.section_name')}
           AND assignedSection.stream COLLATE utf8mb4_unicode_ci
             <=> currentSection.stream COLLATE utf8mb4_unicode_ci
         WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
           AND assignment.teacher_id IS NOT NULL
           AND assignedSection.is_active = TRUE
           AND (assignedSection.academic_year_id = ? OR (
             assignedSection.academic_year_id IS NULL
             AND (assignedSection.academic_year_label IS NULL OR assignedSection.academic_year_label = ?)
           ))
         UNION
         SELECT scheduleEntry.teacher_id
         FROM class_schedule_entries scheduleEntry
         JOIN class_schedules schedule ON schedule.id = scheduleEntry.schedule_id
           AND schedule.school_id = scheduleEntry.school_id
           AND schedule.academic_year_id = scheduleEntry.academic_year_id
           AND schedule.academic_term_id = scheduleEntry.academic_term_id
           AND schedule.section_id = scheduleEntry.section_id
         WHERE scheduleEntry.school_id = ? AND scheduleEntry.academic_year_id = ?
           AND scheduleEntry.section_id = ?
         UNION
         SELECT teacherProfile.id
         FROM teacher_subject_assignments legacyAssignment
         JOIN teachers teacherProfile ON teacherProfile.id = legacyAssignment.teacher_id
           AND teacherProfile.school_id = legacyAssignment.school_id
         JOIN school_sections assignedSection ON assignedSection.id = legacyAssignment.section_id
           AND assignedSection.school_id = legacyAssignment.school_id
         JOIN school_sections currentSection ON currentSection.id = ?
           AND currentSection.school_id = legacyAssignment.school_id
           AND ${normalizeGradeSql('assignedSection.grade_level')} = ${normalizeGradeSql('currentSection.grade_level')}
           AND ${normalizeSectionSql('assignedSection.section_name')} = ${normalizeSectionSql('currentSection.section_name')}
           AND assignedSection.stream COLLATE utf8mb4_unicode_ci
             <=> currentSection.stream COLLATE utf8mb4_unicode_ci
         WHERE legacyAssignment.school_id = ?
           AND assignedSection.is_active = TRUE
           AND (assignedSection.academic_year_id = ? OR (
             assignedSection.academic_year_id IS NULL
             AND (assignedSection.academic_year_label IS NULL OR assignedSection.academic_year_label = ?)
           ))
       )
     ORDER BY account.full_name, account.id`,
    [
      period.year.id, period.term.id, sectionId, date, schoolId,
      sectionId, schoolId, period.year.id, period.year.id, period.year.name,
      schoolId, period.year.id, sectionId,
      sectionId, schoolId, period.year.id, period.year.name,
    ]
  )
  return rows.map((row) => ({
    ...row,
    teacherId: Number(row.teacherId),
    submissionStatus: row.submissionStatus || 'Draft',
  }))
}

function normalizeSnapshot(snapshot) {
  if (typeof snapshot !== 'string') return snapshot
  try {
    return JSON.parse(snapshot)
  } catch {
    throw new Error('A saved teacher attendance report snapshot is invalid.')
  }
}

export async function getTeacherAttendanceOptions(req, res, next) {
  try {
    requireUnitLeader(req.user)
    const schoolId = await getSchoolId(pool, req.user)
    if (!schoolId) throw validationError('Your account is not assigned to a school.', 403)
    const activePeriod = await getActiveAcademicPeriod(pool, schoolId)
    const [yearRows] = activePeriod
      ? await pool.execute(
        `SELECT id, name, start_date AS startDate, end_date AS endDate,
                is_active AS isActive
         FROM academic_years WHERE id = ? AND school_id = ? LIMIT 1`,
        [activePeriod.academicYearId, schoolId]
      )
      : [[]]
    const selectedYear = yearRows[0]
    const [termRows] = activePeriod?.termId
      ? await pool.execute(
        `SELECT id, academic_year_id AS academicYearId, name,
                start_date AS startDate, end_date AS endDate, is_active AS isActive
         FROM academic_terms
         WHERE id = ? AND academic_year_id = ? AND school_id = ? LIMIT 1`,
        [activePeriod.termId, activePeriod.academicYearId, schoolId]
      )
      : [[]]
    const selectedTerm = termRows[0]
    const sections = selectedYear && selectedTerm
      ? await loadLeaderSections(pool, req.user.id, schoolId, selectedYear, selectedTerm)
      : []
    return res.json({
      academicYears: selectedYear ? [{ ...selectedYear, id: Number(selectedYear.id), isActive: true }] : [],
      terms: selectedTerm ? [{ ...selectedTerm, id: Number(selectedTerm.id), isActive: true }] : [],
      sections,
      selectedAcademicYearId: selectedYear?.id ?? null,
      selectedTermId: selectedTerm?.id ?? null,
      todayDate: getStaffAttendanceLocalClock(new Date()).date,
    })
  } catch (error) {
    return sendError(res, error, next)
  }
}

async function loadLeaderSections(executor, userId, schoolId, year, term) {
  const [sections] = await executor.execute(
    `SELECT section.id, section.grade_level AS gradeLevel,
            section.section_name AS sectionName, section.stream
     FROM unit_leader_section_assignments assignment
     JOIN school_sections assignedSection ON assignedSection.id = assignment.section_id
       AND assignedSection.school_id = assignment.school_id
     JOIN academic_terms activeTerm ON activeTerm.id = ?
       AND activeTerm.school_id = assignment.school_id
     JOIN school_sections section ON section.school_id = assignment.school_id
       AND section.is_active = TRUE
       AND (section.academic_year_id = ? OR (
         section.academic_year_id IS NULL
         AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
       ))
     LEFT JOIN academic_terms sectionTerm ON sectionTerm.id = section.academic_term_id
       AND sectionTerm.school_id = section.school_id
     WHERE assignment.unit_leader_id = ? AND assignment.school_id = ?
       AND assignment.academic_year_id = ?
       AND (section.academic_term_id IS NULL OR section.academic_term_id = ?
         OR (
           sectionTerm.start_date < activeTerm.start_date
           AND NOT EXISTS (
             SELECT 1 FROM school_sections currentSection
             WHERE currentSection.school_id = section.school_id
               AND currentSection.is_active = TRUE
               AND (currentSection.academic_year_id = ? OR (
                 currentSection.academic_year_id IS NULL
                 AND (currentSection.academic_year_label IS NULL
                   OR currentSection.academic_year_label = ?)
               ))
               AND currentSection.academic_term_id = ?
               AND ${normalizeGradeSql('currentSection.grade_level')}
                 = ${normalizeGradeSql('section.grade_level')}
               AND ${normalizeSectionSql('currentSection.section_name')}
                 = ${normalizeSectionSql('section.section_name')}
               AND currentSection.stream COLLATE utf8mb4_unicode_ci
                 <=> section.stream COLLATE utf8mb4_unicode_ci
           )
         ))
       AND ${normalizeGradeSql('assignedSection.grade_level')} = ${normalizeGradeSql('section.grade_level')}
       AND ${normalizeSectionSql('assignedSection.section_name')} = ${normalizeSectionSql('section.section_name')}
       AND assignedSection.stream COLLATE utf8mb4_unicode_ci
         <=> section.stream COLLATE utf8mb4_unicode_ci
       AND assignedSection.is_active = TRUE
       AND (assignedSection.academic_year_id = ? OR (
         assignedSection.academic_year_id IS NULL
         AND (assignedSection.academic_year_label IS NULL OR assignedSection.academic_year_label = ?)
       ))
     ORDER BY section.grade_level, section.section_name, section.id`,
    [
       term.id, year.id, year.name,
       userId, schoolId, year.id, term.id,
       year.id, year.name, term.id,
       year.id, year.name,
    ]
  )
  return sections.map((section) => ({ ...section, id: Number(section.id) }))
}

export async function getTeacherAttendanceRoster(req, res, next) {
  try {
    requireUnitLeader(req.user)
    const schoolId = await getSchoolId(pool, req.user)
    if (!schoolId) throw validationError('Your account is not assigned to a school.', 403)
    if (!validDate(req.query.date)) throw validationError('Choose a valid attendance date.')
    const period = await loadPeriod(pool, schoolId, req.query)
    const section = await loadAssignedSection(pool, req.user, schoolId, period, req.query.sectionId)
    const teachers = await loadAssignedTeachers(pool, schoolId, period, section.id, req.query.date)
    const [[submission]] = await pool.execute(
      `SELECT id FROM teacher_attendance_submissions
       WHERE school_id = ? AND academic_year_id = ? AND term_id = ?
         AND section_id = ? AND attendance_date = ? LIMIT 1`,
      [schoolId, period.year.id, period.term.id, section.id, req.query.date]
    )
    return res.json({
      date: req.query.date,
      academicYear: period.year.name,
      semester: period.term.name,
      section,
      teachers,
      isSubmitted: Boolean(submission),
    })
  } catch (error) {
    return sendError(res, error, next)
  }
}

async function validateDraftEntries(executor, req, body, schoolId, connection) {
  if (!validDate(body.date)) throw validationError('Choose a valid attendance date.')
  const period = await loadPeriod(executor, schoolId, body)
  const section = await loadAssignedSection(executor, req.user, schoolId, period, body.sectionId)
  const [[submitted]] = await executor.execute(
    `SELECT id FROM teacher_attendance_submissions
     WHERE school_id = ? AND academic_year_id = ? AND term_id = ?
       AND section_id = ? AND attendance_date = ? LIMIT 1${connection ? ' FOR UPDATE' : ''}`,
    [schoolId, period.year.id, period.term.id, section.id, body.date]
  )
  if (submitted) throw validationError('Submitted teacher attendance is locked and cannot be changed.', 409)
  const teachers = await loadAssignedTeachers(executor, schoolId, period, section.id, body.date)
  if (!teachers.length) throw validationError('No teachers are assigned to teach subjects in this section and period.', 409)
  if (!Array.isArray(body.entries) || body.entries.length !== teachers.length) {
    throw validationError('Record attendance for every assigned teacher before saving or submitting.')
  }
  const teacherIds = new Set(teachers.map((teacher) => teacher.teacherId))
  const seen = new Set()
  for (const entry of body.entries) {
    const teacherId = Number(entry?.teacherId)
    if (!validId(teacherId) || !teacherIds.has(teacherId) || seen.has(teacherId)
      || !statuses.has(entry?.status)
      || (entry.remarks != null && typeof entry.remarks !== 'string')) {
      throw validationError('Attendance entries must contain each assigned teacher once and use a valid status.')
    }
    if (typeof entry.remarks === 'string' && entry.remarks.length > 500) {
      throw validationError('Attendance remarks must be 500 characters or fewer.')
    }
    seen.add(teacherId)
  }
  return { period, section, teachers }
}

export async function saveTeacherAttendanceDraft(req, res, next) {
  let connection
  try {
    requireUnitLeader(req.user)
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const schoolId = await getSchoolId(connection, req.user)
    if (!schoolId) throw validationError('Your account is not assigned to a school.', 403)
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const { period, section, teachers } = await validateDraftEntries(connection, req, body, schoolId, true)
    const entriesById = new Map(body.entries.map((entry) => [Number(entry.teacherId), entry]))
    for (const teacher of teachers) {
      const entry = entriesById.get(teacher.teacherId)
      await connection.execute(
        `INSERT INTO teacher_attendance
          (school_id, academic_year_id, term_id, attendance_date, section_id,
           teacher_id, recorded_by, status, remarks, submission_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Draft')
         ON DUPLICATE KEY UPDATE recorded_by = VALUES(recorded_by),
           status = VALUES(status), remarks = VALUES(remarks),
           updated_at = CURRENT_TIMESTAMP`,
        [
          schoolId, period.year.id, period.term.id, body.date, section.id,
          teacher.teacherId, req.user.id, entry.status, entry.remarks?.trim() || null,
        ]
      )
    }
    await connection.commit()
    return res.json({ message: 'Teacher attendance draft saved.', savedCount: teachers.length })
  } catch (error) {
    if (connection) await connection.rollback()
    return sendError(res, error, next)
  } finally {
    connection?.release()
  }
}

export async function submitTeacherAttendanceReport(req, res, next) {
  let connection
  try {
    requireUnitLeader(req.user)
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const schoolId = await getSchoolId(connection, req.user)
    if (!schoolId) throw validationError('Your account is not assigned to a school.', 403)
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const { period, section, teachers } = await validateDraftEntries(connection, req, body, schoolId, true)
    const savedEntries = new Map()
    const [records] = await connection.execute(
      `SELECT teacher_id AS teacherId, status, remarks
       FROM teacher_attendance
       WHERE school_id = ? AND academic_year_id = ? AND term_id = ?
         AND attendance_date = ? AND section_id = ? AND submission_status = 'Draft'
       FOR UPDATE`,
      [schoolId, period.year.id, period.term.id, body.date, section.id]
    )
    for (const record of records) savedEntries.set(Number(record.teacherId), record)
    if (savedEntries.size !== teachers.length || teachers.some((teacher) => !savedEntries.has(teacher.teacherId))) {
      throw validationError('Save a complete attendance draft before submitting the report.', 409)
    }
    const snapshotTeachers = teachers.map((teacher) => ({
      teacherId: teacher.teacherId,
      fullName: teacher.fullName,
      employeeId: teacher.employeeId,
      status: savedEntries.get(teacher.teacherId).status,
      remarks: savedEntries.get(teacher.teacherId).remarks || '',
    }))
    const summary = Object.fromEntries([...statuses].map((status) => [
      status === 'Excused/Permission' ? 'excused' : status.toLowerCase(),
      snapshotTeachers.filter((teacher) => teacher.status === status).length,
    ]))
    const snapshot = {
      date: body.date,
      academicYear: period.year.name,
      academicYearId: Number(period.year.id),
      semester: period.term.name,
      termId: Number(period.term.id),
      section: {
        id: section.id,
        gradeLevel: section.gradeLevel,
        sectionName: section.sectionName,
        stream: section.stream || '',
      },
      summary,
      teachers: snapshotTeachers,
    }
    await connection.execute(
      `INSERT INTO teacher_attendance_submissions
        (school_id, academic_year_id, term_id, attendance_date, section_id,
         submitted_by, snapshot_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        schoolId, period.year.id, period.term.id, body.date, section.id,
        req.user.id, JSON.stringify(snapshot),
      ]
    )
    await connection.execute(
      `UPDATE teacher_attendance
       SET submission_status = 'Submitted', submitted_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE school_id = ? AND academic_year_id = ? AND term_id = ?
         AND attendance_date = ? AND section_id = ? AND submission_status = 'Draft'`,
      [schoolId, period.year.id, period.term.id, body.date, section.id]
    )
    await connection.commit()
    return res.json({ message: 'Teacher attendance report submitted.', report: snapshot })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'A teacher attendance report has already been submitted for this section and date.' })
    }
    return sendError(res, error, next)
  } finally {
    connection?.release()
  }
}

export async function getTeacherAttendanceReports(req, res, next) {
  try {
    requireReportReader(req.user)
    const schoolId = await getSchoolId(pool, req.user)
    if (!schoolId) throw validationError('Your account is not assigned to a school.', 403)
    const { date, from, to, sectionId } = req.query
    if (date && !validDate(date)) throw validationError('Choose a valid attendance date.')
    if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) {
      throw validationError('Choose a valid attendance date range.')
    }
    if (sectionId && !validId(sectionId)) throw validationError('Choose a valid section.')
    const predicates = ['submission.school_id = ?']
    const values = [schoolId]
    if (date) {
      predicates.push('submission.attendance_date = ?')
      values.push(date)
    } else {
      if (from) {
        predicates.push('submission.attendance_date >= ?')
        values.push(from)
      }
      if (to) {
        predicates.push('submission.attendance_date <= ?')
        values.push(to)
      }
    }
    if (sectionId) {
      predicates.push('submission.section_id = ?')
      values.push(sectionId)
    }
    const [rows] = await pool.execute(
      `SELECT submission.id, submission.attendance_date AS date,
              submission.academic_year_id AS academicYearId,
              submission.term_id AS termId, submission.section_id AS sectionId,
              submission.submitted_at AS submittedAt,
              submitter.full_name AS submittedBy, submission.snapshot_json AS snapshot
       FROM teacher_attendance_submissions submission
       JOIN users submitter ON submitter.id = submission.submitted_by
         AND submitter.school_id = submission.school_id
       WHERE ${predicates.join(' AND ')}
       ORDER BY submission.attendance_date DESC, submission.section_id, submission.id DESC`,
      values
    )
    const [sections] = await pool.execute(
      `SELECT DISTINCT section.id, section.grade_level AS gradeLevel,
              section.section_name AS sectionName, section.stream
       FROM teacher_attendance_submissions submission
       JOIN school_sections section ON section.id = submission.section_id
         AND section.school_id = submission.school_id
       WHERE submission.school_id = ?
       ORDER BY section.grade_level, section.section_name, section.id`,
      [schoolId]
    )
    const reports = rows.map((row) => ({
      id: Number(row.id),
      date: dateOnly(row.date),
      academicYearId: Number(row.academicYearId),
      termId: Number(row.termId),
      sectionId: Number(row.sectionId),
      submittedAt: row.submittedAt,
      submittedBy: row.submittedBy,
      ...normalizeSnapshot(row.snapshot),
    }))
    return res.json({
      reports,
      sections: sections.map((section) => ({ ...section, id: Number(section.id) })),
    })
  } catch (error) {
    return sendError(res, error, next)
  }
}
