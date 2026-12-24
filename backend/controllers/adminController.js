import bcrypt from 'bcryptjs'
import crypto from 'node:crypto'
import os from 'node:os'
import { pool } from '../config/db.js'
import { DEFAULT_TEMPORARY_PASSWORD } from '../utils/accountDefaults.js'
import { recordActivity } from '../utils/activityLog.js'
import { getAssignedRolesFromRows } from '../utils/effectiveRoles.js'
import { deletePublicUpload, deleteUploadedFile } from '../utils/uploadedFileStorage.js'
import { normalizeRole } from '../../shared/roles.js'
import { getActiveAcademicPeriod } from '../utils/activeAcademicPeriod.js'

const roles = ['Super Admin', 'School Admin', 'Registrar', 'Principal', 'Vice Principal', 'Supervisor', 'Unit Leader', 'Teacher', 'Student']
const singleHolderLeadershipRoles = ['Principal', 'Vice Principal', 'Supervisor']
const schoolStaffRoleSql = "'Teacher', 'Registrar', 'Principal', 'Vice Principal', 'Supervisor', 'Homeroom Teacher', 'Attendance Officer'"
const permissions = ['users', 'setup', 'security', 'health', 'delegations', 'archive']

function dashboardGradeSql(expression) {
  return `REPLACE(REPLACE(UPPER(TRIM(${expression})), 'GRADE', ''), ' ', '')`
}

function dashboardSectionSql(expression) {
  return `REPLACE(REPLACE(UPPER(TRIM(${expression})), 'SECTION', ''), ' ', '')`
}

async function getAssignedClassCount(executor, teacherId, schoolId) {
  const [[row]] = await executor.execute(
    `SELECT (
       SELECT COUNT(DISTINCT section_id)
       FROM teacher_class_assignments
       WHERE teacher_id = ? AND school_id = ?
     ) + (
       SELECT COUNT(*)
       FROM school_sections
       WHERE homeroom_teacher_id = ? AND school_id = ?
         AND id NOT IN (
           SELECT DISTINCT section_id FROM teacher_class_assignments
           WHERE teacher_id = ? AND school_id = ?
         )
     ) AS assignedClassCount`,
    [teacherId, schoolId, teacherId, schoolId, teacherId, schoolId]
  )
  return Number(row?.assignedClassCount || 0)
}

export async function getSystemStatus(_req, res, next) {
  try {
    const [rows] = await pool.execute(
      `SELECT setting_key AS settingKey, setting_value AS settingValue
       FROM school_settings
       WHERE setting_key COLLATE utf8mb4_unicode_ci
         IN ('is_system_active' COLLATE utf8mb4_unicode_ci,
             'closure_message' COLLATE utf8mb4_unicode_ci)`
    )
    const settings = Object.fromEntries(rows.map((row) => [row.settingKey, row.settingValue]))
    res.json({
      isSystemActive: settings.is_system_active !== 'false',
      closureMessage: settings.closure_message || '',
    })
  } catch (error) {
    console.error('Unable to load System Admin status:', { code: error.code, message: error.message })
    return next(error)
  }
}

export async function toggleSystemStatus(req, res, next) {
  const isSystemActive = req.body?.isSystemActive
  const closureMessage = typeof req.body?.closureMessage === 'string'
    ? req.body.closureMessage.trim().slice(0, 500)
    : ''

  if (typeof isSystemActive !== 'boolean') {
    return res.status(400).json({ message: 'Provide a valid system status.' })
  }

  const connection = await pool.getConnection()
  try {
    await connection.beginTransaction()
    await connection.execute(
      `INSERT INTO school_settings (setting_key, setting_value, school_id)
       VALUES ('is_system_active', ?, 1)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [isSystemActive ? 'true' : 'false']
    )
    await connection.execute(
      `INSERT INTO school_settings (setting_key, setting_value, school_id)
       VALUES ('closure_message', ?, 1)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [closureMessage]
    )
    await recordActivity(connection, req, {
      action: 'system.configuration_updated',
      module: 'system',
      details: { isSystemActive },
    })
    await connection.commit()
    res.json({ isSystemActive, closureMessage })
  } catch (error) {
    await connection.rollback()
    next(error)
  } finally {
    connection.release()
  }
}

export async function getSystemAccess(req, res, next) {
  const role = normalizeRole(req.user.role)
  if (role === 'Super Admin') return res.json({ isSuperAdmin: true, role, permissions })
  if (!role) return res.status(403).json({ message: 'A supported workspace role is required.' })
  try {
    const [rows] = await pool.execute(
      `SELECT permissions FROM admin_delegations
       WHERE delegated_user_id = ? AND revoked_at IS NULL
         AND starts_at <= NOW() AND expires_at > NOW()`,
      [req.user.id]
    )
    const granted = new Set()
    for (const row of rows) {
      try {
        const values = typeof row.permissions === 'string' ? JSON.parse(row.permissions) : row.permissions
        if (Array.isArray(values)) values.forEach((value) => { if (permissions.includes(value)) granted.add(value) })
      } catch {
        continue
      }
    }
    return res.json({ isSuperAdmin: false, role, permissions: [...granted] })
  } catch (error) {
    console.error('Unable to load administrative access:', { code: error.code, message: error.message })
    return next(error)
  }
}

async function getAssignedSchoolId(userId) {
  const [[schoolAdmin]] = await pool.execute(
    'SELECT school_id FROM users WHERE id = ? AND role = ? LIMIT 1',
    [userId, 'School Admin']
  )
  if (validId(schoolAdmin?.school_id)) return schoolAdmin.school_id
  const [assignments] = await pool.execute(
    'SELECT school_id FROM school_admin_assignments WHERE user_id = ? ORDER BY assigned_at DESC LIMIT 1',
    [userId]
  )
  return assignments[0]?.school_id
}

async function validateTeacherClassAssignments(executor, schoolId, assignments) {
  if (!Array.isArray(assignments) || assignments.length < 1 || assignments.length > 100) {
    return { error: 'Assign at least one class section to the teacher.' }
  }
  const normalized = assignments.map((item) => ({
    sectionId: Number(item?.sectionId),
    subject: typeof item?.subject === 'string' ? item.subject.trim() : '',
  }))
  if (normalized.some((item) => !validId(item.sectionId) || !item.subject || item.subject.length > 100)
    || new Set(normalized.map((item) => `${item.sectionId}:${item.subject.toLowerCase()}`)).size !== normalized.length) {
    return { error: 'Each assigned class needs a valid section and subject, without duplicates.' }
  }
  const sectionIds = [...new Set(normalized.map((item) => item.sectionId))]
  const [sections] = await executor.execute(
    `SELECT id FROM school_sections
     WHERE school_id = ? AND is_active = TRUE AND id IN (${sectionIds.map(() => '?').join(', ')})`,
    [schoolId, ...sectionIds]
  )
  if (sections.length !== sectionIds.length) return { error: 'Choose active class sections from your assigned school.' }
  return { assignments: normalized }
}

