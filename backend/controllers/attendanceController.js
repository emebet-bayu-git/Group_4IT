import { pool } from '../config/db.js'
import {
  attendanceReportRange,
  attendanceSemesterNumber,
  buildAttendanceReportSummary,
  canReadAttendanceReports,
  normalizeDailyAttendanceEntries,
} from '../utils/attendanceData.js'
import { buildStudentAbsenceAlerts } from '../utils/attendancePolicyAlerts.js'

const isValidId = (value) => Number.isSafeInteger(Number(value)) && Number(value) > 0

function dateValue(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return typeof value === 'string' ? value.slice(0, 10) : ''
}

function isValidDate(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
}

function sendError(res, error, next) {
  if (error?.status && error.status < 500) {
    return res.status(error.status).json({ message: error.message })
  }
  return next(error)
}

async function getAttendanceSchoolId(executor, user) {
  let schoolId = Number(user.schoolId)
  if (!Number.isSafeInteger(schoolId) || schoolId < 1) {
    if (!['Admin', 'School Admin'].includes(user.role)) return null
    const [[assignment]] = await executor.execute(
      `SELECT school_id AS schoolId FROM school_admin_assignments
       WHERE user_id = ? ORDER BY assigned_at DESC, id DESC LIMIT 1`,
      [user.id]
    )
    schoolId = Number(assignment?.schoolId)
  }
  if (!Number.isSafeInteger(schoolId) || schoolId < 1) return null
  const [[school]] = await executor.execute('SELECT id FROM schools WHERE id = ? LIMIT 1', [schoolId])
  return school ? schoolId : null
}

function getAttendanceSectionScope(user, academicYearId = null) {
  const isUnitLeader = user?.role === 'Unit Leader'
  const hasTeacherRole = user?.role === 'Teacher' || user?.assignedRoles?.includes('Teacher')
  if (isUnitLeader) {
    return {
      sql: `AND (
        EXISTS (
          SELECT 1 FROM unit_leader_section_assignments assignment
          WHERE assignment.school_id = section.school_id
            AND assignment.section_id = section.id
            AND assignment.unit_leader_id = ?
            ${academicYearId ? 'AND assignment.academic_year_id = ?' : ''}
        )${hasTeacherRole ? ' OR section.homeroom_teacher_id = ?' : ''}
      )`,
      parameters: [
        user.id,
        ...(academicYearId ? [academicYearId] : []),
        ...(hasTeacherRole ? [user.id] : []),
      ],
    }
  }
  if (hasTeacherRole) {
    return {
      sql: 'AND section.homeroom_teacher_id = ?',
      parameters: [user.id],
    }
  }
  return null
}

