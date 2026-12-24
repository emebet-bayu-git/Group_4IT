import { pool } from '../config/db.js'

const applyChanges = process.argv.includes('--apply')
const verifiedSectionStatuses = [
  'submitted_to_registrar',
  'submitted_to_principal',
  'approved_by_principal',
  'published',
]
const registrarWorkflowStatuses = [
  'FORWARDED_TO_REGISTRAR',
  'SUBMITTED_TO_REGISTRAR',
  'APPROVED',
  'LOCKED',
]

function gradeCountsSql(alias) {
  return `(
    SELECT COUNT(*)
    FROM student_grades grade
    WHERE grade.assignment_id = ${alias}.assignment_id
      AND grade.school_id = ${alias}.school_id
      AND grade.academic_year_id = ${alias}.academic_year_id
      AND grade.term_id = ${alias}.term_id
      AND grade.assessment_40 IS NOT NULL
      AND grade.final_60 IS NOT NULL
  )`
}

async function main() {
  const connection = await pool.getConnection()
  try {
    const [periods] = await connection.query(
      `SELECT school.id AS schoolId, year.id AS academicYearId,
              term.id AS termId, year.name AS academicYear, term.name AS semester
       FROM schools school
       JOIN academic_years year ON year.school_id = school.id AND year.is_active = TRUE
       JOIN academic_terms term ON term.school_id = school.id
         AND term.academic_year_id = year.id
         AND (term.is_active = TRUE OR term.is_current = TRUE)
       WHERE UPPER(COALESCE(NULLIF(school.name, ''), school.school_name)) = 'ENESSE'
         AND year.name IN ('2019 E.C', '2019/2020')
         AND term.name = 'Semester 1'`
    )
    if (periods.length !== 1) {
      throw new Error(`Expected one active ENESSE 2019 E.C Semester 1 period; found ${periods.length}. No changes made.`)
    }

    const period = periods[0]
    if (applyChanges) await connection.beginTransaction()

    const candidateQuery =
      `SELECT submission.id AS submissionId,
              submission.assignment_id AS assignmentId,
              submission.section_id AS sectionId,
              submission.status AS subjectStatus,
              submission.submitted_at AS subjectSubmittedAt,
              assignment.subject,
              teacher.full_name AS teacherName,
              section.grade_level AS gradeLevel,
              section.section_name AS sectionName,
              sectionSubmission.status AS sectionStatus,
              sectionSubmission.submitted_at AS sectionSubmittedAt,
              (SELECT COUNT(*)
               FROM student_grades grade
               WHERE grade.assignment_id = submission.assignment_id
                 AND grade.school_id = submission.school_id
                 AND grade.academic_year_id = submission.academic_year_id
                 AND grade.term_id = submission.term_id) AS gradeRows,
              ${gradeCountsSql('submission')} AS completeMarkRows
       FROM teacher_subject_result_submissions submission
       JOIN teacher_class_assignments assignment
         ON assignment.id = submission.assignment_id
         AND assignment.school_id = submission.school_id
         AND assignment.section_id = submission.section_id
       JOIN school_sections section
         ON section.id = submission.section_id
         AND section.school_id = submission.school_id
       JOIN users teacher ON teacher.id = assignment.teacher_id
         AND teacher.school_id = assignment.school_id
       LEFT JOIN section_result_submissions sectionSubmission
         ON sectionSubmission.section_id = submission.section_id
         AND sectionSubmission.school_id = submission.school_id
         AND sectionSubmission.academic_year_id = submission.academic_year_id
         AND sectionSubmission.term_id = submission.term_id
       WHERE submission.school_id = ?
         AND submission.academic_year_id = ?
         AND submission.term_id = ?
         AND REPLACE(REPLACE(UPPER(TRIM(section.grade_level)), 'GRADE', ''), ' ', '') = '9'
         AND REPLACE(REPLACE(UPPER(TRIM(section.section_name)), 'SECTION', ''), ' ', '') = 'A'
         AND submission.status IN (${registrarWorkflowStatuses.map(() => '?').join(', ')})
         AND (
           submission.submitted_at IS NULL
           OR ${gradeCountsSql('submission')} = 0
           OR sectionSubmission.id IS NULL
           OR sectionSubmission.status NOT IN (${verifiedSectionStatuses.map(() => '?').join(', ')})
           OR sectionSubmission.submitted_at IS NULL
         )
         AND NOT EXISTS (
           SELECT 1
           FROM section_result_submissions finalized
           JOIN section_result_approval_history approvalHistory
             ON approvalHistory.submission_id = finalized.id
             AND approvalHistory.school_id = finalized.school_id
           WHERE finalized.section_id = submission.section_id
             AND finalized.school_id = submission.school_id
             AND finalized.academic_year_id = submission.academic_year_id
             AND finalized.term_id = submission.term_id
             AND finalized.status IN ('approved_by_principal', 'published')
             AND finalized.approved_by IS NOT NULL
             AND finalized.approved_at IS NOT NULL
             AND (finalized.status <> 'published' OR (
               finalized.published_at IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM permanent_academic_records archived
                 WHERE archived.source_submission_id = finalized.id
                   AND archived.school_id = finalized.school_id
               )
             ))
         )
       ORDER BY section.grade_level, section.section_name, assignment.subject, teacher.full_name
      `
    const parameters = [
      period.schoolId,
      period.academicYearId,
      period.termId,
      ...registrarWorkflowStatuses,
      ...verifiedSectionStatuses,
    ]
    const [rows] = await connection.execute(
      `${candidateQuery}${applyChanges ? ' FOR UPDATE' : ''}`,
      parameters
    )
    const finalizedQuery =
      `SELECT subjectSubmission.id AS submissionId,
              subjectSubmission.assignment_id AS assignmentId,
              subjectSubmission.section_id AS sectionId,
              subjectSubmission.status AS subjectStatus,
              sectionSubmission.status AS sectionStatus,
              sectionSubmission.approved_at AS approvedAt,
              sectionSubmission.published_at AS publishedAt
       FROM teacher_subject_result_submissions subjectSubmission
       JOIN section_result_submissions sectionSubmission
         ON sectionSubmission.section_id = subjectSubmission.section_id
         AND sectionSubmission.school_id = subjectSubmission.school_id
         AND sectionSubmission.academic_year_id = subjectSubmission.academic_year_id
         AND sectionSubmission.term_id = subjectSubmission.term_id
       JOIN school_sections section
         ON section.id = subjectSubmission.section_id
         AND section.school_id = subjectSubmission.school_id
       JOIN section_result_approval_history approvalHistory
         ON approvalHistory.submission_id = sectionSubmission.id
         AND approvalHistory.school_id = sectionSubmission.school_id
       WHERE subjectSubmission.school_id = ?
         AND subjectSubmission.academic_year_id = ?
         AND subjectSubmission.term_id = ?
         AND REPLACE(REPLACE(UPPER(TRIM(section.grade_level)), 'GRADE', ''), ' ', '') = '9'
         AND REPLACE(REPLACE(UPPER(TRIM(section.section_name)), 'SECTION', ''), ' ', '') = 'A'
         AND subjectSubmission.status <> 'LOCKED'
         AND sectionSubmission.status IN ('approved_by_principal', 'published')
         AND sectionSubmission.approved_by IS NOT NULL
         AND sectionSubmission.approved_at IS NOT NULL
         AND (sectionSubmission.status <> 'published' OR (
           sectionSubmission.published_at IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM permanent_academic_records archived
             WHERE archived.source_submission_id = sectionSubmission.id
               AND archived.school_id = sectionSubmission.school_id
           )
         ))
       ORDER BY subjectSubmission.section_id, subjectSubmission.assignment_id
       ${applyChanges ? 'FOR UPDATE' : ''}`
    const [finalizedRows] = await connection.execute(finalizedQuery, [
      period.schoolId,
      period.academicYearId,
      period.termId,
    ])

    console.log(JSON.stringify({
      mode: applyChanges ? 'apply' : 'dry-run',
      period,
      candidates: rows,
      finalizedSubjectCandidates: finalizedRows,
    }, null, 2))

    if (applyChanges) {
      for (const row of rows) {
        const hasSubmittedMarks = Number(row.completeMarkRows) > 0
          && row.subjectSubmittedAt !== null
        const nextStatus = hasSubmittedMarks ? 'SUBMITTED_TO_UNIT_LEADER' : 'DRAFT'
        const [result] = await connection.execute(
          `UPDATE teacher_subject_result_submissions
           SET status = ?, submitted_at = ?
           WHERE id = ? AND school_id = ? AND academic_year_id = ? AND term_id = ?
             AND status = ?`,
          [
            nextStatus,
            nextStatus === 'DRAFT' ? null : row.subjectSubmittedAt,
            row.submissionId,
            period.schoolId,
            period.academicYearId,
            period.termId,
            row.subjectStatus,
          ]
        )
        if (result.affectedRows !== 1) {
          throw new Error(`Workflow row ${row.submissionId} changed while repairing; transaction rolled back.`)
        }
      }
      for (const row of finalizedRows) {
        const [result] = await connection.execute(
          `UPDATE teacher_subject_result_submissions subjectSubmission
           JOIN section_result_submissions sectionSubmission
             ON sectionSubmission.section_id = subjectSubmission.section_id
             AND sectionSubmission.school_id = subjectSubmission.school_id
             AND sectionSubmission.academic_year_id = subjectSubmission.academic_year_id
             AND sectionSubmission.term_id = subjectSubmission.term_id
           JOIN section_result_approval_history approvalHistory
             ON approvalHistory.submission_id = sectionSubmission.id
             AND approvalHistory.school_id = sectionSubmission.school_id
           SET subjectSubmission.status = 'LOCKED'
           WHERE subjectSubmission.id = ?
             AND subjectSubmission.school_id = ?
             AND subjectSubmission.academic_year_id = ?
             AND subjectSubmission.term_id = ?
             AND subjectSubmission.status = ?
             AND sectionSubmission.status IN ('approved_by_principal', 'published')
             AND sectionSubmission.approved_by IS NOT NULL
             AND sectionSubmission.approved_at IS NOT NULL
             AND (sectionSubmission.status <> 'published' OR (
               sectionSubmission.published_at IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM permanent_academic_records archived
                 WHERE archived.source_submission_id = sectionSubmission.id
                   AND archived.school_id = sectionSubmission.school_id
               )
             ))`,
          [
            row.submissionId,
            period.schoolId,
            period.academicYearId,
            period.termId,
            row.subjectStatus,
          ]
        )
        if (result.affectedRows !== 1) {
          throw new Error(`Finalized workflow row ${row.submissionId} changed while repairing; transaction rolled back.`)
        }
      }

      const [remaining] = await connection.execute(
        candidateQuery,
        parameters
      )
      if (remaining.length) {
        throw new Error(`The repair left ${remaining.length} false Registrar-lock row(s); transaction rolled back.`)
      }
      const [remainingFinalized] = await connection.execute(finalizedQuery, [
        period.schoolId,
        period.academicYearId,
        period.termId,
      ])
      if (remainingFinalized.length) {
        throw new Error(`The repair left ${remainingFinalized.length} approved subject row(s) unlocked; transaction rolled back.`)
      }
      await connection.commit()
      console.log(JSON.stringify({
        repairedRows: rows.length,
        lockedFinalizedRows: finalizedRows.length,
        remainingWorkflowRows: remaining.length,
        remainingFinalizedRows: remainingFinalized.length,
      }))
    }
  } catch (error) {
    if (applyChanges) await connection.rollback()
    throw error
  } finally {
    connection.release()
    await pool.end()
  }
}

main().catch((error) => {
  console.error(`[teacher-marks-workflow-repair] ${error.message}`)
  process.exitCode = 1
})