async function replaceTeacherClassAssignments(executor, teacherId, schoolId, assignments) {
  const [existingAssignments] = await executor.execute(
    `SELECT assignment.id, assignment.section_id AS sectionId, assignment.subject
     FROM teacher_class_assignments assignment
     WHERE assignment.teacher_id = ? AND assignment.school_id = ?`,
    [teacherId, schoolId]
  )
  const existingByKey = new Map(existingAssignments.map((assignment) => [
    `${assignment.sectionId}:${assignment.subject.toLowerCase()}`,
    assignment,
  ]))
  const desiredKeys = new Set(assignments.map((assignment) => (
    `${assignment.sectionId}:${assignment.subject.toLowerCase()}`
  )))
  for (const assignment of existingAssignments) {
    const key = `${assignment.sectionId}:${assignment.subject.toLowerCase()}`
    if (!desiredKeys.has(key)) {
      await executor.execute('DELETE FROM teacher_class_assignments WHERE id = ?', [assignment.id])
    } else {
      const desired = assignments.find((item) => `${item.sectionId}:${item.subject.toLowerCase()}` === key)
      if (desired.subject !== assignment.subject) {
        await executor.execute(
          'UPDATE teacher_class_assignments SET subject = ? WHERE id = ?',
          [desired.subject, assignment.id]
        )
      }
    }
  }
  await executor.execute('DELETE FROM teacher_subject_assignments WHERE teacher_id = ? AND school_id = ?', [teacherId, schoolId])
  for (const assignment of assignments) {
    const [[section]] = await executor.execute(
      'SELECT grade_level AS gradeLevel FROM school_sections WHERE id = ? AND school_id = ? LIMIT 1',
      [assignment.sectionId, schoolId]
    )
    const [subjectResult] = await executor.execute(
      `INSERT INTO school_subjects (school_id, name) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
      [schoolId, assignment.subject]
    )
    await executor.execute(
      `INSERT INTO teacher_subject_assignments
         (teacher_id, school_id, subject_id, grade_level, section_id)
       VALUES (?, ?, ?, ?, ?)`,
      [teacherId, schoolId, subjectResult.insertId, section.gradeLevel, assignment.sectionId]
    )
    if (!existingByKey.has(`${assignment.sectionId}:${assignment.subject.toLowerCase()}`)) {
      await executor.execute(
        `INSERT INTO teacher_class_assignments (teacher_id, school_id, section_id, subject)
         VALUES (?, ?, ?, ?)`,
        [teacherId, schoolId, assignment.sectionId, assignment.subject]
      )
    }
  }
}

async function getTeacherClassAssignments(executor, teacherId, schoolId) {
  const [rows] = await executor.execute(
    `SELECT assignment.section_id AS sectionId, section.grade_level AS gradeLevel,
            section.section_name AS sectionName, assignment.subject
     FROM teacher_class_assignments assignment
     JOIN school_sections section ON section.id = assignment.section_id
     WHERE assignment.teacher_id = ? AND assignment.school_id = ?
     ORDER BY section.grade_level, section.section_name, assignment.subject`,
    [teacherId, schoolId]
  )
  return rows
}

async function hasUnarchivedGrades(executor, assignmentIds) {
  if (!assignmentIds.length) return false
  const [rows] = await executor.execute(
    `SELECT grade.assignment_id
     FROM student_grades grade
     LEFT JOIN permanent_academic_records archived
       ON archived.assignment_id = grade.assignment_id
       AND archived.student_id = grade.student_id
       AND archived.academic_year_id = grade.academic_year_id
       AND archived.term_id = grade.term_id
     WHERE grade.assignment_id IN (${assignmentIds.map(() => '?').join(', ')})
       AND archived.id IS NULL
     LIMIT 1`,
    assignmentIds
  )
  return rows.length > 0
}

function validId(value) {
  return /^\d+$/.test(String(value)) && Number(value) > 0 && Number.isSafeInteger(Number(value))
}

async function findOtherActiveLeadershipHolder(executor, schoolId, role, excludedUserId) {
  const [[holder]] = await executor.execute(
    `SELECT DISTINCT staff.id, staff.full_name AS name
     FROM users staff
     LEFT JOIN user_roles assignedRole
       ON assignedRole.user_id = staff.id AND assignedRole.role = ? AND assignedRole.is_active = TRUE
     WHERE staff.school_id = ? AND staff.is_active = TRUE AND staff.id <> ?
       AND (staff.role = ? OR staff.previous_role = ? OR assignedRole.user_id IS NOT NULL)
     LIMIT 1`,
    [role, schoolId, excludedUserId, role, role]
  )
  return holder
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function formatSemesterName(name) {
  if (!name) return null
  const trimmed = String(name).trim()
  const match = trimmed.match(/^(?:term|semester|semister)\s*(.*)$/i)
  return match ? `Semester ${match[1]}`.trim() : trimmed
}

async function getPolicy() {
  const [rows] = await pool.execute('SELECT * FROM system_security_policy WHERE id = 1')
  if (!rows.length) throw new Error('Security policy is missing. Run backend/admin_workspace.sql.')
  return rows[0]
}

function passwordMeetsPolicy(password, policy) {
  return typeof password === 'string'
    && password.length >= policy.min_password_length
    && password.length <= 72
    && (!policy.require_password_mixed_case || (/[a-z]/.test(password) && /[A-Z]/.test(password)))
    && (!policy.require_password_number || /\d/.test(password))
}

function isProtectedDefaultAdminUser(user) {
  const protectedEmail = String(process.env.DEFAULT_ADMIN_EMAIL || 'admin@gmail.com').trim().toLowerCase()
  return Boolean(user?.email) && user.email.toLowerCase() === protectedEmail
}

export async function listUsers(req, res, next) {
  try {
    let rows
    const role = normalizeRole(req.user.role)
    if (!['Super Admin', 'School Admin'].includes(role)) {
      return res.status(403).json({ message: 'This action requires a Super Admin or School Admin role.' })
    }
    if (role === 'School Admin') {
      const schoolId = await getAssignedSchoolId(req.user.id)
      if (!validId(schoolId)) {
        return res.status(403).json({ message: 'Your account is not assigned to a school. Contact a Super Admin.' })
      }
      ;[rows] = await pool.execute(
        `SELECT u.id, u.full_name AS name, u.email, u.role,
                u.previous_role AS previousRole,
                u.grade_level AS gradeLevel,
                u.is_active AS isActive, u.failed_login_attempts AS failedLoginAttempts,
                u.locked_until AS lockedUntil, u.created_at AS createdAt,
                (SELECT COUNT(DISTINCT section_id) FROM teacher_class_assignments
                  WHERE teacher_id = u.id AND school_id = u.school_id)
                + (SELECT COUNT(*) FROM school_sections
                  WHERE homeroom_teacher_id = u.id AND school_id = u.school_id
                    AND id NOT IN (
                      SELECT DISTINCT section_id FROM teacher_class_assignments
                      WHERE teacher_id = u.id AND school_id = u.school_id
                    )) AS assignedClassCount
         FROM users u WHERE u.school_id = ? ORDER BY u.id DESC LIMIT 500`,
        [schoolId]
      )
    } else {
      ;[rows] = await pool.execute(
        `SELECT id, full_name AS name, email, role, grade_level AS gradeLevel,
                is_active AS isActive, failed_login_attempts AS failedLoginAttempts,
                locked_until AS lockedUntil, created_at AS createdAt
         FROM users
         WHERE role COLLATE utf8mb4_unicode_ci = 'School Admin' COLLATE utf8mb4_unicode_ci
         ORDER BY id DESC
         LIMIT 500`
      )
    }
    if (role === 'School Admin' && rows.length) {
      const placeholders = rows.map(() => '?').join(', ')
      const [roleRows] = await pool.execute(
        `SELECT assignedRole.user_id AS userId, assignedRole.role
         FROM user_roles assignedRole
         WHERE assignedRole.is_active = TRUE
           AND assignedRole.user_id IN (${placeholders})`,
        rows.map(({ id }) => id)
      )
      const rolesByUser = new Map()
      for (const row of roleRows) {
        const roles = rolesByUser.get(Number(row.userId)) || []
        roles.push(row.role)
        rolesByUser.set(Number(row.userId), roles)
      }
      return res.json(rows.map((user) => ({
        ...user,
        assignedRoles: getAssignedRolesFromRows(
          user.role,
          user.previousRole,
          rolesByUser.get(Number(user.id)) || []
        ),
      })))
    }
    res.json(rows)
  } catch (error) {
    console.error('Unable to list administrative users:', { code: error.code, message: error.message })
    return next(error)
  }
}

export async function listSchoolAdmins(_req, res, next) {
  try {
    const [rows] = await pool.execute(
      `SELECT id, full_name AS name, email, role, grade_level AS gradeLevel,
              is_active AS isActive, failed_login_attempts AS failedLoginAttempts,
              locked_until AS lockedUntil, created_at AS createdAt
       FROM users
       WHERE role COLLATE utf8mb4_unicode_ci = 'School Admin' COLLATE utf8mb4_unicode_ci
       ORDER BY id DESC
       LIMIT 500`
    )

    if (!rows.length) return res.json([])

    const ids = rows.map((row) => row.id)
    const placeholders = ids.map(() => '?').join(', ')
    const [assignments] = await pool.execute(
      `SELECT u.id AS userId, s.id, s.name, s.code, s.status,
              s.region, s.zone, s.wereda
       FROM users u
       LEFT JOIN school_admin_assignments saa ON saa.user_id = u.id
       LEFT JOIN schools s ON s.id = COALESCE(saa.school_id, u.school_id)
       WHERE u.role COLLATE utf8mb4_unicode_ci = 'School Admin' COLLATE utf8mb4_unicode_ci
         AND u.id IN (${placeholders})
       ORDER BY s.name, s.id`,
      ids
    )

    const schoolsByUser = new Map()
    assignments.forEach((school) => {
      const current = schoolsByUser.get(school.userId) || []
      if (school.id) {
        current.push({
          id: school.id,
          name: school.name,
          code: school.code,
          status: school.status,
          region: school.region || '',
          zone: school.zone || '',
          woreda: school.wereda || '',
        })
      }
      schoolsByUser.set(school.userId, current)
    })

    res.json(rows.map((row) => ({
      ...row,
      assignedSchools: schoolsByUser.get(row.id) || [],
    })))
  } catch (error) {
    console.error('Unable to list School Admin accounts:', { code: error.code, message: error.message })
    return next(error)
  }
}

export async function deleteSchoolAdmin(req, res, next) {
  const id = Number(req.params.id)
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: 'Provide a valid user ID.' })
  }
  if (id === Number(req.user.id)) {
    return res.status(403).json({ message: 'You cannot delete your own account.' })
  }

  let connection
  let transactionStarted = false
  try {
    connection = await pool.getConnection()
    await connection.beginTransaction()
    transactionStarted = true

    const [targets] = await connection.execute(
      'SELECT id, full_name AS name, role, school_id AS schoolId FROM users WHERE id = ? FOR UPDATE',
      [id]
    )
    if (!targets.length) {
      await connection.rollback()
      transactionStarted = false
      return res.status(404).json({ message: 'User not found.' })
    }

    const target = targets[0]
    const targetRole = normalizeRole(target.role)
    if (targetRole === 'Super Admin') {
      await connection.rollback()
      transactionStarted = false
      return res.status(403).json({ message: 'Super Admin accounts cannot be deleted.' })
    }
    if (targetRole !== 'School Admin') {
      await connection.rollback()
      transactionStarted = false
      return res.status(403).json({ message: 'Only School Admin accounts can be deleted here.' })
    }

    const [references] = await connection.execute(
      `SELECT key_column.TABLE_NAME AS tableName, key_column.COLUMN_NAME AS columnName,
              column_info.IS_NULLABLE AS isNullable, constraint_info.DELETE_RULE AS deleteRule
       FROM information_schema.KEY_COLUMN_USAGE key_column
       JOIN information_schema.REFERENTIAL_CONSTRAINTS constraint_info
         ON constraint_info.CONSTRAINT_SCHEMA = key_column.CONSTRAINT_SCHEMA
        AND constraint_info.TABLE_NAME = key_column.TABLE_NAME
        AND constraint_info.CONSTRAINT_NAME = key_column.CONSTRAINT_NAME
       JOIN information_schema.COLUMNS column_info
         ON column_info.TABLE_SCHEMA = key_column.TABLE_SCHEMA
        AND column_info.TABLE_NAME = key_column.TABLE_NAME
        AND column_info.COLUMN_NAME = key_column.COLUMN_NAME
       WHERE key_column.CONSTRAINT_SCHEMA = DATABASE()
         AND key_column.REFERENCED_TABLE_NAME = 'users'
         AND key_column.REFERENCED_COLUMN_NAME = 'id'`
    )

    for (const reference of references) {
      const tableName = `\`${String(reference.tableName).replaceAll('`', '``')}\``
      const columnName = `\`${String(reference.columnName).replaceAll('`', '``')}\``
      if (String(reference.isNullable).toUpperCase() === 'YES') {
        await connection.execute(
          `UPDATE ${tableName} SET ${columnName} = NULL WHERE ${columnName} = ?`,
          [id]
        )
      } else if (String(reference.deleteRule).toUpperCase() !== 'CASCADE') {
        await connection.execute(
          `UPDATE ${tableName} SET ${columnName} = ? WHERE ${columnName} = ?`,
          [req.user.id, id]
        )
      }
    }

    await connection.execute('DELETE FROM school_admin_assignments WHERE user_id = ?', [id])
    await recordActivity(connection, req, {
      action: 'user.deleted',
      module: 'users',
      details: { userId: id, targetName: target.name, targetRole: target.role, schoolId: target.schoolId },
    })
    const [result] = await connection.execute(
      `DELETE FROM users
       WHERE id = ? AND role COLLATE utf8mb4_unicode_ci = 'School Admin' COLLATE utf8mb4_unicode_ci`,
      [id]
    )
    if (!result.affectedRows) {
      await connection.rollback()
      transactionStarted = false
      return res.status(404).json({ message: 'School Admin account not found.' })
    }

    await connection.commit()
    transactionStarted = false
    return res.json({ message: 'School Admin account deleted.' })
  } catch (error) {
    if (transactionStarted) await connection.rollback()
    return next(error)
  } finally {
    if (connection) connection.release()
  }
}

export async function listSchoolStaff(req, res, next) {
  try {
    const schoolId = await getAssignedSchoolId(req.user.id)
    if (!validId(schoolId)) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const [rows] = await pool.execute(
      `SELECT users.id, users.full_name AS name, users.email, users.username, users.role,
              users.department, users.subjects,
              teachers.woreda_employee_id AS woredaEmployeeId,
              teachers.phone_number AS phoneNumber,
              teachers.specialization, teachers.qualification_degree AS qualificationDegree,
              users.is_active AS isActive,
              users.failed_login_attempts AS failedLoginAttempts,
              users.locked_until AS lockedUntil,
              users.created_at AS createdAt
       FROM users
       LEFT JOIN teachers ON teachers.id = users.id AND teachers.school_id = users.school_id
      WHERE users.school_id = ? AND users.role IN (${schoolStaffRoleSql})
       ORDER BY users.role, users.full_name, users.id DESC`,
      [schoolId]
    )
    return res.json(rows)
  } catch (error) { return next(error) }
}

export async function getSchoolStaffMember(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid staff ID.' })
  try {
    const schoolId = await getAssignedSchoolId(req.user.id)
    if (!validId(schoolId)) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const [rows] = await pool.execute(
      `SELECT users.id, users.full_name AS name, users.email, users.username, users.role,
              users.department, users.subjects,
              teachers.woreda_employee_id AS woredaEmployeeId,
              teachers.phone_number AS phoneNumber,
              teachers.specialization, teachers.qualification_degree AS qualificationDegree,
              users.is_active AS isActive, users.created_at AS createdAt
       FROM users
       LEFT JOIN teachers ON teachers.id = users.id AND teachers.school_id = users.school_id
      WHERE users.id = ? AND users.school_id = ?
        AND users.role IN (${schoolStaffRoleSql})
       LIMIT 1`,
      [req.params.id, schoolId]
    )
    if (!rows.length) return res.status(404).json({ message: 'Staff member not found in your school.' })
    return res.json({
      ...rows[0],
      classAssignments: rows[0].role === 'Teacher'
        ? await getTeacherClassAssignments(pool, rows[0].id, schoolId)
        : [],
    })
  } catch (error) { return next(error) }
}

