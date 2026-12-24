import { pool } from '../config/db.js'
import {
  canRecordStaffAttendance,
  canViewStaffAttendanceReports,
  getStaffAttendanceLocalClock,
  STAFF_ATTENDANCE_ROLES,
} from '../utils/staffAttendancePolicy.js'
import { buildTeacherAbsenceAlerts } from '../utils/attendancePolicyAlerts.js'

const staffRolesSql = STAFF_ATTENDANCE_ROLES.map(() => '?').join(', ')
const attendanceStatuses = new Set(['Present', 'Absent', 'Late', 'Excused/Permission'])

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

function sendError(res, error, next) {
  if (error?.status && error.status < 500) {
    return res.status(error.status).json({ message: error.message })
  }
  return next(error)
}

function validationError(message, status = 400) {
  const error = new Error(message)
  error.status = status
  return error
}

async function getStaffAttendanceSchoolId(executor, user) {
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
  const [[school]] = await executor.execute(
    'SELECT id, name FROM schools WHERE id = ? LIMIT 1',
    [schoolId]
  )
  return school ? { ...school, id: Number(school.id) } : null
}

function requireAttendanceWriter(user) {
  if (!canRecordStaffAttendance(user)) {
    throw validationError('Staff roll-call management is limited to school leadership and administrators.', 403)
  }
}

function requireAttendanceReportReader(user) {
  if (!canViewStaffAttendanceReports(user)) {
    throw validationError('Staff attendance reports are limited to school leadership and administrators.', 403)
  }
}

