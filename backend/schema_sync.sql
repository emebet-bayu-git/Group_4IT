-- Schema sync for the currently selected SIMS database.
-- Run after importing the legacy dump. This file does not delete or rewrite rows.
-- The Node startup guard runs the same table/index checks and preflights unique
-- indexes before converting collations. ALTER TABLE CONVERT can rebuild/lock a
-- table; use a backup and maintenance window for manual conversion.
--
-- Column additions and legacy backfills are maintained by
-- config/ensureAuthenticationSchema.js and config/ensureAdminWorkspaceSchema.js.
-- The live schema audit found no missing columns from those startup guards.
-- Set this to 1 to convert legacy table collations in phpMyAdmin. The selected
-- database default collation is aligned whenever this script is run.

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET @apply_schema_sync_collations = COALESCE(@apply_schema_sync_collations, 0);
ALTER DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gallery_images (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title VARCHAR(150) NOT NULL,
  description VARCHAR(500) NULL,
  image_path VARCHAR(500) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'Events',
  is_featured_home BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_featured_active (is_featured_home, is_active, created_at)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS role_tasks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  role VARCHAR(40) NOT NULL,
  task_title VARCHAR(150) NOT NULL,
  task_description TEXT NOT NULL,
  action_route VARCHAR(100) NOT NULL,
  UNIQUE KEY unique_role_task (role, task_title)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

DELIMITER $$

DROP PROCEDURE IF EXISTS ensure_schema_sync_index $$
CREATE PROCEDURE ensure_schema_sync_index(
  IN requested_table VARCHAR(64),
  IN requested_index VARCHAR(64),
  IN requested_columns VARCHAR(255)
)
BEGIN
  DECLARE table_exists INT DEFAULT 0;
  DECLARE named_index_exists INT DEFAULT 0;
  DECLARE named_index_columns VARCHAR(255);
  DECLARE equivalent_index_exists INT DEFAULT 0;
  DECLARE index_sql TEXT;

  SELECT COUNT(*) INTO table_exists
  FROM information_schema.tables
  WHERE table_schema = DATABASE()
    AND table_name = requested_table
    AND table_type = 'BASE TABLE';

  IF table_exists > 0 THEN
    SELECT COUNT(*) INTO named_index_exists
    FROM information_schema.statistics
    WHERE table_schema = DATABASE()
      AND table_name = requested_table
      AND index_name = requested_index;

    IF named_index_exists > 0 THEN
      SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',')
        INTO named_index_columns
      FROM information_schema.statistics
      WHERE table_schema = DATABASE()
        AND table_name = requested_table
        AND index_name = requested_index;

      IF named_index_columns <> requested_columns THEN
        SIGNAL SQLSTATE '45000'
          SET MESSAGE_TEXT = 'Schema sync stopped: existing index has an unexpected definition.';
      END IF;
    ELSE
      SELECT COUNT(*) INTO equivalent_index_exists
      FROM (
        SELECT index_name,
               GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS index_columns
        FROM information_schema.statistics
        WHERE table_schema = DATABASE()
          AND table_name = requested_table
          AND non_unique = 1
        GROUP BY index_name
      ) existing_indexes
      WHERE existing_indexes.index_columns = requested_columns;

      IF equivalent_index_exists = 0 THEN
        SET index_sql = CONCAT(
          'ALTER TABLE `', REPLACE(DATABASE(), '`', '``'), '`.`',
          REPLACE(requested_table, '`', '``'), '` ADD INDEX `',
          REPLACE(requested_index, '`', '``'), '` (`',
          REPLACE(requested_columns, ',', '`,`'), '`)'
        );
        SET @schema_sync_index_sql = index_sql;
        PREPARE index_statement FROM @schema_sync_index_sql;
        EXECUTE index_statement;
        DEALLOCATE PREPARE index_statement;
      END IF;
    END IF;
  END IF;
END $$

DROP PROCEDURE IF EXISTS apply_schema_sync_collations $$
CREATE PROCEDURE apply_schema_sync_collations()
BEGIN
  DECLARE finished BOOLEAN DEFAULT FALSE;
  DECLARE current_table VARCHAR(64);
  DECLARE table_cursor CURSOR FOR
    SELECT table_info.table_name
    FROM information_schema.tables table_info
    WHERE table_info.table_schema = DATABASE()
      AND table_info.table_type = 'BASE TABLE'
      AND (
        table_info.table_collation IS NULL
        OR table_info.table_collation <> 'utf8mb4_unicode_ci'
        OR EXISTS (
          SELECT 1
          FROM information_schema.columns column_info
          WHERE column_info.table_schema = table_info.table_schema
            AND column_info.table_name = table_info.table_name
            AND column_info.character_set_name IS NOT NULL
            AND (
              column_info.character_set_name <> 'utf8mb4'
              OR column_info.collation_name <> 'utf8mb4_unicode_ci'
            )
        )
      )
    ORDER BY table_info.table_name;
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET finished = TRUE;

  IF DATABASE() IS NULL THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Select the target SIMS database before running schema_sync.sql.';
  END IF;

  CALL ensure_schema_sync_index('students', 'idx_students_school_name', 'school_id,full_name');
  CALL ensure_schema_sync_index('activity_logs', 'idx_activity_logs_created', 'created_at');

  IF COALESCE(@apply_schema_sync_collations, 0) = 1 THEN
    OPEN table_cursor;
    convert_tables: LOOP
      FETCH table_cursor INTO current_table;
      IF finished THEN
        LEAVE convert_tables;
      END IF;

      SET @schema_sync_sql = CONCAT(
        'ALTER TABLE `', REPLACE(DATABASE(), '`', '``'), '`.`',
        REPLACE(current_table, '`', '``'),
        '` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
      );
      PREPARE schema_sync_statement FROM @schema_sync_sql;
      EXECUTE schema_sync_statement;
      DEALLOCATE PREPARE schema_sync_statement;
    END LOOP;
    CLOSE table_cursor;
  END IF;
END $$

DELIMITER ;

CALL apply_schema_sync_collations();
DROP PROCEDURE apply_schema_sync_collations;
DROP PROCEDURE ensure_schema_sync_index;

SELECT DATABASE() AS selected_database,
       @@collation_database AS database_collation,
       @apply_schema_sync_collations AS collation_conversion_applied;

SELECT table_name, table_collation
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_type = 'BASE TABLE'
  AND (table_collation IS NULL OR table_collation <> 'utf8mb4_unicode_ci')
ORDER BY table_name;

SELECT table_name, column_name, character_set_name, collation_name
FROM information_schema.columns
WHERE table_schema = DATABASE()
  AND character_set_name IS NOT NULL
  AND (
    character_set_name <> 'utf8mb4'
    OR collation_name <> 'utf8mb4_unicode_ci'
  )
ORDER BY table_name, ordinal_position;
