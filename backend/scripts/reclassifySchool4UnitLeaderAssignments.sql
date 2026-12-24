-- School 4 year-16 mismatch: sections 63/64 are labeled 2019/2020, while
-- sections 65/66 are labeled 2020/2021. Run this preview first and inspect it.
-- The write routine archives only the mismatched Unit Leader assignments; it
-- deliberately does not move sections or semester-scoped operational records.
USE school_sims_db;

SELECT DATABASE() AS selectedDatabase;

SELECT y.id AS academicYearId, y.name, y.is_active AS isActive,
       y.start_date AS startDate, y.end_date AS endDate,
       t.id AS termId, t.name AS termName,
       t.start_date AS termStartDate, t.end_date AS termEndDate,
       t.is_active AS termIsActive, t.is_current AS termIsCurrent
FROM academic_years y
LEFT JOIN academic_terms t
  ON t.school_id = y.school_id AND t.academic_year_id = y.id
WHERE y.school_id = 4 AND y.id = 16
ORDER BY t.start_date, t.id;

SELECT s.id AS sectionId, s.grade_level AS gradeLevel,
       s.section_name AS sectionName, s.academic_year_id AS sectionYearId,
       s.academic_year_label AS sectionYearLabel,
       s.academic_term_id AS sectionTermId,
       a.id AS assignmentId, a.academic_year_id AS assignmentYearId,
       a.unit_leader_id AS unitLeaderId, u.full_name AS unitLeaderName
FROM school_sections s
LEFT JOIN unit_leader_section_assignments a
  ON a.school_id = s.school_id AND a.section_id = s.id
LEFT JOIN users u
  ON u.school_id = a.school_id AND u.id = a.unit_leader_id
WHERE s.school_id = 4 AND s.id IN (63, 64, 65, 66)
ORDER BY s.id, a.id;

SELECT s.id AS sectionId, s.grade_level AS gradeLevel,
       s.section_name AS sectionName,
       (SELECT COUNT(*) FROM students x
        WHERE x.school_id = s.school_id AND x.section_id = s.id) AS rosterRows,
       (SELECT COUNT(*) FROM teacher_class_assignments x
        WHERE x.school_id = s.school_id AND x.section_id = s.id) AS teacherClassRows,
       (SELECT COUNT(*) FROM teacher_subject_assignments x
        WHERE x.school_id = s.school_id AND x.section_id = s.id) AS teacherSubjectRows,
       (SELECT COUNT(*) FROM section_subject_teachers x
        WHERE x.school_id = s.school_id AND x.section_id = s.id) AS sectionSubjectTeacherRows,
       (SELECT COUNT(*) FROM class_schedules x
        WHERE x.school_id = s.school_id AND x.section_id = s.id) AS scheduleRows,
       (SELECT COUNT(*) FROM section_result_submissions x
        WHERE x.school_id = s.school_id AND x.section_id = s.id) AS resultSubmissionRows
FROM school_sections s
WHERE s.school_id = 4 AND s.id IN (63, 64)
ORDER BY s.id;

