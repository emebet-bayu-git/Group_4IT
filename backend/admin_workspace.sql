USE school_sims_db;

ALTER TABLE teacher_class_assignments MODIFY COLUMN teacher_id INT NULL;

DROP PROCEDURE IF EXISTS add_column_if_missing;
DELIMITER //
CREATE PROCEDURE add_column_if_missing(
  IN table_name_value VARCHAR(64),
  IN column_name_value VARCHAR(64),
  IN column_definition_value VARCHAR(255)
)
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = table_name_value
      AND column_name = column_name_value
  ) THEN
    SET @add_column_sql = CONCAT(
      'ALTER TABLE `', REPLACE(table_name_value, '`', '``'),
      '` ADD COLUMN `', REPLACE(column_name_value, '`', '``'),
      '` ', column_definition_value
    );
    PREPARE add_column_statement FROM @add_column_sql;
    EXECUTE add_column_statement;
    DEALLOCATE PREPARE add_column_statement;
  END IF;
END//
DELIMITER ;

CALL add_column_if_missing('users', 'is_active', 'BOOLEAN NOT NULL DEFAULT TRUE');
CALL add_column_if_missing('users', 'failed_login_attempts', 'INT UNSIGNED NOT NULL DEFAULT 0');
CALL add_column_if_missing('users', 'locked_until', 'DATETIME NULL');
CALL add_column_if_missing('users', 'password_changed_at', 'DATETIME NULL');
CALL add_column_if_missing('users', 'token_version', 'INT UNSIGNED NOT NULL DEFAULT 0');
CALL add_column_if_missing('users', 'registration_source', 'ENUM(''admin'', ''registrar'', ''pending'') NOT NULL DEFAULT ''pending''');
CALL add_column_if_missing('users', 'registered_by', 'INT NULL');
CALL add_column_if_missing('users', 'username', 'VARCHAR(60) NULL');
CALL add_column_if_missing('users', 'phone', 'VARCHAR(40) NULL');
CALL add_column_if_missing('users', 'employee_id', 'VARCHAR(50) NULL');
CALL add_column_if_missing('users', 'gender', 'ENUM(''Female'', ''Male'') NULL');
CALL add_column_if_missing('users', 'school_id', 'INT NULL');
CALL add_column_if_missing('users', 'department', 'VARCHAR(100) NULL');
CALL add_column_if_missing('users', 'avatar_path', 'VARCHAR(500) NULL');
CALL add_column_if_missing('student_records', 'graduated_at', 'DATETIME NULL');

CREATE TABLE IF NOT EXISTS schema_migrations (
  migration_key VARCHAR(100) PRIMARY KEY,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

DROP PROCEDURE IF EXISTS backfill_legacy_user_registration;
DELIMITER //
CREATE PROCEDURE backfill_legacy_user_registration()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM schema_migrations
    WHERE migration_key = 'admin_workspace_legacy_registration_source'
  ) THEN
    UPDATE users
    SET registration_source = 'admin'
    WHERE is_active = TRUE AND registration_source = 'pending';
    INSERT INTO schema_migrations (migration_key)
    VALUES ('admin_workspace_legacy_registration_source');
  END IF;
END//
DELIMITER ;
CALL backfill_legacy_user_registration();
DROP PROCEDURE backfill_legacy_user_registration;

