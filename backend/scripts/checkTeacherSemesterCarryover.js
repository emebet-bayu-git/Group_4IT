import { pool } from '../config/db.js'

function readOption(name) {
  const argument = process.argv.slice(2).find((value) => value.startsWith(`--${name}=`))
  return argument?.slice(name.length + 3)
}

function getYearNumber(label) {
  return /^\s*(\d{4})/.exec(label)?.[1] ?? null
}

async function main() {
  const schoolId = Number(readOption('school-id') || 4)
  const requestedYearId = readOption('academic-year-id')
  const requestedYear = readOption('academic-year') || '2019 E.C'
  if (!Number.isSafeInteger(schoolId) || schoolId < 1) {
    throw new Error('Provide a valid --school-id.')
  }

  const yearQuery = requestedYearId
    ? `SELECT id, name FROM academic_years WHERE school_id = ? AND id = ?`
    : `SELECT id, name FROM academic_years
       WHERE school_id = ? AND (name = ? OR name LIKE ?)`
  const yearValues = requestedYearId
    ? [schoolId, Number(requestedYearId)]
    : [schoolId, requestedYear, `${getYearNumber(requestedYear) || requestedYear}%`]
  const [years] = await pool.execute(yearQuery, yearValues)
  if (years.length !== 1) {
    throw new Error(`Expected one academic year for school ${schoolId}; found ${years.length}. Use --academic-year-id=<id> to disambiguate.`)
  }
  const year = years[0]

  const [terms] = await pool.execute(
    `SELECT id, name, is_active AS isActive, is_current AS isCurrent
     FROM academic_terms
     WHERE school_id = ? AND academic_year_id = ?
     ORDER BY start_date, id`,
    [schoolId, year.id]
  )

  const [sections] = await pool.execute(
    `SELECT section.academic_term_id AS termId, term.name AS semester,
            COUNT(*) AS sectionCount
     FROM school_sections section
     LEFT JOIN academic_terms term ON term.id = section.academic_term_id
       AND term.school_id = section.school_id
     WHERE section.school_id = ? AND section.is_active = TRUE
       AND (section.academic_year_id = ? OR (
         section.academic_year_id IS NULL
         AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
       ))
     GROUP BY section.academic_term_id, term.name
     ORDER BY section.academic_term_id`,
    [schoolId, year.id, year.name]
  )

  const assignmentSources = [
    {
      name: 'teacher_class_assignments',
      sql: `SELECT section.academic_term_id AS termId, term.name AS semester,
                   COUNT(DISTINCT assignment.id) AS assignmentCount
            FROM teacher_class_assignments assignment
            JOIN school_sections section ON section.id = assignment.section_id
              AND section.school_id = assignment.school_id
            LEFT JOIN academic_terms term ON term.id = section.academic_term_id
              AND term.school_id = section.school_id
            WHERE assignment.school_id = ? AND assignment.teacher_id IS NOT NULL
              AND section.is_active = TRUE
              AND (section.academic_year_id = ? OR (
                section.academic_year_id IS NULL
                AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
              ))
            GROUP BY section.academic_term_id, term.name`,
    },
    {
      name: 'section_subject_teachers',
      sql: `SELECT section.academic_term_id AS termId, term.name AS semester,
                   COUNT(DISTINCT assignment.id) AS assignmentCount
            FROM section_subject_teachers assignment
            JOIN school_sections section ON section.id = assignment.section_id
              AND section.school_id = assignment.school_id
            LEFT JOIN academic_terms term ON term.id = section.academic_term_id
              AND term.school_id = section.school_id
            WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
              AND assignment.teacher_id IS NOT NULL AND section.is_active = TRUE
              AND (section.academic_year_id = assignment.academic_year_id OR (
                section.academic_year_id IS NULL
                AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
              ))
            GROUP BY section.academic_term_id, term.name`,
    },
    {
      name: 'teacher_subject_assignments',
      sql: `SELECT section.academic_term_id AS termId, term.name AS semester,
                   COUNT(DISTINCT assignment.id) AS assignmentCount
            FROM teacher_subject_assignments assignment
            JOIN school_sections section ON section.id = assignment.section_id
              AND section.school_id = assignment.school_id
            LEFT JOIN academic_terms term ON term.id = section.academic_term_id
              AND term.school_id = section.school_id
            WHERE assignment.school_id = ? AND section.is_active = TRUE
              AND (section.academic_year_id = ? OR (
                section.academic_year_id IS NULL
                AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
              ))
            GROUP BY section.academic_term_id, term.name`,
    },
    {
      name: 'homeroom_assignments',
      sql: `SELECT section.academic_term_id AS termId, term.name AS semester,
                   COUNT(*) AS assignmentCount
            FROM school_sections section
            LEFT JOIN academic_terms term ON term.id = section.academic_term_id
              AND term.school_id = section.school_id
            WHERE section.school_id = ? AND section.homeroom_teacher_id IS NOT NULL
              AND section.is_active = TRUE
              AND (section.academic_year_id = ? OR (
                section.academic_year_id IS NULL
                AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
              ))
            GROUP BY section.academic_term_id, term.name`,
    },
    {
      name: 'unit_leader_section_assignments',
      sql: `SELECT section.academic_term_id AS termId, term.name AS semester,
                   COUNT(DISTINCT assignment.id) AS assignmentCount
            FROM unit_leader_section_assignments assignment
            JOIN school_sections section ON section.id = assignment.section_id
              AND section.school_id = assignment.school_id
            LEFT JOIN academic_terms term ON term.id = section.academic_term_id
              AND term.school_id = section.school_id
            WHERE assignment.school_id = ? AND section.is_active = TRUE
              AND (section.academic_year_id = ? OR (
                section.academic_year_id IS NULL
                AND (section.academic_year_label IS NULL OR section.academic_year_label = ?)
              ))
            GROUP BY section.academic_term_id, term.name`,
    },
  ]

  const sources = {}
  for (const source of assignmentSources) {
    const [rows] = await pool.execute(source.sql, [schoolId, year.id, year.name])
    sources[source.name] = rows
  }

  console.log(JSON.stringify({
    schoolId,
    academicYear: year,
    semesters: terms,
    activeSectionsBySemester: sections,
    assignmentsBySourceAndSemester: sources,
    writesPerformed: 0,
  }, null, 2))
}

try {
  await main()
} finally {
  await pool.end()
}