-- After reviewing the preview and obtaining the official historical dates,
-- create this guarded, idempotent archive routine. Replace NULL date arguments
-- in the CALL at the bottom; NULLs are rejected before data changes.
DROP PROCEDURE IF EXISTS archive_school4_2019_unit_leader_assignments;
DELIMITER $$
CREATE PROCEDURE archive_school4_2019_unit_leader_assignments(
  IN p_year_start DATE,
  IN p_year_end DATE,
  IN p_semester1_start DATE,
  IN p_semester1_end DATE,
  IN p_semester2_start DATE,
  IN p_semester2_end DATE
)
BEGIN
  DECLARE v_count INT DEFAULT 0;
  DECLARE v_source_count INT DEFAULT 0;
  DECLARE v_archive_count INT DEFAULT 0;
  DECLARE v_conflict_count INT DEFAULT 0;
  DECLARE v_historical_year_id INT DEFAULT NULL;

  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  IF p_year_start IS NULL OR p_year_end IS NULL
    OR p_semester1_start IS NULL OR p_semester1_end IS NULL
    OR p_semester2_start IS NULL OR p_semester2_end IS NULL
    OR p_year_start > p_semester1_start
    OR p_semester1_start > p_semester1_end
    OR p_semester1_end > p_year_end
    OR p_year_start > p_semester2_start
    OR p_semester2_start > p_semester2_end
    OR p_semester2_end > p_year_end
    OR p_semester1_start > p_semester2_start THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Supply verified 2019/2020 year and semester dates before running.';
  END IF;

  CREATE TABLE IF NOT EXISTS unit_leader_section_assignment_year_archive (
    original_assignment_id BIGINT NOT NULL PRIMARY KEY,
    school_id INT NOT NULL,
    source_academic_year_id INT NOT NULL,
    historical_academic_year_id INT NOT NULL,
    unit_leader_id INT NOT NULL,
    section_id INT NOT NULL,
    assigned_by INT NULL,
    original_created_at TIMESTAMP NOT NULL,
    source_section_year_label VARCHAR(50) NOT NULL,
    archived_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_ul_assignment_year_archive
      (school_id, historical_academic_year_id, section_id)
  ) ENGINE=InnoDB;

  START TRANSACTION;

  SELECT COUNT(*) INTO v_count
  FROM academic_years
  WHERE school_id = 4 AND id = 16
    AND name = '2020/2021' AND is_active = 1;
  IF v_count <> 1 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Expected active school 4 academic year 16 (2020/2021); no rows changed.';
  END IF;

  SELECT COUNT(*) INTO v_count
  FROM school_sections
  WHERE school_id = 4 AND id IN (63, 64)
    AND academic_year_id = 16 AND academic_year_label = '2019/2020';
  IF v_count <> 2 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Expected the two previewed 2019/2020 sections 63 and 64; no rows changed.';
  END IF;

  SELECT COUNT(*) INTO v_source_count
  FROM unit_leader_section_assignments a
  JOIN school_sections s
    ON s.school_id = a.school_id AND s.id = a.section_id
  WHERE a.id IN (6, 7) AND a.school_id = 4
    AND a.academic_year_id = 16 AND s.id IN (63, 64)
    AND s.academic_year_id = 16 AND s.academic_year_label = '2019/2020';
  IF v_source_count NOT IN (0, 2) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Assignment rows differ from the previewed pair 6 and 7; no rows changed.';
  END IF;

  SELECT COUNT(*) INTO v_conflict_count
  FROM academic_years
  WHERE school_id = 4 AND name = '2019/2020'
    AND (start_date <> p_year_start OR end_date <> p_year_end OR is_active <> 0);
  IF v_conflict_count > 0 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Existing 2019/2020 year dates or active status conflict with supplied dates; no rows changed.';
  END IF;

  INSERT INTO academic_years (school_id, name, start_date, end_date, is_active)
  VALUES (4, '2019/2020', p_year_start, p_year_end, 0)
  ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id);
  SET v_historical_year_id = LAST_INSERT_ID();

  SELECT COUNT(*) INTO v_count
  FROM academic_years
  WHERE id = v_historical_year_id AND school_id = 4
    AND name = '2019/2020' AND start_date = p_year_start
    AND end_date = p_year_end AND is_active = 0;
  IF v_count <> 1 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Could not confirm the inactive historical academic year; transaction rolled back.';
  END IF;

  SELECT COUNT(*) INTO v_conflict_count
  FROM academic_terms
  WHERE school_id = 4 AND academic_year_id = v_historical_year_id
    AND (
      (name = 'Semester 1'
       AND (start_date <> p_semester1_start OR end_date <> p_semester1_end
         OR is_active <> 0 OR is_current <> 0))
      OR
      (name = 'Semester 2'
       AND (start_date <> p_semester2_start OR end_date <> p_semester2_end
         OR is_active <> 0 OR is_current <> 0))
    );
  IF v_conflict_count > 0 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Existing historical semester dates/status conflict with supplied dates; transaction rolled back.';
  END IF;

  INSERT INTO academic_terms
    (school_id, academic_year_id, name, start_date, end_date, is_active, is_current)
  VALUES
    (4, v_historical_year_id, 'Semester 1', p_semester1_start, p_semester1_end, 0, 0),
    (4, v_historical_year_id, 'Semester 2', p_semester2_start, p_semester2_end, 0, 0)
  ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id);

  SELECT COUNT(*) INTO v_count
  FROM academic_terms
  WHERE school_id = 4 AND academic_year_id = v_historical_year_id
    AND (
      (name = 'Semester 1' AND start_date = p_semester1_start AND end_date = p_semester1_end)
      OR
      (name = 'Semester 2' AND start_date = p_semester2_start AND end_date = p_semester2_end)
    )
    AND is_active = 0 AND is_current = 0;
  IF v_count <> 2 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Could not confirm both inactive historical semesters; transaction rolled back.';
  END IF;

  SELECT COUNT(*) INTO v_archive_count
  FROM unit_leader_section_assignment_year_archive
  WHERE original_assignment_id IN (6, 7)
    AND school_id = 4 AND historical_academic_year_id = v_historical_year_id;
  IF v_source_count = 0 AND v_archive_count <> 2 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Source assignments are absent and the expected archive pair is incomplete; no rows changed.';
  END IF;
  IF v_archive_count NOT IN (0, 1, 2) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Unexpected archive state; no rows changed.';
  END IF;

  SELECT COUNT(*) INTO v_conflict_count
  FROM unit_leader_section_assignment_year_archive archived
  JOIN unit_leader_section_assignments a
    ON a.id = archived.original_assignment_id
  JOIN school_sections s
    ON s.id = a.section_id AND s.school_id = a.school_id
  WHERE a.id IN (6, 7) AND a.school_id = 4
    AND (
      archived.school_id <> a.school_id
      OR archived.source_academic_year_id <> a.academic_year_id
      OR archived.historical_academic_year_id <> v_historical_year_id
      OR archived.unit_leader_id <> a.unit_leader_id
      OR archived.section_id <> a.section_id
      OR archived.source_section_year_label <> s.academic_year_label
    );
  IF v_conflict_count > 0 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'An archived assignment conflicts with its source row; no rows changed.';
  END IF;

  INSERT IGNORE INTO unit_leader_section_assignment_year_archive
    (original_assignment_id, school_id, source_academic_year_id,
     historical_academic_year_id, unit_leader_id, section_id,
     assigned_by, original_created_at, source_section_year_label)
  SELECT a.id, a.school_id, a.academic_year_id, v_historical_year_id,
         a.unit_leader_id, a.section_id, a.assigned_by, a.created_at,
         s.academic_year_label
  FROM unit_leader_section_assignments a
  JOIN school_sections s
    ON s.school_id = a.school_id AND s.id = a.section_id
  WHERE a.id IN (6, 7) AND a.school_id = 4
    AND a.academic_year_id = 16 AND s.id IN (63, 64)
    AND s.academic_year_id = 16 AND s.academic_year_label = '2019/2020';

  SELECT COUNT(*) INTO v_archive_count
  FROM unit_leader_section_assignment_year_archive
  WHERE original_assignment_id IN (6, 7)
    AND school_id = 4 AND historical_academic_year_id = v_historical_year_id;
  IF v_archive_count <> 2 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Could not archive both source assignments; transaction rolled back.';
  END IF;

  DELETE a
  FROM unit_leader_section_assignments a
  JOIN unit_leader_section_assignment_year_archive archived
    ON archived.original_assignment_id = a.id
   AND archived.school_id = a.school_id
   AND archived.source_academic_year_id = a.academic_year_id
  JOIN school_sections s
    ON s.school_id = a.school_id AND s.id = a.section_id
  WHERE a.id IN (6, 7) AND a.school_id = 4
    AND a.academic_year_id = 16 AND s.id IN (63, 64)
    AND s.academic_year_id = 16 AND s.academic_year_label = '2019/2020'
    AND archived.historical_academic_year_id = v_historical_year_id;

  SELECT COUNT(*) INTO v_source_count
  FROM unit_leader_section_assignments a
  WHERE a.id IN (6, 7) AND a.school_id = 4 AND a.academic_year_id = 16;
  IF v_source_count <> 0 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Source assignments remain in 2020/2021; transaction rolled back.';
  END IF;

  COMMIT;
  SELECT v_historical_year_id AS historicalAcademicYearId,
         v_archive_count AS archivedAssignmentCount;