async function loadPeriodAndSection(executor, user, { academicYearId, termId, sectionId }) {
  if (![academicYearId, termId, sectionId].every(isValidId)) {
    const error = new Error('Choose a valid academic year, semester, and section.')
    error.status = 400
    throw error
  }
  const sectionScope = getAttendanceSectionScope(user, academicYearId)
  if (!sectionScope) {
    const error = new Error('You are not authorized to manage attendance for this section.')
    error.status = 403
    throw error
  }
  const schoolId = await getAttendanceSchoolId(executor, user)
  if (!schoolId) {
    const error = new Error('Your account is not assigned to a school.')
    error.status = 403
    throw error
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
  const semester = attendanceSemesterNumber(term?.name)
  if (!year || !term || !semester) {
    const error = new Error('The selected semester does not belong to this academic year or is not Semester 1 or 2.')
    error.status = 400
    throw error
  }

  const sectionValues = [
    academicYearId,
    sectionId,
    schoolId,
    academicYearId,
    year.name,
    ...sectionScope.parameters,
  ]
  const [[section]] = await executor.execute(
    `SELECT section.id, section.grade_level AS gradeLevel,
            section.section_name AS sectionName, section.stream,
            section.academic_year_id AS academicYearId,
            section.academic_year_label AS academicYearLabel,
            section.academic_term_id AS academicTermId,
            section.homeroom_teacher_id AS homeroomTeacherId,
            year.name AS academicYear, school.name AS schoolName
     FROM school_sections section
     JOIN academic_years year ON year.id = ? AND year.school_id = section.school_id
     JOIN schools school ON school.id = section.school_id
     WHERE section.id = ? AND section.school_id = ?
       AND section.is_active = TRUE
       AND (section.academic_year_id = ? OR (
         section.academic_year_id IS NULL
         AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
       ))
       ${sectionScope.sql}
     LIMIT 1`,
    sectionValues
  )
  if (!section) {
    const error = new Error('The selected section is not available to your account for this academic period.')
    error.status = 404
    throw error
  }
  return {
    schoolId,
    year,
    term,
    semester,
    section: { ...section, id: Number(section.id) },
  }
}

function validateDateRange(from, to, term) {
  const start = from || to
  const end = to || from
  if (!start && !end) return null
  const termStart = dateValue(term.startDate)
  const termEnd = dateValue(term.endDate)
  if (!isValidDate(start) || !isValidDate(end) || start > end
    || start < termStart || end > termEnd) {
    const error = new Error('Choose attendance dates within the selected semester.')
    error.status = 400
    throw error
  }
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000
  if (days > 62) {
    const error = new Error('Attendance date ranges must be 63 days or fewer.')
    error.status = 400
    throw error
  }
  return { from: start, to: end }
}

async function loadSectionRoster(executor, period) {
  const [roster] = await executor.execute(
    `SELECT student.id, student.full_name AS fullName,
            account.student_number AS studentCode,
            COALESCE(student.grade, student.grade_level) AS gradeLevel,
            student.gender AS gender, student.photo_path AS photoUrl
     FROM students student
     LEFT JOIN users account ON account.id = student.user_id
       AND account.school_id = student.school_id
     WHERE student.school_id = ?
       AND (
         (student.section_id = ? AND student.status = 'Active')
         OR EXISTS (
           SELECT 1 FROM student_attendance priorAttendance
           WHERE priorAttendance.school_id = student.school_id
             AND priorAttendance.student_id = student.id
             AND priorAttendance.academic_year_id = ?
             AND priorAttendance.term_id = ?
             AND priorAttendance.section_id = ?
         )
       )
     ORDER BY student.full_name, student.id`,
    [
      period.schoolId,
      period.section.id,
      period.year.id,
      period.term.id,
      period.section.id,
    ]
  )
  return roster
}

async function buildRosterResponse(executor, period, range) {
  const roster = await loadSectionRoster(executor, period)
  let attendanceRows = []
  if (range) {
    ;[attendanceRows] = await executor.execute(
      `SELECT student_id AS studentId, attendance_date AS attendanceDate,
              status, remarks
       FROM student_attendance
       WHERE school_id = ? AND academic_year_id = ? AND term_id = ?
         AND semester = ? AND section_id = ?
         AND attendance_date BETWEEN ? AND ?
       ORDER BY attendance_date, student_id`,
      [
        period.schoolId,
        period.year.id,
        period.term.id,
        period.semester,
        period.section.id,
        range.from,
        range.to,
      ]
    )
  }
  const students = roster.map((student) => {
    return {
      ...student,
      attendanceByDate: Object.fromEntries(attendanceRows
        .filter((row) => Number(row.studentId) === Number(student.id))
        .map((row) => [dateValue(row.attendanceDate), {
          status: row.status,
          remarks: row.remarks || '',
        }])),
    }
  })
  const administrativeAlerts = await loadStudentAbsenceAlerts(executor, period, students)
  return {
    academicYear: { id: Number(period.year.id), name: period.year.name },
    semester: period.semester,
    term: { id: Number(period.term.id), name: period.term.name },
    section: period.section,
    dateRange: range,
    students,
    administrativeAlerts,
    records: attendanceRows.map((row) => ({
      ...row,
      studentId: Number(row.studentId),
      attendanceDate: dateValue(row.attendanceDate),
    })),
  }
}

async function loadStudentAbsenceAlerts(executor, period, students) {
  const studentIds = students.map((student) => Number(student.id)).filter((id) => Number.isSafeInteger(id) && id > 0)
  if (!studentIds.length) return []
  const placeholders = studentIds.map(() => '?').join(', ')
  const [rows] = await executor.execute(
    `SELECT attendance.student_id AS studentId,
            student.full_name AS fullName,
            COUNT(DISTINCT attendance.attendance_date) AS unauthorizedAbsenceDays
     FROM student_attendance attendance
     JOIN students student ON student.id = attendance.student_id
       AND student.school_id = attendance.school_id
     WHERE attendance.school_id = ? AND attendance.academic_year_id = ?
       AND attendance.status = 'Absent'
       AND attendance.student_id IN (${placeholders})
     GROUP BY attendance.student_id, student.full_name`,
    [period.schoolId, period.year.id, ...studentIds]
  )
  return buildStudentAbsenceAlerts(rows)
}

async function loadAttendanceReportSummary(executor, period, range) {
  const roster = await loadSectionRoster(executor, period)
  const periodValues = [
    period.schoolId,
    period.year.id,
    period.term.id,
    period.semester,
    period.section.id,
    range.from,
    range.to,
  ]
  const [dailyRows] = await executor.execute(
    `SELECT student_id AS studentId, school_id AS schoolId,
            academic_year_id AS academicYearId, term_id AS termId,
            semester, section_id AS sectionId, COUNT(*) AS dailyRecordCount,
            SUM(status = 'Present') AS presentDays,
            SUM(status = 'Absent') AS absentDays,
            SUM(status = 'Late') AS lateDays,
            SUM(status = 'Excused') AS excusedDays
     FROM student_attendance
     WHERE school_id = ? AND academic_year_id = ? AND term_id = ?
       AND semester = ? AND section_id = ? AND attendance_date BETWEEN ? AND ?
     GROUP BY student_id`,
    periodValues
  )
  const [totalsRows] = await executor.execute(
    `SELECT COUNT(DISTINCT attendance_date) AS recordedDays,
            COUNT(*) AS studentDayRecords,
            COUNT(DISTINCT student_id) AS studentsWithRecords,
            SUM(status = 'Present') AS presentDays,
            SUM(status = 'Absent') AS absentDays,
            SUM(status = 'Late') AS lateDays,
            SUM(status = 'Excused') AS excusedDays
     FROM student_attendance
     WHERE school_id = ? AND academic_year_id = ? AND term_id = ?
       AND semester = ? AND section_id = ? AND attendance_date BETWEEN ? AND ?`,
    periodValues
  )
  const scope = {
    schoolId: period.schoolId,
    academicYearId: Number(period.year.id),
    termId: Number(period.term.id),
    semester: period.semester,
    sectionId: period.section.id,
  }
  const totals = totalsRows[0] || {}
  return {
    totalStudents: roster.length,
    recordedDays: Number(totals.recordedDays) || 0,
    studentDayRecords: Number(totals.studentDayRecords) || 0,
    studentsWithRecords: Number(totals.studentsWithRecords) || 0,
    presentDays: Number(totals.presentDays) || 0,
    absentDays: Number(totals.absentDays) || 0,
    lateDays: Number(totals.lateDays) || 0,
    excusedDays: Number(totals.excusedDays) || 0,
    students: buildAttendanceReportSummary(roster, dailyRows, scope),
  }
}

function attendanceDateColumns(records) {
  return [...new Set(records.map((record) => record.attendanceDate).filter(Boolean))].sort()
}

async function loadAttendanceRecordRows(executor, period, range) {
  const [rows] = await executor.execute(
    `SELECT attendance.id, attendance.student_id AS studentId,
            student.full_name AS studentName,
            COALESCE(account.student_number, CAST(student.id AS CHAR)) AS studentCode,
            attendance.attendance_date AS attendanceDate,
            DATE_FORMAT(attendance.attendance_date, '%Y-%m') AS month,
            attendance.status, attendance.remarks
     FROM student_attendance attendance
     JOIN students student ON student.id = attendance.student_id
       AND student.school_id = attendance.school_id
     LEFT JOIN users account ON account.id = student.user_id
       AND account.school_id = student.school_id
     WHERE attendance.school_id = ? AND attendance.academic_year_id = ?
       AND attendance.term_id = ? AND attendance.semester = ?
       AND attendance.section_id = ? AND attendance.attendance_date BETWEEN ? AND ?
     ORDER BY attendance.attendance_date, student.full_name, student.id`,
    [
      period.schoolId,
      period.year.id,
      period.term.id,
      period.semester,
      period.section.id,
      range.from,
      range.to,
    ]
  )
  return rows.map((row) => ({
    ...row,
    id: Number(row.id),
    studentId: Number(row.studentId),
    attendanceDate: dateValue(row.attendanceDate),
    month: row.month || dateValue(row.attendanceDate).slice(0, 7),
    remarks: row.remarks || '',
  }))
}

async function loadAttendanceReportSnapshot(executor, period, range) {
  const summary = await loadAttendanceReportSummary(executor, period, range)
  const records = await loadAttendanceRecordRows(executor, period, range)
  return {
    summary,
    dates: attendanceDateColumns(records),
    records,
    schoolName: period.section.schoolName || '',
    academicYear: period.year.name,
    semesterName: period.term.name,
    section: {
      id: period.section.id,
      gradeLevel: period.section.gradeLevel,
      sectionName: period.section.sectionName,
      stream: period.section.stream || '',
    },
    range,
  }
}

function reportViewerError(user) {
  if (canReadAttendanceReports(user?.role)) return null
  const error = new Error('You are not authorized to view submitted attendance reports.')
  error.status = 403
  return error
}

function parseReportSummary(value) {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch (error) {
    throw new Error('An attendance report contains invalid summary data.', { cause: error })
  }
}

export async function getAttendanceReportOptions(req, res, next) {
  try {
    const authorizationError = reportViewerError(req.user)
    if (authorizationError) return res.status(403).json({ message: authorizationError.message })
    const schoolId = await getAttendanceSchoolId(pool, req.user)
    if (!schoolId) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const [academicYears] = await pool.execute(
      `SELECT id, name, start_date AS startDate, end_date AS endDate,
              is_active AS isActive
       FROM academic_years WHERE school_id = ?
       ORDER BY is_active DESC, start_date DESC, id DESC`,
      [schoolId]
    )
    const requestedYearId = req.query.academicYearId
    if (requestedYearId !== undefined && !isValidId(requestedYearId)) {
      return res.status(400).json({ message: 'Choose a valid academic year.' })
    }
    const selectedYear = requestedYearId
      ? academicYears.find((year) => Number(year.id) === Number(requestedYearId))
      : academicYears[0]
    if (requestedYearId && !selectedYear) return res.status(404).json({ message: 'Academic year not found.' })

    let terms = []
    let sections = []
    let selectedTermId = null
    if (selectedYear) {
      ;[terms] = await pool.execute(
        `SELECT id, name, start_date AS startDate, end_date AS endDate,
                is_active AS isActive
         FROM academic_terms
         WHERE school_id = ? AND academic_year_id = ?
         ORDER BY is_active DESC, start_date, id`,
        [schoolId, selectedYear.id]
      )
      terms = terms.map((term) => ({ ...term, semester: attendanceSemesterNumber(term.name) }))
        .filter((term) => term.semester !== null)
      const requestedTermId = req.query.termId
      if (requestedTermId !== undefined && requestedTermId !== '' && !isValidId(requestedTermId)) {
        return res.status(400).json({ message: 'Choose a valid semester.' })
      }
      selectedTermId = requestedTermId
        ? Number(requestedTermId)
        : Number(terms.find((term) => term.isActive)?.id || terms[0]?.id || 0) || null
      if (selectedTermId && !terms.some((term) => Number(term.id) === selectedTermId)) {
        return res.status(404).json({ message: 'Semester not found in the selected academic year.' })
      }
      const values = [schoolId, selectedYear.id, selectedYear.name]
      const unitLeaderPermission = `EXISTS (
        SELECT 1 FROM unit_leader_section_assignments assignment
        WHERE assignment.school_id = section.school_id
          AND assignment.section_id = section.id
          AND assignment.unit_leader_id = ?
          AND assignment.academic_year_id = ?
      ) AS canEditAttendance`
      const sectionScope = getAttendanceSectionScope(req.user, selectedYear.id)
      const sectionValues = [req.user.id, selectedYear.id, ...values, ...sectionScope.parameters]
      ;[sections] = await pool.execute(
        `SELECT section.id, section.grade_level AS gradeLevel,
                section.section_name AS sectionName, section.stream,
                section.academic_term_id AS academicTermId,
                section.academic_year_id AS academicYearId,
                ${unitLeaderPermission}
         FROM school_sections section
         WHERE section.school_id = ?
           AND (section.academic_year_id = ? OR (
             section.academic_year_id IS NULL
             AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
           ))
           AND EXISTS (
             SELECT 1 FROM unit_leader_section_assignments assignment
             WHERE assignment.school_id = section.school_id
               AND assignment.section_id = section.id
               AND assignment.unit_leader_id = ?
               AND assignment.academic_year_id = ?
           )
         ORDER BY section.grade_level, section.section_name, section.stream`,
        sectionValues
      )
    }
    return res.json({
      academicYears: academicYears.map((year) => ({ ...year, id: Number(year.id) })),
      selectedAcademicYearId: selectedYear ? Number(selectedYear.id) : null,
      terms: terms.map((term) => ({ ...term, id: Number(term.id) })),
      selectedTermId,
      sections: sections.map((section) => ({ ...section, id: Number(section.id) })),
    })
  } catch (error) {
    return sendError(res, error, next)
  }
}

export async function getSubmittedAttendanceReports(req, res, next) {
  try {
    const authorizationError = reportViewerError(req.user)
    if (authorizationError) return res.status(403).json({ message: authorizationError.message })
    const schoolId = await getAttendanceSchoolId(pool, req.user)
    if (!schoolId) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const { academicYearId, termId, sectionId, reportType, month } = req.query
    if (![academicYearId, termId, sectionId].every(isValidId)) {
      return res.status(400).json({ message: 'Choose an academic year, semester, and class / section.' })
    }
    if (reportType && !['Monthly', 'Semester'].includes(reportType)) {
      return res.status(400).json({ message: 'Choose a valid attendance report period.' })
    }
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return res.status(400).json({ message: 'Choose a valid report month.' })
    }
    const [[period]] = await pool.execute(
      `SELECT year.id AS academicYearId, term.id AS termId, section.id AS sectionId
       FROM academic_years year
       JOIN academic_terms term ON term.academic_year_id = year.id AND term.school_id = year.school_id
       JOIN school_sections section ON section.school_id = year.school_id
       WHERE year.id = ? AND term.id = ? AND section.id = ? AND year.school_id = ?
         AND EXISTS (
           SELECT 1 FROM unit_leader_section_assignments assignment
           WHERE assignment.school_id = section.school_id
             AND assignment.section_id = section.id
             AND assignment.unit_leader_id = ?
             AND assignment.academic_year_id = year.id
         )`,
      [academicYearId, termId, sectionId, schoolId, req.user.id]
    )
    if (!period) return res.status(404).json({ message: 'The selected report period or section was not found.' })
    const filters = [
      'report.school_id = ?',
      'report.academic_year_id = ?',
      'report.term_id = ?',
      'report.section_id = ?',
      "report.status IN ('Submitted', 'Reviewed')",
    ]
    const values = [schoolId, academicYearId, termId, sectionId]
    if (reportType) {
      filters.push('report.report_type = ?')
      values.push(reportType)
    }
    if (month) {
      filters.push("report.report_type = 'Monthly' AND report.report_month = ?")
      values.push(month)
    }
    const [rows] = await pool.execute(
      `SELECT report.id, report.academic_year_id AS academicYearId,
              year.name AS academicYear, report.term_id AS termId,
              term.name AS semesterName, report.semester,
              report.report_type AS reportType, report.report_month AS reportMonth,
              report.section_id AS sectionId, section.grade_level AS gradeLevel,
              section.section_name AS sectionName, section.stream,
              school.name AS schoolName,
              report.summary_json AS summary, report.status,
              report.submitted_by AS submittedBy,
              submitter.full_name AS submittedByName,
              report.submitted_at AS submittedAt
       FROM attendance_report_submissions report
       JOIN academic_years year ON year.id = report.academic_year_id
         AND year.school_id = report.school_id
       JOIN academic_terms term ON term.id = report.term_id
         AND term.school_id = report.school_id
         AND term.academic_year_id = report.academic_year_id
       JOIN school_sections section ON section.id = report.section_id
         AND section.school_id = report.school_id
       JOIN schools school ON school.id = report.school_id
       JOIN users submitter ON submitter.id = report.submitted_by
         AND submitter.school_id = report.school_id
       WHERE ${filters.join(' AND ')}
       ORDER BY report.submitted_at DESC, report.id DESC`,
      values
    )
    return res.json({ reports: rows.map((row) => ({
      ...row,
      id: Number(row.id),
      summary: parseReportSummary(row.summary),
    })) })
  } catch (error) {
    return sendError(res, error, next)
  }
}

