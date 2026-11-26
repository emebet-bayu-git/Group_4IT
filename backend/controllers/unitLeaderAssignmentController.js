import { pool } from '../config/db.js'
import {
  getActiveAcademicYear,
  getActiveSections,
  getSchoolId,
} from './academicVicePrincipalController.js'

const validId = (value) => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0

async function getVicePrincipalContext(userId) {
  const schoolId = await getSchoolId(userId)
  if (!validId(schoolId)) return null
  const period = await getActiveAcademicYear(pool, schoolId)
  const sections = period
    ? await getActiveSections(pool, schoolId, period.academicYearId, period.termId)
    : []
  return { schoolId, period, sections }
}

async function getEligibleStaff(executor, schoolId) {
  const [staff] = await executor.execute(
    `SELECT id, full_name AS name, role
     FROM users
     WHERE school_id = ? AND is_active = TRUE
       AND (role IN ('Teacher', 'Unit Leader') OR previous_role = 'Teacher'
         OR EXISTS (SELECT 1 FROM user_roles assignedRole
                    WHERE assignedRole.user_id = users.id
                      AND assignedRole.role IN ('Teacher', 'Unit Leader')
                      AND assignedRole.is_active = TRUE))
     ORDER BY full_name, id`,
    [schoolId]
  )
  return staff
}

async function getAssignments(executor, schoolId) {
  const [assignments] = await executor.execute(
    `SELECT assignment.id, assignment.unit_leader_id AS unitLeaderId,
            leader.full_name AS unitLeaderName, leader.role AS unitLeaderRole,
            assignment.section_id AS sectionId, section.grade_level AS gradeLevel,
            section.section_name AS sectionName, section.stream,
            section.is_active AS sectionIsActive,
            section.academic_year_id AS academicYearId,
            section.academic_term_id AS termId
     FROM unit_leader_section_assignments assignment
     JOIN users leader ON leader.id = assignment.unit_leader_id
       AND leader.school_id = assignment.school_id
     JOIN school_sections section ON section.id = assignment.section_id
       AND section.school_id = assignment.school_id
     WHERE assignment.school_id = ?
     ORDER BY section.grade_level, section.section_name, section.stream, leader.full_name`,
    [schoolId]
  )
  return assignments
}

function labelSection(section) {
  const sectionName = /^[a-z]$/i.test(String(section.sectionName).trim())
    ? String(section.sectionName).trim().toUpperCase()
    : section.sectionName
  return {
    ...section,
    sectionName,
    id: Number(section.id),
    gradeLevel: section.gradeLevel,
  }
}

async function validateUnitLeader(executor, unitLeaderId, schoolId) {
  const [[staff]] = await executor.execute(
    `SELECT id, role
     FROM users
     WHERE id = ? AND school_id = ? AND is_active = TRUE
       AND (role IN ('Teacher', 'Unit Leader') OR previous_role = 'Teacher'
         OR EXISTS (SELECT 1 FROM user_roles assignedRole
                    WHERE assignedRole.user_id = users.id
                      AND assignedRole.role IN ('Teacher', 'Unit Leader')
                      AND assignedRole.is_active = TRUE))
     LIMIT 1 FOR UPDATE`,
    [unitLeaderId, schoolId]
  )
  return staff
}

async function validateSection(executor, sectionId, schoolId, allowInactive = false) {
  const [[section]] = await executor.execute(
    `SELECT id, grade_level AS gradeLevel
     FROM school_sections
     WHERE id = ? AND school_id = ? ${allowInactive ? '' : 'AND is_active = TRUE'}
     LIMIT 1`,
    [sectionId, schoolId]
  )
  return section
}

async function promoteToUnitLeader(executor, staff) {
  if (staff.role === 'Unit Leader') return
  const previousRole = ['Teacher', 'Registrar'].includes(staff.role) ? staff.role : 'Teacher'
  await executor.execute(
    `INSERT INTO user_roles (user_id, role, is_active)
     VALUES (?, 'Unit Leader', TRUE)
     ON DUPLICATE KEY UPDATE is_active = TRUE`,
    [staff.id]
  )
  await executor.execute(
    `UPDATE users
     SET role = 'Unit Leader', previous_role = ?, token_version = token_version + 1
     WHERE id = ?`,
    [previousRole, staff.id]
  )
}