export async function updateSchoolStaffMember(req, res, next) {
  const { id } = req.params
  const body = req.body ?? {}
  if (!validId(id)) return res.status(400).json({ message: 'Provide a valid staff ID.' })
  if (Object.hasOwn(body, 'role') || Object.hasOwn(body, 'classAssignments') || Object.hasOwn(body, 'subjects')) {
    return res.status(403).json({ message: 'Manage staff roles through Role Assign and teacher workloads through the Vice Principal workload module.' })
  }
  const fields = ['name', 'email', 'department', 'isActive']
  if (!fields.some((field) => Object.hasOwn(body, field))) {
    return res.status(400).json({ message: 'Provide at least one staff field to update.' })
  }
  if (Object.hasOwn(body, 'name') && (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 100)) {
    return res.status(400).json({ message: 'Staff name is required and must be at most 100 characters.' })
  }
  if (Object.hasOwn(body, 'email') && (typeof body.email !== 'string'
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()) || body.email.trim().length > 100)) {
    return res.status(400).json({ message: 'Provide a valid email address of at most 100 characters.' })
  }
  if (Object.hasOwn(body, 'department') && (typeof body.department !== 'string' || body.department.trim().length > 100)) {
    return res.status(400).json({ message: 'Department must be at most 100 characters.' })
  }
  if (Object.hasOwn(body, 'isActive') && typeof body.isActive !== 'boolean') {
    return res.status(400).json({ message: 'Account status must be active or inactive.' })
  }

  let connection
  try {
    const schoolId = await getAssignedSchoolId(req.user.id)
    if (!validId(schoolId)) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const [targets] = await pool.execute(
      `SELECT id, full_name AS name, role, department, subjects FROM users
        WHERE id = ? AND school_id = ? AND role IN (${schoolStaffRoleSql}) LIMIT 1`,
      [id, schoolId]
    )
    if (!targets.length) return res.status(404).json({ message: 'Staff member not found in your school.' })
    const updatedRole = targets[0].role
    const updatedDepartment = body.department ?? targets[0].department
    const changingTeacherProfile = Object.hasOwn(body, 'department')
    if (updatedRole === 'Teacher' && changingTeacherProfile && !String(updatedDepartment || '').trim()) {
      return res.status(400).json({ message: 'Teacher specialization is required.' })
    }
    const assignments = []
    const values = []
    if (Object.hasOwn(body, 'name')) { assignments.push('full_name = ?'); values.push(body.name.trim()) }
    if (Object.hasOwn(body, 'email')) { assignments.push('email = ?'); values.push(body.email.trim().toLowerCase()) }
    if (Object.hasOwn(body, 'department')) { assignments.push('department = ?'); values.push(body.department.trim() || null) }
    if (Object.hasOwn(body, 'isActive')) {
      assignments.push('is_active = ?', 'token_version = token_version + 1')
      values.push(body.isActive)
      if (body.isActive) assignments.push('failed_login_attempts = 0, locked_until = NULL')
    }
    values.push(id, schoolId)
    connection = await pool.getConnection()
    await connection.beginTransaction()
    await connection.execute(`UPDATE users SET ${assignments.join(', ')} WHERE id = ? AND school_id = ?`, values)
    await connection.execute(
      `INSERT INTO activity_logs (actor_id, actor_role, ip_address, action, module, details)
       VALUES (?, ?, ?, 'staff.updated', 'users', ?)`,
      [req.user.id, req.user.role, req.ip, JSON.stringify({
        userId: Number(id), targetName: body.name?.trim() || targets[0].name, targetRole: updatedRole,
        schoolId, changes: Object.keys(body),
      })]
    )
    await connection.commit()
    return res.json({ message: 'Staff member updated.' })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'A user with this email address already exists.' })
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function deleteSchoolStaffMember(req, res, next) {
  const { id } = req.params
  if (!validId(id)) return res.status(400).json({ message: 'Provide a valid staff ID.' })
  try {
    const schoolId = await getAssignedSchoolId(req.user.id)
    if (!validId(schoolId)) return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    const connection = await pool.getConnection()
    try {
      await connection.beginTransaction()
      const [targets] = await connection.execute(
        `SELECT id, full_name AS name, role FROM users
         WHERE id = ? AND school_id = ?
           AND role IN (${schoolStaffRoleSql})
         LIMIT 1`,
        [id, schoolId]
      )
      if (!targets.length) {
        await connection.rollback()
        return res.status(404).json({ message: 'Staff member not found in your school.' })
      }

      const knownRelatedTables = ['teacher_workloads', 'section_advisors', 'user_school_assignments']
      const candidateColumns = ['user_id', 'staff_id', 'member_id', 'teacher_id', 'advisor_id']
      for (const tableName of knownRelatedTables) {
        const [tableRows] = await connection.execute(
          `SELECT column_name, is_nullable
           FROM information_schema.columns
           WHERE table_schema = DATABASE() AND table_name = ?
           AND column_name IN ('user_id', 'staff_id', 'member_id', 'teacher_id', 'advisor_id')`,
          [tableName]
        )
        for (const column of tableRows) {
          const columnName = String(column.column_name).replace(/[^a-zA-Z0-9_]/g, '')
          if (!candidateColumns.includes(columnName)) continue
          if (column.is_nullable === 'YES') {
            await connection.execute(`UPDATE \`${tableName}\` SET \`${columnName}\` = NULL WHERE \`${columnName}\` = ?`, [id])
          } else {
            await connection.execute(`DELETE FROM \`${tableName}\` WHERE \`${columnName}\` = ?`, [id])
          }
        }
      }

      const [foreignKeys] = await connection.execute(
        `SELECT kcu.table_name, kcu.column_name, c.is_nullable
         FROM information_schema.key_column_usage kcu
         JOIN information_schema.columns c
           ON c.table_schema = kcu.table_schema
          AND c.table_name = kcu.table_name
          AND c.column_name = kcu.column_name
         WHERE kcu.referenced_table_schema = DATABASE()
           AND kcu.referenced_table_name = 'users'
           AND kcu.referenced_column_name = 'id'
           AND kcu.table_schema = DATABASE()`
      )
      for (const foreignKey of foreignKeys) {
        const tableName = String(foreignKey.table_name).replace(/[^a-zA-Z0-9_]/g, '')
        const columnName = String(foreignKey.column_name).replace(/[^a-zA-Z0-9_]/g, '')
        if (!tableName || !columnName) continue
        if (foreignKey.is_nullable === 'YES') {
          await connection.execute(`UPDATE \`${tableName}\` SET \`${columnName}\` = NULL WHERE \`${columnName}\` = ?`, [id])
        } else {
          await connection.execute(`DELETE FROM \`${tableName}\` WHERE \`${columnName}\` = ?`, [id])
        }
      }

      const [result] = await connection.execute(
        `DELETE FROM users
         WHERE id = ? AND school_id = ?
           AND role IN (${schoolStaffRoleSql})`,
        [id, schoolId]
      )
      if (!result.affectedRows) {
        await connection.rollback()
        return res.status(404).json({ message: 'Staff member not found in your school.' })
      }
      await connection.execute(
        `INSERT INTO activity_logs (actor_id, actor_role, ip_address, action, module, details)
         VALUES (?, ?, ?, 'staff.deleted', 'users', ?)`,
        [req.user.id, req.user.role, req.ip, JSON.stringify({
          userId: Number(id), targetName: targets[0].name, targetRole: targets[0].role, schoolId,
        })]
      )
      await connection.commit()
      return res.json({ message: 'Staff member permanently deleted.' })
    } catch (error) {
      await connection.rollback()
      throw error
    } finally {
      connection.release()
    }
  } catch (error) { return next(error) }
}

