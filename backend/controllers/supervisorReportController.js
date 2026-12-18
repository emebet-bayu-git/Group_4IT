import { pool } from '../config/db.js'

const reportLevels = ['Regional', 'Zone', 'Woreda', 'School']
const dispatchLevels = ['Regional', 'Zone', 'Woreda']

function cleanText(value, maximumLength) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, maximumLength)
}

function validateScope(scope) {
  if (!reportLevels.includes(scope.level)) return 'Choose a valid reporting level.'
  if (!scope.region) return 'Choose a region.'
  if (['Zone', 'Woreda'].includes(scope.level) && !scope.zone) return 'Choose a zone.'
  if (scope.level === 'Woreda' && !scope.woreda) return 'Choose a woreda.'
  if (scope.level === 'School'
    && (!Number.isSafeInteger(Number(scope.schoolId)) || Number(scope.schoolId) < 1)) return 'Choose a school.'
  if (!scope.academicYear || !scope.semester) return 'Choose an academic year and semester.'
  return null
}

export function summarizeSupervisorSchools(rows) {
  const totals = rows.reduce((summary, row) => {
    summary.schoolCount += 1
    summary.enrollment += Number(row.enrollment) || 0
    summary.activeTeachers += Number(row.activeTeachers) || 0
    summary.attendanceRecords += Number(row.attendanceRecords) || 0
    summary.presentRecords += Number(row.presentRecords) || 0
    summary.gradedStudents += Number(row.gradedStudents) || 0
    summary.passingStudents += Number(row.passingStudents) || 0
    return summary
  }, {
    schoolCount: 0,
    enrollment: 0,
    activeTeachers: 0,
    attendanceRecords: 0,
    presentRecords: 0,
    gradedStudents: 0,
    passingStudents: 0,
  })
  const failingStudents = totals.gradedStudents - totals.passingStudents
  return {
    ...totals,
    failingStudents,
    attendanceRate: totals.attendanceRecords
      ? Math.round(totals.presentRecords / totals.attendanceRecords * 1000) / 10
      : null,
    passRate: totals.gradedStudents
      ? Math.round(totals.passingStudents / totals.gradedStudents * 1000) / 10
      : null,
  }
}

async function getActiveSupervisor(userId) {
  const [[supervisor]] = await pool.execute(
    `SELECT account.full_name AS name, account.signature_url AS signatureUrl
     FROM users account
     WHERE account.id = ? AND account.is_active = TRUE
       AND (
         account.role = 'Supervisor'
         OR EXISTS (
           SELECT 1 FROM user_roles assignedRole
           WHERE assignedRole.user_id = account.id
             AND assignedRole.role = 'Supervisor' AND assignedRole.is_active = TRUE
         )
       )
     LIMIT 1`,
    [userId]
  )
  return supervisor || null
}

export async function getSupervisorReportOptions(req, res, next) {
  try {
    const supervisor = await getActiveSupervisor(req.user.id)
    if (!supervisor) return res.status(403).json({ message: 'An active Supervisor account is required.' })

    const [[schools], [periods], [dispatchStats], [dispatches]] = await Promise.all([
      pool.execute(
        `SELECT id, name, region, zone, wereda,
                logo_path AS logoPath,
                COALESCE(school_stamp_url, stamp_path, stamp_url) AS stampPath
         FROM schools
         WHERE is_active = TRUE AND LOWER(status) = 'active'
         ORDER BY region, zone, wereda, name`
      ),
      pool.execute(
        `SELECT DISTINCT year.name AS academicYear, term.name AS semester
         FROM academic_years year
         JOIN academic_terms term ON term.school_id = year.school_id
           AND term.academic_year_id = year.id
         JOIN schools school ON school.id = year.school_id
         WHERE school.is_active = TRUE AND LOWER(school.status) = 'active'
         ORDER BY academicYear DESC, semester`
      ),
      pool.execute(
        `SELECT COUNT(*) AS dispatchCount
         FROM supervisor_report_dispatches
         WHERE sent_by_user_id = ?`,
        [req.user.id]
      ),
      pool.execute(
        `SELECT id, target_level AS targetLevel, recipient_name AS recipientName,
                recipient_organization AS recipientOrganization,
                recipient_email AS recipientEmail, delivery_status AS deliveryStatus,
                created_at AS createdAt
         FROM supervisor_report_dispatches
         WHERE sent_by_user_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 10`,
        [req.user.id]
      ),
    ])
    return res.json({
      schools,
      periods: periods.map(({ academicYear, semester }) => ({ academicYear, semester })),
      supervisor,
      dispatchCount: Number(dispatchStats[0]?.dispatchCount) || 0,
      recentDispatches: dispatches,
    })
  } catch (error) {
    return next(error)
  }
}