export async function getAttendanceReportSummary(req, res, next) {
  try {
    const period = await loadPeriodAndSection(pool, req.user, req.query ?? {})
    const range = attendanceReportRange(req.query?.reportType, req.query?.month, period.term)
    const summary = await loadAttendanceReportSummary(pool, period, range)
    const administrativeAlerts = await loadStudentAbsenceAlerts(
      pool,
      period,
      await loadSectionRoster(pool, period)
    )
    return res.json({
      reportType: req.query.reportType,
      reportMonth: range.month,
      range,
      summary,
      administrativeAlerts,
    })
  } catch (error) {
    return sendError(res, error, next)
  }
}

export async function getAttendanceRecords(req, res, next) {
  try {
    const period = await loadPeriodAndSection(pool, req.user, req.query ?? {})
    const range = attendanceReportRange(req.query?.reportType, req.query?.month, period.term)
    const snapshot = await loadAttendanceReportSnapshot(pool, period, range)
    const administrativeAlerts = await loadStudentAbsenceAlerts(
      pool,
      period,
      await loadSectionRoster(pool, period)
    )
    return res.json({
      reportType: req.query.reportType,
      ...snapshot,
      administrativeAlerts,
    })
  } catch (error) {
    return sendError(res, error, next)
  }
}

async function refreshAttendanceReportSummaries(executor, period) {
  const administrativeAlerts = await loadStudentAbsenceAlerts(
    executor,
    period,
    await loadSectionRoster(executor, period)
  )
  const [reports] = await executor.execute(
    `SELECT id, report_type AS reportType, report_month AS reportMonth
     FROM attendance_report_submissions
     WHERE school_id = ? AND academic_year_id = ? AND term_id = ? AND section_id = ?
       AND status IN ('Draft', 'Submitted', 'Reviewed')
     FOR UPDATE`,
    [period.schoolId, period.year.id, period.term.id, period.section.id]
  )
  for (const report of reports) {
    const range = attendanceReportRange(report.reportType, report.reportMonth, period.term)
    const snapshot = await loadAttendanceReportSnapshot(executor, period, range)
    const summary = {
      ...snapshot.summary,
      dates: snapshot.dates,
      records: snapshot.records,
      schoolName: snapshot.schoolName,
      academicYear: snapshot.academicYear,
      semesterName: snapshot.semesterName,
      section: snapshot.section,
      range: snapshot.range,
      administrativeAlerts,
    }
    await executor.execute(
      `UPDATE attendance_report_submissions
       SET summary_json = ?, updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND school_id = ?`,
      [JSON.stringify(summary), report.id, period.schoolId]
    )
  }
}