export async function createWoredaTeacher(req, res, next) {
  const body = req.body ?? {}
  const employeeId = typeof body.woredaEmployeeId === 'string' ? body.woredaEmployeeId.trim() : ''
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const phone = typeof body.phoneNumber === 'string' ? body.phoneNumber.trim() : ''
  const gender = body.gender
  const specialization = typeof body.specialization === 'string' ? body.specialization.trim() : ''
  const qualification = typeof body.qualificationDegree === 'string' ? body.qualificationDegree.trim() : ''
  const credential = typeof body.usernameOrEmail === 'string' ? body.usernameOrEmail.trim() : ''
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(credential)
  const isUsername = /^[a-zA-Z0-9._-]{3,60}$/.test(credential)
  if (!employeeId || employeeId.length > 50 || !name || name.length > 100
    || phone.length < 5 || phone.length > 40 || !['Male', 'Female'].includes(gender)
    || !specialization || specialization.length > 100
    || !qualification || qualification.length > 100 || (!isEmail && !isUsername)) {
    return res.status(400).json({
      message: 'Enter the Woreda employee ID, full name, valid phone number, gender, specialization, qualification, and a valid email address or username.',
    })
  }
  try {
    const schoolId = await getAssignedSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your School Admin account is not assigned to a school.' })
    }
    const [[school]] = await pool.execute(
      "SELECT id FROM schools WHERE id = ? AND status = 'active' LIMIT 1",
      [schoolId]
    )
    if (!school) return res.status(403).json({ message: 'Your assigned school is not active.' })
    const passwordHash = await bcrypt.hash(DEFAULT_TEMPORARY_PASSWORD, 10)
    const email = isEmail ? credential.toLowerCase() : `teacher-${crypto.randomUUID()}@accounts.school.local`
    const username = isEmail ? null : credential.toLowerCase()
    const connection = await pool.getConnection()
    try {
      await connection.beginTransaction()
      const [userResult] = await connection.execute(
        `INSERT INTO users
           (full_name, email, username, phone, gender, password, role, grade_level, is_active,
            registration_source, registered_by, school_id, department, subjects, must_change_password)
         VALUES (?, ?, ?, ?, ?, ?, 'Teacher', 'N/A', TRUE, 'admin', ?, ?, ?, ?, TRUE)`,
        [name, email, username, phone, gender, passwordHash, req.user.id, schoolId, specialization, specialization]
      )
      await connection.execute(
        `INSERT INTO teachers
           (id, school_id, woreda_employee_id, phone_number, specialization, qualification_degree)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [userResult.insertId, schoolId, employeeId, phone, specialization, qualification]
      )
      await connection.execute(
        `INSERT INTO activity_logs (actor_id, actor_role, ip_address, action, module, details)
         VALUES (?, ?, ?, 'teacher.woreda_onboarded', 'teachers', ?)`,
        [req.user.id, req.user.role, req.ip, JSON.stringify({
          teacherId: userResult.insertId, targetName: name, targetRole: 'Teacher',
          schoolId, woredaEmployeeId: employeeId,
        })]
      )
      await connection.commit()
      return res.status(201).json({
        id: Number(userResult.insertId),
        name,
        woredaEmployeeId: employeeId,
        gender,
        usernameOrEmail: isEmail ? email : username,
        mustChangePassword: true,
        message: 'Teacher onboarded. The temporary password must be changed on first sign-in.',
      })
    } catch (error) {
      await connection.rollback()
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ message: 'The Woreda employee ID or system credential is already in use.' })
      }
      throw error
    } finally {
      connection.release()
    }
  } catch (error) {
    return next(error)
  }
}

export async function createUser(req, res, next) {
  const { name, email, role } = req.body ?? {}
  const isRegistrar = role === 'Registrar'
  const employeeId = typeof req.body?.employeeId === 'string' ? req.body.employeeId.trim() : ''
  const phoneNumber = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber.trim() : ''
  const gender = req.body?.gender
  const usernameOrEmail = typeof req.body?.usernameOrEmail === 'string'
    ? req.body.usernameOrEmail.trim()
    : ''
  let schoolId = req.body?.schoolId ?? req.body?.school_id
  if (schoolId === '') schoolId = undefined
  const submittedName = isRegistrar ? req.body?.fullName ?? name : name
  const cleanName = typeof submittedName === 'string' ? submittedName.trim() : ''
  const credential = isRegistrar ? usernameOrEmail : typeof email === 'string' ? email.trim() : ''
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(credential)
  const isUsername = /^[a-zA-Z0-9._-]{3,60}$/.test(credential)
  const cleanEmail = isRegistrar
    ? isEmail ? credential.toLowerCase() : ''
    : typeof email === 'string' ? email.trim().toLowerCase() : ''
  const cleanUsername = isRegistrar && isUsername && !isEmail ? credential.toLowerCase() : null
  if (role === 'Student') {
    return res.status(403).json({ message: 'Student accounts must be created through the Registrar student registration workflow.' })
  }
  if (['Teacher', 'Registrar', 'Vice Principal'].includes(role) && req.user.role !== 'School Admin') {
    return res.status(403).json({ message: 'Only a School Admin can create staff accounts for an assigned school.' })
  }
  if (role === 'Teacher') {
    return res.status(400).json({ message: 'Use Woreda-Deployed Teacher Registration to create teacher accounts.' })
  }
  if (role === 'Vice Principal') {
    return res.status(400).json({ message: 'Assign the Vice Principal role to an existing staff account through Role Assign.' })
  }
  const allowedRoles = req.user.role === 'Super Admin'
    ? ['School Admin']
    : ['Registrar']
  if (!cleanName || cleanName.length > 100) {
    return res.status(400).json({ message: 'A name is required and must be at most 100 characters.' })
  }
  if (isRegistrar) {
    if (!employeeId || employeeId.length > 50
      || phoneNumber.length > 40 || phoneNumber.replace(/\D/g, '').length < 7
      || !['Male', 'Female'].includes(gender)
      || (!isEmail && !isUsername)
      || (isEmail && credential.length > 100)) {
      return res.status(400).json({
        message: 'Enter a valid full name, employee ID, phone number, gender, and email address or username.',
      })
    }
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 100) {
    return res.status(400).json({ message: 'Provide a valid email address of at most 100 characters.' })
  }
  if (!allowedRoles.includes(role)) {
    return res.status(400).json({ message: 'Select a role you are permitted to register.' })
  }
  if (Array.isArray(req.body?.classAssignments) && req.body.classAssignments.length > 0) {
    return res.status(403).json({ message: 'Teacher workloads can only be managed through the Vice Principal workload module.' })
  }
  try {
    if (req.user.role === 'School Admin') {
      const assignedSchoolId = await getAssignedSchoolId(req.user.id)
      if (!validId(assignedSchoolId)) {
        return res.status(403).json({ message: 'Your account is not assigned to a school. Contact a Super Admin.' })
      }
      if (schoolId !== undefined && String(schoolId) !== String(assignedSchoolId)) {
        return res.status(403).json({ message: 'You can only register users for your assigned school.' })
      }
      schoolId = assignedSchoolId
    }
    if (!validId(schoolId)) {
      return res.status(400).json({ message: 'An assigned school ID is required.' })
    }
    const [schools] = await pool.execute(
      "SELECT id FROM schools WHERE id = ? AND status = 'active' LIMIT 1",
      [schoolId]
    )
    if (!schools.length) return res.status(400).json({ message: 'Select an active school.' })
    if (isRegistrar) {
      const [existingEmployee] = await pool.execute(
        "SELECT id FROM users WHERE school_id = ? AND employee_id = ? AND role = 'Registrar' LIMIT 1",
        [schoolId, employeeId]
      )
      if (existingEmployee.length) {
        return res.status(409).json({ message: 'An account with that employee ID already exists at this school.' })
      }
    }
    const connection = await pool.getConnection()
    try {
      await connection.beginTransaction()
      const passwordHash = await bcrypt.hash(DEFAULT_TEMPORARY_PASSWORD, 10)
      const accountEmail = cleanEmail || `registrar-${crypto.randomUUID()}@accounts.school.local`
      const [result] = await connection.execute(
        `INSERT INTO users
          (full_name, email, username, phone, employee_id, gender, password, role, grade_level,
           is_active, registration_source, registered_by, school_id, section, department, subjects,
           student_number, must_change_password)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, 'admin', ?, ?, ?, ?, ?, ?, TRUE)`,
        [
          cleanName,
          accountEmail,
          cleanUsername,
          isRegistrar ? phoneNumber : null,
          isRegistrar ? employeeId : null,
          isRegistrar ? gender : null,
          passwordHash,
          role,
          'N/A',
          req.user.id,
          schoolId,
          null,
          null,
          null,
          null,
        ]
      )
      if (role === 'School Admin') {
        await connection.execute(
          'INSERT INTO school_admin_assignments (school_id, user_id, assigned_by) VALUES (?, ?, ?)',
          [schoolId, result.insertId, req.user.id]
        )
      }
      await connection.execute(
        `INSERT INTO activity_logs (actor_id, actor_role, ip_address, action, module, details)
         VALUES (?, ?, ?, 'user.registered', 'users', ?)`,
        [req.user.id, req.user.role, req.ip, JSON.stringify({
          userId: result.insertId, targetName: cleanName, targetRole: role, role, schoolId,
        })]
      )
      await connection.commit()
      return res.status(201).json({
        id: result.insertId,
        name: cleanName,
        email: cleanEmail || null,
        username: cleanUsername,
        employeeId: isRegistrar ? employeeId : null,
        phoneNumber: isRegistrar ? phoneNumber : null,
        gender: isRegistrar ? gender : null,
        role,
        schoolId: Number(schoolId),
        gradeLevel: 'N/A',
        section: null,
        department: null,
        subjects: null,
        classAssignments: [],
        studentNumber: null,
        isActive: true,
      })
    } catch (error) {
      await connection.rollback()
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ message: 'That email, username, or employee ID is already registered.' })
      }
      throw error
    } finally {
      connection.release()
    }
  } catch (error) {
    return next(error)
  }
}

export async function updateUser(req, res, next) {
  const id = req.params.id
  const { role, isActive } = req.body ?? {}
  if (!validId(id) || (role !== undefined && !roles.includes(role))
    || (isActive !== undefined && typeof isActive !== 'boolean')
    || (role === undefined && isActive === undefined)) {
    return res.status(400).json({ message: 'Provide a valid role and/or account status.' })
  }
  if (Number(id) === req.user.id && (role !== undefined || isActive === false)) {
    return res.status(400).json({ message: 'You cannot change your own role or disable your own account.' })
  }
  try {
    const [targets] = await pool.execute('SELECT id, full_name AS name, role, previous_role AS previousRole, email, school_id AS schoolId FROM users WHERE id = ? LIMIT 1', [id])
    if (!targets.length) return res.status(404).json({ message: 'User not found.' })
    if (isProtectedDefaultAdminUser(targets[0])) {
      return res.status(403).json({ message: 'The default Super Admin account is protected and cannot be modified.' })
    }
    if (req.user.role === 'Super Admin' && role !== undefined) {
      return res.status(403).json({ message: 'Super Admins may create School Admin accounts; staff roles must be assigned through School Admin workflows.' })
    }
    let assignedSchoolId = null
    if (req.user.role === 'School Admin') {
      if (role === undefined || isActive !== undefined
        || !['Principal', 'Vice Principal', 'Supervisor', 'Registrar'].includes(role)
        || !['Teacher', 'Registrar'].includes(targets[0].role)) {
        return res.status(403).json({ message: 'School Admins may assign leadership roles only to teachers and registrars.' })
      }
      assignedSchoolId = await getAssignedSchoolId(req.user.id)
      if (!validId(assignedSchoolId) || Number(targets[0].schoolId) !== Number(assignedSchoolId)) {
        return res.status(403).json({ message: 'You can only manage staff assigned to your school.' })
      }
    }
    if (req.user.role !== 'Super Admin' && (targets[0].role === 'Super Admin' || role === 'Super Admin')) {
      return res.status(403).json({ message: 'Delegated administrators cannot change Super Admin accounts or roles.' })
    }
    if (targets[0].role === 'Super Admin' && (role !== undefined || isActive === false)) {
      const [admins] = await pool.execute(
        `SELECT COUNT(*) AS total FROM users WHERE role = 'Super Admin' AND is_active = TRUE`
      )
      if (Number(admins[0].total) <= 1) {
        return res.status(409).json({ message: 'The last active Super Admin cannot be changed or disabled.' })
      }
    }
    const assignments = []
    const values = []
    const additiveSchoolRole = req.user.role === 'School Admin' && role !== undefined
    if (role !== undefined && !additiveSchoolRole) { assignments.push('role = ?'); values.push(role) }
    if (isActive !== undefined) {
      assignments.push('is_active = ?')
      assignments.push('token_version = token_version + 1')
      values.push(isActive)
      if (isActive) assignments.push('failed_login_attempts = 0, locked_until = NULL')
    }
    values.push(id)
    const connection = await pool.getConnection()
    try {
      await connection.beginTransaction()
      const schoolIdForRoleChecks = assignedSchoolId || targets[0].schoolId
      const rolesToCheck = new Set(
        additiveSchoolRole && singleHolderLeadershipRoles.includes(role) ? [role] : []
      )
      if (isActive === true && validId(schoolIdForRoleChecks)) {
        const [targetRoleRows] = await connection.execute(
          'SELECT role FROM user_roles WHERE user_id = ? AND is_active = TRUE',
          [id]
        )
        for (const assignedRole of [targets[0].role, targets[0].previousRole, ...targetRoleRows.map(({ role: assignedRole }) => assignedRole)]) {
          if (singleHolderLeadershipRoles.includes(assignedRole)) rolesToCheck.add(assignedRole)
        }
      }
      if (rolesToCheck.size && validId(schoolIdForRoleChecks)) {
        await connection.execute('SELECT id FROM schools WHERE id = ? FOR UPDATE', [schoolIdForRoleChecks])
        for (const roleToCheck of rolesToCheck) {
          const holder = await findOtherActiveLeadershipHolder(connection, schoolIdForRoleChecks, roleToCheck, Number(id))
          if (holder) {
            await connection.rollback()
            return res.status(409).json({
              message: 'This role is already assigned',
              code: 'ROLE_ALREADY_ASSIGNED',
              assignedTo: { id: holder.id, name: holder.name },
            })
          }
        }
      }
      if (assignments.length) {
        await connection.execute(`UPDATE users SET ${assignments.join(', ')} WHERE id = ?`, values)
      }
      if (additiveSchoolRole) {
        await connection.execute(
          `INSERT INTO user_roles (user_id, role, is_active, assigned_by)
           VALUES (?, ?, TRUE, ?)
           ON DUPLICATE KEY UPDATE is_active = TRUE, assigned_by = VALUES(assigned_by), assigned_at = CURRENT_TIMESTAMP`,
          [id, role, req.user.id]
        )
        await connection.execute(
          `INSERT INTO user_roles (user_id, role, is_active, assigned_by)
           VALUES (?, ?, TRUE, ?)
           ON DUPLICATE KEY UPDATE is_active = TRUE`,
          [id, targets[0].role, req.user.id]
        )
        await connection.execute(
          'UPDATE users SET updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [id]
        )
      }
      if (role !== undefined) {
        await connection.execute(
          `INSERT INTO activity_logs (actor_id, actor_role, ip_address, action, module, details)
           VALUES (?, ?, ?, 'user.role_updated', 'users', ?)`,
          [req.user.id, req.user.role, req.ip, JSON.stringify({
            userId: Number(id), targetName: targets[0].name, targetRole: role,
            previousRole: targets[0].role, role,
          })]
        )
      }
      await connection.commit()
    } catch (error) {
      await connection.rollback()
      throw error
    } finally {
      connection.release()
    }
    return res.json({ message: 'User account updated.' })
  } catch (error) { next(error) }
}

export async function assignStaffLeadershipRole(req, res, next) {
  const { id } = req.params
  const requestedRole = req.body?.role
  const role = requestedRole === 'Headmaster' ? 'Principal' : requestedRole
  const reassign = req.body?.reassign
  const leadershipRoles = ['Principal', 'Vice Principal', 'Supervisor', 'Registrar']
  const removableRole = 'Teacher'
  const assignableRoles = [...leadershipRoles, removableRole]
  const eligibleStaffRoles = ['Teacher', 'Registrar', ...leadershipRoles]
  if (!validId(id) || !assignableRoles.includes(role === 'Headmaster' ? 'Principal' : role)
    || (reassign !== undefined && typeof reassign !== 'boolean')) {
    return res.status(400).json({ message: 'Select a valid leadership role and staff member.' })
  }

  try {
    const schoolId = await getAssignedSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your account is not assigned to a school. Contact a Super Admin.' })
    }

    const [targets] = await pool.execute(
      'SELECT id, full_name AS name, role, previous_role AS previousRole, email, school_id AS schoolId, is_active AS isActive FROM users WHERE id = ? LIMIT 1',
      [id]
    )
    if (!targets.length) return res.status(404).json({ message: 'Staff member not found.' })
    const target = targets[0]
    const [existingRoles] = await pool.execute(
      'SELECT role FROM user_roles WHERE user_id = ? AND is_active = TRUE',
      [id]
    )
    const targetRoles = new Set([target.role, ...existingRoles.map(({ role }) => role)].filter(Boolean))
    if (isProtectedDefaultAdminUser(target) || !target.isActive || Number(target.schoolId) !== Number(schoolId)
      || ![...targetRoles].some((assignedRole) => eligibleStaffRoles.includes(assignedRole) || assignedRole === 'Headmaster')) {
      return res.status(403).json({ message: 'You can only assign leadership roles to staff in your own school.' })
    }

    const connection = await pool.getConnection()
    let reassignedFrom = null
    try {
      await connection.beginTransaction()
      if (leadershipRoles.includes(role)) {
        if (singleHolderLeadershipRoles.includes(role)) {
          await connection.execute('SELECT id FROM schools WHERE id = ? FOR UPDATE', [schoolId])
          const holder = await findOtherActiveLeadershipHolder(connection, schoolId, role, Number(id))
          if (holder && reassign !== true) {
            await connection.rollback()
            return res.status(409).json({
              message: 'This role is already assigned',
              code: 'ROLE_ALREADY_ASSIGNED',
              assignedTo: { id: holder.id, name: holder.name },
            })
          }
          if (holder) {
            const [[previousHolder]] = await connection.execute(
              'SELECT role, previous_role AS previousRole FROM users WHERE id = ? AND is_active = TRUE FOR UPDATE',
              [holder.id]
            )
            if (previousHolder?.role === role) {
              const restoredRole = ['Teacher', 'Registrar'].includes(previousHolder.previousRole)
                ? previousHolder.previousRole
                : 'Teacher'
              await connection.execute(
                `UPDATE users SET role = ?, previous_role = NULL,
                 token_version = token_version + 1 WHERE id = ?`,
                [restoredRole, holder.id]
              )
            } else {
              await connection.execute(
                'UPDATE users SET token_version = token_version + 1 WHERE id = ?',
                [holder.id]
              )
            }
            await connection.execute(
              `UPDATE user_roles SET is_active = FALSE, assigned_by = ?
               WHERE user_id = ? AND role = ?`,
              [req.user.id, holder.id, role]
            )
            await connection.execute(
              `INSERT INTO activity_logs (actor_id, actor_role, ip_address, action, module, details)
               VALUES (?, ?, ?, 'user.role_reassigned', 'users', ?)`,
              [req.user.id, req.user.role, req.ip, JSON.stringify({
                role,
                fromUserId: Number(holder.id),
                fromName: holder.name,
                toUserId: Number(id),
                toName: target.name,
              })]
            )
            reassignedFrom = { id: Number(holder.id), name: holder.name }
          }
        }
        await connection.execute(
          `INSERT INTO user_roles (user_id, role, is_active, assigned_by)
           VALUES (?, ?, TRUE, ?)
           ON DUPLICATE KEY UPDATE is_active = TRUE, assigned_by = VALUES(assigned_by), assigned_at = CURRENT_TIMESTAMP`,
          [id, role, req.user.id]
        )
        await connection.execute(
          `INSERT INTO user_roles (user_id, role, is_active, assigned_by)
           VALUES (?, ?, TRUE, ?)
           ON DUPLICATE KEY UPDATE is_active = TRUE`,
          [id, target.role, req.user.id]
        )
      } else {
        await connection.execute(
          `UPDATE user_roles SET is_active = FALSE, assigned_by = ?
           WHERE user_id = ? AND role IN ('Principal', 'Vice Principal', 'Supervisor', 'Registrar')`,
          [req.user.id, id]
        )
        await connection.execute(
          `UPDATE users SET role = 'Teacher', previous_role = NULL,
           token_version = token_version + 1 WHERE id = ?`,
          [id]
        )
        await connection.execute(
          `INSERT INTO user_roles (user_id, role, is_active, assigned_by)
           VALUES (?, 'Teacher', TRUE, ?)
           ON DUPLICATE KEY UPDATE is_active = TRUE`,
          [id, req.user.id]
        )
      }
      await connection.execute(
        'UPDATE users SET updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [id]
      )
      await connection.execute(
        `INSERT INTO activity_logs (actor_id, actor_role, ip_address, action, module, details)
         VALUES (?, ?, ?, 'user.role_updated', 'users', ?)`,
        [req.user.id, req.user.role, req.ip, JSON.stringify({
          userId: Number(id), targetName: target.name, targetRole: role,
          previousRole: target.role, role,
        })]
      )
      await connection.commit()
    } catch (error) {
      await connection.rollback()
      throw error
    } finally {
      connection.release()
    }

    const resultingRole = leadershipRoles.includes(role) ? role : 'Teacher'
    return res.json({
      message: leadershipRoles.includes(role) ? 'Leadership role assigned successfully.' : 'Leadership role removed successfully.',
      userId: Number(id),
      role: resultingRole,
      ...(reassignedFrom ? { reassignedFrom } : {}),
    })
  } catch (error) {
    return next(error)
  }
}

export async function resetUserPassword(req, res, next) {
  const id = req.params.id
  const password = req.body?.password
  if (!validId(id)) return res.status(400).json({ message: 'Invalid user ID.' })
  try {
    const [target] = await pool.execute('SELECT role, email FROM users WHERE id = ? LIMIT 1', [id])
    if (!target.length) return res.status(404).json({ message: 'User not found.' })
    if (isProtectedDefaultAdminUser(target[0])) {
      return res.status(403).json({ message: 'The default Super Admin account password is protected.' })
    }
    if (req.user.role !== 'Super Admin' && target[0].role === 'Super Admin') {
      return res.status(403).json({ message: 'Delegated administrators cannot reset Super Admin passwords.' })
    }
    const policy = await getPolicy()
    if (!passwordMeetsPolicy(password, policy)) {
      return res.status(400).json({ message: `Password must be at least ${policy.min_password_length} characters and meet the configured security policy.` })
    }
    const hash = await bcrypt.hash(password, 10)
    const [result] = await pool.execute(
      'UPDATE users SET password = ?, must_change_password = TRUE, password_changed_at = NOW(), failed_login_attempts = 0, locked_until = NULL, token_version = token_version + 1 WHERE id = ?',
      [hash, id]
    )
    if (!result.affectedRows) return res.status(404).json({ message: 'User not found.' })
    res.json({ message: 'Password reset. The user must change it at next sign-in.' })
  } catch (error) { next(error) }
}

export async function resetSchoolAdminUserPassword(req, res, next) {
  const id = req.params.id
  if (req.user.role !== 'School Admin') {
    return res.status(403).json({ message: 'School administrator access required.' })
  }
  if (!validId(id)) return res.status(400).json({ message: 'Invalid user ID.' })

  let connection
  let transactionStarted = false
  try {
    const schoolId = await getAssignedSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your School Admin account is not assigned to a school.' })
    }

    connection = await pool.getConnection()
    await connection.beginTransaction()
    transactionStarted = true
    const [targets] = await connection.execute(
      'SELECT full_name AS name, role, email FROM users WHERE id = ? AND school_id = ? LIMIT 1 FOR UPDATE',
      [id, schoolId]
    )
    if (!targets.length) {
      await connection.rollback()
      transactionStarted = false
      return res.status(404).json({ message: 'User not found in your assigned school.' })
    }
    if (targets[0].role === 'Super Admin' || isProtectedDefaultAdminUser(targets[0])) {
      await connection.rollback()
      transactionStarted = false
      return res.status(403).json({ message: 'Super Admin accounts cannot be reset by a School Admin.' })
    }

    const [policies] = await connection.execute('SELECT * FROM system_security_policy WHERE id = 1')
    if (!policies.length) throw new Error('Security policy is missing. Run backend/admin_workspace.sql.')
    const password = req.body?.password
    if (!passwordMeetsPolicy(password, policies[0])) {
      await connection.rollback()
      transactionStarted = false
      return res.status(400).json({ message: `Password must be at least ${policies[0].min_password_length} characters and meet the configured security policy.` })
    }

    const hash = await bcrypt.hash(password, 10)
    const [result] = await connection.execute(
      `UPDATE users
       SET password = ?, must_change_password = TRUE, password_changed_at = NOW(),
           failed_login_attempts = 0, locked_until = NULL, token_version = token_version + 1
       WHERE id = ? AND school_id = ? AND role <> 'Super Admin'`,
      [hash, id, schoolId]
    )
    if (!result.affectedRows) {
      await connection.rollback()
      transactionStarted = false
      return res.status(404).json({ message: 'User not found in your assigned school.' })
    }

    await recordActivity(connection, req, {
      action: 'user.password_reset',
      module: 'users',
      details: { userId: Number(id), targetName: targets[0].name, targetRole: targets[0].role, schoolId },
    })
    await connection.commit()
    transactionStarted = false
    return res.json({ message: 'Password reset. The user must change it at next sign-in.' })
  } catch (error) {
    if (transactionStarted) await connection.rollback()
    return next(error)
  } finally {
    if (connection) connection.release()
  }
}

export async function unlockUser(req, res, next) {
  const id = req.params.id
  if (!validId(id)) return res.status(400).json({ message: 'Invalid user ID.' })
  try {
    const [target] = await pool.execute('SELECT role, email, school_id AS schoolId FROM users WHERE id = ? LIMIT 1', [id])
    if (!target.length) return res.status(404).json({ message: 'User not found.' })
    if (isProtectedDefaultAdminUser(target[0])) {
      return res.status(403).json({ message: 'The default Super Admin account is protected and cannot be unlocked.' })
    }

    if (req.user.role === 'School Admin') {
      const schoolId = await getAssignedSchoolId(req.user.id)
      if (!validId(schoolId)) {
        return res.status(403).json({ message: 'Your School Admin account is not assigned to a school.' })
      }
      if (Number(target[0].schoolId) !== Number(schoolId)) {
        return res.status(404).json({ message: 'User not found in your assigned school.' })
      }
      if (target[0].role === 'Unit Leader') {
        return res.status(403).json({ message: 'Unit Leader accounts are managed through Vice Principal assignments.' })
      }
      await pool.execute(
        'UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ? AND school_id = ?',
        [id, schoolId]
      )
    } else if (req.user.role === 'Super Admin') {
      await pool.execute(
        'UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?',
        [id]
      )
    } else {
      return res.status(403).json({ message: 'Administrator access required.' })
    }
    res.json({ message: 'Account unlocked.' })
  } catch (error) { next(error) }
}

export async function getSystemOverview(_req, res, next) {
  try {
    const [rows] = await pool.execute(
      `SELECT school.id, school.name, school.code, school.status,
              COALESCE(user_stats.totalUsers, 0) AS totalUsers,
              COALESCE(user_stats.schoolAdmins, '') AS schoolAdmins,
              COALESCE(student_stats.totalRegisteredStudents, 0) AS totalRegisteredStudents,
              COALESCE(user_stats.totalActiveTeachers, 0) AS totalActiveTeachers,
              COALESCE(period_stats.totalActiveSections, 0) AS totalActiveSections,
              period_stats.academicYear, period_stats.semester
       FROM schools school
       LEFT JOIN (
         SELECT membership.school_id,
                COUNT(*) AS totalUsers,
                SUM(account.role COLLATE utf8mb4_unicode_ci = 'Teacher' COLLATE utf8mb4_unicode_ci
                  AND account.is_active = TRUE) AS totalActiveTeachers,
                GROUP_CONCAT(
                  DISTINCT CASE WHEN account.role COLLATE utf8mb4_unicode_ci
                    = 'School Admin' COLLATE utf8mb4_unicode_ci THEN account.full_name END
                  ORDER BY account.full_name SEPARATOR ', '
                ) AS schoolAdmins
         FROM (
           SELECT account.school_id, account.id AS user_id
           FROM users account
           WHERE account.school_id IS NOT NULL
             AND LOWER(REPLACE(REPLACE(account.role, '_', ' '), '-', ' ')) COLLATE utf8mb4_unicode_ci
               NOT IN ('super admin' COLLATE utf8mb4_unicode_ci, 'system admin' COLLATE utf8mb4_unicode_ci)
           UNION
           SELECT assignment.school_id, assignment.user_id
           FROM school_admin_assignments assignment
           JOIN users assigned_admin ON assigned_admin.id = assignment.user_id
             AND assigned_admin.role COLLATE utf8mb4_unicode_ci
               = 'School Admin' COLLATE utf8mb4_unicode_ci
         ) membership
         JOIN users account ON account.id = membership.user_id
         GROUP BY membership.school_id
       ) user_stats ON user_stats.school_id = school.id
       LEFT JOIN (
         SELECT school_id, COUNT(*) AS totalRegisteredStudents
         FROM students
         WHERE status COLLATE utf8mb4_unicode_ci <> 'Archived' COLLATE utf8mb4_unicode_ci
         GROUP BY school_id
       ) student_stats ON student_stats.school_id = school.id
       LEFT JOIN (
         SELECT year.school_id, year.name AS academicYear, term.name AS semester,
                COUNT(section.id) AS totalActiveSections
         FROM academic_years year
         LEFT JOIN academic_terms term ON term.id = (
           SELECT current_term.id
           FROM academic_terms current_term
           WHERE current_term.school_id = year.school_id
             AND current_term.academic_year_id = year.id
             AND current_term.is_current = TRUE
           ORDER BY current_term.start_date DESC, current_term.id DESC
           LIMIT 1
         )
         LEFT JOIN school_sections section ON section.school_id = year.school_id
           AND section.academic_year_id = year.id
           AND section.academic_term_id = term.id
           AND section.is_active = TRUE
         WHERE year.is_active = TRUE
           AND year.id = (
             SELECT active_year.id
             FROM academic_years active_year
             WHERE active_year.school_id = year.school_id
               AND active_year.is_active = TRUE
             ORDER BY active_year.start_date DESC, active_year.id DESC
             LIMIT 1
           )
         GROUP BY year.school_id, year.name, term.name
       ) period_stats ON period_stats.school_id = school.id
       ORDER BY school.name, school.id`
    )
    res.json(rows.map((row) => ({
      ...row,
      totalUsers: Number(row.totalUsers),
      totalRegisteredStudents: Number(row.totalRegisteredStudents),
      totalActiveTeachers: Number(row.totalActiveTeachers),
      totalActiveSections: Number(row.totalActiveSections),
      semester: formatSemesterName(row.semester),
    })))
  } catch (error) {
    console.error('Unable to load System Admin overview:', { code: error.code, message: error.message })
    return next(error)
  }
}

export async function getDashboardStats(req, res, next) {
  try {
    const schoolId = await getAssignedSchoolId(req.user.id)
    if (!validId(schoolId)) return res.status(403).json({ message: 'Your account is not assigned to a school.' })

    const activePeriod = await getActiveAcademicPeriod(pool, schoolId)
    const [sections] = activePeriod
      ? await pool.execute(
        `SELECT section.id, section.grade_level AS gradeLevel, section.section_name AS sectionName
         FROM school_sections section
         WHERE section.school_id = ? AND section.is_active = TRUE
           AND section.academic_year_id = ? AND section.academic_term_id = ?
         ORDER BY section.grade_level, section.section_name`,
        [schoolId, activePeriod.academicYearId, activePeriod.termId]
      )
      : [[]]
    const [enrollmentRows] = activePeriod
      ? await pool.execute(
        `SELECT section.grade_level AS gradeLevel, student.gender,
                COUNT(DISTINCT student.id) AS total
         FROM school_sections section
         LEFT JOIN students student ON student.school_id = section.school_id
           AND student.status = 'Active'
           AND LOWER(TRIM(COALESCE(student.section_status, '')))
             IN ('confirmed / enrolled', 'confirmed', 'enrolled')
           AND LOWER(TRIM(COALESCE(student.academic_status, '')))
             NOT IN ('transferred', 'transferred out', 'withdrawn')
           AND (student.enrollment_year_id = ?
             OR (student.enrollment_year_id IS NULL
               AND student.academic_year = ?))
           AND ${dashboardGradeSql("COALESCE(NULLIF(student.grade, ''), student.grade_level)")}
             = ${dashboardGradeSql('section.grade_level')}
           AND (student.section_id = section.id
             OR (student.section_id IS NULL
               AND ${dashboardSectionSql('student.section')}
                 = ${dashboardSectionSql('section.section_name')}))
         WHERE section.school_id = ? AND section.is_active = TRUE
           AND section.academic_year_id = ? AND section.academic_term_id = ?
         GROUP BY section.grade_level, student.gender`,
        [activePeriod.academicYearId, activePeriod.academicYear,
          schoolId, activePeriod.academicYearId, activePeriod.termId]
      )
      : [[]]
    const [[teacherCount]] = activePeriod
      ? await pool.execute(
        `SELECT COUNT(DISTINCT activeTeachers.teacherId) AS total
         FROM (
           SELECT assignment.teacher_id AS teacherId
           FROM section_subject_teachers assignment
           JOIN school_sections section ON section.id = assignment.section_id
             AND section.school_id = assignment.school_id
           WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
             AND section.academic_year_id = ? AND section.academic_term_id = ?
             AND section.is_active = TRUE AND assignment.teacher_id IS NOT NULL
           UNION
           SELECT section.homeroom_teacher_id AS teacherId
           FROM school_sections section
           WHERE section.school_id = ? AND section.academic_year_id = ?
             AND section.academic_term_id = ? AND section.is_active = TRUE
             AND section.homeroom_teacher_id IS NOT NULL
         ) activeTeachers
         JOIN users teacher ON teacher.id = activeTeachers.teacherId
           AND teacher.school_id = ? AND teacher.is_active = TRUE
           AND (teacher.role = 'Teacher' OR teacher.previous_role = 'Teacher'
             OR EXISTS (SELECT 1 FROM user_roles assignedRole
               WHERE assignedRole.user_id = teacher.id
                 AND assignedRole.role = 'Teacher' AND assignedRole.is_active = TRUE))`,
        [schoolId, activePeriod.academicYearId, activePeriod.academicYearId,
          activePeriod.termId, schoolId, activePeriod.academicYearId,
          activePeriod.termId, schoolId]
      )
      : [[{ total: 0 }]]
    const gradeLevels = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']
    const normalizeGrade = (value) => {
      const match = /^(?:grade\s*)?(\d+)$/i.exec(String(value ?? '').trim())
      return match ? `Grade ${Number(match[1])}` : String(value ?? '').trim()
    }
    const configuredGrades = new Set(sections.map((section) => normalizeGrade(section.gradeLevel)))
    const totalStudents = enrollmentRows.reduce((total, row) => total + Number(row.total || 0), 0)
    const enrollmentByGrade = gradeLevels
      .filter((gradeLevel) => configuredGrades.has(gradeLevel))
      .map((gradeLevel) => ({
        grade: gradeLevel,
        students: enrollmentRows
          .filter((row) => normalizeGrade(row.gradeLevel) === gradeLevel)
          .reduce((total, row) => total + Number(row.total || 0), 0),
      }))
    const genderDistribution = ['Female', 'Male'].map((name) => ({
      name,
      value: enrollmentRows
        .filter((row) => row.gender === name)
        .reduce((total, row) => total + Number(row.total || 0), 0),
    }))
    const sectionsByGrade = gradeLevels
      .filter((gradeLevel) => configuredGrades.has(gradeLevel))
      .map((gradeLevel) => ({
        gradeLevel,
        sections: sections
          .filter((section) => normalizeGrade(section.gradeLevel) === gradeLevel)
          .map(({ id, sectionName }) => ({ id, sectionName })),
      }))
    const period = activePeriod
      ? { academicYear: activePeriod.academicYear, semester: formatSemesterName(activePeriod.semester) }
      : null

    return res.json({
      academicPeriod: period,
      totalRegisteredStudents: totalStudents,
      totalActiveTeachers: Number(teacherCount.total || 0),
      totalActiveSections: sections.length,
      enrollmentByGrade,
      genderDistribution,
      sectionsByGrade,
    })
  } catch (error) {
    return next(error)
  }
}

export async function getSetup(req, res, next) {
  try {
    const isSchoolAdmin = req.user.role === 'School Admin'
    const schoolId = isSchoolAdmin ? await getAssignedSchoolId(req.user.id) : null
    if (isSchoolAdmin && !validId(schoolId)) {
      return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    }
    const [years] = await pool.execute(
      `SELECT y.id, y.name, y.start_date AS startDate, y.end_date AS endDate,
              y.is_active AS isActive
       FROM academic_years y ${isSchoolAdmin ? 'WHERE y.school_id = ?' : ''} ORDER BY y.start_date DESC`,
      isSchoolAdmin ? [schoolId] : []
    )
    const [terms] = await pool.execute(
      `SELECT t.id, t.academic_year_id AS academicYearId, t.name,
              t.start_date AS startDate, t.end_date AS endDate, t.is_active AS isActive,
              t.is_current AS isCurrent
       FROM academic_terms t ${isSchoolAdmin ? 'WHERE t.school_id = ?' : ''} ORDER BY t.start_date`,
      isSchoolAdmin ? [schoolId] : []
    )
    const [sections] = await pool.execute(
      `SELECT id, grade_level AS gradeLevel, section_name AS sectionName,
              is_active AS isActive FROM school_sections ${isSchoolAdmin ? 'WHERE school_id = ?' : ''} ORDER BY grade_level, section_name`,
      isSchoolAdmin ? [schoolId] : []
    )
    let school
    if (isSchoolAdmin) {
      const [rows] = await pool.execute(
        `SELECT id AS school_id, name AS school_name, code AS school_code, address, region, zone, wereda,
                contact_details, contact,
                COALESCE(school_stamp_url, stamp_path, stamp_url) AS school_stamp_url,
                logo_path
         FROM schools WHERE id = ? LIMIT 1`,
        [schoolId]
      )
      if (!rows.length) return res.status(404).json({ message: 'Assigned school not found.' })
      const [locationSettings] = await pool.execute(
        `SELECT setting_key AS settingKey, setting_value AS settingValue
         FROM school_settings
         WHERE setting_key IN ('campus_city', 'campus_latitude', 'campus_longitude')`
      )
      school = {
        ...rows[0],
        ...Object.fromEntries(locationSettings.map((item) => [item.settingKey, item.settingValue])),
      }
    } else {
      const [settings] = await pool.execute('SELECT setting_key AS settingKey, setting_value AS settingValue FROM school_settings')
      school = Object.fromEntries(settings.map((item) => [item.settingKey, item.settingValue]))
    }
    return res.json({ years, terms, sections, school })
  } catch (error) { next(error) }
}

export async function saveSetup(req, res, next) {
  const body = req.body ?? {}
  const { school = {} } = body
  const saveAcademic = ['years', 'terms', 'sections'].some((key) => Object.hasOwn(body, key))
  const { years = [], terms = [], sections = [] } = body
  if ((saveAcademic && (!Array.isArray(years) || !Array.isArray(terms) || !Array.isArray(sections)))
    || !school || typeof school !== 'object' || Array.isArray(school)) {
    return res.status(400).json({ message: 'Invalid school configuration.' })
  }
  if (saveAcademic && (years.some((item) => !/^\d{4}\/\d{4}$/.test(item.name || '')
    || !validDate(item.startDate) || !validDate(item.endDate) || item.startDate >= item.endDate)
    || years.filter((item) => item.isActive === true).length > 1
    || terms.some((item) => !validId(item.academicYearId) || !item.name?.trim()
      || !validDate(item.startDate) || !validDate(item.endDate) || item.startDate >= item.endDate)
    || terms.filter((item) => item.isActive === true).length > 1
    || sections.some((item) => !['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'].includes(item.gradeLevel)
      || !/^[A-Za-z0-9 -]{1,30}$/.test(item.sectionName || '')))) {
    return res.status(400).json({ message: 'Check academic year, term dates, grade levels, and section names.' })
  }
  const isSchoolAdmin = req.user.role === 'School Admin'
  const allowedSettings = isSchoolAdmin
    ? ['school_name', 'address', 'region', 'zone', 'wereda', 'campus_city', 'campus_latitude', 'campus_longitude', 'contact_details', 'contact', 'school_stamp_url', 'stamp_path', 'logo_path']
    : ['school_id', 'school_name', 'school_name_am', 'address', 'region', 'zone', 'wereda', 'campus_city', 'campus_latitude', 'campus_longitude', 'contact', 'contact_details', 'phone_numbers', 'email_addresses', 'operating_hours', 'stamp_path', 'school_stamp_url', 'logo_path']
  if (Object.entries(school).some(([key, value]) => !allowedSettings.includes(key)
    || typeof value !== 'string' || value.length > 1000)) {
    return res.status(400).json({ message: 'Invalid school metadata.' })
  }
  const configuredEmails = String(school.email_addresses || '')
    .split(/[;,\s]+/)
    .filter(Boolean)
  if ((!isSchoolAdmin && school.school_name_am?.length > 150)
    || (!isSchoolAdmin && ['phone_numbers', 'email_addresses', 'operating_hours'].some((key) => (school[key] || '').length > 500))
    || configuredEmails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return res.status(400).json({ message: 'Check the Amharic school name and public phone, email, and operating-hours fields.' })
  }
  if ((school.address || '').length > 255 || (school.campus_city || '').length > 100) {
    return res.status(400).json({ message: 'School address must be at most 255 characters and campus city at most 100 characters.' })
  }
  if (isSchoolAdmin && Object.hasOwn(school, 'school_name')
    && (!school.school_name.trim() || school.school_name.length > 150)) {
    return res.status(400).json({ message: 'School name is required and must be at most 150 characters.' })
  }
  if (isSchoolAdmin && ((school.address || '').length > 255
    || ['region', 'zone', 'wereda'].some((key) => (school[key] || '').length > 100)
    || (school.campus_city || '').length > 100
    || ['contact', 'contact_details'].some((key) => (school[key] || '').length > 255)
    || ['school_stamp_url', 'stamp_path', 'logo_path'].some((key) => (school[key] || '').length > 500))) {
    return res.status(400).json({ message: 'School metadata exceeds the allowed field lengths.' })
  }
  const latitude = String(school.campus_latitude ?? '').trim()
  const longitude = String(school.campus_longitude ?? '').trim()
  const coordinatePattern = /^-?\d+(?:\.\d+)?$/
  if ((latitude && (!coordinatePattern.test(latitude) || Number(latitude) < -90 || Number(latitude) > 90))
    || (longitude && (!coordinatePattern.test(longitude) || Number(longitude) < -180 || Number(longitude) > 180))
    || Boolean(latitude) !== Boolean(longitude)) {
    return res.status(400).json({ message: 'Enter both valid campus GPS coordinates, or leave both empty.' })
  }
  let connection
  try {
    const schoolId = isSchoolAdmin ? await getAssignedSchoolId(req.user.id) : 1
    if (isSchoolAdmin && !validId(schoolId)) {
      return res.status(403).json({ message: 'Your account is not assigned to a school.' })
    }
    if (isSchoolAdmin && saveAcademic) {
      for (const term of terms) {
        const [academicYears] = await pool.execute(
          'SELECT id FROM academic_years WHERE id = ? AND school_id = ? LIMIT 1',
          [term.academicYearId, schoolId]
        )
        if (!academicYears.length) {
          return res.status(400).json({ message: 'Terms must belong to an academic year in your assigned school.' })
        }
      }
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    if (saveAcademic) {
      await connection.execute('UPDATE academic_years SET is_active = FALSE WHERE school_id = ?', [schoolId])
      await connection.execute('UPDATE academic_terms SET is_active = FALSE, is_current = FALSE WHERE school_id = ?', [schoolId])
      for (const year of years) {
        await connection.execute(
          `INSERT INTO academic_years (name, start_date, end_date, is_active, school_id)
           VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE start_date = VALUES(start_date),
           end_date = VALUES(end_date), is_active = VALUES(is_active)`,
          [year.name, year.startDate, year.endDate, year.isActive === true, schoolId]
        )
      }
      for (const term of terms) {
        await connection.execute(
          `INSERT INTO academic_terms (academic_year_id, name, start_date, end_date, is_active, is_current, school_id)
           VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE start_date = VALUES(start_date),
           end_date = VALUES(end_date), is_active = VALUES(is_active), is_current = VALUES(is_current)`,
          [term.academicYearId, term.name.trim(), term.startDate, term.endDate, term.isActive === true, term.isActive === true, schoolId]
        )
      }
      for (const section of sections) {
        await connection.execute(
          `INSERT INTO school_sections (grade_level, section_name, is_active, school_id) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE is_active = VALUES(is_active)`,
          [section.gradeLevel, section.sectionName.trim(), section.isActive !== false, schoolId]
        )
      }
    }
    if (isSchoolAdmin) {
      const schoolUpdates = []
      const schoolValues = []
      const addSchoolUpdate = (key, column, value = school[key]) => {
        if (!Object.hasOwn(school, key)) return
        schoolUpdates.push(`${column} = ?`)
        schoolValues.push(value)
      }
      addSchoolUpdate('school_name', 'name')
      addSchoolUpdate('address', 'address')
      addSchoolUpdate('region', 'region')
      addSchoolUpdate('zone', 'zone')
      addSchoolUpdate('wereda', 'wereda')
      if (Object.hasOwn(school, 'contact_details') || Object.hasOwn(school, 'contact')) {
        const contact = school.contact_details ?? school.contact ?? ''
        schoolUpdates.push('contact_details = ?', 'contact = ?')
        schoolValues.push(contact, contact)
      }
      if (Object.hasOwn(school, 'logo_path')) {
        schoolUpdates.push('logo_path = ?', 'logo_url = ?')
        schoolValues.push(school.logo_path, school.logo_path)
      }
      if (Object.hasOwn(school, 'school_stamp_url') || Object.hasOwn(school, 'stamp_path')) {
        const stampPath = school.school_stamp_url ?? school.stamp_path ?? ''
        schoolUpdates.push('school_stamp_url = ?', 'stamp_path = ?', 'stamp_url = ?')
        schoolValues.push(stampPath, stampPath, stampPath)
      }
      if (schoolUpdates.length) {
        await connection.execute(
          `UPDATE schools SET ${schoolUpdates.join(', ')} WHERE id = ?`,
          [...schoolValues, schoolId]
        )
      }
      for (const key of ['campus_city', 'campus_latitude', 'campus_longitude']) {
        if (!Object.hasOwn(school, key)) continue
        await connection.execute(
          `INSERT INTO school_settings (setting_key, setting_value) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
          [key, school[key]]
        )
      }
    } else {
      for (const [key, value] of Object.entries(school)) {
        await connection.execute(
          `INSERT INTO school_settings (setting_key, setting_value) VALUES (?, ?)
           ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
          [key, value]
        )
      }
    }
    await recordActivity(connection, req, {
      action: 'system.configuration_updated',
      module: 'configuration',
      details: {
        schoolId,
        academicYearCount: years.length,
        semesterCount: terms.length,
        sectionCount: sections.length,
        schoolMetadataUpdated: Object.keys(school).length > 0,
      },
    })
    await connection.commit()
    res.json({ message: 'School configuration saved.' })
  } catch (error) {
    if (connection) await connection.rollback()
    next(error)
  } finally { connection?.release() }
}

export async function uploadSchoolAsset(req, res, next) {
  const assetType = req.body?.assetType
  const assetColumns = {
    logo: ['logo_path', 'logo_url'],
    stamp: ['school_stamp_url', 'stamp_path', 'stamp_url'],
  }
  if (!req.file || !Object.hasOwn(assetColumns, assetType)) {
    if (req.file) await deleteUploadedFile(req.file.storageKey || req.file.path)
    return res.status(400).json({ message: 'Select a school logo or official stamp image.' })
  }
  const settingKey = assetType === 'logo' ? 'logo_path'
    : 'school_stamp_url'
  const publicPath = `/uploads/school-assets/${req.file.filename}`
  try {
    if (req.user.role === 'School Admin') {
      const schoolId = await getAssignedSchoolId(req.user.id)
      if (!validId(schoolId)) {
        await deleteUploadedFile(req.file.storageKey || req.file.path)
        return res.status(403).json({ message: 'Your account is not assigned to a school.' })
      }
      const columns = assetColumns[assetType]
      const [result] = await pool.execute(
        `UPDATE schools SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE id = ?`,
        [...columns.map(() => publicPath), schoolId]
      )
      if (!result.affectedRows) {
        await deleteUploadedFile(req.file.storageKey || req.file.path)
        return res.status(404).json({ message: 'Assigned school not found.' })
      }
    } else {
      await pool.execute(
        `INSERT INTO school_settings (setting_key, setting_value) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        [settingKey, publicPath]
      )
    }
    res.status(201).json({ settingKey, path: publicPath })
  } catch (error) {
    await deleteUploadedFile(req.file.storageKey || req.file.path).catch((cleanupError) => {
      console.error('Unable to remove unreferenced school asset:', cleanupError.message)
    })
    next(error)
  }
}