export async function generateSupervisorTotalReport(req, res, next) {
  try {
    const supervisor = await getActiveSupervisor(req.user.id)
    if (!supervisor) return res.status(403).json({ message: 'An active Supervisor account is required.' })

    const scope = {
      level: cleanText(req.body?.level, 20),
      region: cleanText(req.body?.region, 100),
      zone: cleanText(req.body?.zone, 100),
      woreda: cleanText(req.body?.woreda, 100),
      schoolId: req.body?.schoolId,
      academicYear: cleanText(req.body?.academicYear, 20),
      semester: cleanText(req.body?.semester, 40),
    }
    const scopeError = validateScope(scope)
    if (scopeError) return res.status(400).json({ message: scopeError })

    const conditions = [
      'school.is_active = TRUE',
      "LOWER(school.status) = 'active'",
      'school.region = ?',
    ]
    const parameters = [
      scope.academicYear,
      scope.academicYear,
      scope.academicYear,
      scope.semester,
      scope.academicYear,
      scope.semester,
      scope.region,
    ]
    if (['Zone', 'Woreda'].includes(scope.level)) {
      conditions.push('school.zone = ?')
      parameters.push(scope.zone)
    }
    if (scope.level === 'Woreda') {
      conditions.push('school.wereda = ?')
      parameters.push(scope.woreda)
    }
    if (scope.level === 'School') {
      conditions.push('school.id = ?')
      parameters.push(Number(scope.schoolId))
    }
    const [schools] = await pool.execute(
      `SELECT school.id AS schoolId, school.name AS schoolName,
              school.region, school.zone, school.wereda,
              school.logo_path AS logoPath,
              COALESCE(school.school_stamp_url, school.stamp_path, school.stamp_url) AS stampPath,
              ((SELECT COUNT(DISTINCT student.id)
                FROM students student
                JOIN academic_years enrollmentYear ON enrollmentYear.id = student.enrollment_year_id
                  AND enrollmentYear.school_id = student.school_id AND enrollmentYear.name = ?
                JOIN users studentAccount ON studentAccount.id = student.user_id
                  AND studentAccount.school_id = student.school_id
                  AND studentAccount.role = 'Student' AND studentAccount.is_active = TRUE
                WHERE student.school_id = school.id
                  AND student.status IN ('Active', 'Unassigned'))
               +
               (SELECT COUNT(DISTINCT archived.student_id)
                FROM permanent_academic_records archived
                JOIN academic_years archivedYear ON archivedYear.id = archived.academic_year_id
                  AND archivedYear.school_id = archived.school_id AND archivedYear.name = ?
                WHERE archived.school_id = school.id
                  AND NOT EXISTS (
                    SELECT 1 FROM students currentStudent
                    JOIN users currentAccount ON currentAccount.id = currentStudent.user_id
                      AND currentAccount.school_id = currentStudent.school_id
                      AND currentAccount.role = 'Student' AND currentAccount.is_active = TRUE
                    WHERE currentStudent.id = archived.student_id
                      AND currentStudent.school_id = archived.school_id
                      AND currentStudent.enrollment_year_id = archivedYear.id
                      AND currentStudent.status IN ('Active', 'Unassigned')
                  ))) AS enrollment,
              (SELECT COUNT(*)
               FROM users teacher
               WHERE teacher.school_id = school.id AND teacher.is_active = TRUE
                 AND (
                   teacher.role = 'Teacher'
                   OR EXISTS (
                     SELECT 1 FROM user_roles assignedRole
                     WHERE assignedRole.user_id = teacher.id
                       AND assignedRole.role = 'Teacher' AND assignedRole.is_active = TRUE
                   )
                 )) AS activeTeachers,
              COALESCE(attendance.attendanceRecords, 0) AS attendanceRecords,
              COALESCE(attendance.presentRecords, 0) AS presentRecords,
              COALESCE(outcomes.gradedStudents, 0) AS gradedStudents,
              COALESCE(outcomes.passingStudents, 0) AS passingStudents
       FROM schools school
       LEFT JOIN (
         SELECT attendance.school_id, COUNT(*) AS attendanceRecords,
                SUM(attendance.status = 'Present') AS presentRecords
         FROM student_attendance attendance
         JOIN academic_years year ON year.id = attendance.academic_year_id
           AND year.school_id = attendance.school_id AND year.name = ?
         JOIN academic_terms term ON term.id = attendance.term_id
           AND term.school_id = attendance.school_id AND term.academic_year_id = year.id
           AND term.name = ?
         GROUP BY attendance.school_id
       ) attendance ON attendance.school_id = school.id
       LEFT JOIN (
         SELECT summary.school_id, COUNT(*) AS gradedStudents,
                SUM(summary.average_100 >= 50) AS passingStudents
         FROM approved_student_term_summaries summary
         JOIN academic_years year ON year.id = summary.academic_year_id
           AND year.school_id = summary.school_id AND year.name = ?
         JOIN academic_terms term ON term.id = summary.term_id
           AND term.school_id = summary.school_id AND term.academic_year_id = year.id
           AND term.name = ?
         GROUP BY summary.school_id
       ) outcomes ON outcomes.school_id = school.id
       WHERE ${conditions.join(' AND ')}
       ORDER BY school.zone, school.wereda, school.name`,
      parameters
    )
    return res.json({
      generatedAt: new Date().toISOString(),
      scope,
      schools,
      totals: summarizeSupervisorSchools(schools),
      supervisor,
    })
  } catch (error) {
    return next(error)
  }
}

