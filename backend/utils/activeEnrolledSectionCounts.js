function normalizedGradeSql(expression) {
  const value = `CONVERT(${expression} USING utf8mb4) COLLATE utf8mb4_unicode_ci`
  return `REPLACE(REPLACE(UPPER(TRIM(${value})), 'GRADE', ''), ' ', '')`
}

function normalizedSectionSql(expression) {
  const value = `CONVERT(${expression} USING utf8mb4) COLLATE utf8mb4_unicode_ci`
  return `REPLACE(REPLACE(REPLACE(UPPER(TRIM(${value})), 'SECTION', ''), ' ', ''), '·', '')`
}

export async function getActiveEnrolledSectionCounts(executor, schoolId, period, sectionIds = null) {
  if (!schoolId || !period?.academicYearId || !period?.termId) return new Map()
  const selectedSectionIds = Array.isArray(sectionIds)
    ? [...new Set(sectionIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))]
    : null
  if (selectedSectionIds?.length === 0) return new Map()
  const sectionFilter = selectedSectionIds
    ? `AND section.id IN (${selectedSectionIds.map(() => '?').join(', ')})`
    : 'AND (section.academic_term_id = ? OR section.academic_term_id IS NULL)'

  const [rows] = await executor.execute(
    `SELECT section.id AS sectionId, COUNT(DISTINCT student.id) AS studentCount
     FROM school_sections section
     JOIN students student ON student.school_id = section.school_id
       AND student.status = 'Active'
       AND LOWER(TRIM(COALESCE(student.section_status, '')))
         IN ('confirmed / enrolled', 'confirmed', 'enrolled')
       AND LOWER(TRIM(COALESCE(student.academic_status, '')))
         NOT IN ('transferred', 'transferred out', 'withdrawn')
       AND (student.enrollment_year_id = ?
         OR (student.enrollment_year_id IS NULL
           AND student.academic_year = ?))
       AND ${normalizedGradeSql("COALESCE(NULLIF(student.grade, ''), student.grade_level)")}
         = ${normalizedGradeSql('section.grade_level')}
       AND (student.section_id = section.id
         OR (student.section_id IS NULL
           AND ${normalizedSectionSql('student.section')}
             = ${normalizedSectionSql('section.section_name')}))
     JOIN users studentAccount ON studentAccount.id = student.user_id
       AND studentAccount.school_id = student.school_id
       AND studentAccount.role = 'Student' AND studentAccount.is_active = TRUE
     WHERE section.school_id = ? AND section.is_active = TRUE
       AND (section.academic_year_id = ?
         OR (section.academic_year_id IS NULL
           AND section.academic_year_label = ?))
       ${sectionFilter}
     GROUP BY section.id`,
    [
      period.academicYearId,
      period.academicYear,
      schoolId,
      period.academicYearId,
      period.academicYear,
      ...(selectedSectionIds || [period.termId]),
    ]
  )

  return new Map(rows.map((row) => [
    Number(row.sectionId),
    Number(row.studentCount),
  ]))
}
