import { pool } from './db.js'
import { evaluateAnnualPromotion } from '../../shared/promotionRules.js'

async function ensureColumn(table, column, definition) {
  const [rows] = await pool.execute(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?
     LIMIT 1`,
    [table, column]
  )
  if (!rows.length) {
    await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`)
  }
}

async function ensureNullableColumn(table, column, definition) {
  const [rows] = await pool.execute(
    `SELECT is_nullable AS isNullable FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?
     LIMIT 1`,
    [table, column]
  )
  if (rows[0]?.isNullable !== 'YES') {
    await pool.query(`ALTER TABLE \`${table}\` MODIFY COLUMN \`${column}\` ${definition}`)
  }
}

async function hasColumn(table, column) {
  const [rows] = await pool.execute(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?
     LIMIT 1`,
    [table, column]
  )
  return rows.length > 0
}

async function ensureForeignKey(table, constraint, ddl) {
  const [rows] = await pool.execute(
    `SELECT 1 FROM information_schema.referential_constraints
     WHERE constraint_schema = DATABASE() AND table_name = ? AND constraint_name = ?
     LIMIT 1`,
    [table, constraint]
  )
  if (!rows.length) await pool.query(ddl)
}

async function ensureIndex(table, indexName, columns) {
  const [indexes] = await pool.execute(
    `SELECT index_name AS indexName,
            GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS indexColumns
     FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = ?
     GROUP BY index_name`,
    [table]
  )
  const existing = indexes.find((index) => index.indexName === indexName)
  const desiredSignature = columns.join(',')
  if (existing?.indexColumns === desiredSignature) return
  if (existing) throw new Error(`Index "${indexName}" on "${table}" has an unexpected definition.`)
  await pool.query(
    `ALTER TABLE \`${table}\` ADD INDEX \`${indexName}\` (${columns.map((column) => `\`${column}\``).join(', ')})`
  )
}

function verifiedPrincipalApprovalSql(submissionAlias) {
  return `(
    ${submissionAlias}.status IN ('approved_by_principal', 'published')
    AND ${submissionAlias}.approved_by IS NOT NULL
    AND ${submissionAlias}.approved_at IS NOT NULL
    AND ${submissionAlias}.approved_by_role IN ('Principal', 'Vice Principal')
    AND EXISTS (
      SELECT 1 FROM section_result_approval_history approvalHistory
      WHERE approvalHistory.submission_id = ${submissionAlias}.id
        AND approvalHistory.school_id = ${submissionAlias}.school_id
        AND approvalHistory.approved_by_user_id = ${submissionAlias}.approved_by
        AND approvalHistory.approved_by_role = ${submissionAlias}.approved_by_role
        AND approvalHistory.approved_at IS NOT NULL
    )
    AND EXISTS (
      SELECT 1 FROM activity_logs approvalEvent
      WHERE approvalEvent.action = 'result_approval.approved'
        AND approvalEvent.module = 'evaluations'
        AND approvalEvent.actor_id = ${submissionAlias}.approved_by
        AND approvalEvent.actor_role = ${submissionAlias}.approved_by_role
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(approvalEvent.details, '$.submissionId')) AS UNSIGNED)
          = ${submissionAlias}.id
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(approvalEvent.details, '$.schoolId')) AS UNSIGNED)
          = ${submissionAlias}.school_id
    )
    AND (${submissionAlias}.status <> 'published' OR (
      ${submissionAlias}.published_by IS NOT NULL
      AND ${submissionAlias}.published_at IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM permanent_academic_records archived
        WHERE archived.source_submission_id = ${submissionAlias}.id
          AND archived.school_id = ${submissionAlias}.school_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM permanent_academic_records archivedMismatch
        WHERE archivedMismatch.source_submission_id = ${submissionAlias}.id
          AND archivedMismatch.school_id = ${submissionAlias}.school_id
          AND (archivedMismatch.approved_by IS NULL
            OR archivedMismatch.approved_by <> ${submissionAlias}.approved_by
            OR archivedMismatch.approved_by_role IS NULL
            OR archivedMismatch.approved_by_role <> ${submissionAlias}.approved_by_role)
      )
    ))
  )`
}

async function ensureSchoolScopedUniqueIndex(table, indexName, columns, legacyColumns) {
  const [indexes] = await pool.execute(
    `SELECT index_name AS indexName, non_unique AS nonUnique,
            GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS indexColumns
     FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = ?
     GROUP BY index_name, non_unique`,
    [table]
  )
  const legacySignatures = Array.isArray(legacyColumns[0])
    ? legacyColumns.map((signature) => signature.join(','))
    : [legacyColumns.join(',')]
  for (const index of indexes) {
    if (Number(index.nonUnique) === 0 && legacySignatures.includes(index.indexColumns)) {
      if (table === 'school_grade_curriculum') {
        await ensureIndex(table, 'idx_school_grade_curriculum_school', ['school_id'])
      }
      await pool.query(`ALTER TABLE \`${table}\` DROP INDEX \`${index.indexName}\``)
    }
  }
  const desiredSignature = columns.join(',')
  const [updatedIndexes] = await pool.execute(
    `SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS indexColumns
     FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? AND non_unique = 0
     GROUP BY index_name`,
    [table, indexName]
  )
  if (updatedIndexes[0]?.indexColumns !== desiredSignature) {
    await pool.query(`ALTER TABLE \`${table}\` ADD UNIQUE KEY \`${indexName}\` (${columns.map((column) => `\`${column}\``).join(', ')})`)
  }
}

const normalizeSemesterName = (name) => String(name || '')
  .trim()
  .replace(/^(?:term|semister)\s*/i, 'Semester ')
  .toLowerCase()
const normalizeGradeSql = (expression) =>
  `REPLACE(REPLACE(UPPER(TRIM(${expression})), 'GRADE', ''), ' ', '')`


async function backfillApprovedStudentTermSummaries() {
  const [submissions] = await pool.execute(
    `SELECT submission.id AS submissionId, submission.school_id AS schoolId,
            submission.section_id AS sectionId,
            submission.academic_year_id AS academicYearId,
            submission.term_id AS termId,
            COALESCE(submission.approved_at, submission.published_at, submission.submitted_at, CURRENT_TIMESTAMP) AS approvedAt,
            section.grade_level AS gradeLevel, section.section_name AS sectionName
     FROM section_result_submissions submission
     JOIN school_sections section ON section.id = submission.section_id
     WHERE submission.status IN ('approved', 'approved_by_principal', 'published')
       AND EXISTS (
         SELECT 1 FROM teacher_class_assignments assignment
         JOIN student_grades grade ON grade.assignment_id = assignment.id
           AND grade.school_id = assignment.school_id
           AND grade.academic_year_id = submission.academic_year_id
           AND grade.term_id = submission.term_id
         WHERE assignment.school_id = submission.school_id
           AND assignment.section_id = submission.section_id
           AND NOT EXISTS (
             SELECT 1 FROM approved_student_term_summaries summary
             WHERE summary.submission_id = submission.id
               AND summary.student_id = grade.student_id
           )
       )`
  )
  for (const submission of submissions) {
    const [averages] = await pool.execute(
      `SELECT grade.student_id AS studentId, AVG(grade.total_100) AS average
       FROM teacher_class_assignments assignment
       JOIN student_grades grade ON grade.assignment_id = assignment.id
         AND grade.school_id = assignment.school_id
         AND grade.academic_year_id = ? AND grade.term_id = ?
       WHERE assignment.school_id = ? AND assignment.section_id = ?
       GROUP BY grade.student_id`,
      [submission.academicYearId, submission.termId, submission.schoolId, submission.sectionId]
    )
    averages.sort((left, right) => Number(right.average) - Number(left.average))
    let previousAverage = null
    let previousRank = 0
    for (let index = 0; index < averages.length; index += 1) {
      const item = averages[index]
      const average = Math.round(Number(item.average) * 100) / 100
      if (average !== previousAverage) previousRank = index + 1
      previousAverage = average
      await pool.execute(
        `INSERT IGNORE INTO approved_student_term_summaries
          (school_id, student_id, section_id, submission_id, academic_year_id, term_id,
           grade_level, section_name, average_100, section_rank, approved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [submission.schoolId, item.studentId, submission.sectionId, submission.submissionId,
          submission.academicYearId, submission.termId, submission.gradeLevel,
          submission.sectionName, average, previousRank, submission.approvedAt]
      )
    }
  }

  const [incompleteAnnualGroups] = await pool.execute(
    `SELECT DISTINCT summary.school_id AS schoolId,
            summary.academic_year_id AS academicYearId,
            summary.grade_level AS gradeLevel,
            section.stream AS stream
     FROM approved_student_term_summaries summary
     JOIN academic_terms term ON term.id = summary.term_id
       AND term.school_id = summary.school_id
     JOIN school_sections section ON section.id = summary.section_id
       AND section.school_id = summary.school_id
     WHERE LOWER(REPLACE(term.name, ' ', '')) IN ('semester2', 'term2', 'semister2')
       AND summary.annual_average_100 IS NULL
       AND (${normalizeGradeSql('summary.grade_level')} NOT IN ('11', '12') OR section.stream IS NOT NULL)
       AND EXISTS (
         SELECT 1 FROM approved_student_term_summaries firstTerm
         JOIN academic_terms firstSemester ON firstSemester.id = firstTerm.term_id
         JOIN school_sections firstSection ON firstSection.id = firstTerm.section_id
           AND firstSection.school_id = firstTerm.school_id
         WHERE firstTerm.school_id = summary.school_id
           AND firstTerm.academic_year_id = summary.academic_year_id
           AND ${normalizeGradeSql('firstTerm.grade_level')} = ${normalizeGradeSql('summary.grade_level')}
           AND (${normalizeGradeSql('summary.grade_level')} NOT IN ('11', '12')
             OR firstSection.stream <=> section.stream)
           AND LOWER(REPLACE(firstSemester.name, ' ', '')) IN ('semester1', 'term1', 'semister1')
       )`
  )
  for (const group of incompleteAnnualGroups) {
    const [terms] = await pool.execute(
      `SELECT id, name FROM academic_terms
       WHERE school_id = ? AND academic_year_id = ?`,
      [group.schoolId, group.academicYearId]
    )
    const semester1 = terms.find((term) => normalizeSemesterName(term.name) === 'semester 1')
    const semester2 = terms.find((term) => normalizeSemesterName(term.name) === 'semester 2')
    if (!semester1 || !semester2) continue
    const [summaries] = await pool.execute(
      `SELECT summary.student_id AS studentId, summary.term_id AS termId,
              summary.section_id AS sectionId, summary.average_100 AS average,
              summary.section_name AS sectionName
       FROM approved_student_term_summaries summary
       JOIN school_sections section ON section.id = summary.section_id
         AND section.school_id = summary.school_id
       WHERE summary.school_id = ? AND summary.academic_year_id = ?
         AND ${normalizeGradeSql('summary.grade_level')} = ${normalizeGradeSql('?')}
         AND summary.term_id IN (?, ?)
         AND section.stream <=> ?`,
      [group.schoolId, group.academicYearId, group.gradeLevel, semester1.id, semester2.id,
        group.stream]
    )
    const annualByStudent = new Map()
    for (const summary of summaries) {
      const item = annualByStudent.get(Number(summary.studentId)) || {}
      if (Number(summary.termId) === Number(semester1.id)) {
        item.semester1 = Number(summary.average)
        item.semester1SectionId = Number(summary.sectionId)
      }
      else {
        item.semester2 = Number(summary.average)
        item.sectionName = summary.sectionName
        item.sectionId = Number(summary.sectionId)
      }
      annualByStudent.set(Number(summary.studentId), item)
    }
    const studentIds = [...annualByStudent.keys()]
    const studentPlaceholders = studentIds.map(() => '?').join(', ')
    const sectionIds = [...new Set([...annualByStudent.values()]
      .flatMap((item) => [item.sectionId, item.semester1SectionId]).filter(Boolean))]
    const sectionPlaceholders = sectionIds.map(() => '?').join(', ')
    const [expectedSubjects] = sectionIds.length
      ? await pool.execute(
        `SELECT assignment.section_id AS sectionId, subject.id AS subjectId,
                subject.name
         FROM section_subject_teachers assignment
         JOIN school_subjects subject ON subject.id = assignment.subject_id
           AND subject.school_id = assignment.school_id
         WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
           AND assignment.section_id IN (${sectionPlaceholders})`,
        [group.schoolId, group.academicYearId, ...sectionIds]
      )
      : [[]]
    const expectedSubjectsBySection = new Map()
    for (const subject of expectedSubjects) {
      const subjects = expectedSubjectsBySection.get(Number(subject.sectionId)) || new Map()
      subjects.set(Number(subject.subjectId), {
        subjectId: Number(subject.subjectId),
        name: subject.name,
      })
      expectedSubjectsBySection.set(Number(subject.sectionId), subjects)
    }
    const [scoreRows] = studentIds.length
      ? await pool.execute(
        `SELECT grade.student_id AS studentId, grade.term_id AS termId,
                subject.id AS subjectId, assignment.subject, grade.total_100 AS total
         FROM student_grades grade
         JOIN teacher_class_assignments assignment
           ON assignment.id = grade.assignment_id AND assignment.school_id = grade.school_id
         JOIN school_subjects subject ON subject.school_id = assignment.school_id
           AND subject.name COLLATE utf8mb4_unicode_ci = assignment.subject COLLATE utf8mb4_unicode_ci
         JOIN school_sections section
           ON section.id = assignment.section_id AND section.school_id = assignment.school_id
         JOIN approved_student_term_summaries scoreSummary
           ON scoreSummary.school_id = grade.school_id
           AND scoreSummary.student_id = grade.student_id
           AND scoreSummary.academic_year_id = grade.academic_year_id
           AND scoreSummary.term_id = grade.term_id
           AND scoreSummary.section_id = assignment.section_id
         WHERE grade.school_id = ? AND grade.academic_year_id = ?
           AND grade.term_id IN (?, ?)
           AND ${normalizeGradeSql('section.grade_level')} = ${normalizeGradeSql('?')}
           AND section.stream <=> ? AND grade.student_id IN (${studentPlaceholders})`,
        [group.schoolId, group.academicYearId, semester1.id, semester2.id,
          group.gradeLevel, group.stream, ...studentIds]
      )
      : [[]]
    const marksByStudent = new Map()
    for (const row of scoreRows) {
      const subjectsById = marksByStudent.get(Number(row.studentId)) || new Map()
      const marks = subjectsById.get(Number(row.subjectId)) || {}
      if (Number(row.termId) === Number(semester1.id)) marks.semester1 = Number(row.total)
      else marks.semester2 = Number(row.total)
      subjectsById.set(Number(row.subjectId), marks)
      marksByStudent.set(Number(row.studentId), subjectsById)
    }
    const bySection = new Map()
    for (const [studentId, item] of annualByStudent) {
      if (!Number.isFinite(item.semester1) || !Number.isFinite(item.semester2)) continue
      const expectedById = new Map([
        ...(expectedSubjectsBySection.get(Number(item.semester1SectionId))?.entries() || []),
        ...(expectedSubjectsBySection.get(Number(item.sectionId))?.entries() || []),
      ])
      const subjects = [...expectedById.values()]
      const marksBySubjectId = marksByStudent.get(studentId) || new Map()
      const decision = evaluateAnnualPromotion(subjects.map((subject) => ({
        ...subject,
        semester1: marksBySubjectId.get(Number(subject.subjectId))?.semester1 ?? null,
        semester2: marksBySubjectId.get(Number(subject.subjectId))?.semester2 ?? null,
      })))
      if (!decision.complete) continue
      const sectionAverages = bySection.get(item.sectionId) || []
      sectionAverages.push({
        studentId,
        average: decision.average,
        promotionStatus: decision.promotionStatus,
        sectionId: Number(item.sectionId),
      })
      bySection.set(item.sectionId, sectionAverages)
    }
    for (const [sectionId, sectionAverages] of bySection) {
      sectionAverages.sort((left, right) => right.average - left.average)
      let previousAverage = null
      let previousRank = 0
      for (let index = 0; index < sectionAverages.length; index += 1) {
        const item = sectionAverages[index]
        if (item.average !== previousAverage) previousRank = index + 1
        previousAverage = item.average
        await pool.execute(
          `UPDATE approved_student_term_summaries
           SET annual_average_100 = ?, annual_rank = ?,
               promotion_status = COALESCE(?, promotion_status)
           WHERE school_id = ? AND student_id = ? AND academic_year_id = ?
             AND term_id = ? AND section_id = ?`,
          [item.average, previousRank, item.promotionStatus,
            group.schoolId, item.studentId, group.academicYearId, semester2.id, sectionId]
        )
      }
    }
  }
}