export async function getSecurityPolicy(_req, res, next) {
  try { res.json(await getPolicy()) } catch (error) { next(error) }
}

export async function saveSecurityPolicy(req, res, next) {
  const policy = req.body ?? {}
  const valid = Number.isInteger(policy.min_password_length) && policy.min_password_length >= 8 && policy.min_password_length <= 64
    && typeof policy.require_password_mixed_case === 'boolean'
    && typeof policy.require_password_number === 'boolean'
    && Number.isInteger(policy.max_failed_logins) && policy.max_failed_logins >= 3 && policy.max_failed_logins <= 20
    && Number.isInteger(policy.lockout_minutes) && policy.lockout_minutes >= 1 && policy.lockout_minutes <= 1440
    && Number.isInteger(policy.session_timeout_minutes) && policy.session_timeout_minutes >= 5 && policy.session_timeout_minutes <= 480
  if (!valid) return res.status(400).json({ message: 'Security policy values are outside allowed limits.' })
  let connection
  try {
    connection = await pool.getConnection()
    await connection.beginTransaction()
    await connection.execute(
      `UPDATE system_security_policy SET min_password_length = ?, require_password_mixed_case = ?,
       require_password_number = ?, max_failed_logins = ?, lockout_minutes = ?, session_timeout_minutes = ?
       WHERE id = 1`,
      [policy.min_password_length, policy.require_password_mixed_case, policy.require_password_number,
        policy.max_failed_logins, policy.lockout_minutes, policy.session_timeout_minutes]
    )
    await recordActivity(pool, req, {
      action: 'system.configuration_updated',
      module: 'security',
      details: {
        minPasswordLength: policy.min_password_length,
        requirePasswordMixedCase: policy.require_password_mixed_case,
        requirePasswordNumber: policy.require_password_number,
        maxFailedLogins: policy.max_failed_logins,
        lockoutMinutes: policy.lockout_minutes,
        sessionTimeoutMinutes: policy.session_timeout_minutes,
      },
    })
    await connection.commit()
    res.json({ message: 'Security policy saved.' })
  } catch (error) {
    if (connection) await connection.rollback()
    next(error)
  } finally {
    connection?.release()
  }
}