SET @registered_by_fk_exists = (
  SELECT COUNT(*)
  FROM information_schema.referential_constraints
  WHERE constraint_schema = DATABASE()
    AND table_name = 'users'
    AND constraint_name = 'fk_users_registered_by'
);
SET @add_registered_by_fk_sql = IF(
  @registered_by_fk_exists = 0,
  'ALTER TABLE users ADD CONSTRAINT fk_users_registered_by FOREIGN KEY (registered_by) REFERENCES users(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE add_registered_by_fk_statement FROM @add_registered_by_fk_sql;
EXECUTE add_registered_by_fk_statement;
DEALLOCATE PREPARE add_registered_by_fk_statement;

SET @username_index_exists = (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'users'
    AND index_name = 'uq_users_username'
);
SET @add_username_index_sql = IF(
  @username_index_exists = 0,
  'ALTER TABLE users ADD UNIQUE KEY uq_users_username (username)',
  'SELECT 1'
);
PREPARE add_username_index_statement FROM @add_username_index_sql;
EXECUTE add_username_index_statement;
DEALLOCATE PREPARE add_username_index_statement;

SET @employee_index_exists = (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'users'
    AND index_name = 'uq_users_school_employee_id'
);
SET @add_employee_index_sql = IF(
  @employee_index_exists = 0,
  'ALTER TABLE users ADD UNIQUE KEY uq_users_school_employee_id (school_id, employee_id)',
  'SELECT 1'
);
PREPARE add_employee_index_statement FROM @add_employee_index_sql;
EXECUTE add_employee_index_statement;
DEALLOCATE PREPARE add_employee_index_statement;

CREATE TABLE IF NOT EXISTS academic_years (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(20) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  is_current BOOLEAN NOT NULL DEFAULT FALSE,
  school_id INT NOT NULL DEFAULT 1,
  UNIQUE KEY uq_academic_year_school_name (school_id, name)
);

CREATE TABLE IF NOT EXISTS academic_terms (
  id INT AUTO_INCREMENT PRIMARY KEY,
  academic_year_id INT NOT NULL,
  name VARCHAR(40) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  is_current BOOLEAN NOT NULL DEFAULT FALSE,
  school_id INT NOT NULL DEFAULT 1,
  UNIQUE KEY uq_academic_term (academic_year_id, name),
  CONSTRAINT fk_term_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE
);

CALL add_column_if_missing('academic_years', 'school_id', 'INT NOT NULL DEFAULT 1');
CALL add_column_if_missing('academic_years', 'is_current', 'BOOLEAN NOT NULL DEFAULT FALSE');
CALL add_column_if_missing('academic_terms', 'school_id', 'INT NOT NULL DEFAULT 1');
CALL add_column_if_missing('academic_terms', 'is_active', 'BOOLEAN NOT NULL DEFAULT FALSE');
CALL add_column_if_missing('academic_terms', 'is_current', 'BOOLEAN NOT NULL DEFAULT FALSE');

CREATE TABLE IF NOT EXISTS school_sections (
  id INT AUTO_INCREMENT PRIMARY KEY,
  grade_level ENUM('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12') NOT NULL,
  section_name VARCHAR(30) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  school_id INT NOT NULL DEFAULT 1,
  academic_year_id INT NULL,
  academic_year_label VARCHAR(20) NULL,
  academic_term_id INT NULL,
  stream VARCHAR(30) NULL,
  UNIQUE KEY uq_school_year_grade_section (school_id, academic_year_id, academic_year_label, grade_level, section_name),
  UNIQUE KEY uq_school_period_grade_section (school_id, academic_year_id, academic_year_label, academic_term_id, grade_level, section_name, stream),
  CONSTRAINT fk_school_section_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE RESTRICT,
  CONSTRAINT fk_school_section_term FOREIGN KEY (academic_term_id) REFERENCES academic_terms(id) ON DELETE RESTRICT
);

CALL add_column_if_missing('school_sections', 'stream', 'VARCHAR(30) NULL');
CALL add_column_if_missing('school_sections', 'academic_year_label', 'VARCHAR(20) NULL');
CALL add_column_if_missing('school_sections', 'homeroom_teacher_id', 'INT NULL');

SET @section_stream_data_type = (
  SELECT data_type
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'school_sections'
    AND column_name = 'stream'
  LIMIT 1
);
SET @section_stream_max_length = (
  SELECT character_maximum_length
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'school_sections'
    AND column_name = 'stream'
  LIMIT 1
);
SET @section_stream_nullable = (
  SELECT is_nullable
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'school_sections'
    AND column_name = 'stream'
  LIMIT 1
);
SET @modify_section_stream_sql = IF(
  @section_stream_data_type <> 'varchar'
    OR @section_stream_max_length <> 30
    OR @section_stream_nullable <> 'YES',
  'ALTER TABLE school_sections MODIFY COLUMN stream VARCHAR(30) NULL',
  'SELECT 1'
);
PREPARE modify_section_stream_statement FROM @modify_section_stream_sql;
EXECUTE modify_section_stream_statement;
DEALLOCATE PREPARE modify_section_stream_statement;

SET @section_index_columns = (
  SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',')
  FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'school_sections'
    AND index_name = 'uq_school_period_grade_section' AND non_unique = 0
  GROUP BY index_name
);
SET @drop_legacy_section_index_sql = IF(
  @section_index_columns IS NOT NULL
    AND @section_index_columns <> 'school_id,academic_year_id,academic_term_id,grade_level,section_name,stream',
  'ALTER TABLE school_sections DROP INDEX uq_school_period_grade_section',
  'SELECT 1'
);
PREPARE drop_legacy_section_index_statement FROM @drop_legacy_section_index_sql;
EXECUTE drop_legacy_section_index_statement;
DEALLOCATE PREPARE drop_legacy_section_index_statement;
SET @add_section_stream_index_sql = IF(
  @section_index_columns IS NULL OR @section_index_columns <> 'school_id,academic_year_id,academic_term_id,grade_level,section_name,stream',
  'ALTER TABLE school_sections ADD UNIQUE KEY uq_school_period_grade_section (school_id, academic_year_id, academic_term_id, grade_level, section_name, stream)',
  'SELECT 1'
);
PREPARE add_section_stream_index_statement FROM @add_section_stream_index_sql;
EXECUTE add_section_stream_index_statement;
DEALLOCATE PREPARE add_section_stream_index_statement;
UPDATE school_sections
SET stream = 'General'
WHERE grade_level IN ('Grade 9', 'Grade 10')
  AND (stream IS NULL OR stream <> 'General');