export async function dispatchSupervisorTotalReport(req, res, next) {
  try {
    const supervisor = await getActiveSupervisor(req.user.id)
    if (!supervisor) return res.status(403).json({ message: 'An active Supervisor account is required.' })

    const targetLevel = cleanText(req.body?.targetLevel, 20)
    const recipientName = cleanText(req.body?.recipientName, 150)
    const recipientOrganization = cleanText(req.body?.recipientOrganization, 200)
    const recipientEmail = cleanText(req.body?.recipientEmail, 254)
    const region = cleanText(req.body?.region, 100)
    const zone = cleanText(req.body?.zone, 100)
    const woreda = cleanText(req.body?.woreda, 100)
    const academicYear = cleanText(req.body?.academicYear, 20)
    const semester = cleanText(req.body?.semester, 40)
    if (!dispatchLevels.includes(targetLevel)) {
      return res.status(400).json({ message: 'Choose Regional, Zone, or Woreda as the dispatch target.' })
    }
    if (!recipientName || !recipientOrganization || !region || !academicYear || !semester) {
      return res.status(400).json({ message: 'Provide the recipient, organization, region, and academic period.' })
    }
    if (targetLevel === 'Zone' && !zone) return res.status(400).json({ message: 'Choose a zone for this dispatch.' })
    if (targetLevel === 'Woreda' && (!zone || !woreda)) {
      return res.status(400).json({ message: 'Choose a zone and woreda for this dispatch.' })
    }
    if (recipientEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      return res.status(400).json({ message: 'Provide a valid recipient email address.' })
    }

    const [result] = await pool.execute(
      `INSERT INTO supervisor_report_dispatches
         (sent_by_user_id, sent_by_name, target_level, region, zone, woreda,
          academic_year, semester, recipient_name, recipient_organization,
          recipient_email, delivery_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recorded')`,
      [req.user.id, supervisor.name, targetLevel, region, zone || null, woreda || null,
        academicYear, semester, recipientName, recipientOrganization, recipientEmail || null]
    )
    const [[dispatch]] = await pool.execute(
      `SELECT id, target_level AS targetLevel, recipient_name AS recipientName,
              recipient_organization AS recipientOrganization,
              recipient_email AS recipientEmail, delivery_status AS deliveryStatus,
              created_at AS createdAt
       FROM supervisor_report_dispatches WHERE id = ?`,
      [result.insertId]
    )
    if (!dispatch) throw new Error('Report dispatch was recorded but its audit entry could not be loaded.')
    return res.status(201).json({
      message: 'Report dispatch was recorded in the audit log. External delivery is not configured.',
      dispatch,
    })
  } catch (error) {
    return next(error)
  }
}