async function restoreStaffRoleIfUnassigned(executor, unitLeaderId, schoolId) {
  const [[remaining]] = await executor.execute(
    `SELECT COUNT(*) AS assignmentCount
     FROM unit_leader_section_assignments
     WHERE unit_leader_id = ? AND school_id = ?`,
    [unitLeaderId, schoolId]
  )
  if (Number(remaining.assignmentCount) > 0) return
  await executor.execute(
    `UPDATE user_roles SET is_active = FALSE
     WHERE user_id = ? AND role = 'Unit Leader'`,
    [unitLeaderId]
  )
  await executor.execute(
    `UPDATE users
     SET role = CASE WHEN previous_role IN ('Teacher', 'Registrar') THEN previous_role ELSE 'Teacher' END,
         previous_role = NULL, token_version = token_version + 1
     WHERE id = ? AND school_id = ? AND role = 'Unit Leader'`,
    [unitLeaderId, schoolId]
  )
}

export async function listUnitLeaderAssignments(req, res, next) {
  try {
    const context = await getVicePrincipalContext(req.user.id)
    if (!context) return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })

    const [staff, existingAssignments] = await Promise.all([
      getEligibleStaff(pool, context.schoolId),
      getAssignments(pool, context.schoolId),
    ])
    const activeSectionIds = new Set(context.sections.map((section) => Number(section.id)))
    const assignments = existingAssignments.map((assignment) => ({
      ...assignment,
      sectionIsActive: activeSectionIds.has(Number(assignment.sectionId)),
    }))
    const sectionsById = new Map(
      context.sections.map((section) => [
        Number(section.id),
        labelSection({ ...section, isActive: true }),
      ])
    )
    for (const assignment of assignments) {
      if (!sectionsById.has(Number(assignment.sectionId))) {
        sectionsById.set(Number(assignment.sectionId), labelSection({
          id: assignment.sectionId,
          gradeLevel: assignment.gradeLevel,
          sectionName: assignment.sectionName,
          stream: assignment.stream,
          isActive: false,
        }))
      }
    }

    return res.json({
      staff,
      sections: [...sectionsById.values()].sort((left, right) => (
        left.gradeLevel.localeCompare(right.gradeLevel)
        || left.sectionName.localeCompare(right.sectionName)
        || String(left.stream || '').localeCompare(String(right.stream || ''))
      )),
      assignments,
      period: context.period,
    })
  } catch (error) {
    return next(error)
  }
}