END$$
DELIMITER ;

-- After the preview is confirmed, replace all six NULL values with the
-- school-approved 2019/2020 calendar dates and run this CALL separately.
-- As written, it raises a validation error before changing data.
-- CALL archive_school4_2019_unit_leader_assignments(
--   NULL, NULL, NULL, NULL, NULL, NULL
-- );

-- Verification after the CALL:
SELECT s.id AS sectionId, s.grade_level AS gradeLevel,
       s.section_name AS sectionName,
       CASE WHEN COUNT(a.id) = 0 THEN 'Unassigned'
            ELSE GROUP_CONCAT(DISTINCT u.full_name ORDER BY u.full_name SEPARATOR ', ')
       END AS unitLeaderStatus
FROM academic_years y
JOIN school_sections s
  ON s.school_id = y.school_id AND s.academic_year_id = y.id
LEFT JOIN unit_leader_section_assignments a
  ON a.school_id = y.school_id AND a.section_id = s.id
 AND a.academic_year_id = y.id
LEFT JOIN users u
  ON u.school_id = a.school_id AND u.id = a.unit_leader_id
WHERE y.school_id = 4 AND y.id = 16 AND y.is_active = 1
  AND s.academic_year_label = '2020/2021'
GROUP BY s.id, s.grade_level, s.section_name
ORDER BY s.grade_level, s.section_name;

SELECT COUNT(*) AS remainingMismatchedActiveAssignments
FROM unit_leader_section_assignments a
JOIN school_sections s
  ON s.school_id = a.school_id AND s.id = a.section_id
WHERE a.school_id = 4 AND a.academic_year_id = 16
  AND s.academic_year_label = '2019/2020';

SELECT archived.original_assignment_id, archived.source_academic_year_id,
       archived.historical_academic_year_id,
       archived.unit_leader_id, u.full_name AS unitLeaderName,
       archived.section_id, s.grade_level AS gradeLevel,
       s.section_name AS sectionName, archived.archived_at
FROM unit_leader_section_assignment_year_archive archived
JOIN users u ON u.school_id = archived.school_id AND u.id = archived.unit_leader_id
JOIN school_sections s ON s.school_id = archived.school_id AND s.id = archived.section_id
WHERE archived.school_id = 4
  AND archived.historical_academic_year_id = (
    SELECT id FROM academic_years WHERE school_id = 4 AND name = '2019/2020'
  )
ORDER BY archived.original_assignment_id;