export async function getHealth(_req, res, next) {
  try {
    const started = Date.now()
    await pool.query('SELECT 1')
    res.json({
      status: 'healthy',
      database: { status: 'connected', responseMs: Date.now() - started },
      process: { uptimeSeconds: Math.floor(process.uptime()), memoryBytes: process.memoryUsage().rss },
      host: { platform: os.platform(), cpus: os.cpus().length, freeMemoryBytes: os.freemem(), totalMemoryBytes: os.totalmem() },
    })
  } catch (error) { next(error) }
}

export async function listDelegations(_req, res, next) {
  try {
    const [rows] = await pool.execute(
      `SELECT d.id, d.delegated_user_id AS userId, u.full_name AS userName,
              d.created_by AS createdBy, d.permissions, d.starts_at AS startsAt,
              d.expires_at AS expiresAt, d.revoked_at AS revokedAt
       FROM admin_delegations d JOIN users u ON u.id = d.delegated_user_id
       ORDER BY d.created_at DESC LIMIT 200`
    )
    res.json(rows)
  } catch (error) { next(error) }
}

export async function createDelegation(req, res, next) {
  const { userId, permissions: requestedPermissions, durationMinutes } = req.body ?? {}
  if (!validId(userId) || Number(userId) === req.user.id || !Array.isArray(requestedPermissions)
    || requestedPermissions.length < 1 || requestedPermissions.some((item) => !permissions.includes(item))
    || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 240) {
    return res.status(400).json({ message: 'Choose a different user, valid capabilities, and a duration up to 4 hours.' })
  }
  try {
    const [users] = await pool.execute('SELECT id, role, is_active FROM users WHERE id = ? LIMIT 1', [userId])
    if (!users.length || !users[0].is_active || users[0].role === 'Super Admin'
      || !['School Admin', 'Registrar', 'Principal', 'Vice Principal', 'Supervisor', 'Unit Leader'].includes(users[0].role)) {
      return res.status(400).json({ message: 'Delegation requires an active non-Super Admin account.' })
    }
    const [result] = await pool.execute(
      `INSERT INTO admin_delegations
        (delegated_user_id, created_by, permissions, starts_at, expires_at)
       VALUES (?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
      [userId, req.user.id, JSON.stringify([...new Set(requestedPermissions)]), durationMinutes]
    )
    res.status(201).json({ id: result.insertId, message: 'Temporary delegation created.' })
  } catch (error) { next(error) }
}

export async function revokeDelegation(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Invalid delegation ID.' })
  try {
    const [result] = await pool.execute(
      'UPDATE admin_delegations SET revoked_at = NOW() WHERE id = ? AND revoked_at IS NULL',
      [req.params.id]
    )
    if (!result.affectedRows) return res.status(404).json({ message: 'Active delegation not found.' })
    res.json({ message: 'Delegation revoked.' })
  } catch (error) { next(error) }
}

export async function listArchivedStudents(_req, res, next) {
  try {
    const [rows] = await pool.execute(
      `SELECT u.id, u.full_name AS name, u.grade_level AS gradeLevel, s.section,
              s.academic_year AS academicYear, s.status, s.created_at AS createdAt
       FROM users u JOIN student_records s ON s.user_id = u.id
       WHERE u.role = 'Student' AND s.status = 'Archived' ORDER BY u.id DESC`
    )
    res.json(rows)
  } catch (error) { next(error) }
}

export async function listGraduatedStudents(_req, res, next) {
  try {
    const [rows] = await pool.execute(
      `SELECT u.id, u.full_name AS name, u.grade_level AS gradeLevel,
              s.section, s.academic_year AS academicYear, s.graduated_at AS graduatedAt
       FROM users u JOIN student_records s ON s.user_id = u.id
       WHERE u.role = 'Student' AND s.status = 'Active' AND s.graduated_at IS NOT NULL
       ORDER BY s.graduated_at DESC`
    )
    res.json(rows)
  } catch (error) { next(error) }
}

export async function listGraduationCandidates(_req, res, next) {
  try {
    const [rows] = await pool.execute(
      `SELECT u.id, u.full_name AS name, u.grade_level AS gradeLevel,
              s.section, s.academic_year AS academicYear
       FROM users u JOIN student_records s ON s.user_id = u.id
       WHERE u.role = 'Student' AND u.is_active = TRUE AND u.grade_level = 'Grade 12'
         AND s.status = 'Active' AND s.graduated_at IS NULL
       ORDER BY u.full_name`
    )
    res.json(rows)
  } catch (error) { next(error) }
}

export async function markStudentGraduated(req, res, next) {
  const id = req.params.id
  if (!validId(id) || req.body?.confirmation !== `GRADUATED ${id}`) {
    return res.status(400).json({ message: `Explicit confirmation must be GRADUATED ${id}.` })
  }
  try {
    const [result] = await pool.execute(
      `UPDATE student_records s JOIN users u ON u.id = s.user_id
       SET s.graduated_at = NOW()
       WHERE u.id = ? AND u.role = 'Student' AND u.grade_level = 'Grade 12'
         AND u.is_active = TRUE AND s.status = 'Active' AND s.graduated_at IS NULL`,
      [id]
    )
    if (!result.affectedRows) {
      return res.status(409).json({ message: 'Only an active Grade 12 student not previously marked as graduated can be marked graduated.' })
    }
    res.json({ message: 'Student marked graduated. You may now archive the record.' })
  } catch (error) { next(error) }
}

export async function archiveStudent(req, res, next) {
  const id = req.params.id
  if (!validId(id) || req.body?.confirmation !== `ARCHIVE ${id}`) {
    return res.status(400).json({ message: `Explicit confirmation must be ARCHIVE ${id}.` })
  }
  try {
    const [rows] = await pool.execute(
      `SELECT u.id, u.full_name, u.grade_level, s.section, s.academic_year
       FROM users u JOIN student_records s ON s.user_id = u.id
       WHERE u.id = ? AND u.role = 'Student' AND s.status = 'Active'
         AND s.graduated_at IS NOT NULL LIMIT 1`,
      [id]
    )
    if (!rows.length) return res.status(404).json({ message: 'Only a marked-graduated active student record can be archived.' })
    const student = rows[0]
    const verificationCode = crypto.randomBytes(16).toString('hex')
    const connection = await pool.getConnection()
    try {
      await connection.beginTransaction()
      await connection.execute(
        `INSERT INTO transcript_verifications
          (student_id, student_name, grade_level, section, academic_year, verification_code, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE student_name = VALUES(student_name), grade_level = VALUES(grade_level),
         section = VALUES(section), academic_year = VALUES(academic_year), verification_code = VALUES(verification_code),
         archived_at = NOW(), purged_at = NULL`,
        [student.id, student.full_name, student.grade_level, student.section, student.academic_year, verificationCode]
      )
      await connection.execute('UPDATE student_records SET status = ? WHERE user_id = ?', ['Archived', id])
      await connection.execute('UPDATE users SET is_active = FALSE WHERE id = ?', [id])
      await connection.commit()
    } catch (error) {
      await connection.rollback()
      throw error
    } finally { connection.release() }
    res.json({ message: 'Student archived. Transcript verification remains available.', verificationCode })
  } catch (error) { next(error) }
}

export async function purgeArchivedStudent(req, res, next) {
  const id = req.params.id
  if (!validId(id) || req.body?.confirmation !== `PURGE ${id}`) {
    return res.status(400).json({ message: `Explicit confirmation must be PURGE ${id}.` })
  }
  let connection
  try {
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [records] = await connection.execute(
      `SELECT u.id, s.photo_path AS photoPath FROM users u JOIN student_records s ON s.user_id = u.id
       JOIN transcript_verifications v ON v.student_id = u.id
       WHERE u.id = ? AND u.role = 'Student' AND s.status = 'Archived' LIMIT 1`,
      [id]
    )
    if (!records.length) {
      await connection.rollback()
      return res.status(409).json({ message: 'Only archived students with a transcript verification record can be purged.' })
    }
    await connection.execute('UPDATE transcript_verifications SET purged_at = NOW() WHERE student_id = ?', [id])
    await connection.execute('DELETE FROM student_records WHERE user_id = ?', [id])
    await connection.execute('DELETE FROM users WHERE id = ?', [id])
    await connection.commit()
    if (records[0].photoPath) {
      try {
        await deletePublicUpload(records[0].photoPath)
      } catch (error) {
        console.error('Unable to remove purged student photo:', error.message)
      }
    }
    res.json({ message: 'Student data purged; minimal transcript verification record retained.' })
  } catch (error) {
    if (connection) await connection.rollback()
    next(error)
  } finally { connection?.release() }
}

export async function verifyTranscript(req, res, next) {
  const code = String(req.params.code ?? '')
  if (!/^[a-f0-9]{32}$/.test(code)) return res.status(400).json({ message: 'Invalid verification code.' })
  try {
    const [rows] = await pool.execute(
      `SELECT student_id AS studentId, student_name AS studentName, grade_level AS gradeLevel,
              section, academic_year AS academicYear, archived_at AS archivedAt,
              purged_at AS purgedAt
       FROM transcript_verifications WHERE verification_code = ? LIMIT 1`,
      [code]
    )
    if (!rows.length) return res.status(404).json({ message: 'No transcript verification record found.' })
    res.json({ verified: true, record: rows[0] })
  } catch (error) { next(error) }
}