export async function updateAttendanceRecord(req, res, next) {
  let connection
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    if (!isValidId(body.studentId)) {
      const error = new Error('Choose a valid student.')
      error.status = 400
      throw error
    }
    if (!isValidDate(body.date)) {
      const error = new Error('Choose a valid attendance date.')
      error.status = 400
      throw error
    }
    if (!['Present', 'Absent', 'Late', 'Excused'].includes(body.status)) {
      const error = new Error('Choose Present, Absent, Late, or Excused as the attendance status.')
      error.status = 400
      throw error
    }
    if (body.remarks != null && typeof body.remarks !== 'string') {
      const error = new Error('Attendance remarks must be text.')
      error.status = 400
      throw error
    }
    const remarks = body.remarks == null ? '' : body.remarks.trim()
    if (remarks.length > 500) {
      const error = new Error('Attendance remarks must be 500 characters or fewer.')
      error.status = 400
      throw error
    }

    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await loadPeriodAndSection(connection, req.user, body)
    validateDateRange(body.date, body.date, period.term)
    const [[record]] = await connection.execute(
      `SELECT id
       FROM student_attendance
       WHERE school_id = ? AND student_id = ? AND academic_year_id = ?
         AND term_id = ? AND semester = ? AND section_id = ? AND attendance_date = ?
       LIMIT 1 FOR UPDATE`,
      [
        period.schoolId,
        Number(body.studentId),
        period.year.id,
        period.term.id,
        period.semester,
        period.section.id,
        body.date,
      ]
    )
    if (!record) {
      const error = new Error('The saved attendance record was not found in this section.')
      error.status = 404
      throw error
    }
    await connection.execute(
      `UPDATE student_attendance
       SET status = ?, remarks = ?, updated_by = ?, updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND school_id = ?`,
      [body.status, remarks || null, req.user.id, record.id, period.schoolId]
    )
    await refreshAttendanceReportSummaries(connection, period)
    await connection.commit()
    return res.json({ message: 'Attendance record updated.', recordId: Number(record.id) })
  } catch (error) {
    if (connection) await connection.rollback()
    return sendError(res, error, next)
  } finally {
    connection?.release()
  }
}

