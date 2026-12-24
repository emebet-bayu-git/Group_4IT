import { pool } from '../config/db.js'

const reportLevels = ['Regional', 'Zone', 'Woreda', 'School']
const dispatchLevels = ['Regional', 'Zone', 'Woreda']

function cleanText(value, maximumLength) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return text.length <= maximumLength ? text : ''
}

function validateScope(scope) {
  if (!reportLevels.includes(scope.level)) return 'Choose a valid reporting level.'
  if (!scope.region) return 'Choose a region.'
  if (['Zone', 'Woreda', 'School'].includes(scope.level) && !scope.zone) return 'Choose a zone.'
  if (scope.level === 'Woreda' && !scope.woreda) return 'Choose a woreda.'
  if (scope.level === 'School'
    && (!scope.woreda || !/^\d+$/.test(String(scope.schoolId))
      || !Number.isSafeInteger(Number(scope.schoolId)) || Number(scope.schoolId) < 1)) return 'Choose a school.'
  if (!scope.academicYear || !scope.semester) return 'Choose an academic year and semester.'
  return null
}

function getAssignedRegionError(supervisor) {
  if (!supervisor?.assignedRegion) {
    return 'Assign this Supervisor to a school with a region before accessing regional reports.'
  }
  return null
}

function isValidSnapshot(snapshot, scope) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)
    || !Array.isArray(snapshot.schools) || !snapshot.totals || typeof snapshot.totals !== 'object'
    || !snapshot.scope || snapshot.scope.level !== scope.level
    || snapshot.scope.region !== scope.region
    || snapshot.scope.zone !== scope.zone
    || snapshot.scope.woreda !== scope.woreda
    || String(snapshot.scope.schoolId ?? '') !== String(scope.schoolId ?? '')
    || snapshot.scope.academicYear !== scope.academicYear
    || snapshot.scope.semester !== scope.semester) {
    return false
  }
  return Buffer.byteLength(JSON.stringify(snapshot), 'utf8') <= 1000000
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
    `SELECT account.full_name AS name, account.signature_url AS signatureUrl,
            school.region AS assignedRegion
     FROM users account
     LEFT JOIN schools school ON school.id = account.school_id
       AND school.is_active = TRUE AND LOWER(school.status) = 'active'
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
    const assignmentError = getAssignedRegionError(supervisor)
    if (assignmentError) return res.status(403).json({ message: assignmentError })

    const [[schools], [periodRows], [dispatchStats], [dispatches], [studentStats]] = await Promise.all([
      pool.execute(
        `SELECT id, name, region, zone, wereda,
                logo_path AS logoPath,
                COALESCE(school_stamp_url, stamp_path, stamp_url) AS stampPath
         FROM schools
         WHERE is_active = TRUE AND LOWER(status) = 'active' AND region = ?
         ORDER BY region, zone, wereda, name`,
        [supervisor.assignedRegion]
      ),
      pool.execute(
        `SELECT year.name AS academicYear, term.name AS semester,
                MAX(year.is_current = TRUE AND term.is_active = TRUE) AS isCurrent
         FROM academic_years year
         JOIN academic_terms term ON term.school_id = year.school_id
           AND term.academic_year_id = year.id
         JOIN schools school ON school.id = year.school_id
         WHERE school.is_active = TRUE AND LOWER(school.status) = 'active'
           AND school.region = ?
         GROUP BY year.name, term.name
         ORDER BY isCurrent DESC, academicYear DESC, semester`,
        [supervisor.assignedRegion]
      ),
      pool.execute(
        `SELECT COUNT(*) AS dispatchCount
         FROM supervisor_report_dispatches
        WHERE region = ?`,
        [supervisor.assignedRegion]
      ),
      pool.execute(
        `SELECT id, target_level AS targetLevel, recipient_name AS recipientName,
                recipient_organization AS recipientOrganization,
                recipient_email AS recipientEmail, delivery_status AS deliveryStatus,
                region, zone, woreda, academic_year AS academicYear, semester,
                created_at AS createdAt
         FROM supervisor_report_dispatches
         WHERE region = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 100`,
        [supervisor.assignedRegion]
      ),
      pool.execute(
        `SELECT COUNT(DISTINCT student.id) AS totalStudents
         FROM students student
         JOIN users studentAccount ON studentAccount.id = student.user_id
           AND studentAccount.school_id = student.school_id
           AND studentAccount.role = 'Student' AND studentAccount.is_active = TRUE
         JOIN schools school ON school.id = student.school_id
         WHERE school.is_active = TRUE AND LOWER(school.status) = 'active'
           AND school.region = ? AND student.status IN ('Active', 'Unassigned')`,
        [supervisor.assignedRegion]
      ),
    ])
    const periods = periodRows.map(({ academicYear, semester }) => ({ academicYear, semester }))
    let passRate = 0
    const currentPeriod = periods[0]
    if (currentPeriod) {
      const [[outcomes]] = await pool.execute(
        `SELECT COUNT(*) AS gradedStudents,
                COALESCE(SUM(summary.average_100 >= 50), 0) AS passingStudents
         FROM approved_student_term_summaries summary
         JOIN schools school ON school.id = summary.school_id
           AND school.is_active = TRUE AND LOWER(school.status) = 'active'
         JOIN academic_years year ON year.id = summary.academic_year_id
           AND year.school_id = summary.school_id AND year.name = ?
         JOIN academic_terms term ON term.id = summary.term_id
           AND term.school_id = summary.school_id AND term.academic_year_id = year.id
           AND term.name = ?
         WHERE school.region = ?`,
        [currentPeriod.academicYear, currentPeriod.semester, supervisor.assignedRegion]
      )
      const gradedStudents = Number(outcomes?.gradedStudents) || 0
      passRate = gradedStudents
        ? Math.round((Number(outcomes.passingStudents) || 0) / gradedStudents * 1000) / 10
        : 0
    }
    return res.json({
      schools,
      periods,
      supervisor: { name: supervisor.name, signatureUrl: supervisor.signatureUrl },
      scope: { region: supervisor.assignedRegion },
      overview: {
        managedSchools: schools.length,
        totalStudents: Number(studentStats[0]?.totalStudents) || 0,
        overallPassRate: passRate,
      },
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
    const assignmentError = getAssignedRegionError(supervisor)
    if (assignmentError) return res.status(403).json({ message: assignmentError })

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
    if (scope.region !== supervisor.assignedRegion) {
      return res.status(403).json({ message: 'Reports are limited to your assigned region.' })
    }
    if (scope.level === 'School') scope.schoolId = Number(scope.schoolId)

    const [[periodExists]] = await pool.execute(
      `SELECT 1
       FROM schools school
       JOIN academic_years year ON year.school_id = school.id AND year.name = ?
       JOIN academic_terms term ON term.school_id = school.id
         AND term.academic_year_id = year.id AND term.name = ?
       WHERE school.is_active = TRUE AND LOWER(school.status) = 'active'
         AND school.region = ?
       LIMIT 1`,
      [scope.academicYear, scope.semester, supervisor.assignedRegion]
    )
    if (!periodExists) {
      return res.status(400).json({ message: 'Choose an academic period available in your assigned region.' })
    }
    if (scope.level !== 'Regional') {
      const locationConditions = [
        'school.is_active = TRUE',
        "LOWER(school.status) = 'active'",
        'school.region = ?',
        'school.zone = ?',
      ]
      const locationParameters = [supervisor.assignedRegion, scope.zone]
      if (['Woreda', 'School'].includes(scope.level)) {
        locationConditions.push('school.wereda = ?')
        locationParameters.push(scope.woreda)
      }
      if (scope.level === 'School') {
        locationConditions.push('school.id = ?')
        locationParameters.push(scope.schoolId)
      }
      const [[matchingSchool]] = await pool.execute(
        `SELECT 1 FROM schools school WHERE ${locationConditions.join(' AND ')} LIMIT 1`,
        locationParameters
      )
      if (!matchingSchool) {
        return res.status(400).json({ message: 'No active schools match these filters.' })
      }
    }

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
    if (['Zone', 'Woreda', 'School'].includes(scope.level)) {
      conditions.push('school.zone = ?')
      parameters.push(scope.zone)
    }
    if (['Woreda', 'School'].includes(scope.level)) {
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
    const subjectConditions = [
      'school.is_active = TRUE',
      "LOWER(school.status) = 'active'",
      'school.region = ?',
      'archived.academic_year = ?',
      'archived.semester = ?',
    ]
    const subjectParameters = [scope.region, scope.academicYear, scope.semester]
    if (['Zone', 'Woreda', 'School'].includes(scope.level)) {
      subjectConditions.push('school.zone = ?')
      subjectParameters.push(scope.zone)
    }
    if (['Woreda', 'School'].includes(scope.level)) {
      subjectConditions.push('school.wereda = ?')
      subjectParameters.push(scope.woreda)
    }
    if (scope.level === 'School') {
      subjectConditions.push('school.id = ?')
      subjectParameters.push(scope.schoolId)
    }
    const [subjectPerformance] = await pool.execute(
      `SELECT archived.subject,
              COUNT(*) AS gradedStudents,
              COALESCE(SUM(archived.total_100 >= 50), 0) AS passingStudents,
              ROUND(AVG(archived.total_100), 1) AS averageScore
       FROM permanent_academic_records archived
       JOIN schools school ON school.id = archived.school_id
       WHERE ${subjectConditions.join(' AND ')}
       GROUP BY archived.subject
       ORDER BY archived.subject`,
      subjectParameters
    )
    return res.json({
      generatedAt: new Date().toISOString(),
      scope,
      schools,
      totals: summarizeSupervisorSchools(schools),
      subjectPerformance,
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
    const assignmentError = getAssignedRegionError(supervisor)
    if (assignmentError) return res.status(403).json({ message: assignmentError })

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
    if (region !== supervisor.assignedRegion) {
      return res.status(403).json({ message: 'Reports are limited to your assigned region.' })
    }

    const rawReportScope = req.body?.reportScope || {}
    const reportScope = {
      level: cleanText(rawReportScope.level, 20),
      region: cleanText(rawReportScope.region, 100),
      zone: cleanText(rawReportScope.zone, 100),
      woreda: cleanText(rawReportScope.woreda, 100),
      schoolId: rawReportScope.schoolId,
      academicYear: cleanText(rawReportScope.academicYear, 20),
      semester: cleanText(rawReportScope.semester, 40),
    }
    const reportScopeError = validateScope(reportScope)
    if (reportScopeError) return res.status(400).json({ message: reportScopeError })
    if (reportScope.region !== supervisor.assignedRegion) {
      return res.status(403).json({ message: 'Reports are limited to your assigned region.' })
    }
    if (reportScope.academicYear !== academicYear || reportScope.semester !== semester) {
      return res.status(400).json({ message: 'The report snapshot period must match the dispatch period.' })
    }
    const reportSnapshot = req.body?.reportSnapshot
    if (!isValidSnapshot(reportSnapshot, reportScope)) {
      return res.status(400).json({ message: 'Generate a valid report before dispatching it.' })
    }
    if (targetLevel !== 'Regional') {
      const targetConditions = [
        'is_active = TRUE',
        "LOWER(status) = 'active'",
        'region = ?',
        'zone = ?',
      ]
      const targetParameters = [supervisor.assignedRegion, zone]
      if (targetLevel === 'Woreda') {
        targetConditions.push('wereda = ?')
        targetParameters.push(woreda)
      }
      const [[targetExists]] = await pool.execute(
        `SELECT 1 FROM schools WHERE ${targetConditions.join(' AND ')} LIMIT 1`,
        targetParameters
      )
      if (!targetExists) return res.status(400).json({ message: 'Choose a recipient scope in your assigned region.' })
    }

    const recipientZone = targetLevel === 'Regional' ? null : zone
    const recipientWoreda = targetLevel === 'Woreda' ? woreda : null
    const [result] = await pool.execute(
      `INSERT INTO supervisor_report_dispatches
         (sent_by_user_id, sent_by_name, target_level, region, zone, woreda,
          academic_year, semester, recipient_name, recipient_organization,
          recipient_email, delivery_status, report_snapshot)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recorded', ?)`,
      [req.user.id, supervisor.name, targetLevel, region, recipientZone, recipientWoreda,
        academicYear, semester, recipientName, recipientOrganization, recipientEmail || null,
        JSON.stringify(reportSnapshot)]
    )
    const [[dispatch]] = await pool.execute(
      `SELECT id, target_level AS targetLevel, recipient_name AS recipientName,
              recipient_organization AS recipientOrganization,
              recipient_email AS recipientEmail, delivery_status AS deliveryStatus,
              region, zone, woreda, academic_year AS academicYear,
              semester, created_at AS createdAt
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

export async function getSupervisorReportDispatch(req, res, next) {
  try {
    const supervisor = await getActiveSupervisor(req.user.id)
    if (!supervisor) return res.status(403).json({ message: 'An active Supervisor account is required.' })
    const assignmentError = getAssignedRegionError(supervisor)
    if (assignmentError) return res.status(403).json({ message: assignmentError })
    if (!/^\d+$/.test(String(req.params.id)) || Number(req.params.id) < 1) {
      return res.status(400).json({ message: 'Choose a valid dispatched report.' })
    }
    const [[dispatch]] = await pool.execute(
      `SELECT id, target_level AS targetLevel, region, zone, woreda,
              academic_year AS academicYear, semester,
              recipient_name AS recipientName,
              recipient_organization AS recipientOrganization,
              recipient_email AS recipientEmail, delivery_status AS deliveryStatus,
              created_at AS createdAt, report_snapshot AS reportSnapshot
       FROM supervisor_report_dispatches
       WHERE id = ? AND region = ? LIMIT 1`,
      [req.params.id, supervisor.assignedRegion]
    )
    if (!dispatch) return res.status(404).json({ message: 'Dispatched report not found.' })
    if (typeof dispatch.reportSnapshot === 'string') {
      dispatch.reportSnapshot = JSON.parse(dispatch.reportSnapshot)
    }
    if (!dispatch.reportSnapshot || typeof dispatch.reportSnapshot !== 'object') {
      return res.status(409).json({ message: 'This dispatch has no saved report snapshot.' })
    }
    return res.json({ dispatch })
  } catch (error) {
    return next(error)
  }
}