async function loadStaffPeriod(executor, schoolId, { academicYearId, termId, date }) {
  if (!validId(academicYearId) || !validId(termId)) {
    throw validationError('Choose a valid academic year and semester.')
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
  if (date && (!validDate(date) || date < dateOnly(term.startDate)
    || date > dateOnly(term.endDate))) {
    throw validationError('Choose an attendance date within the selected semester.')
  }
  return { year, term }
}

async function loadStaffRoster(executor, schoolId, period, date) {
  const [rows] = await executor.execute(
    `SELECT account.id, account.full_name AS fullName, account.role,
            account.employee_id AS employeeId, account.phone,
            account.gender, attendance.status,
            TIME_FORMAT(attendance.check_in_time, '%H:%i:%s') AS checkInTime,
            attendance.remarks, attendance.verification_method AS verificationMethod
     FROM users account
     LEFT JOIN staff_attendance attendance
       ON attendance.staff_id = account.id
       AND attendance.school_id = account.school_id
       AND attendance.academic_year_id = ?
       AND attendance.term_id = ?
       AND attendance.attendance_date = ?
     WHERE account.school_id = ? AND account.is_active = TRUE
       AND account.role IN (${staffRolesSql})
     ORDER BY FIELD(account.role, 'Principal', 'Vice Principal', 'Registrar', 'Teacher'),
              account.full_name, account.id`,
    [period.year.id, period.term.id, date, schoolId, ...STAFF_ATTENDANCE_ROLES]
  )
  return rows.map((row) => ({ ...row, id: Number(row.id) }))
}

async function loadTeacherAbsenceAlerts(executor, schoolId, academicYearId) {
  const [rows] = await executor.execute(
    `SELECT attendance.staff_id AS staffId,
            account.full_name AS fullName,
            attendance.attendance_date AS attendanceDate,
            attendance.status
     FROM staff_attendance attendance
     JOIN users account ON account.id = attendance.staff_id
       AND account.school_id = attendance.school_id
     WHERE attendance.school_id = ? AND attendance.academic_year_id = ?
       AND attendance.staff_role = 'Teacher'
     ORDER BY attendance.staff_id, attendance.attendance_date`,
    [schoolId, academicYearId]
  )
  return buildTeacherAbsenceAlerts(rows)
}

export async function getStaffAttendanceOptions(req, res, next) {
  try {
    requireAttendanceReportReader(req.user)
    const school = await getStaffAttendanceSchoolId(pool, req.user)
    if (!school) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const [academicYears] = await pool.execute(
      `SELECT id, name, start_date AS startDate, end_date AS endDate,
              is_active AS isActive
       FROM academic_years WHERE school_id = ?
       ORDER BY is_active DESC, start_date DESC, id DESC`,
      [school.id]
    )
    const requestedYearId = req.query.academicYearId
    const academicYear = academicYears.find((year) => String(year.id) === String(requestedYearId))
      || academicYears.find((year) => Boolean(year.isActive))
      || academicYears[0]
    const [terms] = academicYear
      ? await pool.execute(
        `SELECT id, academic_year_id AS academicYearId, name,
                start_date AS startDate, end_date AS endDate,
                is_active AS isActive
         FROM academic_terms
         WHERE school_id = ? AND academic_year_id = ?
         ORDER BY is_active DESC, start_date, id`,
        [school.id, academicYear.id]
      )
      : [[]]
    const term = terms.find((item) => String(item.id) === String(req.query.termId))
      || terms.find((item) => Boolean(item.isActive))
      || terms[0]
    const clock = getStaffAttendanceLocalClock(new Date())
    return res.json({
      academicYears: academicYears.map((year) => ({ ...year, id: Number(year.id) })),
      terms: terms.map((item) => ({ ...item, id: Number(item.id) })),
      selectedAcademicYearId: academicYear?.id ?? null,
      selectedTermId: term?.id ?? null,
      schoolName: school.name,
      todayDate: clock?.date || null,
    })
  } catch (error) {
    return sendError(res, error, next)
  }
}

export async function getStaffAttendanceRoster(req, res, next) {
  try {
    requireAttendanceWriter(req.user)
    const school = await getStaffAttendanceSchoolId(pool, req.user)
    if (!school) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const { academicYearId, termId, date } = req.query
    if (!validDate(date)) throw validationError('Choose a valid attendance date.')
    const period = await loadStaffPeriod(pool, school.id, { academicYearId, termId, date })
    const staff = await loadStaffRoster(pool, school.id, period, date)
    const administrativeAlerts = await loadTeacherAbsenceAlerts(pool, school.id, period.year.id)
    return res.json({
      academicYear: period.year.name,
      semester: period.term.name,
      date,
      staff,
      administrativeAlerts,
    })
  } catch (error) {
    return sendError(res, error, next)
  }
}

export async function saveStaffDailyAttendance(req, res, next) {
  let connection
  try {
    requireAttendanceWriter(req.user)
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const school = await getStaffAttendanceSchoolId(connection, req.user)
    if (!school) throw validationError('Your account is not assigned to a school.', 403)
    if (!validDate(body.date)) throw validationError('Choose a valid attendance date.')
    const period = await loadStaffPeriod(connection, school.id, body)
    if (!Array.isArray(body.entries) || body.entries.length === 0) {
      throw validationError('Select at least one staff attendance record to save.')
    }
    const roster = await loadStaffRoster(connection, school.id, period, body.date)
    const rosterById = new Map(roster.map((person) => [Number(person.id), person]))
    const seen = new Set()
    for (const entry of body.entries) {
      const staffId = Number(entry?.staffId)
      if (!validId(staffId) || seen.has(staffId) || !rosterById.has(staffId)
        || !attendanceStatuses.has(entry?.status)) {
        throw validationError('Attendance entries must contain unique school staff and a valid status.')
      }
      seen.add(staffId)
    }
    const clock = getStaffAttendanceLocalClock(new Date())
    for (const entry of body.entries) {
      const staff = rosterById.get(Number(entry.staffId))
      const checkInTime = ['Present', 'Late'].includes(entry.status) ? clock?.time || null : null
      await connection.execute(
        `INSERT INTO staff_attendance
          (school_id, staff_id, staff_role, academic_year_id, term_id,
           attendance_date, check_in_time, status, remarks, verification_method, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE staff_role = VALUES(staff_role),
           academic_year_id = VALUES(academic_year_id), term_id = VALUES(term_id),
           check_in_time = VALUES(check_in_time), status = VALUES(status),
           remarks = VALUES(remarks), verification_method = VALUES(verification_method),
           recorded_by = VALUES(recorded_by), updated_at = CURRENT_TIMESTAMP`,
        [
          school.id,
          Number(entry.staffId),
          staff.role,
          period.year.id,
          period.term.id,
          body.date,
          checkInTime,
          entry.status,
          typeof entry.remarks === 'string' ? entry.remarks.slice(0, 500) : null,
          'Office Desk',
          req.user.id,
        ]
      )
    }
    const administrativeAlerts = await loadTeacherAbsenceAlerts(
      connection,
      school.id,
      period.year.id
    )
    await connection.commit()
    return res.json({
      message: 'Staff attendance saved.',
      savedCount: body.entries.length,
      administrativeAlerts,
    })
  } catch (error) {
    if (connection) await connection.rollback()
    return sendError(res, error, next)
  } finally {
    connection?.release()
  }
}

function reportRange(reportType, date, month, term) {
  const termStart = dateOnly(term.startDate)
  const termEnd = dateOnly(term.endDate)
  if (reportType === 'Daily') {
    if (!validDate(date) || date < termStart || date > termEnd) {
      throw validationError('Choose a report date within the selected semester.')
    }
    return { from: date, to: date }
  }
  if (reportType === 'Semester') return { from: termStart, to: termEnd }
  if (reportType !== 'Monthly' || typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw validationError('Choose a valid daily, monthly, or semester report period.')
  }
  const [year, monthNumber] = month.split('-').map(Number)
  const monthStart = `${month}-01`
  const monthEnd = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10)
  const from = monthStart < termStart ? termStart : monthStart
  const to = monthEnd > termEnd ? termEnd : monthEnd
  if (from > to) throw validationError('The selected month does not overlap this semester.')
  return { from, to }
}

