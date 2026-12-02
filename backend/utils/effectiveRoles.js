import { pool } from '../config/db.js'
import { normalizeRole } from '../../shared/roles.js'

export { normalizeRole } from '../../shared/roles.js'

const rolePriority = [
  'Super Admin', 'School Admin', 'Principal', 'Vice Principal',
  'Supervisor', 'Registrar', 'Unit Leader', 'Teacher', 'Student',
]

function validId(value) {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function sectionPeriodPredicate(sectionAlias) {
  return `(
    (
      ${sectionAlias}.academic_year_id = selectedYear.id
      AND ${sectionAlias}.academic_year_label COLLATE utf8mb4_unicode_ci
        = selectedYear.name COLLATE utf8mb4_unicode_ci
    )
    OR (
      ${sectionAlias}.academic_year_id IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM school_sections currentSection
        WHERE currentSection.school_id = ${sectionAlias}.school_id
          AND currentSection.academic_year_id = selectedYear.id
          AND currentSection.academic_year_label COLLATE utf8mb4_unicode_ci
            = selectedYear.name COLLATE utf8mb4_unicode_ci
          AND currentSection.academic_term_id = selectedTerm.id
          AND currentSection.grade_level COLLATE utf8mb4_unicode_ci
            = ${sectionAlias}.grade_level COLLATE utf8mb4_unicode_ci
          AND currentSection.section_name COLLATE utf8mb4_unicode_ci
            = ${sectionAlias}.section_name COLLATE utf8mb4_unicode_ci
          AND currentSection.stream COLLATE utf8mb4_unicode_ci
            <=> ${sectionAlias}.stream COLLATE utf8mb4_unicode_ci
          AND currentSection.is_active = TRUE
      )
    )
  )
  AND ${sectionAlias}.academic_term_id = selectedTerm.id`
}

export async function getEffectiveRoles(user, executor = pool, periodHint = {}) {
  const [rows] = await executor.execute(
    `SELECT account.role AS primaryRole, account.previous_role AS previousRole,
            assignedRole.role AS assignedRole, assignedRole.assigned_by AS assignedBy,
            EXISTS (
              SELECT 1
              FROM academic_years selectedYear
              JOIN academic_terms selectedTerm
                ON selectedTerm.school_id = selectedYear.school_id
               AND selectedTerm.academic_year_id = selectedYear.id
               AND selectedTerm.id = (
                 SELECT term.id
                 FROM academic_terms term
                 WHERE term.school_id = selectedYear.school_id
                   AND term.academic_year_id = selectedYear.id
                 ORDER BY (term.id = ?) DESC,
                   term.is_current DESC, term.is_active DESC,
                   term.start_date DESC, term.id DESC
                  LIMIT 1
                )
              WHERE selectedYear.school_id = account.school_id
                AND selectedYear.id = (
                  SELECT activeYear.id
                  FROM academic_years activeYear
                  WHERE activeYear.school_id = account.school_id
                    AND activeYear.is_active = TRUE
                  ORDER BY activeYear.start_date DESC, activeYear.id DESC
                  LIMIT 1
                )
                AND (? IS NULL OR selectedYear.id = ?)
                AND (
                  EXISTS (
                    SELECT 1
                    FROM section_subject_teachers assignment
                    JOIN school_sections assignedSection
                      ON assignedSection.id = assignment.section_id
                     AND assignedSection.school_id = assignment.school_id
                    WHERE assignment.teacher_id = account.id
                      AND assignment.school_id = account.school_id
                      AND assignment.academic_year_id = selectedYear.id
                      AND assignedSection.is_active = TRUE
                      AND ${sectionPeriodPredicate('assignedSection')}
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
                      AND ${sectionPeriodPredicate('assignedSection')}
                  )
                  OR EXISTS (
                    SELECT 1
                    FROM school_sections homeroomSection
                    WHERE homeroomSection.school_id = account.school_id
                      AND homeroomSection.homeroom_teacher_id = account.id
                      AND homeroomSection.is_active = TRUE
                      AND ${sectionPeriodPredicate('homeroomSection')}
                  )
                )
            ) AS hasActiveTeacherAssignment
     FROM users account
     LEFT JOIN user_roles assignedRole
       ON assignedRole.user_id = account.id AND assignedRole.is_active = TRUE
     WHERE account.id = ? AND account.is_active = TRUE`,
    [
      validId(periodHint.termId),
      validId(periodHint.academicYearId),
      validId(periodHint.academicYearId),
      user.id,
    ]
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