export async function submitAttendanceReport(req, res, next) {
  let connection
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await loadPeriodAndSection(connection, req.user, body)
    const range = attendanceReportRange(body.reportType, body.month, period.term)
    const snapshot = await loadAttendanceReportSnapshot(connection, period, range)
    const administrativeAlerts = await loadStudentAbsenceAlerts(
      connection,
      period,
      await loadSectionRoster(connection, period)
    )
    if (!snapshot.summary.recordedDays) {
      const error = new Error('Save daily attendance for this section before submitting the report.')
      error.status = 400
      throw error
    }
    const summary = {
      ...snapshot.summary,
      dates: snapshot.dates,
      records: snapshot.records,
      schoolName: snapshot.schoolName,
      academicYear: snapshot.academicYear,
      semesterName: snapshot.semesterName,
      section: snapshot.section,
      range: snapshot.range,
      administrativeAlerts,
    }
    const summaryJson = JSON.stringify(summary)
    const [[existing]] = await connection.execute(
      `SELECT id, status FROM attendance_report_submissions
       WHERE school_id = ? AND academic_year_id = ? AND term_id = ?
         AND section_id = ? AND report_type = ? AND report_month = ?
       FOR UPDATE`,
      [
        period.schoolId,
        period.year.id,
        period.term.id,
        period.section.id,
        body.reportType,
        range.month,
      ]
    )
    if (existing && existing.status !== 'Draft') {
      const error = new Error('This attendance report has already been submitted.')
      error.status = 409
      throw error
    }
    let reportId
    if (existing) {
      reportId = Number(existing.id)
      await connection.execute(
        `UPDATE attendance_report_submissions
         SET summary_json = ?, status = 'Submitted', submitted_by = ?,
             submitted_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP()
         WHERE id = ? AND school_id = ? AND status = 'Draft'`,
        [summaryJson, req.user.id, reportId, period.schoolId]
      )
    } else {
      const [result] = await connection.execute(
        `INSERT INTO attendance_report_submissions
          (school_id, academic_year_id, term_id, semester, report_type, report_month,
           section_id, summary_json, status, submitted_by, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Submitted', ?, UTC_TIMESTAMP())`,
        [
          period.schoolId,
          period.year.id,
          period.term.id,
          period.semester,
          body.reportType,
          range.month,
          period.section.id,
          summaryJson,
          req.user.id,
        ]
      )
      reportId = Number(result.insertId)
    }
    await connection.commit()
    return res.status(201).json({
      message: `${body.reportType} attendance report submitted.`,
      reportId,
      reportType: body.reportType,
      reportMonth: range.month,
      summary,
      administrativeAlerts,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'This attendance report has already been submitted.' })
    }
    return sendError(res, error, next)
  } finally {
    connection?.release()
  }
}

