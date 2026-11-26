import { pool } from '../config/db.js'
import { normalizeRole } from '../../shared/roles.js'

export { normalizeRole } from '../../shared/roles.js'

const rolePriority = [
  'Super Admin', 'School Admin', 'Principal', 'Vice Principal',
  'Supervisor', 'Registrar', 'Unit Leader', 'Teacher', 'Student',
]

export async function getEffectiveRoles(user, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT account.role AS primaryRole, account.previous_role AS previousRole,
            assignedRole.role AS assignedRole, assignedRole.assigned_by AS assignedBy,
            EXISTS (
              SELECT 1
              FROM academic_years activeYear
              WHERE activeYear.school_id = account.school_id
                AND activeYear.is_active = TRUE
                AND activeYear.id = (
                  SELECT currentYear.id
                  FROM academic_years currentYear
                  WHERE currentYear.school_id = account.school_id
                    AND currentYear.is_active = TRUE
                  ORDER BY currentYear.start_date DESC, currentYear.id DESC
                  LIMIT 1
                )
                AND (
                  EXISTS (
                    SELECT 1
                    FROM section_subject_teachers assignment
                    JOIN school_sections assignedSection
                      ON assignedSection.id = assignment.section_id
                     AND assignedSection.school_id = assignment.school_id
                    WHERE assignment.teacher_id = account.id
                      AND assignment.school_id = account.school_id
                      AND assignment.academic_year_id = activeYear.id
                      AND assignedSection.is_active = TRUE
                      AND (
                        assignedSection.academic_year_id = activeYear.id
                        OR (assignedSection.academic_year_id IS NULL AND NOT EXISTS (
                          SELECT 1
                          FROM school_sections currentSection
                          WHERE currentSection.school_id = assignedSection.school_id
                            AND currentSection.academic_year_id = activeYear.id
                            AND currentSection.grade_level COLLATE utf8mb4_unicode_ci
                              = assignedSection.grade_level COLLATE utf8mb4_unicode_ci
                            AND currentSection.section_name COLLATE utf8mb4_unicode_ci
                              = assignedSection.section_name COLLATE utf8mb4_unicode_ci
                            AND currentSection.stream COLLATE utf8mb4_unicode_ci
                              <=> assignedSection.stream COLLATE utf8mb4_unicode_ci
                            AND currentSection.is_active = TRUE
                        ))
                      )
                  )
                  OR EXISTS (
                    SELECT 1
                    FROM teacher_subject_assignments assignment
                    JOIN school_sections assignedSection
                      ON assignedSection.id = assignment.section_id
                     AND assignedSection.school_id = assignment.school_id
                    WHERE assignment.teacher_id = account.id
                      AND assignment.school_id = account.school_id
                      AND assignedSection.is_active = TRUE
                      AND (
                        assignedSection.academic_year_id = activeYear.id
                        OR (assignedSection.academic_year_id IS NULL AND NOT EXISTS (
                          SELECT 1
                          FROM school_sections currentSection
                          WHERE currentSection.school_id = assignedSection.school_id
                            AND currentSection.academic_year_id = activeYear.id
                            AND currentSection.grade_level COLLATE utf8mb4_unicode_ci
                              = assignedSection.grade_level COLLATE utf8mb4_unicode_ci
                            AND currentSection.section_name COLLATE utf8mb4_unicode_ci
                              = assignedSection.section_name COLLATE utf8mb4_unicode_ci
                            AND currentSection.stream COLLATE utf8mb4_unicode_ci
                              <=> assignedSection.stream COLLATE utf8mb4_unicode_ci
                            AND currentSection.is_active = TRUE
                        ))
                      )
                  )
                  OR EXISTS (
                    SELECT 1
                    FROM school_sections homeroomSection
                    WHERE homeroomSection.school_id = account.school_id
                      AND homeroomSection.homeroom_teacher_id = account.id
                      AND homeroomSection.is_active = TRUE
                      AND (
                        homeroomSection.academic_year_id = activeYear.id
                        OR (homeroomSection.academic_year_id IS NULL AND NOT EXISTS (
                          SELECT 1
                          FROM school_sections currentSection
                          WHERE currentSection.school_id = homeroomSection.school_id
                            AND currentSection.academic_year_id = activeYear.id
                            AND currentSection.grade_level COLLATE utf8mb4_unicode_ci
                              = homeroomSection.grade_level COLLATE utf8mb4_unicode_ci
                            AND currentSection.section_name COLLATE utf8mb4_unicode_ci
                              = homeroomSection.section_name COLLATE utf8mb4_unicode_ci
                            AND currentSection.stream COLLATE utf8mb4_unicode_ci
                              <=> homeroomSection.stream COLLATE utf8mb4_unicode_ci
                            AND currentSection.is_active = TRUE
                        ))
                      )
                  )
                )
            ) AS hasActiveTeacherAssignment
     FROM users account
     LEFT JOIN user_roles assignedRole
       ON assignedRole.user_id = account.id AND assignedRole.is_active = TRUE
     WHERE account.id = ? AND account.is_active = TRUE`,
    [user.id]
  )

  if (!rows.length) return []
  const effectiveRoles = new Set()
  const primaryRole = normalizeRole(rows[0].primaryRole)
  if (primaryRole) effectiveRoles.add(primaryRole)

  for (const row of rows) {
    const assignedRole = normalizeRole(row.assignedRole)
    const previousRole = normalizeRole(row.previousRole)
    if (!assignedRole) continue
    if (assignedRole === previousRole
      && assignedRole !== primaryRole
      && row.assignedBy == null) continue
    effectiveRoles.add(assignedRole)
  }

  if (rows.some((row) => Boolean(row.hasActiveTeacherAssignment))) {
    effectiveRoles.add('Teacher')
  }

  return [...effectiveRoles].sort((left, right) => rolePriority.indexOf(left) - rolePriority.indexOf(right))
}
