function normalizedGradeSql(expression) {
  const value = `CONVERT(${expression} USING utf8mb4) COLLATE utf8mb4_unicode_ci`
  return `CONVERT(CASE UPPER(TRIM(${value}))
    WHEN '9' THEN 'Grade 9' WHEN 'GRADE 9' THEN 'Grade 9'
    WHEN '10' THEN 'Grade 10' WHEN 'GRADE 10' THEN 'Grade 10'
    WHEN '11' THEN 'Grade 11' WHEN 'GRADE 11' THEN 'Grade 11'
    WHEN '12' THEN 'Grade 12' WHEN 'GRADE 12' THEN 'Grade 12'
    ELSE TRIM(${value}) END USING utf8mb4) COLLATE utf8mb4_unicode_ci`
}

function normalizedSectionNameSql(expression) {
  return `REPLACE(UPPER(TRIM(CONVERT(${expression} USING utf8mb4) COLLATE utf8mb4_unicode_ci)), 'SECTION ', '')`
}

export async function getCurrentYearSectionAssignments(executor, schoolId, period) {
  if (!period) return []
  const studentGrade = normalizedGradeSql(
    `COALESCE(
      NULLIF(CONVERT(student.grade USING utf8mb4) COLLATE utf8mb4_unicode_ci,
        _utf8mb4'' COLLATE utf8mb4_unicode_ci),
      CONVERT(student.grade_level USING utf8mb4) COLLATE utf8mb4_unicode_ci)`
  )
  const historyGrade = normalizedGradeSql('history.grade_level')
  const candidateGrade = normalizedGradeSql('candidate.grade_level')
  const [rows] = await executor.execute(
    `SELECT student.id AS studentId, student.user_id AS userId,
            student.full_name AS name, student.gender,
            ${studentGrade} AS gradeLevel,
            student.section_status AS sectionStatus,
            student.academic_status AS academicStatus,
            student.promoted_from_year_id AS promotedFromYearId,
            student.status AS studentStatus,
            section.id AS sectionId, section.section_name AS sectionName,
            section.grade_level AS sectionGradeLevel, section.stream,
            homeroom.full_name AS homeroomTeacherName
     FROM students student
     LEFT JOIN school_sections directSection
       ON directSection.id = student.section_id
       AND directSection.school_id = student.school_id
       AND directSection.academic_year_id = ?
     LEFT JOIN school_sections section
       ON section.id = COALESCE(
         (SELECT candidate.id
          FROM school_sections candidate
          WHERE directSection.id IS NOT NULL
            AND candidate.school_id = student.school_id
            AND candidate.academic_year_id = ?
            AND candidate.is_active = TRUE
            AND ${normalizedGradeSql('candidate.grade_level')} = ${studentGrade}
            AND ${normalizedGradeSql('directSection.grade_level')} = ${studentGrade}
            AND ${normalizedSectionNameSql('candidate.section_name')} =
              ${normalizedSectionNameSql('directSection.section_name')}
            AND CONVERT(candidate.stream USING utf8mb4) COLLATE utf8mb4_unicode_ci
              <=> CONVERT(directSection.stream USING utf8mb4) COLLATE utf8mb4_unicode_ci
          ORDER BY (candidate.academic_term_id = ?) DESC,
                   candidate.academic_term_id DESC, candidate.id DESC
          LIMIT 1),
         (SELECT candidate.id
          FROM approved_student_term_summaries summary
          JOIN school_sections sourceSection
            ON sourceSection.id = summary.section_id
            AND sourceSection.school_id = summary.school_id
          JOIN school_sections candidate
            ON candidate.school_id = student.school_id
            AND candidate.academic_year_id = ?
            AND candidate.is_active = TRUE
            AND ${candidateGrade} = ${studentGrade}
            AND ${normalizedSectionNameSql('candidate.section_name')} =
              ${normalizedSectionNameSql('sourceSection.section_name')}
            AND CONVERT(candidate.stream USING utf8mb4) COLLATE utf8mb4_unicode_ci
              <=> CONVERT(sourceSection.stream USING utf8mb4) COLLATE utf8mb4_unicode_ci
          LEFT JOIN academic_terms summaryTerm
            ON summaryTerm.id = summary.term_id
            AND summaryTerm.school_id = summary.school_id
          WHERE summary.school_id = student.school_id
            AND summary.student_id = student.id
            AND summary.academic_year_id = ?
            AND ${normalizedGradeSql('summary.grade_level')} = ${studentGrade}
          ORDER BY (candidate.academic_term_id = ?) DESC,
                   summaryTerm.start_date DESC, candidate.id DESC
          LIMIT 1),
         (SELECT candidate.id
          FROM permanent_academic_records history
          LEFT JOIN section_result_submissions sourceSubmission
            ON sourceSubmission.id = history.source_submission_id
            AND sourceSubmission.school_id = history.school_id
          LEFT JOIN school_sections sourceSection
            ON sourceSection.id = sourceSubmission.section_id
            AND sourceSection.school_id = sourceSubmission.school_id
          JOIN school_sections candidate
            ON candidate.school_id = student.school_id
            AND candidate.academic_year_id = ?
            AND candidate.is_active = TRUE
            AND ${candidateGrade} = ${historyGrade}
            AND ${normalizedSectionNameSql('candidate.section_name')} =
              ${normalizedSectionNameSql('history.section_name')}
            AND (${studentGrade} NOT IN ('Grade 11', 'Grade 12')
              OR (sourceSection.id IS NOT NULL
                AND CONVERT(candidate.stream USING utf8mb4) COLLATE utf8mb4_unicode_ci
                  <=> CONVERT(sourceSection.stream USING utf8mb4) COLLATE utf8mb4_unicode_ci))
          WHERE history.school_id = student.school_id
            AND history.student_id = student.id
            AND history.academic_year_id = ?
            AND ${historyGrade} = ${studentGrade}
          ORDER BY CASE
                     WHEN LOWER(REPLACE(TRIM(COALESCE(history.semester, '')), ' ', ''))
                       IN ('semester2', 'term2', 'semister2') THEN 1
                     ELSE 0
                   END DESC,
                   history.id DESC, (candidate.academic_term_id = ?) DESC,
                   candidate.academic_term_id DESC, candidate.id DESC
          LIMIT 1)
       )
     LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
       AND homeroom.school_id = student.school_id
     WHERE student.school_id = ? AND student.status IN ('Active', 'Unassigned')
       AND LOWER(TRIM(COALESCE(student.academic_status, '')))
         NOT IN ('transferred', 'transferred out')
       AND LOWER(TRIM(COALESCE(student.section_status, '')))
         NOT IN ('transferred', 'transferred out')
       AND section.id IS NOT NULL
     ORDER BY section.section_name, student.full_name, student.user_id`,
    [period.academicYearId, period.academicYearId, period.termId,
      period.academicYearId, period.academicYearId, period.termId,
      period.academicYearId, period.academicYearId, period.termId, schoolId]
  )
  return rows.filter((row) => {
    const academicStatus = String(row.academicStatus || '').trim().toLowerCase()
    const sectionStatus = String(row.sectionStatus || '').trim().toLowerCase()
    return !['transferred', 'transferred out'].includes(academicStatus)
      && !['transferred', 'transferred out'].includes(sectionStatus)
  })
}

function normalizedGrade(value) {
  const normalized = String(value ?? '').trim().toLowerCase().replace(/^grade\s*/, '')
  return /^\d+$/.test(normalized) ? `grade ${Number(normalized)}` : normalized
}

function normalizedSectionName(value) {
  return String(value ?? '').trim().toLowerCase()
    .replace(/^section\s*/, '')
    .replace(/\s+/g, '')
}

export function isSameSectionAssignment(left, right) {
  return normalizedGrade(left?.gradeLevel) === normalizedGrade(right?.gradeLevel)
    && normalizedSectionName(left?.sectionName) === normalizedSectionName(right?.sectionName)
    && String(left?.stream ?? '').trim().toLowerCase()
      === String(right?.stream ?? '').trim().toLowerCase()
}