export async function getAttendanceOptions(req, res, next) {
  try {
    if (!getAttendanceSectionScope(req.user)) {
      return res.status(403).json({ message: 'Only Unit Leaders or homeroom Teachers can access attendance entry options.' })
    }
    const schoolId = await getAttendanceSchoolId(pool, req.user)
    if (!schoolId) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const [academicYears] = await pool.execute(
      `SELECT id, name, start_date AS startDate, end_date AS endDate,
              is_active AS isActive
       FROM academic_years WHERE school_id = ?
       ORDER BY is_active DESC, start_date DESC, id DESC`,
      [schoolId]
    )
    const requestedYearId = req.query.academicYearId
    if (requestedYearId !== undefined && !isValidId(requestedYearId)) {
      return res.status(400).json({ message: 'Choose a valid academic year.' })
    }
    const selectedYear = requestedYearId
      ? academicYears.find((year) => Number(year.id) === Number(requestedYearId))
      : academicYears[0]
    if (requestedYearId && !selectedYear) return res.status(404).json({ message: 'Academic year not found.' })

    let terms = []
    let sections = []
    let selectedTermId = null
    if (selectedYear) {
      ;[terms] = await pool.execute(
        `SELECT id, name, start_date AS startDate, end_date AS endDate,
                is_active AS isActive
         FROM academic_terms
         WHERE school_id = ? AND academic_year_id = ?
         ORDER BY is_active DESC, start_date, id`,
        [schoolId, selectedYear.id]
      )
      terms = terms.map((term) => ({ ...term, semester: attendanceSemesterNumber(term.name) }))
        .filter((term) => term.semester !== null)
      const requestedTermId = req.query.termId
      if (requestedTermId !== undefined && !isValidId(requestedTermId)) {
        return res.status(400).json({ message: 'Choose a valid semester.' })
      }
      selectedTermId = requestedTermId
        ? Number(requestedTermId)
        : Number(terms.find((term) => term.isActive)?.id || terms[0]?.id || 0) || null
      if (selectedTermId && !terms.some((term) => Number(term.id) === selectedTermId)) {
        return res.status(404).json({ message: 'Semester not found in the selected academic year.' })
      }
      const sectionScope = getAttendanceSectionScope(req.user, selectedYear.id)
      const sectionValues = [schoolId, selectedYear.id, selectedYear.name]
      sectionValues.push(...sectionScope.parameters)
      ;[sections] = await pool.execute(
        `SELECT section.id, section.grade_level AS gradeLevel,
                section.section_name AS sectionName, section.stream,
                section.academic_term_id AS academicTermId,
                section.academic_year_id AS academicYearId
         FROM school_sections section
         WHERE section.school_id = ?
           AND section.is_active = TRUE
           AND (section.academic_year_id = ? OR (
             section.academic_year_id IS NULL
             AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
           ))
           ${sectionScope.sql}
         ORDER BY section.grade_level, section.section_name, section.stream`,
        sectionValues
      )
    }
    return res.json({
      academicYears: academicYears.map((year) => ({ ...year, id: Number(year.id) })),
      selectedAcademicYearId: selectedYear ? Number(selectedYear.id) : null,
      terms: terms.map((term) => ({ ...term, id: Number(term.id) })),
      selectedTermId,
      sections: sections.map((section) => ({ ...section, id: Number(section.id) })),
    })
  } catch (error) {
    return sendError(res, error, next)
  }
}