export async function getStaffAttendanceReport(req, res, next) {
  try {
    requireAttendanceReportReader(req.user)
    const school = await getStaffAttendanceSchoolId(pool, req.user)
    if (!school) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const period = await loadStaffPeriod(pool, school.id, req.query)
    const range = reportRange(req.query.reportType, req.query.date, req.query.month, period.term)
    const [rows] = await pool.execute(
      `SELECT account.id AS staffId, account.full_name AS fullName,
              account.role, account.employee_id AS employeeId, account.phone,
              COUNT(attendance.id) AS recordedDays,
              COALESCE(SUM(attendance.status = 'Present'), 0) AS presentDays,
              COALESCE(SUM(attendance.status = 'Absent'), 0) AS absentDays,
              COALESCE(SUM(attendance.status = 'Late'), 0) AS lateDays,
              COALESCE(SUM(attendance.status = 'Excused/Permission'), 0) AS excusedDays
       FROM users account
       LEFT JOIN staff_attendance attendance
         ON attendance.staff_id = account.id AND attendance.school_id = account.school_id
         AND attendance.academic_year_id = ? AND attendance.term_id = ?
         AND attendance.attendance_date BETWEEN ? AND ?
       WHERE account.school_id = ? AND account.is_active = TRUE
         AND account.role IN (${staffRolesSql})
       GROUP BY account.id, account.full_name, account.role, account.employee_id, account.phone
       ORDER BY FIELD(account.role, 'Principal', 'Vice Principal', 'Registrar', 'Teacher'),
                account.full_name, account.id`,
      [period.year.id, period.term.id, range.from, range.to, school.id, ...STAFF_ATTENDANCE_ROLES]
    )
    const administrativeAlerts = await loadTeacherAbsenceAlerts(pool, school.id, period.year.id)
    return res.json({
      academicYear: period.year.name,
      semester: period.term.name,
      reportType: req.query.reportType,
      from: range.from,
      to: range.to,
      staff: rows.map((row) => ({
        ...row,
        staffId: Number(row.staffId),
        recordedDays: Number(row.recordedDays),
        presentDays: Number(row.presentDays),
        absentDays: Number(row.absentDays),
        lateDays: Number(row.lateDays),
        excusedDays: Number(row.excusedDays),
      })),
      administrativeAlerts,
    })
  } catch (error) {
    return sendError(res, error, next)
  }
}