export async function createUnitLeaderAssignment(req, res, next) {
  const unitLeaderId = req.body?.unitLeaderId
  const sectionId = req.body?.sectionId
  const gradeLevel = req.body?.gradeLevel
  if (!validId(unitLeaderId) || !validId(sectionId) || typeof gradeLevel !== 'string') {
    return res.status(400).json({ message: 'Select a staff member, grade level, and section.' })
  }

  let connection
  try {
    const context = await getVicePrincipalContext(req.user.id)
    if (!context) return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    if (!context.period) return res.status(409).json({ message: 'Configure an active academic year and term before assigning Unit Leaders.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await getActiveAcademicYear(connection, context.schoolId)
    if (!period) {
      await connection.rollback()
      return res.status(409).json({ message: 'Configure an active academic year and term before assigning Unit Leaders.' })
    }
    const activeSections = await getActiveSections(
      connection, context.schoolId, period.academicYearId, period.termId
    )
    const activeSectionIds = new Set(activeSections.map((section) => Number(section.id)))
    if (!activeSectionIds.has(Number(sectionId))) {
      await connection.rollback()
      return res.status(400).json({ message: 'Choose a section registered for the active academic period.' })
    }
    const staff = await validateUnitLeader(connection, Number(unitLeaderId), context.schoolId)
    if (!staff) {
      await connection.rollback()
      return res.status(400).json({ message: 'Choose an active teacher or existing Unit Leader from your school.' })
    }
    const section = activeSections.find((item) => Number(item.id) === Number(sectionId))
    if (!section || section.gradeLevel !== gradeLevel) {
      await connection.rollback()
      return res.status(400).json({ message: 'The selected section does not belong to the selected grade.' })
    }
    await promoteToUnitLeader(connection, staff)
    await connection.execute(
      `INSERT INTO unit_leader_section_assignments
        (school_id, unit_leader_id, section_id, assigned_by)
       VALUES (?, ?, ?, ?)`,
      [context.schoolId, staff.id, Number(sectionId), req.user.id]
    )
    await connection.commit()
    return res.status(201).json({ message: 'Unit Leader assigned to the section.' })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'This Unit Leader is already assigned to the selected section.' })
    }
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function updateUnitLeaderAssignment(req, res, next) {
  const { id } = req.params
  const unitLeaderId = req.body?.unitLeaderId
  const sectionId = req.body?.sectionId
  const gradeLevel = req.body?.gradeLevel
  if (!validId(id) || !validId(unitLeaderId) || !validId(sectionId) || typeof gradeLevel !== 'string') {
    return res.status(400).json({ message: 'Select a staff member, grade level, and section.' })
  }

  let connection
  try {
    const context = await getVicePrincipalContext(req.user.id)
    if (!context) return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await getActiveAcademicYear(connection, context.schoolId)
    const activeSections = period
      ? await getActiveSections(connection, context.schoolId, period.academicYearId, period.termId)
      : []
    const [[current]] = await connection.execute(
      `SELECT id, unit_leader_id AS unitLeaderId, section_id AS sectionId
       FROM unit_leader_section_assignments
       WHERE id = ? AND school_id = ? LIMIT 1 FOR UPDATE`,
      [id, context.schoolId]
    )
    if (!current) {
      await connection.rollback()
      return res.status(404).json({ message: 'Unit Leader assignment not found.' })
    }
    const staff = await validateUnitLeader(connection, Number(unitLeaderId), context.schoolId)
    if (!staff) {
      await connection.rollback()
      return res.status(400).json({ message: 'Choose an active teacher or existing Unit Leader from your school.' })
    }
    const sameExistingSection = Number(current.sectionId) === Number(sectionId)
    const section = await validateSection(connection, Number(sectionId), context.schoolId, sameExistingSection)
    const activeSectionIds = new Set(activeSections.map((item) => Number(item.id)))
    if (!section || (!activeSectionIds.has(Number(sectionId)) && !sameExistingSection)
      || section.gradeLevel !== gradeLevel) {
      await connection.rollback()
      return res.status(400).json({ message: 'Choose a section registered for the selected grade and active academic period.' })
    }

    await promoteToUnitLeader(connection, staff)
    await connection.execute(
      `UPDATE unit_leader_section_assignments
       SET unit_leader_id = ?, section_id = ?, assigned_by = ?
       WHERE id = ? AND school_id = ?`,
      [staff.id, Number(sectionId), req.user.id, id, context.schoolId]
    )
    if (Number(current.unitLeaderId) !== Number(staff.id)) {
      await restoreStaffRoleIfUnassigned(connection, Number(current.unitLeaderId), context.schoolId)
    }
    await connection.commit()
    return res.json({ message: 'Unit Leader assignment updated.' })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'This Unit Leader is already assigned to the selected section.' })
    }
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function deleteUnitLeaderAssignment(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid assignment ID.' })
  let connection
  try {
    const context = await getVicePrincipalContext(req.user.id)
    if (!context) return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[assignment]] = await connection.execute(
      `SELECT unit_leader_id AS unitLeaderId
       FROM unit_leader_section_assignments
       WHERE id = ? AND school_id = ? LIMIT 1 FOR UPDATE`,
      [req.params.id, context.schoolId]
    )
    if (!assignment) {
      await connection.rollback()
      return res.status(404).json({ message: 'Unit Leader assignment not found.' })
    }
    await connection.execute(
      `DELETE FROM unit_leader_section_assignments
       WHERE id = ? AND school_id = ?`,
      [req.params.id, context.schoolId]
    )
    await restoreStaffRoleIfUnassigned(connection, Number(assignment.unitLeaderId), context.schoolId)
    await connection.commit()
    return res.json({ message: 'Unit Leader assignment removed. The staff account remains registered.' })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}