export async function getAttendanceRoster(req, res, next) {
  try {
    const period = await loadPeriodAndSection(pool, req.user, {
      academicYearId: req.query.academicYearId,
      termId: req.query.termId,
      sectionId: req.query.sectionId,
    })
    const hasDate = req.query.date !== undefined
    const hasFrom = req.query.from !== undefined
    const hasTo = req.query.to !== undefined
    if ((hasDate && (hasFrom || hasTo)) || hasFrom !== hasTo) {
      return res.status(400).json({ message: 'Choose one attendance date or a complete date range.' })
    }
    const range = hasDate
      ? validateDateRange(req.query.date, req.query.date, period.term)
      : hasFrom ? validateDateRange(req.query.from, req.query.to, period.term) : null
    const data = await buildRosterResponse(pool, period, range)
    return res.json(data)
  } catch (error) {
    return sendError(res, error, next)
  }
}

export async function saveDailyAttendance(req, res, next) {
  let connection
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await loadPeriodAndSection(connection, req.user, body)
    if (body.date === undefined || body.date === null || body.date === '') {
      const error = new Error('Choose an attendance date within the selected semester.')
      error.status = 400
      throw error
    }
    const range = validateDateRange(body.date, body.date, period.term)
    const roster = await loadSectionRoster(connection, period)
    const entries = normalizeDailyAttendanceEntries(roster, body.entries)
    const rosterIds = new Set(roster.map((student) => Number(student.id)))
    if (entries.some((entry) => !rosterIds.has(entry.studentId))) {
      const error = new Error('Attendance includes a student outside the selected section.')
      error.status = 400
      throw error
    }
    if (entries.length) {
      const rowPlaceholders = entries.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())').join(', ')
      const values = entries.flatMap((entry) => [
        period.schoolId,
        entry.studentId,
        period.year.id,
        period.term.id,
        period.semester,
        period.section.id,
        range.from,
        entry.status,
        entry.remarks,
        req.user.id,
        req.user.id,
      ])
      await connection.execute(
        `INSERT INTO student_attendance
          (school_id, student_id, academic_year_id, term_id, semester, section_id,
           attendance_date, status, remarks, created_by, updated_by, created_at, updated_at)
         VALUES ${rowPlaceholders}
         ON DUPLICATE KEY UPDATE
           term_id = VALUES(term_id), semester = VALUES(semester),
           section_id = VALUES(section_id), status = VALUES(status),
           remarks = VALUES(remarks), updated_by = VALUES(updated_by),
           updated_at = UTC_TIMESTAMP()`,
        values
      )
    }
    const administrativeAlerts = await loadStudentAbsenceAlerts(connection, period, roster)
    await connection.commit()
    return res.json({
      message: 'Daily attendance saved.',
      savedCount: entries.length,
      administrativeAlerts,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    return sendError(res, error, next)
  } finally {
    connection?.release()
  }
}