UPDATE school_sections
SET stream = NULL
WHERE grade_level IN ('Grade 11', 'Grade 12')
  AND (stream IS NULL OR stream NOT IN ('Natural Science', 'Social Science'));

SET @homeroom_teacher_fk_exists = (
  SELECT COUNT(*)
  FROM information_schema.referential_constraints
  WHERE constraint_schema = DATABASE()
    AND table_name = 'school_sections'
    AND constraint_name = 'fk_school_section_homeroom_teacher'
);
SET @add_homeroom_teacher_fk_sql = IF(
  @homeroom_teacher_fk_exists = 0,
  'ALTER TABLE school_sections ADD CONSTRAINT fk_school_section_homeroom_teacher FOREIGN KEY (homeroom_teacher_id) REFERENCES users(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE add_homeroom_teacher_fk_statement FROM @add_homeroom_teacher_fk_sql;
EXECUTE add_homeroom_teacher_fk_statement;
DEALLOCATE PREPARE add_homeroom_teacher_fk_statement;

CREATE TABLE IF NOT EXISTS teachers (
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
  CONSTRAINT fk_teacher_profile_user FOREIGN KEY (id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS school_subjects (
  id INT AUTO_INCREMENT PRIMARY KEY,
  school_id INT NOT NULL,
  name VARCHAR(100) NOT NULL,
  UNIQUE KEY uq_school_subject_name (school_id, name)
);

CALL add_column_if_missing('school_subjects', 'department', 'VARCHAR(100) NULL');

CREATE TABLE IF NOT EXISTS teacher_subject_assignments (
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
  CONSTRAINT fk_teacher_subject_catalog FOREIGN KEY (subject_id) REFERENCES school_subjects(id) ON DELETE CASCADE,
  CONSTRAINT fk_teacher_subject_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS school_grade_curriculum (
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
);

CALL add_column_if_missing('school_grade_curriculum', 'stream', 'VARCHAR(30) NOT NULL DEFAULT ''General''');
SET @grade_curriculum_index_columns = (
  SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',')
  FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'school_grade_curriculum'
    AND index_name = 'uq_school_grade_curriculum_subject' AND non_unique = 0
  GROUP BY index_name
);
SET @grade_curriculum_school_index_exists = (
  SELECT COUNT(*)
  FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'school_grade_curriculum'
    AND index_name = 'idx_school_grade_curriculum_school'
);
SET @add_grade_curriculum_school_index_sql = IF(
  @grade_curriculum_index_columns = 'school_id,grade_level,subject_id'
    AND @grade_curriculum_school_index_exists = 0,
  'ALTER TABLE school_grade_curriculum ADD INDEX idx_school_grade_curriculum_school (school_id)',
  'SELECT 1'
);
PREPARE add_grade_curriculum_school_index_statement FROM @add_grade_curriculum_school_index_sql;
EXECUTE add_grade_curriculum_school_index_statement;
DEALLOCATE PREPARE add_grade_curriculum_school_index_statement;
SET @drop_legacy_curriculum_index_sql = IF(
  @grade_curriculum_index_columns = 'school_id,grade_level,subject_id',
  'ALTER TABLE school_grade_curriculum DROP INDEX uq_school_grade_curriculum_subject',
  'SELECT 1'
);
PREPARE drop_legacy_curriculum_index_statement FROM @drop_legacy_curriculum_index_sql;
EXECUTE drop_legacy_curriculum_index_statement;
DEALLOCATE PREPARE drop_legacy_curriculum_index_statement;
SET @grade_curriculum_stream_index_exists = (
  SELECT COUNT(*)
  FROM (
    SELECT index_name, GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS index_columns
    FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'school_grade_curriculum'
      AND non_unique = 0
    GROUP BY index_name
  ) curriculum_indexes
  WHERE index_columns = 'school_id,grade_level,stream,subject_id'
);
SET @add_stream_curriculum_index_sql = IF(
  @grade_curriculum_stream_index_exists = 0,
  'ALTER TABLE school_grade_curriculum ADD UNIQUE KEY uq_school_grade_curriculum_subject (school_id, grade_level, stream, subject_id)',
  'SELECT 1'
);
PREPARE add_stream_curriculum_index_statement FROM @add_stream_curriculum_index_sql;
EXECUTE add_stream_curriculum_index_statement;
DEALLOCATE PREPARE add_stream_curriculum_index_statement;

CREATE TABLE IF NOT EXISTS school_academic_settings (
  school_id INT PRIMARY KEY,
  max_weekly_periods INT NOT NULL DEFAULT 24,
  CONSTRAINT fk_school_academic_settings_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS section_subject_teachers (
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
);

CREATE TABLE IF NOT EXISTS class_schedules (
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
);

CREATE TABLE IF NOT EXISTS class_schedule_entries (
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
);

ALTER TABLE section_subject_teachers MODIFY COLUMN teacher_id INT NULL;

UPDATE school_grade_curriculum
SET weekly_periods = CASE WHEN weekly_periods < 1 THEN 1 ELSE 7 END
WHERE weekly_periods < 1 OR weekly_periods > 7;

UPDATE section_subject_teachers
SET weekly_periods = CASE WHEN weekly_periods < 1 THEN 1 ELSE 7 END
WHERE weekly_periods < 1 OR weekly_periods > 7;

INSERT IGNORE INTO school_academic_settings (school_id)
SELECT id FROM schools;

INSERT IGNORE INTO school_grade_curriculum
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
  );

INSERT IGNORE INTO section_subject_teachers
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
    AND (
      section.grade_level IN ('Grade 9', 'Grade 10')
      OR section.stream IN ('Natural Science', 'Social Science')
    )
GROUP BY assignment.school_id, section.academic_year_id,
         assignment.section_id, assignment.subject_id, curriculum.weekly_periods;

DELETE assignment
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
  );

DELETE assignment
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
  );

DELETE FROM school_grade_curriculum
WHERE grade_level IN ('Grade 11', 'Grade 12') AND stream = 'General';

CREATE TABLE IF NOT EXISTS student_attendance (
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
);

CREATE TABLE IF NOT EXISTS student_attendance_semester_totals (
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
);

CREATE TABLE IF NOT EXISTS attendance_report_submissions (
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
);

CREATE TABLE IF NOT EXISTS staff_attendance (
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
);

CREATE TABLE IF NOT EXISTS teacher_attendance (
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
);

CREATE TABLE IF NOT EXISTS teacher_attendance_submissions (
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
);

CREATE TABLE IF NOT EXISTS section_result_submissions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  section_id INT NOT NULL,
  school_id INT NOT NULL,
  academic_year_id INT NOT NULL,
  term_id INT NOT NULL,
  status ENUM('submitted_to_registrar', 'submitted_to_principal', 'approved_by_principal', 'returned_to_unit_leader', 'published') NOT NULL DEFAULT 'submitted_to_registrar',
  registrar_return_note VARCHAR(500) NULL,
  approved_by INT NULL,
  approved_at TIMESTAMP NULL,
  approved_by_role VARCHAR(30) NULL,
  approved_by_name VARCHAR(150) NULL,
  approval_school_name VARCHAR(150) NULL,
  approval_school_code VARCHAR(50) NULL,
  approval_school_address VARCHAR(255) NULL,
  approval_school_region VARCHAR(100) NULL,
  approval_school_zone VARCHAR(100) NULL,
  approval_school_wereda VARCHAR(100) NULL,
  approval_school_contact VARCHAR(255) NULL,
  approval_name VARCHAR(200) NULL,
  approval_context VARCHAR(250) NULL,
  delegated_by_user_id INT NULL,
  approval_delegation_id BIGINT NULL,
  submitted_by INT NOT NULL,
  registrar_user_id INT NULL,
  submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_by INT NULL,
  published_at TIMESTAMP NULL,
  UNIQUE KEY uq_section_result_submission_period (section_id, academic_year_id, term_id),
  INDEX idx_section_result_submissions_school_status (school_id, status, submitted_at),
  CONSTRAINT fk_section_submission_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
  CONSTRAINT fk_section_submission_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
  CONSTRAINT fk_section_submission_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
  CONSTRAINT fk_section_submission_submitter FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_section_submission_registrar FOREIGN KEY (registrar_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_section_submission_publisher FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS teacher_subject_result_submissions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  assignment_id BIGINT NOT NULL,
  section_id INT NOT NULL,
  school_id INT NOT NULL,
  academic_year_id INT NOT NULL,
  term_id INT NOT NULL,
  status ENUM('submitted_to_homeroom') NOT NULL DEFAULT 'submitted_to_homeroom',
  submitted_by INT NOT NULL,
  submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_teacher_subject_submission_period (assignment_id, academic_year_id, term_id),
  INDEX idx_teacher_subject_submission_section (section_id, academic_year_id, term_id),
  CONSTRAINT fk_teacher_subject_submission_assignment FOREIGN KEY (assignment_id) REFERENCES teacher_class_assignments(id) ON DELETE CASCADE,
  CONSTRAINT fk_teacher_subject_submission_section FOREIGN KEY (section_id) REFERENCES school_sections(id) ON DELETE CASCADE,
  CONSTRAINT fk_teacher_subject_submission_school FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE,
  CONSTRAINT fk_teacher_subject_submission_year FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
  CONSTRAINT fk_teacher_subject_submission_term FOREIGN KEY (term_id) REFERENCES academic_terms(id) ON DELETE CASCADE,
  CONSTRAINT fk_teacher_subject_submission_teacher FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE RESTRICT
);

DROP PROCEDURE add_column_if_missing;

CREATE TABLE IF NOT EXISTS school_settings (
  setting_key VARCHAR(60) PRIMARY KEY,
  setting_value TEXT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS system_security_policy (
  id TINYINT PRIMARY KEY,
  min_password_length TINYINT UNSIGNED NOT NULL DEFAULT 8,
  require_password_mixed_case BOOLEAN NOT NULL DEFAULT FALSE,
  require_password_number BOOLEAN NOT NULL DEFAULT FALSE,
  max_failed_logins TINYINT UNSIGNED NOT NULL DEFAULT 5,
  lockout_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 15,
  session_timeout_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 480
);

INSERT IGNORE INTO system_security_policy (id) VALUES (1);

CREATE TABLE IF NOT EXISTS admin_delegations (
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
);

CREATE TABLE IF NOT EXISTS transcript_verifications (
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
);

CREATE TABLE IF NOT EXISTS unit_leader_section_assignments (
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
);

DROP PROCEDURE IF EXISTS backfill_unit_leader_section_assignments;
DELIMITER //
CREATE PROCEDURE backfill_unit_leader_section_assignments()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM schema_migrations
    WHERE migration_key = 'unit_leader_section_assignments_backfill'
  ) THEN
    INSERT IGNORE INTO unit_leader_section_assignments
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
      AND leader.role = 'Unit Leader';
    INSERT INTO schema_migrations (migration_key)
    VALUES ('unit_leader_section_assignments_backfill');
  END IF;
END//
DELIMITER ;
CALL backfill_unit_leader_section_assignments();
DROP PROCEDURE backfill_unit_leader_section_assignments;

CREATE TABLE IF NOT EXISTS supervisor_report_dispatches (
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
  report_snapshot JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_supervisor_dispatch_sender_created (sent_by_user_id, created_at),
  INDEX idx_supervisor_dispatch_target_created (target_level, created_at),
  CONSTRAINT fk_supervisor_dispatch_sender FOREIGN KEY (sent_by_user_id)
    REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;