export async function ensureAdminWorkspaceSchema() {
  const [databaseRows] = await pool.query('SELECT DATABASE() AS databaseName')
  const databaseName = databaseRows[0]?.databaseName
  if (!databaseName) throw new Error('No MySQL database is selected. Set DB_NAME in backend/.env.')

  const [userTable] = await pool.execute(
    `SELECT 1 FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name = 'users' LIMIT 1`
  )
  if (!userTable.length) {
    throw new Error(`The "${databaseName}" database has no users table. Import backend/schema.sql first.`)
  }
  await ensureColumn('users', 'is_active', 'BOOLEAN NOT NULL DEFAULT TRUE')
  await ensureColumn('users', 'failed_login_attempts', 'INT UNSIGNED NOT NULL DEFAULT 0')
  await ensureColumn('users', 'locked_until', 'DATETIME NULL')
  await ensureColumn('users', 'password_changed_at', 'DATETIME NULL')
  await ensureColumn('users', 'must_change_password', 'BOOLEAN NOT NULL DEFAULT FALSE')
  await pool.query('ALTER TABLE users MODIFY must_change_password BOOLEAN NOT NULL DEFAULT TRUE')
  await ensureColumn('users', 'token_version', 'INT UNSIGNED NOT NULL DEFAULT 0')
  await ensureColumn('users', 'registration_source', "ENUM('admin', 'registrar', 'pending') NOT NULL DEFAULT 'pending'")
  await ensureColumn('users', 'registered_by', 'INT NULL')
  await ensureColumn('users', 'school_id', 'INT NULL')
  await ensureColumn('users', 'username', 'VARCHAR(60) NULL')
  await ensureColumn('users', 'employee_id', 'VARCHAR(50) NULL')
  await ensureColumn('users', 'gender', "ENUM('Female', 'Male') NULL")
  await ensureColumn('users', 'section', 'VARCHAR(30) NULL')
  await ensureColumn('users', 'department', 'VARCHAR(100) NULL')
  await ensureColumn('users', 'subjects', 'TEXT NULL')
  await ensureColumn('users', 'previous_role', "ENUM('Teacher','Registrar') NULL")
  await ensureColumn('users', 'student_number', 'VARCHAR(50) NULL')
  await ensureColumn('users', 'signature_url', 'VARCHAR(500) NULL')
  await pool.execute("UPDATE users SET must_change_password = FALSE WHERE role = 'Super Admin'")
  await pool.execute("UPDATE users SET role = 'Principal' WHERE role = 'Headmaster'")
  await pool.query(`ALTER TABLE users MODIFY role ENUM(
    'Super Admin',
    'School Admin',
    'Registrar',
    'Principal',
    'Vice Principal',
    'Supervisor',
    'Unit Leader',
    'Teacher',
    'Student'
  ) NOT NULL`)
  await pool.query(`CREATE TABLE IF NOT EXISTS user_roles (
    user_id INT NOT NULL,
    role VARCHAR(40) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    assigned_by INT NULL,
    assigned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, role),
    INDEX idx_user_roles_active_role (role, is_active, user_id)
  ) ENGINE=InnoDB`)
  await pool.execute(
    `INSERT INTO user_roles (user_id, role, is_active)
     SELECT id, role, TRUE FROM users WHERE role IS NOT NULL
     ON DUPLICATE KEY UPDATE is_active = TRUE`
  )
  await pool.execute(
    `UPDATE user_roles assignedRole
     JOIN users account ON account.id = assignedRole.user_id
     SET assignedRole.is_active = FALSE
     WHERE assignedRole.is_active = TRUE
       AND assignedRole.role COLLATE utf8mb4_unicode_ci
         = account.previous_role COLLATE utf8mb4_unicode_ci
       AND assignedRole.role COLLATE utf8mb4_unicode_ci
         <> account.role COLLATE utf8mb4_unicode_ci
       AND assignedRole.assigned_by IS NULL`
  )
  const hadSchoolName = await hasColumn('schools', 'name')
  const hadSchoolCode = await hasColumn('schools', 'code')
  const hadSchoolActiveFlag = await hasColumn('schools', 'is_active')
  const hadSchoolContact = await hasColumn('schools', 'contact')
  const hadSchoolStampUrl = await hasColumn('schools', 'stamp_url')
  const hadSchoolLogoUrl = await hasColumn('schools', 'logo_url')
  await pool.query(`CREATE TABLE IF NOT EXISTS schools (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    code VARCHAR(50) NOT NULL UNIQUE,
    status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    address VARCHAR(255) NULL,
    region VARCHAR(100) NULL,
    zone VARCHAR(100) NULL,
    wereda VARCHAR(100) NULL,
    contact VARCHAR(255) NULL,
    stamp_url VARCHAR(500) NULL,
    school_stamp_url VARCHAR(500) NULL,
    logo_url VARCHAR(500) NULL,
    contact_details VARCHAR(255) NULL,
    stamp_path VARCHAR(500) NULL,
    logo_path VARCHAR(500) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`)
  await ensureColumn('schools', 'id', 'INT NOT NULL AUTO_INCREMENT UNIQUE')
  await ensureColumn('schools', 'name', 'VARCHAR(150) NULL')
  await ensureColumn('schools', 'code', 'VARCHAR(50) NULL')
  await ensureColumn('schools', 'is_active', 'BOOLEAN NOT NULL DEFAULT TRUE')
  await ensureColumn('schools', 'contact', 'VARCHAR(255) NULL')
  await ensureColumn('schools', 'stamp_url', 'VARCHAR(500) NULL')
  await ensureColumn('schools', 'school_stamp_url', 'VARCHAR(500) NULL')
  await ensureColumn('schools', 'logo_url', 'VARCHAR(500) NULL')
  await ensureColumn('schools', 'created_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP')
  await ensureColumn('schools', 'status', "ENUM('active', 'inactive') NOT NULL DEFAULT 'active'")
  await ensureColumn('schools', 'address', 'VARCHAR(255) NULL')
  await ensureColumn('schools', 'region', 'VARCHAR(100) NULL')
  await ensureColumn('schools', 'zone', 'VARCHAR(100) NULL')
  await ensureColumn('schools', 'wereda', 'VARCHAR(100) NULL')
  await ensureColumn('schools', 'contact_details', 'VARCHAR(255) NULL')
  await ensureColumn('schools', 'stamp_path', 'VARCHAR(500) NULL')
  await ensureColumn('schools', 'logo_path', 'VARCHAR(500) NULL')
  await ensureColumn('schools', 'updated_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP')
  await pool.query(
    `UPDATE schools
     SET school_stamp_url = COALESCE(NULLIF(school_stamp_url, ''), NULLIF(stamp_path, ''), NULLIF(stamp_url, ''))`
  )
  const schoolColumns = new Set([
    'id', 'name', 'code', 'region', 'zone', 'wereda',
    'contact', 'stamp_url', 'logo_url', 'is_active', 'created_at',
  ])
  const [schoolColumnRows] = await pool.execute(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'schools'`
  )
  const availableSchoolColumns = new Set(schoolColumnRows.map((row) => row.column_name))
  for (const column of schoolColumns) {
    if (!availableSchoolColumns.has(column)) {
      throw new Error(`The schools table is missing required column "${column}" after migration.`)
    }
  }
  if (!hadSchoolName && availableSchoolColumns.has('school_name')) {
    await pool.query("UPDATE schools SET name = school_name WHERE name IS NULL OR name = ''")
  }
  await pool.query("UPDATE schools SET name = CONCAT('School ', id) WHERE name IS NULL OR TRIM(name) = ''")
  if (!hadSchoolCode && availableSchoolColumns.has('school_code')) {
    await pool.query("UPDATE schools SET code = school_code WHERE code IS NULL OR code = ''")
  }
  await pool.query("UPDATE schools SET code = CONCAT('LEGACY-', id) WHERE code IS NULL OR TRIM(code) = ''")
  if (!hadSchoolContact) {
    await pool.query('UPDATE schools SET contact = contact_details WHERE contact IS NULL')
  }
  if (!hadSchoolStampUrl) {
    await pool.query('UPDATE schools SET stamp_url = stamp_path WHERE stamp_url IS NULL')
  }
  if (!hadSchoolLogoUrl) {
    await pool.query('UPDATE schools SET logo_url = logo_path WHERE logo_url IS NULL')
  }
  if (!hadSchoolActiveFlag) {
    await pool.query("UPDATE schools SET is_active = (status = 'active')")
  } else {
    await pool.query("UPDATE schools SET status = IF(is_active, 'active', 'inactive')")
  }
  await pool.query('ALTER TABLE schools MODIFY name VARCHAR(150) NOT NULL')
  await pool.query('ALTER TABLE schools MODIFY code VARCHAR(50) NOT NULL')
  await pool.query('ALTER TABLE schools MODIFY stamp_url VARCHAR(500) NULL')
  await pool.query('ALTER TABLE schools MODIFY logo_url VARCHAR(500) NULL')
  await pool.query(`CREATE TABLE IF NOT EXISTS supervisor_report_dispatches (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    sent_by_user_id INT NULL,
    sent_by_name VARCHAR(150) NOT NULL,
    target_level ENUM('Regional', 'Zone', 'Woreda') NOT NULL,
    region VARCHAR(100) NOT NULL,
    zone VARCHAR(100) NULL,
    woreda VARCHAR(100) NULL,
    academic_year VARCHAR(20) NOT NULL,
    semester VARCHAR(40) NOT NULL,
    recipient_name VARCHAR(150) NOT NULL,
    recipient_organization VARCHAR(200) NOT NULL,
    recipient_email VARCHAR(254) NULL,
    delivery_status ENUM('recorded', 'sent', 'failed') NOT NULL DEFAULT 'recorded',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_supervisor_dispatch_sender_created (sent_by_user_id, created_at),
    INDEX idx_supervisor_dispatch_target_created (target_level, created_at),
    CONSTRAINT fk_supervisor_dispatch_sender FOREIGN KEY (sent_by_user_id)
      REFERENCES users(id) ON DELETE SET NULL
  ) ENGINE=InnoDB`)
  await ensureColumn('supervisor_report_dispatches', 'report_snapshot', 'JSON NULL')
  await pool.query(`CREATE TABLE IF NOT EXISTS activity_logs (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    actor_id INT NULL,
    actor_name VARCHAR(150) NULL,
    actor_role VARCHAR(50) NULL,
    ip_address VARCHAR(45) NULL,
    action VARCHAR(120) NULL,
    module VARCHAR(60) NULL,
    details JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_activity_logs_created (created_at)
  )`)
  await ensureColumn('activity_logs', 'actor_id', 'INT NULL')
  await ensureColumn('activity_logs', 'actor_name', 'VARCHAR(150) NULL')
  await ensureColumn('activity_logs', 'actor_role', 'VARCHAR(50) NULL')
  await ensureColumn('activity_logs', 'ip_address', 'VARCHAR(45) NULL')
  await ensureColumn('activity_logs', 'action', 'VARCHAR(120) NULL')
  await ensureColumn('activity_logs', 'module', 'VARCHAR(60) NULL')
  await ensureColumn('activity_logs', 'details', 'JSON NULL')
  await ensureColumn('activity_logs', 'created_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP')
  if (await hasColumn('activity_logs', 'user_id')) {
    await pool.query('UPDATE activity_logs SET actor_id = user_id WHERE actor_id IS NULL')
    await pool.query('ALTER TABLE activity_logs MODIFY user_id INT NULL')
  }
  if (await hasColumn('activity_logs', 'action_type')) {
    await pool.query('UPDATE activity_logs SET action = action_type WHERE action IS NULL')
    await pool.query('ALTER TABLE activity_logs MODIFY action_type VARCHAR(100) NULL')
  }
  if (await hasColumn('activity_logs', 'description')) {
    await pool.query(
      `UPDATE activity_logs
       SET details = JSON_OBJECT('description', description)
       WHERE details IS NULL AND description IS NOT NULL`
    )
    await pool.query('ALTER TABLE activity_logs MODIFY description TEXT NULL')
  }
  await pool.query("UPDATE activity_logs SET action = 'legacy.activity' WHERE action IS NULL OR action = ''")
  await pool.query("UPDATE activity_logs SET module = 'legacy' WHERE module IS NULL OR module = ''")
  await pool.query('ALTER TABLE activity_logs MODIFY action VARCHAR(120) NOT NULL')
  await pool.query('ALTER TABLE activity_logs MODIFY module VARCHAR(60) NOT NULL')
  await pool.query(`CREATE TABLE IF NOT EXISTS school_admin_assignments (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    user_id INT NOT NULL,
    assigned_by INT NOT NULL,
    assigned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_school_admin_assignment (school_id, user_id),
    CONSTRAINT fk_school_admin_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_school_admin_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_school_admin_by FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE RESTRICT
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS academic_years (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(20) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    is_current BOOLEAN NOT NULL DEFAULT FALSE,
    school_id INT NOT NULL DEFAULT 1,
    UNIQUE KEY uq_academic_year_school_name (school_id, name)
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS academic_terms (
    id INT AUTO_INCREMENT PRIMARY KEY,
    academic_year_id INT NOT NULL,
    name VARCHAR(40) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    school_id INT NOT NULL DEFAULT 1,
    UNIQUE KEY uq_academic_term (academic_year_id, name),
    CONSTRAINT fk_term_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS school_sections (
    id INT AUTO_INCREMENT PRIMARY KEY,
    grade_level ENUM('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12') NOT NULL,
    section_name VARCHAR(30) NOT NULL,
    stream VARCHAR(30) NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    school_id INT NOT NULL DEFAULT 1,
    academic_year_id INT NULL,
    academic_year_label VARCHAR(20) NULL,
    academic_term_id INT NULL,
    UNIQUE KEY uq_school_year_grade_section (school_id, academic_year_id, academic_year_label, grade_level, section_name),
    UNIQUE KEY uq_school_period_grade_section (school_id, academic_year_id, academic_year_label, academic_term_id, grade_level, section_name, stream),
    CONSTRAINT fk_school_section_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
    CONSTRAINT fk_school_section_term FOREIGN KEY (academic_term_id) REFERENCES academic_terms(id) ON DELETE RESTRICT
  )`)
  await ensureColumn('academic_years', 'school_id', 'INT NOT NULL DEFAULT 1')
  await ensureColumn('academic_terms', 'school_id', 'INT NOT NULL DEFAULT 1')
  await ensureColumn('academic_terms', 'is_active', 'BOOLEAN NOT NULL DEFAULT FALSE')
  await ensureColumn('academic_terms', 'is_current', 'BOOLEAN NOT NULL DEFAULT FALSE')
  await ensureColumn('school_sections', 'school_id', 'INT NOT NULL DEFAULT 1')
  await ensureColumn('school_sections', 'academic_year_id', 'INT NULL')
  await ensureColumn('school_sections', 'academic_year_label', 'VARCHAR(20) NULL')
  await ensureColumn('school_sections', 'academic_term_id', 'INT NULL')
  await ensureColumn('school_sections', 'stream', 'VARCHAR(30) NULL')
  const [sectionStreamColumn] = await pool.execute(
    `SELECT data_type AS dataType, character_maximum_length AS maxLength, is_nullable AS isNullable
     FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'school_sections' AND column_name = 'stream'
     LIMIT 1`
  )
  if (sectionStreamColumn[0]?.dataType !== 'varchar'
    || Number(sectionStreamColumn[0]?.maxLength) !== 30
    || sectionStreamColumn[0]?.isNullable !== 'YES') {
    await pool.query('ALTER TABLE school_sections MODIFY COLUMN stream VARCHAR(30) NULL')
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS teacher_class_assignments (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    teacher_id INT NOT NULL,
    school_id INT NOT NULL,
    section_id INT NOT NULL,
    subject VARCHAR(100) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_teacher_class_subject (teacher_id, section_id, subject),
    INDEX idx_teacher_assignments_school (school_id, teacher_id),
    CONSTRAINT fk_teacher_assignment_teacher FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_assignment_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_assignment_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE
  )`)
  await ensureNullableColumn('teacher_class_assignments', 'teacher_id', 'INT NULL')
  const [usernameIndex] = await pool.execute(
    `SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = 'users'
       AND index_name = 'uq_users_username' LIMIT 1`
  )
  if (!usernameIndex.length) {
    await pool.query('ALTER TABLE users ADD UNIQUE KEY uq_users_username (username)')
  }
  const [employeeIndex] = await pool.execute(
    `SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = 'users'
       AND index_name = 'uq_users_school_employee_id' LIMIT 1`
  )
  if (!employeeIndex.length) {
    await pool.query('ALTER TABLE users ADD UNIQUE KEY uq_users_school_employee_id (school_id, employee_id)')
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS teachers (
    id INT PRIMARY KEY,
    school_id INT NOT NULL,
    woreda_employee_id VARCHAR(50) NULL,
    phone_number VARCHAR(40) NULL,
    specialization VARCHAR(100) NULL,
    qualification_degree VARCHAR(100) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_teacher_woreda_employee (school_id, woreda_employee_id),
    INDEX idx_teachers_school (school_id, id),
    CONSTRAINT fk_teacher_profile_user FOREIGN KEY (id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_profile_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE
  )`)
  await ensureForeignKey(
    'teachers',
    'fk_teacher_profile_school',
    'ALTER TABLE teachers ADD CONSTRAINT fk_teacher_profile_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE'
  )
  await pool.query(`CREATE TABLE IF NOT EXISTS school_subjects (
    id INT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    department VARCHAR(100) NULL,
    UNIQUE KEY uq_school_subject_name (school_id, name),
    CONSTRAINT fk_school_subject_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE
  )`)
  await ensureColumn('school_subjects', 'department', 'VARCHAR(100) NULL')
  await pool.query(`CREATE TABLE IF NOT EXISTS school_grade_curriculum (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    grade_level ENUM('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12') NOT NULL,
    stream VARCHAR(30) NOT NULL DEFAULT 'General',
    subject_id INT NOT NULL,
    weekly_periods INT NOT NULL DEFAULT 4,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_school_grade_curriculum_subject (school_id, grade_level, stream, subject_id),
    CONSTRAINT fk_grade_curriculum_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_grade_curriculum_subject FOREIGN KEY (subject_id) REFERENCES school_subjects(id) ON DELETE CASCADE
  )`)
  await ensureColumn('school_grade_curriculum', 'stream', "VARCHAR(30) NOT NULL DEFAULT 'General'")
  await ensureSchoolScopedUniqueIndex(
    'school_grade_curriculum',
    'uq_school_grade_curriculum_subject',
    ['school_id', 'grade_level', 'stream', 'subject_id'],
    ['school_id', 'grade_level', 'subject_id']
  )
  await pool.query(`CREATE TABLE IF NOT EXISTS school_academic_settings (
    school_id INT PRIMARY KEY,
    max_weekly_periods INT NOT NULL DEFAULT 24,
    CONSTRAINT fk_school_academic_settings_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS section_subject_teachers (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    section_id INT NOT NULL,
    subject_id INT NOT NULL,
    teacher_id INT NULL,
    weekly_periods INT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_section_subject_teacher_year (school_id, academic_year_id, section_id, subject_id),
    INDEX idx_section_subject_teacher_load (school_id, academic_year_id, teacher_id),
    CONSTRAINT fk_section_subject_teacher_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_section_subject_teacher_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_section_subject_teacher_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_section_subject_teacher_subject FOREIGN KEY (subject_id) REFERENCES school_subjects(id) ON DELETE CASCADE,
    CONSTRAINT fk_section_subject_teacher_user FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS class_schedules (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    academic_term_id INT NOT NULL,
    section_id INT NOT NULL,
    shift ENUM('Morning', 'Afternoon') NOT NULL DEFAULT 'Morning',
    status ENUM('Draft', 'Published') NOT NULL DEFAULT 'Draft',
    created_by INT NOT NULL,
    updated_by INT NOT NULL,
    published_by INT NULL,
    published_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_class_schedule_section_period (school_id, academic_year_id, academic_term_id, section_id, shift),
    INDEX idx_class_schedule_period_status (school_id, academic_year_id, academic_term_id, status),
    CONSTRAINT fk_class_schedule_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_class_schedule_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_class_schedule_term FOREIGN KEY (academic_term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_class_schedule_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_class_schedule_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_class_schedule_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_class_schedule_publisher FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE SET NULL
  )`)
  await ensureColumn('class_schedules', 'shift', "ENUM('Morning', 'Afternoon') NOT NULL DEFAULT 'Morning'")
  await ensureSchoolScopedUniqueIndex(
    'class_schedules',
    'uq_class_schedule_section_period',
    ['school_id', 'academic_year_id', 'academic_term_id', 'section_id', 'shift'],
    ['school_id', 'academic_year_id', 'academic_term_id', 'section_id']
  )
  await ensureColumn('class_schedules', 'status', "ENUM('Draft', 'Published') NOT NULL DEFAULT 'Draft'")
  await ensureColumn('class_schedules', 'published_by', 'INT NULL')
  await ensureColumn('class_schedules', 'published_at', 'DATETIME NULL')
  await ensureForeignKey(
    'class_schedules',
    'fk_class_schedule_publisher',
    'ALTER TABLE class_schedules ADD CONSTRAINT fk_class_schedule_publisher FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE SET NULL'
  )
  await pool.query(`CREATE TABLE IF NOT EXISTS class_schedule_entries (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    schedule_id BIGINT NOT NULL,
    school_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    academic_term_id INT NOT NULL,
    section_id INT NOT NULL,
    day_of_week ENUM('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday') NOT NULL,
    period_number TINYINT UNSIGNED NOT NULL,
    shift ENUM('Morning', 'Afternoon') NOT NULL DEFAULT 'Morning',
    subject_id INT NOT NULL,
    teacher_id INT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_class_schedule_section_slot (schedule_id, day_of_week, period_number),
    UNIQUE KEY uq_class_schedule_teacher_slot (school_id, academic_year_id, academic_term_id, day_of_week, period_number, teacher_id, shift),
    INDEX idx_class_schedule_entry_period (school_id, academic_year_id, academic_term_id, section_id, day_of_week, period_number),
    CONSTRAINT fk_class_schedule_entry_schedule FOREIGN KEY (schedule_id) REFERENCES class_schedules(id) ON DELETE CASCADE,
    CONSTRAINT fk_class_schedule_entry_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_class_schedule_entry_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_class_schedule_entry_term FOREIGN KEY (academic_term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_class_schedule_entry_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_class_schedule_entry_subject FOREIGN KEY (subject_id) REFERENCES school_subjects(id) ON DELETE CASCADE,
    CONSTRAINT fk_class_schedule_entry_teacher FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE
  )`)
  await ensureColumn('class_schedule_entries', 'shift', "ENUM('Morning', 'Afternoon') NOT NULL DEFAULT 'Morning'")
  await ensureSchoolScopedUniqueIndex(
    'class_schedule_entries',
    'uq_class_schedule_teacher_slot',
    ['school_id', 'academic_year_id', 'academic_term_id', 'day_of_week', 'period_number', 'teacher_id', 'shift'],
    ['school_id', 'academic_year_id', 'academic_term_id', 'day_of_week', 'period_number', 'teacher_id']
  )
  await ensureNullableColumn('section_subject_teachers', 'teacher_id', 'INT NULL')
  await pool.query(
    `UPDATE school_grade_curriculum
     SET weekly_periods = CASE WHEN weekly_periods < 1 THEN 1 ELSE 7 END
     WHERE weekly_periods < 1 OR weekly_periods > 7`
  )
  await pool.query(
    `UPDATE section_subject_teachers
     SET weekly_periods = CASE WHEN weekly_periods < 1 THEN 1 ELSE 7 END
     WHERE weekly_periods < 1 OR weekly_periods > 7`
  )
  await pool.query(`CREATE TABLE IF NOT EXISTS teacher_subject_assignments (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    teacher_id INT NOT NULL,
    school_id INT NOT NULL,
    subject_id INT NOT NULL,
    grade_level ENUM('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12') NOT NULL,
    section_id INT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_teacher_subject_section (teacher_id, subject_id, section_id),
    INDEX idx_teacher_subject_school (school_id, teacher_id, grade_level),
    CONSTRAINT fk_teacher_subject_profile FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_subject_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_subject_catalog FOREIGN KEY (subject_id) REFERENCES school_subjects(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_subject_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE
  )`)
  await ensureColumn('school_sections', 'homeroom_teacher_id', 'INT NULL')
  await ensureForeignKey(
    'school_sections',
    'fk_school_section_homeroom_teacher',
    'ALTER TABLE school_sections ADD CONSTRAINT fk_school_section_homeroom_teacher FOREIGN KEY (homeroom_teacher_id) REFERENCES users(id) ON DELETE SET NULL'
  )
  await pool.query(
    `INSERT IGNORE INTO teachers (id, school_id, specialization)
     SELECT id, school_id, department FROM users
     WHERE role = 'Teacher' AND school_id IS NOT NULL`
  )
  await pool.query(
    `INSERT INTO school_subjects (school_id, name)
     SELECT DISTINCT assignment.school_id, TRIM(assignment.subject)
     FROM teacher_class_assignments assignment
     WHERE TRIM(assignment.subject) <> ''
     ON DUPLICATE KEY UPDATE name = VALUES(name)`
  )
  await pool.query(
    `INSERT IGNORE INTO teacher_subject_assignments
       (teacher_id, school_id, subject_id, grade_level, section_id)
     SELECT assignment.teacher_id, assignment.school_id, subject.id,
            section.grade_level, section.id
     FROM teacher_class_assignments assignment
     JOIN teachers teacher ON teacher.id = assignment.teacher_id
       AND teacher.school_id = assignment.school_id
     JOIN school_sections section ON section.id = assignment.section_id
       AND section.school_id = assignment.school_id
     JOIN school_subjects subject ON subject.school_id = assignment.school_id
       AND subject.name = TRIM(assignment.subject)
     JOIN school_grade_curriculum registered ON registered.school_id = assignment.school_id
       AND registered.grade_level = section.grade_level
       AND registered.subject_id = subject.id
       AND (
         registered.stream = 'General'
         OR section.grade_level IN ('Grade 11', 'Grade 12')
           AND registered.stream = section.stream
       )`
  )
  await pool.query(
    `INSERT IGNORE INTO school_grade_curriculum
       (school_id, grade_level, stream, subject_id, weekly_periods)
     SELECT DISTINCT assignment.school_id, section.grade_level,
            CASE WHEN section.grade_level IN ('Grade 11', 'Grade 12')
              THEN section.stream ELSE 'General' END,
            assignment.subject_id, COALESCE(common.weekly_periods, 4)
     FROM (
       SELECT school_id, section_id, subject_id FROM teacher_subject_assignments
       UNION
       SELECT school_id, section_id, subject_id FROM section_subject_teachers
     ) assignment
     JOIN school_sections section ON section.id = assignment.section_id
       AND section.school_id = assignment.school_id
     LEFT JOIN school_grade_curriculum common ON common.school_id = assignment.school_id
       AND common.grade_level = section.grade_level
       AND common.subject_id = assignment.subject_id AND common.stream = 'General'
     WHERE (
       section.grade_level IN ('Grade 9', 'Grade 10')
       OR section.stream IN ('Natural Science', 'Social Science')
     )
       AND (
         common.subject_id IS NOT NULL
         OR section.grade_level IN ('Grade 11', 'Grade 12') AND EXISTS (
         SELECT 1 FROM school_grade_curriculum scoped
         WHERE scoped.school_id = assignment.school_id
           AND scoped.grade_level = section.grade_level
           AND scoped.subject_id = assignment.subject_id
           AND scoped.stream = section.stream
         )
       )`
  )
  await pool.query(
    `INSERT IGNORE INTO school_academic_settings (school_id)
     SELECT id FROM schools`
  )
  await pool.query(
    `INSERT IGNORE INTO section_subject_teachers
       (school_id, academic_year_id, section_id, subject_id, teacher_id, weekly_periods)
    SELECT assignment.school_id, section.academic_year_id,
            assignment.section_id, assignment.subject_id, MIN(assignment.teacher_id),
            COALESCE(curriculum.weekly_periods, 4)
     FROM teacher_subject_assignments assignment
     JOIN school_sections section ON section.id = assignment.section_id
       AND section.school_id = assignment.school_id
     JOIN school_grade_curriculum curriculum
       ON curriculum.school_id = assignment.school_id
       AND curriculum.grade_level = section.grade_level
       AND curriculum.subject_id = assignment.subject_id
       AND curriculum.stream = CASE
         WHEN section.grade_level IN ('Grade 11', 'Grade 12') THEN section.stream
         ELSE 'General'
       END
     WHERE section.academic_year_id IS NOT NULL
       AND (section.grade_level IN ('Grade 9', 'Grade 10')
        OR section.stream IN ('Natural Science', 'Social Science')
       )
     GROUP BY assignment.school_id, section.academic_year_id,
              assignment.section_id, assignment.subject_id, curriculum.weekly_periods`
  )
  await pool.query(
    `DELETE assignment
     FROM section_subject_teachers assignment
     JOIN school_sections section ON section.id = assignment.section_id
       AND section.school_id = assignment.school_id
     JOIN school_grade_curriculum common ON common.school_id = assignment.school_id
       AND common.grade_level = section.grade_level
       AND common.subject_id = assignment.subject_id AND common.stream = 'General'
     WHERE section.grade_level IN ('Grade 11', 'Grade 12')
       AND NOT EXISTS (
         SELECT 1 FROM school_grade_curriculum scoped
         WHERE scoped.school_id = assignment.school_id
           AND scoped.grade_level = section.grade_level
           AND scoped.subject_id = assignment.subject_id
           AND scoped.stream = section.stream
       )`
  )
  await pool.query(
    `DELETE assignment
     FROM teacher_subject_assignments assignment
     JOIN school_sections section ON section.id = assignment.section_id
       AND section.school_id = assignment.school_id
     JOIN school_grade_curriculum common ON common.school_id = assignment.school_id
       AND common.grade_level = section.grade_level
       AND common.subject_id = assignment.subject_id AND common.stream = 'General'
     WHERE section.grade_level IN ('Grade 11', 'Grade 12')
       AND NOT EXISTS (
         SELECT 1 FROM school_grade_curriculum scoped
         WHERE scoped.school_id = assignment.school_id
           AND scoped.grade_level = section.grade_level
           AND scoped.subject_id = assignment.subject_id
           AND scoped.stream = section.stream
       )`
  )
  await pool.query(
    `DELETE FROM school_grade_curriculum
     WHERE grade_level IN ('Grade 11', 'Grade 12') AND stream = 'General'`
  )
  await pool.query(`CREATE TABLE IF NOT EXISTS school_settings (
    setting_key VARCHAR(60) PRIMARY KEY,
    setting_value TEXT NULL,
    school_id INT NOT NULL DEFAULT 1,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`)
  await pool.query(
    `INSERT INTO school_settings (setting_key, setting_value, school_id) VALUES
     ('is_system_active', 'true', 1),
     ('closure_message', '', 1)
     ON DUPLICATE KEY UPDATE setting_key = VALUES(setting_key)`
  )
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    migration_key VARCHAR(100) PRIMARY KEY,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS unit_leader_section_assignments (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    unit_leader_id INT NOT NULL,
    section_id INT NOT NULL,
    assigned_by INT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_unit_leader_section (school_id, academic_year_id, unit_leader_id, section_id),
    INDEX idx_unit_leader_assignments_section (school_id, section_id),
    INDEX idx_unit_leader_assignments_year_section (school_id, academic_year_id, section_id),
    CONSTRAINT fk_unit_leader_assignment_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_unit_leader_assignment_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_unit_leader_assignment_user FOREIGN KEY (unit_leader_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_unit_leader_assignment_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_unit_leader_assignment_actor FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL
  )`)
  await ensureColumn('unit_leader_section_assignments', 'academic_year_id', 'INT NULL')
  await pool.execute(
    `UPDATE unit_leader_section_assignments assignment
     JOIN school_sections section ON section.id = assignment.section_id
       AND section.school_id = assignment.school_id
     LEFT JOIN academic_years sectionYear ON sectionYear.id = section.academic_year_id
       AND sectionYear.school_id = assignment.school_id
     LEFT JOIN academic_years labeledYear ON labeledYear.school_id = assignment.school_id
       AND labeledYear.name = section.academic_year_label
     SET assignment.academic_year_id = COALESCE(
       sectionYear.id,
       labeledYear.id,
       (SELECT fallbackYear.id
        FROM academic_years fallbackYear
        WHERE fallbackYear.school_id = assignment.school_id
        ORDER BY fallbackYear.is_active DESC, fallbackYear.start_date DESC, fallbackYear.id DESC
        LIMIT 1)
     )
     WHERE assignment.academic_year_id IS NULL`
  )
  const [unscopedUnitLeaderAssignments] = await pool.execute(
    `SELECT id FROM unit_leader_section_assignments
     WHERE academic_year_id IS NULL LIMIT 1`
  )
  if (unscopedUnitLeaderAssignments.length) {
    throw new Error('Cannot assign an academic year to every Unit Leader assignment.')
  }
  await pool.query(
    'ALTER TABLE unit_leader_section_assignments MODIFY COLUMN academic_year_id INT NOT NULL'
  )
  await ensureForeignKey(
    'unit_leader_section_assignments',
    'fk_unit_leader_assignment_year',
    `ALTER TABLE unit_leader_section_assignments
     ADD CONSTRAINT fk_unit_leader_assignment_year
     FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE`
  )
  const [assignmentRelationshipMigration] = await pool.execute(
    `SELECT 1 FROM schema_migrations
     WHERE migration_key = 'unit_leader_assignment_academic_year_scope' LIMIT 1`
  )
  if (!assignmentRelationshipMigration.length) {
    await ensureSchoolScopedUniqueIndex(
      'unit_leader_section_assignments',
      'uq_unit_leader_section',
      ['school_id', 'academic_year_id', 'unit_leader_id', 'section_id'],
      [
        ['school_id', 'unit_leader_id', 'section_id'],
        ['unit_leader_id', 'section_id'],
      ]
    )
    await ensureIndex(
      'unit_leader_section_assignments',
      'idx_unit_leader_assignments_year_section',
      ['school_id', 'academic_year_id', 'section_id']
    )
    await pool.execute(
      `INSERT INTO schema_migrations (migration_key)
       VALUES ('unit_leader_assignment_academic_year_scope')`
    )
  }
  const [unitLeaderAssignmentMigration] = await pool.execute(
    `SELECT 1 FROM schema_migrations
     WHERE migration_key = 'unit_leader_section_assignments_backfill' LIMIT 1`
  )
  if (!unitLeaderAssignmentMigration.length) {
    await pool.execute(
      `INSERT IGNORE INTO unit_leader_section_assignments
        (school_id, academic_year_id, unit_leader_id, section_id)
       SELECT DISTINCT section.school_id, assignmentYear.id, leader.id, section.id
       FROM school_sections section
       JOIN academic_years assignmentYear ON assignmentYear.id = COALESCE(
         (SELECT sectionYear.id FROM academic_years sectionYear
          WHERE sectionYear.id = section.academic_year_id
            AND sectionYear.school_id = section.school_id LIMIT 1),
         (SELECT labeledYear.id FROM academic_years labeledYear
          WHERE labeledYear.school_id = section.school_id
            AND labeledYear.name = section.academic_year_label LIMIT 1),
         (SELECT currentYear.id FROM academic_years currentYear
          WHERE currentYear.school_id = section.school_id
          ORDER BY currentYear.is_active DESC, currentYear.start_date DESC, currentYear.id DESC
          LIMIT 1)
       )
       JOIN users leader ON leader.id = section.homeroom_teacher_id
         AND leader.school_id = section.school_id
         AND leader.role = 'Unit Leader'
       UNION
       SELECT DISTINCT section.school_id, assignmentYear.id, leader.id, section.id
       FROM teacher_class_assignments assignment
       JOIN school_sections section ON section.id = assignment.section_id
         AND section.school_id = assignment.school_id
       JOIN academic_years assignmentYear ON assignmentYear.id = COALESCE(
         (SELECT sectionYear.id FROM academic_years sectionYear
          WHERE sectionYear.id = section.academic_year_id
            AND sectionYear.school_id = section.school_id LIMIT 1),
         (SELECT labeledYear.id FROM academic_years labeledYear
          WHERE labeledYear.school_id = section.school_id
            AND labeledYear.name = section.academic_year_label LIMIT 1),
         (SELECT currentYear.id FROM academic_years currentYear
          WHERE currentYear.school_id = section.school_id
          ORDER BY currentYear.is_active DESC, currentYear.start_date DESC, currentYear.id DESC
          LIMIT 1)
       )
       JOIN users leader ON leader.id = assignment.teacher_id
         AND leader.school_id = assignment.school_id
         AND leader.role = 'Unit Leader'`
    )
    await pool.execute(
      `INSERT INTO schema_migrations (migration_key)
       VALUES ('unit_leader_section_assignments_backfill')`
    )
  }
  const [currentSemesterMigration] = await pool.execute(
    `SELECT 1 FROM schema_migrations
     WHERE migration_key = 'academic_terms_current_flag' LIMIT 1`
  )
  if (!currentSemesterMigration.length) {
    await pool.query('UPDATE academic_terms SET is_current = is_active')
    await pool.execute(
      `INSERT INTO schema_migrations (migration_key)
       VALUES ('academic_terms_current_flag')`
    )
  }
  await ensureColumn('school_settings', 'school_id', 'INT NOT NULL DEFAULT 1')
  await ensureSchoolScopedUniqueIndex('academic_years', 'uq_academic_year_school_name', ['school_id', 'name'], ['name'])
  await ensureSchoolScopedUniqueIndex(
    'school_sections',
    'uq_school_period_grade_section',
    ['school_id', 'academic_year_id', 'academic_year_label', 'academic_term_id', 'grade_level', 'section_name', 'stream'],
    [
      ['school_id', 'academic_year_id', 'academic_term_id', 'grade_level', 'section_name', 'stream'],
      ['school_id', 'academic_year_id', 'academic_term_id', 'grade_level', 'section_name'],
      ['grade_level', 'section_name'],
      ['school_id', 'grade_level', 'section_name'],
    ]
  )
  await ensureSchoolScopedUniqueIndex(
    'school_sections',
    'uq_school_year_grade_section',
    ['school_id', 'academic_year_id', 'academic_year_label', 'grade_level', 'section_name'],
    ['school_id', 'academic_year_id', 'grade_level', 'section_name']
  )
  await pool.query(
    `UPDATE school_sections
     SET stream = 'General'
     WHERE grade_level IN ('Grade 9', 'Grade 10')
       AND (stream IS NULL OR stream <> 'General')`
  )
  await pool.query(
    `UPDATE school_sections
     SET stream = NULL
     WHERE grade_level IN ('Grade 11', 'Grade 12')
       AND (stream IS NULL OR stream NOT IN ('Natural Science', 'Social Science'))`
  )
  await ensureForeignKey(
    'academic_terms',
    'fk_term_year',
    'ALTER TABLE academic_terms ADD CONSTRAINT fk_term_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE'
  )
  await ensureForeignKey(
    'school_sections',
    'fk_school_section_year',
    'ALTER TABLE school_sections ADD CONSTRAINT fk_school_section_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT'
  )
  await ensureForeignKey(
    'school_sections',
    'fk_school_section_term',
    'ALTER TABLE school_sections ADD CONSTRAINT fk_school_section_term FOREIGN KEY (academic_term_id) REFERENCES academic_terms(id) ON DELETE RESTRICT'
  )
  await pool.query(`CREATE TABLE IF NOT EXISTS student_records (
    user_id INT NOT NULL PRIMARY KEY,
    date_of_birth DATE NULL,
    gender ENUM('Female', 'Male') NOT NULL,
    phone VARCHAR(40) NULL,
    guardian_name VARCHAR(150) NOT NULL,
    relationship VARCHAR(50) NOT NULL,
    guardian_phone VARCHAR(40) NOT NULL,
    guardian_email VARCHAR(100) NULL,
    address VARCHAR(1000) NOT NULL,
    section VARCHAR(30) NULL,
    academic_year VARCHAR(20) NOT NULL,
    photo_path VARCHAR(500) NULL,
    status ENUM('Active', 'Pending', 'Archived', 'Unassigned') NOT NULL DEFAULT 'Active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_student_records_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS students (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL UNIQUE,
    school_id INT NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    email VARCHAR(100) NULL,
    dob DATE NULL,
    date_of_birth DATE NULL,
    grade ENUM('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12') NULL,
    grade_level ENUM('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12') NOT NULL,
    section VARCHAR(30) NULL,
    section_id INT NULL DEFAULT NULL,
    gender ENUM('Female', 'Male') NULL,
    previous_school VARCHAR(200) NULL,
    region VARCHAR(100) NULL,
    zone VARCHAR(100) NULL,
    woreda VARCHAR(100) NULL,
    kebele VARCHAR(100) NULL,
    house_no VARCHAR(40) NULL,
    phone_number VARCHAR(40) NULL,
    phone VARCHAR(40) NULL,
    guardian_relation VARCHAR(50) NULL,
    relationship VARCHAR(50) NULL,
    guardian_email VARCHAR(100) NULL,
    address VARCHAR(1000) NOT NULL,
    guardian_name VARCHAR(150) NOT NULL,
    guardian_phone VARCHAR(40) NOT NULL,
    age SMALLINT UNSIGNED NULL,
    birth_year SMALLINT UNSIGNED NULL,
    previous_grade VARCHAR(40) NULL,
    previous_transcript_ref VARCHAR(100) NULL,
    guardian_occupation VARCHAR(150) NULL,
    guardian_home_phone VARCHAR(40) NULL,
    guardian_kebele VARCHAR(100) NULL,
    emergency_contact_name VARCHAR(150) NULL,
    emergency_contact_woreda VARCHAR(100) NULL,
    emergency_contact_kebele VARCHAR(100) NULL,
    emergency_contact_phone VARCHAR(40) NULL,
    emergency_contact_home_phone VARCHAR(40) NULL,
    emergency_contact_work_phone VARCHAR(40) NULL,
    emergency_contact VARCHAR(40) NOT NULL,
    photo_path VARCHAR(500) NULL,
    parent_photo_url VARCHAR(500) NULL,
    academic_year VARCHAR(20) NULL,
    registration_date DATE NULL,
    status ENUM('Active', 'Pending', 'Archived', 'Unassigned') NOT NULL DEFAULT 'Active',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_students_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_students_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    INDEX idx_students_school_name (school_id, full_name)
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  const [studentTableCollations] = await pool.execute(
    `SELECT table_collation FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name = 'students' LIMIT 1`
  )
  const [studentColumnCollations] = await pool.execute(
    `SELECT character_set_name AS characterSetName,
            collation_name AS collationName
     FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'students'
       AND character_set_name IS NOT NULL`
  )
  const studentCollationMismatch = studentTableCollations[0]?.table_collation !== 'utf8mb4_unicode_ci'
    || studentColumnCollations.some((column) => (
      column.characterSetName !== 'utf8mb4'
      || column.collationName !== 'utf8mb4_unicode_ci'
    ))
  if (studentCollationMismatch) {
    await pool.query('ALTER TABLE students CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci')
  }
  await ensureColumn('students', 'user_id', 'INT NULL')
  await ensureColumn('students', 'school_id', 'INT NULL')
  await ensureColumn('students', 'full_name', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'email', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'dob', 'DATE NULL')
  await ensureColumn('students', 'date_of_birth', 'DATE NULL')
  await ensureColumn('students', 'birth_date', 'DATE NULL')
  await ensureNullableColumn('students', 'date_of_birth', 'DATE NULL')
  await ensureColumn('students', 'grade', "ENUM('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12') NULL")
  await ensureColumn('students', 'grade_level', 'VARCHAR(20) NULL')
  await ensureColumn('students', 'section', 'VARCHAR(30) NULL')
  await ensureColumn('students', 'section_id', 'INT NULL DEFAULT NULL')
  await pool.query('ALTER TABLE students MODIFY section_id INT NULL DEFAULT NULL')
  await ensureColumn('students', 'academic_status', "VARCHAR(50) NOT NULL DEFAULT 'Enrolled'")
  await ensureColumn('students', 'section_status', "VARCHAR(50) NOT NULL DEFAULT 'Pending Check-In'")
  await ensureColumn('students', 'enrollment_year_id', 'INT NULL')
  await ensureColumn('students', 'promoted_from_year_id', 'INT NULL')
  await pool.query("ALTER TABLE students MODIFY section VARCHAR(30) NULL")
  await ensureForeignKey(
    'students',
    'fk_student_section',
    'ALTER TABLE students ADD CONSTRAINT fk_student_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE SET NULL'
  )
  await ensureForeignKey(
    'students',
    'fk_student_enrollment_year',
    'ALTER TABLE students ADD CONSTRAINT fk_student_enrollment_year FOREIGN KEY (enrollment_year_id) REFERENCES academic_years(id) ON DELETE SET NULL'
  )
  await ensureForeignKey(
    'students',
    'fk_student_promoted_from_year',
    'ALTER TABLE students ADD CONSTRAINT fk_student_promoted_from_year FOREIGN KEY (promoted_from_year_id) REFERENCES academic_years(id) ON DELETE SET NULL'
  )
  await ensureColumn('students', 'gender', "ENUM('Female', 'Male') NULL")
  await ensureColumn('students', 'previous_school', 'VARCHAR(200) NULL')
  await ensureColumn('students', 'region', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'zone', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'woreda', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'kebele', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'house_no', 'VARCHAR(40) NULL')
  await ensureColumn('students', 'phone_number', 'VARCHAR(40) NULL')
  await ensureColumn('students', 'phone', 'VARCHAR(40) NULL')
  await ensureColumn('students', 'guardian_relation', 'VARCHAR(50) NULL')
  await ensureColumn('students', 'relationship', 'VARCHAR(50) NULL')
  await ensureColumn('students', 'guardian_email', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'address', 'VARCHAR(1000) NULL')
  await ensureColumn('students', 'guardian_name', 'VARCHAR(150) NULL')
  await ensureColumn('students', 'guardian_phone', 'VARCHAR(40) NULL')
  await ensureColumn('students', 'age', 'SMALLINT UNSIGNED NULL')
  await ensureColumn('students', 'birth_year', 'SMALLINT UNSIGNED NULL')
  await ensureColumn('students', 'previous_grade', 'VARCHAR(40) NULL')
  await ensureColumn('students', 'previous_transcript_ref', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'guardian_occupation', 'VARCHAR(150) NULL')
  await ensureColumn('students', 'guardian_home_phone', 'VARCHAR(40) NULL')
  await ensureColumn('students', 'guardian_kebele', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'emergency_contact_name', 'VARCHAR(150) NULL')
  await ensureColumn('students', 'emergency_contact_woreda', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'emergency_contact_kebele', 'VARCHAR(100) NULL')
  await ensureColumn('students', 'emergency_contact_phone', 'VARCHAR(40) NULL')
  await ensureColumn('students', 'emergency_contact_home_phone', 'VARCHAR(40) NULL')
  await ensureColumn('students', 'emergency_contact_work_phone', 'VARCHAR(40) NULL')
  await ensureColumn('students', 'emergency_contact', 'VARCHAR(40) NULL')
  await ensureColumn('students', 'photo_path', 'VARCHAR(500) NULL')
  await ensureColumn('students', 'parent_photo_url', 'VARCHAR(500) NULL')
  await ensureColumn('students', 'academic_year', 'VARCHAR(20) NULL')
  await ensureColumn('students', 'registration_date', 'DATE NULL')
  await ensureColumn('students', 'status', "ENUM('Active', 'Pending', 'Archived') NOT NULL DEFAULT 'Active'")
  await pool.query("ALTER TABLE students MODIFY status ENUM('Active', 'Pending', 'Archived', 'Unassigned') NOT NULL DEFAULT 'Active'")
  await ensureColumn('students', 'created_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP')
  await pool.query(
    `UPDATE students
     SET dob = COALESCE(dob, date_of_birth, birth_date),
         date_of_birth = COALESCE(date_of_birth, dob, birth_date),
         birth_date = COALESCE(birth_date, date_of_birth, dob),
         grade = COALESCE(grade, grade_level),
         phone_number = COALESCE(phone_number, phone),
         guardian_relation = COALESCE(guardian_relation, relationship),
         emergency_contact_phone = COALESCE(emergency_contact_phone, emergency_contact),
         registration_date = COALESCE(registration_date, DATE(created_at))`
  )
  await pool.query(
    `UPDATE users student
     JOIN users registrar ON registrar.id = student.registered_by
     SET student.school_id = registrar.school_id
     WHERE student.role = 'Student' AND student.school_id IS NULL
       AND registrar.school_id IS NOT NULL`
  )
  await pool.query(
    `INSERT INTO students (
       user_id, school_id, full_name, email, dob, date_of_birth, grade, grade_level, section,
       gender, previous_school, region, zone, woreda, kebele, house_no, phone_number, phone,
       guardian_name, guardian_relation, relationship, guardian_phone, guardian_email,
       emergency_contact_name, emergency_contact_phone, emergency_contact, address,
       photo_path, academic_year, registration_date, status
     )
     SELECT u.id, u.school_id, u.full_name, u.email, s.date_of_birth, s.date_of_birth,
            u.grade_level, u.grade_level, s.section, s.gender, NULL, NULL, NULL, NULL, NULL, NULL,
            s.phone, s.phone, s.guardian_name, s.relationship, s.relationship, s.guardian_phone,
            s.guardian_email, NULL, COALESCE(s.phone, s.guardian_phone),
            COALESCE(s.phone, s.guardian_phone), s.address, s.photo_path, s.academic_year,
            DATE(u.created_at), s.status
     FROM users u
     JOIN student_records s ON s.user_id = u.id
     WHERE u.role = 'Student' AND u.school_id IS NOT NULL
       AND u.grade_level IN ('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12')
       AND NOT EXISTS (SELECT 1 FROM students existing WHERE existing.user_id = u.id)`
  )
  await pool.query(
    `UPDATE students student
     SET student.section_id = (
       SELECT section.id FROM school_sections section
       WHERE section.school_id = student.school_id
         AND section.grade_level COLLATE utf8mb4_unicode_ci
           = COALESCE(student.grade, student.grade_level) COLLATE utf8mb4_unicode_ci
         AND section.section_name COLLATE utf8mb4_unicode_ci
           = student.section COLLATE utf8mb4_unicode_ci
         AND section.is_active = TRUE
       ORDER BY section.academic_year_id DESC, section.academic_term_id DESC, section.id DESC
       LIMIT 1
     )
     WHERE student.section_id IS NULL AND student.section IS NOT NULL`
  )
  await ensureColumn('student_records', 'section', 'VARCHAR(30) NULL')
  await ensureNullableColumn('student_records', 'date_of_birth', 'DATE NULL')
  await ensureColumn('student_records', 'status', "ENUM('Active', 'Pending', 'Archived') NOT NULL DEFAULT 'Active'")
  await pool.query("ALTER TABLE student_records MODIFY section VARCHAR(30) NULL")
  await pool.query("ALTER TABLE student_records MODIFY status ENUM('Active', 'Pending', 'Archived', 'Unassigned') NOT NULL DEFAULT 'Active'")
  await pool.query(
    `UPDATE students student
     LEFT JOIN school_sections section ON section.id = student.section_id
     LEFT JOIN academic_years activeYear ON activeYear.school_id = student.school_id AND activeYear.is_active = TRUE
     SET student.academic_status = COALESCE(NULLIF(student.academic_status, ''), 'Enrolled'),
         student.section_status = CASE
       WHEN student.section_id IS NOT NULL
         AND LOWER(TRIM(COALESCE(student.section_status, ''))) IN
           ('confirmed / enrolled', 'confirmed', 'enrolled')
         THEN 'Confirmed / Enrolled'
           WHEN student.status = 'Unassigned'
             AND student.academic_status LIKE 'Promoted to %' THEN 'Pending Re-Enrollment'
           WHEN student.status = 'Unassigned' THEN 'Pending Check-In'
           ELSE COALESCE(NULLIF(student.section_status, ''), 'Pending Check-In')
         END,
         student.enrollment_year_id = CASE
           WHEN student.section_id IS NOT NULL
             THEN COALESCE(student.enrollment_year_id, section.academic_year_id, activeYear.id)
           ELSE student.enrollment_year_id
         END
     WHERE student.section_status = 'Pending Check-In'
       OR student.academic_status IS NULL OR student.academic_status = ''
       OR (student.section_id IS NOT NULL AND student.enrollment_year_id IS NULL)`
  )
  await pool.query(
    `UPDATE students
     SET academic_status = 'Active'
     WHERE COALESCE(NULLIF(grade, ''), grade_level) = 'Grade 9'
       AND academic_status = 'Enrolled'`
  )
  await pool.query(
    `UPDATE students student
     JOIN academic_years activeYear ON activeYear.school_id = student.school_id
      AND activeYear.name COLLATE utf8mb4_unicode_ci
        = student.academic_year COLLATE utf8mb4_unicode_ci
      AND activeYear.is_active = TRUE
     SET student.section_status = 'Confirmed / Enrolled',
         student.enrollment_year_id = activeYear.id
     WHERE COALESCE(NULLIF(student.grade, ''), student.grade_level) = 'Grade 9'
       AND student.academic_status = 'Active'
       AND student.status IN ('Active', 'Unassigned')
       AND student.promoted_from_year_id IS NULL
       AND student.section_status IN ('Pending Check-In', 'Pending Re-Enrollment')`
  )
  await pool.query('UPDATE students SET section = NULL WHERE section_id IS NULL')
  await pool.query(
    `UPDATE students SET status = 'Unassigned'
     WHERE section_id IS NULL AND status = 'Active'`
  )
  await pool.query(
    `UPDATE student_records records
     JOIN students student ON student.user_id = records.user_id
     SET records.section = student.section, records.status = student.status
     WHERE student.section_id IS NULL`
  )
  await ensureColumn('student_records', 'graduated_at', 'DATETIME NULL')
  await pool.query(
    `UPDATE users u
     JOIN students student ON student.user_id = u.id AND student.school_id = u.school_id
     SET u.registration_source = 'registrar'
     WHERE u.role = 'Student'
       AND u.is_active = TRUE
       AND u.registration_source = 'pending'
       AND student.status IN ('Active', 'Unassigned')`
  )

  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    migration_key VARCHAR(100) PRIMARY KEY,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`)
  const [legacyMigration] = await pool.execute(
    `SELECT 1 FROM schema_migrations
     WHERE migration_key = 'admin_workspace_legacy_registration_source' LIMIT 1`
  )
  if (!legacyMigration.length) {
    await pool.query(
      `UPDATE users SET registration_source = 'admin'
       WHERE is_active = TRUE AND registration_source = 'pending'`
    )
    await pool.execute(
      `INSERT INTO schema_migrations (migration_key)
       VALUES ('admin_workspace_legacy_registration_source')`
    )
  }

  await ensureForeignKey(
    'users',
    'fk_users_registered_by',
    'ALTER TABLE users ADD CONSTRAINT fk_users_registered_by FOREIGN KEY (registered_by) REFERENCES users(id) ON DELETE SET NULL'
  )

  await pool.query(`CREATE TABLE IF NOT EXISTS system_security_policy (
    id TINYINT PRIMARY KEY,
    min_password_length TINYINT UNSIGNED NOT NULL DEFAULT 8,
    require_password_mixed_case BOOLEAN NOT NULL DEFAULT FALSE,
    require_password_number BOOLEAN NOT NULL DEFAULT FALSE,
    max_failed_logins TINYINT UNSIGNED NOT NULL DEFAULT 5,
    lockout_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 15,
    session_timeout_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 480
  )`)
  await pool.execute('INSERT IGNORE INTO system_security_policy (id) VALUES (1)')
  await pool.query(`CREATE TABLE IF NOT EXISTS admin_delegations (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    delegated_user_id INT NOT NULL,
    created_by INT NOT NULL,
    permissions JSON NOT NULL,
    starts_at DATETIME NOT NULL,
    expires_at DATETIME NOT NULL,
    revoked_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_delegation_active (delegated_user_id, expires_at, revoked_at),
    CONSTRAINT fk_delegation_user FOREIGN KEY (delegated_user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_delegation_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS transcript_verifications (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL UNIQUE,
    student_name VARCHAR(100) NOT NULL,
    grade_level VARCHAR(30) NOT NULL,
    section VARCHAR(30) NULL,
    academic_year VARCHAR(20) NULL,
    verification_code CHAR(32) NOT NULL UNIQUE,
    archived_at DATETIME NOT NULL,
    purged_at DATETIME NULL,
    INDEX idx_transcript_code (verification_code)
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS student_grades (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    assignment_id BIGINT NOT NULL,
    student_id INT NOT NULL,
    school_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    assessment_40 DECIMAL(5,2) NOT NULL,
    final_60 DECIMAL(5,2) NOT NULL,
    total_100 DECIMAL(5,2) NOT NULL,
    updated_by INT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_student_class_term_grade (assignment_id, student_id, academic_year_id, term_id),
    INDEX idx_student_grades_period (school_id, academic_year_id, term_id),
    CONSTRAINT fk_student_grade_assignment FOREIGN KEY (assignment_id) REFERENCES teacher_class_assignments(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_grade_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_grade_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_grade_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_grade_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_grade_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE RESTRICT
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS student_attendance (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    student_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    semester ENUM('1', '2') NOT NULL,
    section_id INT NOT NULL,
    attendance_date DATE NOT NULL,
    status ENUM('Present', 'Absent', 'Late', 'Excused') NOT NULL DEFAULT 'Present',
    remarks VARCHAR(500) NULL,
    created_by INT NOT NULL,
    updated_by INT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_student_attendance_day (school_id, student_id, academic_year_id, term_id, semester, attendance_date),
    INDEX idx_student_attendance_section_date (school_id, section_id, academic_year_id, term_id, attendance_date, status),
    INDEX idx_student_attendance_student_period (school_id, student_id, academic_year_id, term_id, section_id, semester, status),
    CONSTRAINT fk_student_attendance_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_attendance_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_attendance_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_attendance_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_attendance_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_attendance_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_student_attendance_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE RESTRICT
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await pool.query(`CREATE TABLE IF NOT EXISTS student_attendance_semester_totals (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    student_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    semester ENUM('1', '2') NOT NULL,
    section_id INT NOT NULL,
    absent_days INT UNSIGNED NOT NULL,
    created_by INT NOT NULL,
    updated_by INT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_student_attendance_semester_total (school_id, student_id, academic_year_id, term_id, semester, section_id),
    INDEX idx_student_attendance_totals_section (school_id, section_id, academic_year_id, term_id, semester),
    CONSTRAINT fk_student_attendance_total_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_attendance_total_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_attendance_total_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_attendance_total_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_attendance_total_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_student_attendance_total_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_student_attendance_total_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE RESTRICT
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await pool.query(`CREATE TABLE IF NOT EXISTS attendance_report_submissions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    semester ENUM('1', '2') NOT NULL,
    report_type ENUM('Monthly', 'Semester') NOT NULL,
    report_month CHAR(7) NOT NULL DEFAULT '',
    section_id INT NOT NULL,
    summary_json JSON NOT NULL,
    status ENUM('Draft', 'Submitted', 'Reviewed') NOT NULL DEFAULT 'Draft',
    submitted_by INT NOT NULL,
    submitted_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_attendance_report_period (school_id, academic_year_id, term_id, section_id, report_type, report_month),
    INDEX idx_attendance_report_submissions (school_id, status, academic_year_id, term_id, section_id),
    CONSTRAINT fk_attendance_report_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_attendance_report_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_attendance_report_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_attendance_report_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_attendance_report_submitter FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE RESTRICT
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await pool.query(`CREATE TABLE IF NOT EXISTS staff_attendance (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    staff_id INT NOT NULL,
    staff_role ENUM('Teacher', 'Registrar', 'Vice Principal', 'Principal') NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    attendance_date DATE NOT NULL,
    check_in_time TIME NULL,
    status ENUM('Present', 'Absent', 'Late', 'Excused/Permission') NOT NULL,
    remarks VARCHAR(500) NULL,
    verification_method ENUM('Office Desk', 'School Network', 'Campus Geofence') NOT NULL,
    recorded_by INT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_staff_attendance_staff_day (staff_id, attendance_date),
    INDEX idx_staff_attendance_school_period (school_id, academic_year_id, term_id, attendance_date),
    CONSTRAINT fk_staff_attendance_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_staff_attendance_staff FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_staff_attendance_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_staff_attendance_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_staff_attendance_recorder FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE RESTRICT
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await pool.query(`CREATE TABLE IF NOT EXISTS teacher_attendance (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    attendance_date DATE NOT NULL,
    section_id INT NOT NULL,
    teacher_id INT NOT NULL,
    recorded_by INT NOT NULL,
    status ENUM('Present', 'Absent', 'Late', 'Excused/Permission') NOT NULL,
    remarks VARCHAR(500) NULL,
    submission_status ENUM('Draft', 'Submitted') NOT NULL DEFAULT 'Draft',
    submitted_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_teacher_attendance_entry
      (school_id, academic_year_id, term_id, attendance_date, section_id, teacher_id),
    INDEX idx_teacher_attendance_report (school_id, attendance_date, section_id, submission_status),
    CONSTRAINT fk_teacher_attendance_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_attendance_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_attendance_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_attendance_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_attendance_teacher FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_attendance_recorder FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE RESTRICT
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await pool.query(`CREATE TABLE IF NOT EXISTS teacher_attendance_submissions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    attendance_date DATE NOT NULL,
    section_id INT NOT NULL,
    submitted_by INT NOT NULL,
    snapshot_json JSON NOT NULL,
    submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_teacher_attendance_submission
      (school_id, academic_year_id, term_id, attendance_date, section_id),
    INDEX idx_teacher_attendance_submissions (school_id, attendance_date, section_id),
    CONSTRAINT fk_teacher_attendance_submission_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_attendance_submission_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_attendance_submission_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_attendance_submission_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_attendance_submission_submitter FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE RESTRICT
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await pool.query(`CREATE TABLE IF NOT EXISTS section_result_submissions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    section_id INT NOT NULL,
    school_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    status ENUM('submitted_to_registrar', 'submitted_to_principal', 'approved_by_principal', 'returned_to_unit_leader', 'published') NOT NULL DEFAULT 'submitted_to_registrar',
    registrar_return_note VARCHAR(500) NULL,
    submitted_by INT NOT NULL,
    registrar_user_id INT NULL,
    submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    published_by INT NULL,
    published_at TIMESTAMP NULL,
    UNIQUE KEY uq_section_result_submission_period (section_id, academic_year_id, term_id),
    INDEX idx_section_result_submissions_school_status (school_id, status, submitted_at),
    CONSTRAINT fk_section_submission_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_section_submission_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_section_submission_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_section_submission_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_section_submission_submitter FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_section_submission_publisher FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE RESTRICT
  )`)
  await pool.query(`CREATE TABLE IF NOT EXISTS teacher_subject_result_submissions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    assignment_id BIGINT NOT NULL,
    section_id INT NOT NULL,
    school_id INT NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    status ENUM('DRAFT', 'SUBMITTED_TO_UNIT_LEADER', 'RETURNED_TO_TEACHER', 'FORWARDED_TO_REGISTRAR', 'SUBMITTED_TO_REGISTRAR', 'APPROVED', 'LOCKED') NOT NULL DEFAULT 'DRAFT',
    submitted_by INT NOT NULL,
    submitted_at TIMESTAMP NULL DEFAULT NULL,
    UNIQUE KEY uq_teacher_subject_submission_period (assignment_id, academic_year_id, term_id),
    INDEX idx_teacher_subject_submission_section (section_id, academic_year_id, term_id),
    CONSTRAINT fk_teacher_subject_submission_assignment FOREIGN KEY (assignment_id) REFERENCES teacher_class_assignments(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_subject_submission_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_subject_submission_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_subject_submission_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_subject_submission_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
    CONSTRAINT fk_teacher_subject_submission_teacher FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE RESTRICT
  )`)
  await pool.query("ALTER TABLE teacher_subject_result_submissions MODIFY status ENUM('submitted_to_homeroom', 'DRAFT', 'SUBMITTED_TO_UNIT_LEADER', 'RETURNED_TO_TEACHER', 'FORWARDED_TO_REGISTRAR', 'SUBMITTED_TO_REGISTRAR', 'APPROVED', 'LOCKED') NOT NULL DEFAULT 'DRAFT'")
  await pool.query("UPDATE teacher_subject_result_submissions SET status = 'SUBMITTED_TO_UNIT_LEADER' WHERE status = 'submitted_to_homeroom'")
  await pool.query("ALTER TABLE teacher_subject_result_submissions MODIFY status ENUM('DRAFT', 'SUBMITTED_TO_UNIT_LEADER', 'RETURNED_TO_TEACHER', 'FORWARDED_TO_REGISTRAR', 'SUBMITTED_TO_REGISTRAR', 'APPROVED', 'LOCKED') NOT NULL DEFAULT 'DRAFT'")
  await pool.query('ALTER TABLE teacher_subject_result_submissions MODIFY submitted_at TIMESTAMP NULL DEFAULT NULL')
  const [[sectionSubmissionStatusColumn]] = await pool.execute(
    `SELECT column_type AS columnType FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'section_result_submissions'
       AND column_name = 'status' LIMIT 1`
  )
  const sectionSubmissionStatusType = sectionSubmissionStatusColumn?.columnType || ''
  const requiredSectionStatuses = [
    "'submitted_to_registrar'",
    "'submitted_to_principal'",
    "'approved_by_principal'",
    "'returned_to_unit_leader'",
    "'published'",
  ]
  if (!requiredSectionStatuses.every((status) => sectionSubmissionStatusType.includes(status))) {
    await pool.query("ALTER TABLE section_result_submissions MODIFY status VARCHAR(40) NOT NULL DEFAULT 'submitted_to_registrar'")
    await pool.query(
      `UPDATE section_result_submissions
       SET status = CASE BINARY status
         WHEN 'SUBMITTED_TO_REGISTRAR' THEN 'submitted_to_registrar'
         WHEN 'awaiting_principal_approval' THEN 'submitted_to_registrar'
         WHEN 'submitted' THEN 'submitted_to_registrar'
         WHEN 'approved' THEN 'approved_by_principal'
         ELSE status
       END`
    )
    await pool.query("ALTER TABLE section_result_submissions MODIFY status ENUM('submitted_to_registrar', 'submitted_to_principal', 'approved_by_principal', 'returned_to_unit_leader', 'published') NOT NULL DEFAULT 'submitted_to_registrar'")
  }
  await ensureColumn('section_result_submissions', 'registrar_return_note', 'VARCHAR(500) NULL')
  await ensureColumn('section_result_submissions', 'registrar_user_id', 'INT NULL')
  await ensureColumn('section_result_submissions', 'approved_by', 'INT NULL')
  await ensureColumn('section_result_submissions', 'approved_at', 'TIMESTAMP NULL')
  await ensureColumn('section_result_submissions', 'approval_school_name', 'VARCHAR(150) NULL')
  await ensureColumn('section_result_submissions', 'approval_school_code', 'VARCHAR(50) NULL')
  await ensureColumn('section_result_submissions', 'approval_school_address', 'VARCHAR(255) NULL')
  await ensureColumn('section_result_submissions', 'approval_school_region', 'VARCHAR(100) NULL')
  await ensureColumn('section_result_submissions', 'approval_school_zone', 'VARCHAR(100) NULL')
  await ensureColumn('section_result_submissions', 'approval_school_wereda', 'VARCHAR(100) NULL')
  await ensureColumn('section_result_submissions', 'approval_school_contact', 'VARCHAR(255) NULL')
  await ensureColumn('section_result_submissions', 'approval_name', 'VARCHAR(200) NULL')
  await ensureColumn('section_result_submissions', 'approved_by_name', 'VARCHAR(150) NULL')
  await ensureColumn('section_result_submissions', 'approved_by_role', 'VARCHAR(30) NULL')
  await ensureColumn('section_result_submissions', 'delegated_by_user_id', 'INT NULL')
  await ensureColumn('section_result_submissions', 'approval_delegation_id', 'BIGINT NULL')
  await ensureColumn('section_result_submissions', 'approval_context', 'VARCHAR(250) NULL')
  await ensureForeignKey(
    'section_result_submissions',
    'fk_section_submission_approver',
    'ALTER TABLE section_result_submissions ADD CONSTRAINT fk_section_submission_approver FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE RESTRICT'
  )
  await ensureForeignKey(
    'section_result_submissions',
    'fk_section_submission_registrar',
    'ALTER TABLE section_result_submissions ADD CONSTRAINT fk_section_submission_registrar FOREIGN KEY (registrar_user_id) REFERENCES users(id) ON DELETE SET NULL'
  )
  await pool.query('ALTER TABLE section_result_submissions MODIFY approval_name VARCHAR(200) NULL')
  await pool.query(`CREATE TABLE IF NOT EXISTS principal_result_approval_delegations (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    vice_principal_id INT NOT NULL,
    delegated_by_user_id INT NOT NULL,
    delegated_by_role VARCHAR(30) NOT NULL,
    starts_at DATETIME NOT NULL,
    ends_at DATETIME NULL,
    revoked_by_user_id INT NULL,
    revoked_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_result_delegation_school_active (school_id, revoked_at, ends_at),
    INDEX idx_result_delegation_vice_principal (vice_principal_id, school_id, starts_at),
    CONSTRAINT fk_result_delegation_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_result_delegation_vice_principal FOREIGN KEY (vice_principal_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_result_delegation_grantor FOREIGN KEY (delegated_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_result_delegation_revoker FOREIGN KEY (revoked_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureForeignKey(
    'section_result_submissions',
    'fk_section_submission_delegator',
    'ALTER TABLE section_result_submissions ADD CONSTRAINT fk_section_submission_delegator FOREIGN KEY (delegated_by_user_id) REFERENCES users(id) ON DELETE RESTRICT'
  )
  await ensureForeignKey(
    'section_result_submissions',
    'fk_section_submission_delegation',
    'ALTER TABLE section_result_submissions ADD CONSTRAINT fk_section_submission_delegation FOREIGN KEY (approval_delegation_id) REFERENCES principal_result_approval_delegations(id) ON DELETE RESTRICT'
  )
  await pool.query(
    `UPDATE section_result_submissions submission
     JOIN users approver ON approver.id = submission.approved_by
     SET submission.approved_by_role = COALESCE(submission.approved_by_role, approver.role),
         submission.approval_name = COALESCE(submission.approval_name, approver.full_name),
         submission.approved_by_name = COALESCE(submission.approved_by_name, submission.approval_name, approver.full_name),
         submission.approval_context = COALESCE(submission.approval_context,
           CONCAT('Approved by ', COALESCE(submission.approval_name, approver.full_name)))
     WHERE submission.approved_by IS NOT NULL`
  )
  await ensureForeignKey(
    'section_result_submissions',
    'fk_section_submission_school',
    'ALTER TABLE section_result_submissions ADD CONSTRAINT fk_section_submission_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE'
  )
  await pool.query(`CREATE TABLE IF NOT EXISTS section_result_approval_history (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    submission_id BIGINT NOT NULL,
    approved_by_user_id INT NOT NULL,
    approved_by_role VARCHAR(30) NOT NULL,
    delegated_by_user_id INT NULL,
    approval_delegation_id BIGINT NULL,
    approval_name VARCHAR(200) NOT NULL,
    approval_context VARCHAR(250) NOT NULL,
    approved_at DATETIME NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_result_approval_history_submission (submission_id),
    INDEX idx_result_approval_history_school (school_id, approved_at),
    CONSTRAINT fk_result_approval_history_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_result_approval_history_submission FOREIGN KEY (submission_id) REFERENCES section_result_submissions(id) ON DELETE CASCADE,
    CONSTRAINT fk_result_approval_history_approver FOREIGN KEY (approved_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_result_approval_history_delegator FOREIGN KEY (delegated_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_result_approval_history_delegation FOREIGN KEY (approval_delegation_id) REFERENCES principal_result_approval_delegations(id) ON DELETE RESTRICT
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await pool.query(
    `INSERT IGNORE INTO section_result_approval_history
       (school_id, submission_id, approved_by_user_id, approved_by_role,
        delegated_by_user_id, approval_delegation_id, approval_name,
        approval_context, approved_at)
     SELECT submission.school_id, submission.id, submission.approved_by,
            COALESCE(submission.approved_by_role, approver.role),
            submission.delegated_by_user_id, submission.approval_delegation_id,
            COALESCE(submission.approval_name, approver.full_name),
            COALESCE(submission.approval_context,
              CONCAT('Approved by ', COALESCE(submission.approval_name, approver.full_name))),
            submission.approved_at
     FROM section_result_submissions submission
     JOIN users approver ON approver.id = submission.approved_by
     WHERE submission.approved_by IS NOT NULL AND submission.approved_at IS NOT NULL`
  )
  await pool.query(`CREATE TABLE IF NOT EXISTS approved_student_term_summaries (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    student_id INT NOT NULL,
    section_id INT NOT NULL,
    submission_id BIGINT NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    grade_level VARCHAR(30) NOT NULL,
    section_name VARCHAR(30) NOT NULL,
    average_100 DECIMAL(5,2) NOT NULL,
    section_rank INT NOT NULL,
    annual_average_100 DECIMAL(5,2) NULL,
    annual_rank INT NULL,
    promotion_status VARCHAR(20) NULL,
    approved_at DATETIME NOT NULL,
    UNIQUE KEY uq_approved_student_term (school_id, student_id, academic_year_id, term_id),
    UNIQUE KEY uq_approved_student_submission (submission_id, student_id),
    INDEX idx_approved_student_history (school_id, student_id, academic_year_id, term_id),
    INDEX idx_approved_section_term (school_id, academic_year_id, grade_level, section_name, term_id),
    CONSTRAINT fk_approved_summary_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_approved_summary_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_approved_summary_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
    CONSTRAINT fk_approved_summary_submission FOREIGN KEY (submission_id) REFERENCES section_result_submissions(id) ON DELETE CASCADE,
    CONSTRAINT fk_approved_summary_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
    CONSTRAINT fk_approved_summary_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await backfillApprovedStudentTermSummaries()
  await pool.query(`CREATE TABLE IF NOT EXISTS permanent_academic_records (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    student_id INT NOT NULL,
    student_name VARCHAR(150) NOT NULL,
    student_number VARCHAR(50) NULL,
    grade_level VARCHAR(30) NOT NULL,
    section_name VARCHAR(30) NOT NULL,
    assignment_id BIGINT NOT NULL,
    subject VARCHAR(100) NOT NULL,
    academic_year_id INT NOT NULL,
    term_id INT NOT NULL,
    academic_year VARCHAR(20) NOT NULL,
    semester VARCHAR(40) NOT NULL,
    assessment_40 DECIMAL(5,2) NOT NULL,
    final_60 DECIMAL(5,2) NOT NULL,
    total_100 DECIMAL(5,2) NOT NULL,
    grade_point DECIMAL(3,2) NOT NULL,
    sgpa DECIMAL(3,2) NOT NULL,
    cgpa DECIMAL(3,2) NOT NULL,
    school_name VARCHAR(150) NOT NULL,
    school_code VARCHAR(50) NULL,
    school_address VARCHAR(255) NULL,
    school_region VARCHAR(100) NULL,
    school_zone VARCHAR(100) NULL,
    school_wereda VARCHAR(100) NULL,
    school_contact VARCHAR(255) NULL,
    principal_name VARCHAR(150) NULL,
    approved_by_name VARCHAR(150) NULL,
    approved_by INT NOT NULL,
    approved_at DATETIME NOT NULL,
    source_submission_id BIGINT NOT NULL,
    archived_by INT NOT NULL,
    archived_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_permanent_student_subject_term (school_id, student_id, assignment_id, academic_year_id, term_id),
    INDEX idx_permanent_student_history (school_id, student_id, archived_at),
    INDEX idx_permanent_school_period (school_id, academic_year_id, term_id)
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await pool.query(`CREATE TABLE IF NOT EXISTS prior_school_transcript_periods (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    school_id INT NOT NULL,
    student_id INT NOT NULL,
    source_school_name VARCHAR(150) NOT NULL,
    source_school_identifier VARCHAR(50) NULL,
    source_school_location VARCHAR(200) NULL,
    grade_level VARCHAR(30) NOT NULL,
    section_name VARCHAR(30) NULL,
    academic_year VARCHAR(20) NOT NULL,
    semester VARCHAR(40) NOT NULL,
    rank_value INT NULL,
    conduct VARCHAR(100) NULL,
    attachment_file_name VARCHAR(255) NULL,
    attachment_mime_type VARCHAR(100) NULL,
    created_by INT NULL,
    updated_by INT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_prior_transcript_period (school_id, student_id, grade_level, academic_year, semester),
    INDEX idx_prior_transcript_student_year (school_id, student_id, academic_year),
    CONSTRAINT fk_prior_transcript_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_prior_transcript_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    CONSTRAINT fk_prior_transcript_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT fk_prior_transcript_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureColumn('prior_school_transcript_periods', 'source_school_identifier', 'VARCHAR(50) NULL')
  await pool.query(`CREATE TABLE IF NOT EXISTS prior_school_transcript_subjects (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    period_id BIGINT NOT NULL,
    subject VARCHAR(100) NOT NULL,
    total_100 DECIMAL(5,2) NULL,
    UNIQUE KEY uq_prior_transcript_subject (period_id, subject),
    CONSTRAINT fk_prior_transcript_subject_period FOREIGN KEY (period_id)
      REFERENCES prior_school_transcript_periods(id) ON DELETE CASCADE
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await pool.query(`CREATE TABLE IF NOT EXISTS registrar_student_result_transfers (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    sender_school_id INT NOT NULL,
    recipient_school_id INT NOT NULL,
    source_student_id INT NULL,
    source_student_name VARCHAR(100) NOT NULL,
    source_student_number VARCHAR(50) NULL,
    source_student_photo_url VARCHAR(500) NULL,
    source_student_gender VARCHAR(20) NULL,
    source_student_date_of_birth DATE NULL,
    source_student_phone VARCHAR(40) NULL,
    source_student_birth_year SMALLINT NULL,
    source_student_age SMALLINT NULL,
    source_student_address VARCHAR(1000) NULL,
    source_student_guardian_name VARCHAR(150) NULL,
    source_student_guardian_phone VARCHAR(40) NULL,
    source_student_initial_admission_date DATE NULL,
    source_school_name VARCHAR(150) NOT NULL,
    source_school_identifier VARCHAR(50) NULL,
    recipient_student_id INT NULL,
    status ENUM('Pending', 'Accepted') NOT NULL DEFAULT 'Pending',
    sent_by INT NULL,
    accepted_by INT NULL,
    sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    accepted_at DATETIME NULL,
    INDEX idx_result_transfer_inbox (recipient_school_id, status, sent_at),
    INDEX idx_result_transfer_sender (sender_school_id, sent_at),
    CONSTRAINT fk_result_transfer_sender_school FOREIGN KEY (sender_school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_result_transfer_recipient_school FOREIGN KEY (recipient_school_id) REFERENCES schools(id) ON DELETE CASCADE,
    CONSTRAINT fk_result_transfer_source_student FOREIGN KEY (source_student_id) REFERENCES students(id) ON DELETE SET NULL,
    CONSTRAINT fk_result_transfer_recipient_student FOREIGN KEY (recipient_student_id) REFERENCES students(id) ON DELETE SET NULL,
    CONSTRAINT fk_result_transfer_sender_user FOREIGN KEY (sent_by) REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT fk_result_transfer_acceptor_user FOREIGN KEY (accepted_by) REFERENCES users(id) ON DELETE SET NULL
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureColumn('registrar_student_result_transfers', 'source_student_photo_url', 'VARCHAR(500) NULL')
  await ensureColumn('registrar_student_result_transfers', 'source_student_gender', 'VARCHAR(20) NULL')
  await ensureColumn('registrar_student_result_transfers', 'source_student_date_of_birth', 'DATE NULL')
  await ensureColumn('registrar_student_result_transfers', 'source_student_phone', 'VARCHAR(40) NULL')
  await ensureColumn('registrar_student_result_transfers', 'source_student_birth_year', 'SMALLINT NULL')
  await ensureColumn('registrar_student_result_transfers', 'source_student_age', 'SMALLINT NULL')
  await ensureColumn('registrar_student_result_transfers', 'source_student_address', 'VARCHAR(1000) NULL')
  await ensureColumn('registrar_student_result_transfers', 'source_student_guardian_name', 'VARCHAR(150) NULL')
  await ensureColumn('registrar_student_result_transfers', 'source_student_guardian_phone', 'VARCHAR(40) NULL')
  await ensureColumn('registrar_student_result_transfers', 'source_student_initial_admission_date', 'DATE NULL')
  await pool.query(`CREATE TABLE IF NOT EXISTS registrar_student_result_transfer_periods (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    transfer_id BIGINT NOT NULL,
    grade_level VARCHAR(30) NOT NULL,
    section_name VARCHAR(30) NULL,
    academic_year VARCHAR(20) NOT NULL,
    semester VARCHAR(40) NOT NULL,
    UNIQUE KEY uq_result_transfer_period (transfer_id, grade_level, academic_year, semester),
    CONSTRAINT fk_result_transfer_period_transfer FOREIGN KEY (transfer_id)
      REFERENCES registrar_student_result_transfers(id) ON DELETE CASCADE
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await pool.query(`CREATE TABLE IF NOT EXISTS registrar_student_result_transfer_subjects (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    period_id BIGINT NOT NULL,
    subject VARCHAR(100) NOT NULL,
    total_100 DECIMAL(5,2) NULL,
    UNIQUE KEY uq_result_transfer_subject (period_id, subject),
    CONSTRAINT fk_result_transfer_subject_period FOREIGN KEY (period_id)
      REFERENCES registrar_student_result_transfer_periods(id) ON DELETE CASCADE
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureColumn('permanent_academic_records', 'homeroom_teacher_name', 'VARCHAR(150) NULL')
  await ensureColumn('permanent_academic_records', 'school_code', 'VARCHAR(50) NULL')
  await ensureColumn('permanent_academic_records', 'school_address', 'VARCHAR(255) NULL')
  await ensureColumn('permanent_academic_records', 'school_region', 'VARCHAR(100) NULL')
  await ensureColumn('permanent_academic_records', 'school_zone', 'VARCHAR(100) NULL')
  await ensureColumn('permanent_academic_records', 'school_wereda', 'VARCHAR(100) NULL')
  await ensureColumn('permanent_academic_records', 'school_contact', 'VARCHAR(255) NULL')
  await ensureColumn('permanent_academic_records', 'approved_by_name', 'VARCHAR(150) NULL')
  await ensureColumn('permanent_academic_records', 'approved_by', 'INT NULL')
  await ensureColumn('permanent_academic_records', 'approved_at', 'DATETIME NULL')
  await ensureColumn('permanent_academic_records', 'approved_by_role', 'VARCHAR(30) NULL')
  await ensureColumn('permanent_academic_records', 'delegated_by_user_id', 'INT NULL')
  await ensureColumn('permanent_academic_records', 'approval_delegation_id', 'BIGINT NULL')
  await ensureColumn('permanent_academic_records', 'approval_context', 'VARCHAR(250) NULL')
  await pool.query('ALTER TABLE permanent_academic_records MODIFY principal_name VARCHAR(200) NULL')
  await pool.query('ALTER TABLE permanent_academic_records MODIFY approved_by INT NULL')
  await pool.query('ALTER TABLE permanent_academic_records MODIFY approved_at DATETIME NULL')
  await ensureForeignKey(
    'permanent_academic_records',
    'fk_permanent_record_delegator',
    'ALTER TABLE permanent_academic_records ADD CONSTRAINT fk_permanent_record_delegator FOREIGN KEY (delegated_by_user_id) REFERENCES users(id) ON DELETE RESTRICT'
  )
  await ensureForeignKey(
    'permanent_academic_records',
    'fk_permanent_record_delegation',
    'ALTER TABLE permanent_academic_records ADD CONSTRAINT fk_permanent_record_delegation FOREIGN KEY (approval_delegation_id) REFERENCES principal_result_approval_delegations(id) ON DELETE RESTRICT'
  )
  await pool.query(
    `UPDATE permanent_academic_records archived
     JOIN section_result_submissions submission
       ON submission.id = archived.source_submission_id
       AND submission.school_id = archived.school_id
     SET archived.approved_by = COALESCE(archived.approved_by, submission.approved_by),
         archived.approved_at = COALESCE(archived.approved_at, submission.approved_at),
         archived.approved_by_role = COALESCE(archived.approved_by_role, submission.approved_by_role),
         archived.delegated_by_user_id = COALESCE(archived.delegated_by_user_id, submission.delegated_by_user_id),
         archived.approval_delegation_id = COALESCE(archived.approval_delegation_id, submission.approval_delegation_id),
         archived.approval_context = COALESCE(archived.approval_context, submission.approval_context)
     WHERE archived.approved_by IS NULL OR archived.approved_at IS NULL
        OR archived.approved_by_role IS NULL OR archived.approval_context IS NULL`
  )
  const [unforwardedWorkflowRepair] = await pool.query(
    `UPDATE teacher_subject_result_submissions subjectSubmission
     LEFT JOIN section_result_submissions sectionSubmission
       ON sectionSubmission.section_id = subjectSubmission.section_id
       AND sectionSubmission.school_id = subjectSubmission.school_id
       AND sectionSubmission.academic_year_id = subjectSubmission.academic_year_id
       AND sectionSubmission.term_id = subjectSubmission.term_id
     SET subjectSubmission.status = CASE
       WHEN subjectSubmission.submitted_at IS NOT NULL AND EXISTS (
         SELECT 1 FROM student_grades grade
         WHERE grade.assignment_id = subjectSubmission.assignment_id
           AND grade.school_id = subjectSubmission.school_id
           AND grade.academic_year_id = subjectSubmission.academic_year_id
           AND grade.term_id = subjectSubmission.term_id
           AND grade.assessment_40 IS NOT NULL AND grade.final_60 IS NOT NULL
       ) THEN 'SUBMITTED_TO_UNIT_LEADER'
       ELSE 'DRAFT'
     END,
     subjectSubmission.submitted_at = CASE
       WHEN subjectSubmission.submitted_at IS NOT NULL AND EXISTS (
         SELECT 1 FROM student_grades grade
         WHERE grade.assignment_id = subjectSubmission.assignment_id
           AND grade.school_id = subjectSubmission.school_id
           AND grade.academic_year_id = subjectSubmission.academic_year_id
           AND grade.term_id = subjectSubmission.term_id
           AND grade.assessment_40 IS NOT NULL AND grade.final_60 IS NOT NULL
       ) THEN subjectSubmission.submitted_at
       ELSE NULL
     END
     WHERE subjectSubmission.status IN
       ('FORWARDED_TO_REGISTRAR', 'SUBMITTED_TO_REGISTRAR', 'APPROVED', 'LOCKED')
       AND COALESCE(sectionSubmission.status, '') NOT IN ('approved_by_principal', 'published')
       AND (subjectSubmission.submitted_at IS NULL
         OR sectionSubmission.id IS NULL
         OR sectionSubmission.status NOT IN
           ('submitted_to_registrar', 'submitted_to_principal', 'approved_by_principal', 'published')
         OR sectionSubmission.submitted_at IS NULL)
       AND NOT EXISTS (
         SELECT 1 FROM section_result_submissions finalSection
         WHERE finalSection.section_id = subjectSubmission.section_id
           AND finalSection.school_id = subjectSubmission.school_id
           AND finalSection.academic_year_id = subjectSubmission.academic_year_id
           AND finalSection.term_id = subjectSubmission.term_id
           AND ${verifiedPrincipalApprovalSql('finalSection')}
       )`
  )
  const [incompleteWorkflowRepair] = await pool.query(
    `UPDATE teacher_subject_result_submissions subjectSubmission
     SET subjectSubmission.status = 'DRAFT', subjectSubmission.submitted_at = NULL
     WHERE subjectSubmission.status IN
       ('SUBMITTED_TO_UNIT_LEADER', 'FORWARDED_TO_REGISTRAR', 'SUBMITTED_TO_REGISTRAR', 'APPROVED', 'LOCKED')
       AND NOT EXISTS (
         SELECT 1 FROM section_result_submissions finalSection
         WHERE finalSection.section_id = subjectSubmission.section_id
           AND finalSection.school_id = subjectSubmission.school_id
           AND finalSection.academic_year_id = subjectSubmission.academic_year_id
           AND finalSection.term_id = subjectSubmission.term_id
           AND finalSection.status IN ('approved_by_principal', 'published')
       )
       AND (subjectSubmission.submitted_at IS NULL OR NOT EXISTS (
           SELECT 1 FROM student_grades grade
           WHERE grade.assignment_id = subjectSubmission.assignment_id
             AND grade.school_id = subjectSubmission.school_id
             AND grade.academic_year_id = subjectSubmission.academic_year_id
             AND grade.term_id = subjectSubmission.term_id
             AND grade.assessment_40 IS NOT NULL AND grade.final_60 IS NOT NULL
         ))
       `
  )
  const repairedWorkflowRows = Number(unforwardedWorkflowRepair.affectedRows || 0)
    + Number(incompleteWorkflowRepair.affectedRows || 0)
  if (repairedWorkflowRows > 0) {
    console.warn(
      `[teacher-marks-workflow] Repaired ${repairedWorkflowRows} unverified stale subject workflow row(s); verified Principal approvals were preserved.`
    )
  }

  const [finalizedSubjectRows] = await pool.query(
    `SELECT sectionSubmission.id AS submissionId,
            subjectSubmission.id AS subjectSubmissionId,
            subjectSubmission.section_id AS sectionId,
            subjectSubmission.assignment_id AS assignmentId,
            subjectSubmission.school_id AS schoolId,
            subjectSubmission.academic_year_id AS academicYearId,
            subjectSubmission.term_id AS termId,
            subjectSubmission.status AS subjectStatus
     FROM teacher_subject_result_submissions subjectSubmission
     JOIN section_result_submissions sectionSubmission
       ON sectionSubmission.section_id = subjectSubmission.section_id
       AND sectionSubmission.school_id = subjectSubmission.school_id
       AND sectionSubmission.academic_year_id = subjectSubmission.academic_year_id
       AND sectionSubmission.term_id = subjectSubmission.term_id
     WHERE ${verifiedPrincipalApprovalSql('sectionSubmission')}
     ORDER BY subjectSubmission.school_id, subjectSubmission.academic_year_id,
              subjectSubmission.section_id, subjectSubmission.assignment_id`
  )
  const [unverifiedFinalSections] = await pool.query(
    `SELECT sectionSubmission.id AS submissionId,
            sectionSubmission.school_id AS schoolId,
            sectionSubmission.academic_year_id AS academicYearId,
            sectionSubmission.section_id AS sectionId,
            COUNT(DISTINCT subjectSubmission.id) AS subjectRows,
            COUNT(DISTINCT CASE WHEN subjectSubmission.status <> 'LOCKED'
              THEN subjectSubmission.id END) AS unlockedSubjectRows
     FROM section_result_submissions sectionSubmission
     LEFT JOIN teacher_subject_result_submissions subjectSubmission
       ON subjectSubmission.section_id = sectionSubmission.section_id
       AND subjectSubmission.school_id = sectionSubmission.school_id
       AND subjectSubmission.academic_year_id = sectionSubmission.academic_year_id
       AND subjectSubmission.term_id = sectionSubmission.term_id
     WHERE sectionSubmission.status IN ('approved_by_principal', 'published')
       AND NOT ${verifiedPrincipalApprovalSql('sectionSubmission')}
     GROUP BY sectionSubmission.id, sectionSubmission.school_id,
              sectionSubmission.academic_year_id, sectionSubmission.section_id`
  )

  const summaryByScope = new Map()
  const getScopeSummary = (row) => {
    const key = `${row.schoolId}:${row.academicYearId}`
    if (!summaryByScope.has(key)) {
      summaryByScope.set(key, {
        schoolId: Number(row.schoolId),
        academicYearId: Number(row.academicYearId),
        verifiedSections: new Set(),
        rowsAlreadyLocked: 0,
        rowsToLock: 0,
        unverifiedSections: new Set(),
        unverifiedSubjectRows: 0,
        unverifiedUnlockedRows: 0,
      })
    }
    return summaryByScope.get(key)
  }
  for (const row of finalizedSubjectRows) {
    const summary = getScopeSummary(row)
    summary.verifiedSections.add(Number(row.submissionId))
    if (row.subjectStatus === 'LOCKED') summary.rowsAlreadyLocked += 1
    else summary.rowsToLock += 1
  }
  for (const row of unverifiedFinalSections) {
    const summary = getScopeSummary(row)
    summary.unverifiedSections.add(Number(row.submissionId))
    summary.unverifiedSubjectRows += Number(row.subjectRows || 0)
    summary.unverifiedUnlockedRows += Number(row.unlockedSubjectRows || 0)
  }
  const reconciliationSummary = [...summaryByScope.values()]
    .map((summary) => ({
      schoolId: summary.schoolId,
      academicYearId: summary.academicYearId,
      verifiedSections: summary.verifiedSections.size,
      rowsAlreadyLocked: summary.rowsAlreadyLocked,
      rowsToLock: summary.rowsToLock,
      unverifiedSections: summary.unverifiedSections.size,
      unverifiedSubjectRows: summary.unverifiedSubjectRows,
      unverifiedUnlockedRows: summary.unverifiedUnlockedRows,
    }))
    .sort((left, right) => left.schoolId - right.schoolId
      || left.academicYearId - right.academicYearId)
  if (finalizedSubjectRows.some((row) => row.subjectStatus !== 'LOCKED')) {
    const [relockResult] = await pool.query(
      `UPDATE teacher_subject_result_submissions subjectSubmission
       JOIN section_result_submissions sectionSubmission
         ON sectionSubmission.section_id = subjectSubmission.section_id
         AND sectionSubmission.school_id = subjectSubmission.school_id
         AND sectionSubmission.academic_year_id = subjectSubmission.academic_year_id
         AND sectionSubmission.term_id = subjectSubmission.term_id
       SET subjectSubmission.status = 'LOCKED'
       WHERE subjectSubmission.status <> 'LOCKED'
         AND ${verifiedPrincipalApprovalSql('sectionSubmission')}`
    )
    console.info(
      `[teacher-marks-workflow] Principal approval reconciliation applied ${Number(relockResult.affectedRows || 0)} row(s); summary:`,
      JSON.stringify(reconciliationSummary)
    )
  }
  const [sectionYearMigration] = await pool.execute(
    `SELECT 1 FROM schema_migrations
     WHERE migration_key = 'section_assignment_academic_year_labels_v1' LIMIT 1`
  )
  if (!sectionYearMigration.length) {
    const [ambiguousSectionYears] = await pool.query(
      `SELECT submission.school_id AS schoolId, submission.section_id AS sectionId
       FROM permanent_academic_records record
       JOIN section_result_submissions submission
         ON submission.id = record.source_submission_id
         AND submission.school_id = record.school_id
       WHERE record.academic_year IS NOT NULL AND record.academic_year <> ''
       GROUP BY submission.school_id, submission.section_id
       HAVING COUNT(DISTINCT record.academic_year) > 1
       LIMIT 1`
    )
    if (ambiguousSectionYears.length) {
      const { schoolId, sectionId } = ambiguousSectionYears[0]
      throw new Error(
        `Section ${sectionId} in school ${schoolId} has archived results from multiple academic years; assignment year labels need manual resolution.`
      )
    }
    await pool.query(
      `UPDATE school_sections section
       LEFT JOIN (
         SELECT submission.school_id, submission.section_id,
                MIN(record.academic_year) AS academicYearLabel,
                COUNT(DISTINCT record.academic_year) AS academicYearCount
         FROM permanent_academic_records record
         JOIN section_result_submissions submission
           ON submission.id = record.source_submission_id
           AND submission.school_id = record.school_id
         WHERE record.academic_year IS NOT NULL AND record.academic_year <> ''
         GROUP BY submission.school_id, submission.section_id
       ) archivedYear ON archivedYear.school_id = section.school_id
         AND archivedYear.section_id = section.id
       LEFT JOIN academic_years sectionYear ON sectionYear.id = section.academic_year_id
         AND sectionYear.school_id = section.school_id
       SET section.academic_year_label = CASE
         WHEN archivedYear.academicYearCount = 1 THEN archivedYear.academicYearLabel
         WHEN archivedYear.academicYearCount IS NULL THEN sectionYear.name
         ELSE NULL
       END
       WHERE section.academic_year_label IS NULL`
    )
    const [archivedYears] = await pool.query(
      `SELECT DISTINCT school_id AS schoolId, academic_year AS name
       FROM permanent_academic_records
       WHERE academic_year REGEXP '^[0-9]{4}/[0-9]{4}$'`
    )
    for (const archivedYear of archivedYears) {
      const match = /^(\d{4})\/(\d{4})$/.exec(String(archivedYear.name))
      if (!match) continue
      await pool.execute(
        `INSERT INTO academic_years (name, start_date, end_date, is_active, school_id)
         VALUES (?, ?, ?, FALSE, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name)`,
        [
          archivedYear.name,
          `${match[1]}-09-01`,
          `${match[2]}-06-30`,
          archivedYear.schoolId,
        ]
      )
    }
    await pool.execute(
      `INSERT INTO schema_migrations (migration_key)
       VALUES ('section_assignment_academic_year_labels_v1')`
    )
  }
}
