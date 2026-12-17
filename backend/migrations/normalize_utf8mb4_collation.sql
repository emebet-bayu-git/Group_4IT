-- Reviewable collation migration for the currently selected SIMS database.
-- Back up the database and test generated ALTER statements on a staging copy first.
-- ALTER TABLE ... CONVERT can rebuild and lock large tables. The migration is
-- inspect-only by default; set @apply_sims_collation_migration = 1 in this
-- session before executing this file to apply the generated table conversions.

SELECT DATABASE() AS selected_database,
       @@character_set_database AS database_character_set,
       @@collation_database AS database_collation,
       @@character_set_connection AS connection_character_set,
       @@collation_connection AS connection_collation;

-- Find tables with a non-target default collation.
SELECT table_name, table_collation
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_type = 'BASE TABLE'
  AND table_collation IS NOT NULL
  AND table_collation <> 'utf8mb4_unicode_ci'
ORDER BY table_name;

-- Find individual character columns that need conversion, including ENUM and SET.
SELECT table_name, column_name, data_type, character_set_name, collation_name
FROM information_schema.columns
WHERE table_schema = DATABASE()
  AND character_set_name IS NOT NULL
  AND (
    character_set_name <> 'utf8mb4'
    OR collation_name <> 'utf8mb4_unicode_ci'
  )
ORDER BY table_name, ordinal_position;

-- Generate the database-default statement. Execute it manually after review.
SELECT CONCAT(
  'ALTER DATABASE `', REPLACE(DATABASE(), '`', '``'),
  '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;'
) AS database_default_migration;

-- Generate one conversion statement for every table with a mismatched table
-- default or character column. This includes sections, assignments, homeroom,
-- and result-approval tables without hard-coding their names.
SELECT CONCAT(
  'ALTER TABLE `', REPLACE(table_info.table_schema, '`', '``'),
  '`.`', REPLACE(table_info.table_name, '`', '``'),
  '` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;'
) AS table_migration
FROM information_schema.tables table_info
WHERE table_info.table_schema = DATABASE()
  AND table_info.table_type = 'BASE TABLE'
  AND (
    (table_info.table_collation IS NOT NULL
      AND table_info.table_collation <> 'utf8mb4_unicode_ci')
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

-- Optional application step. The default is 0; change it to 1 only after
-- reviewing the statements above, taking a backup, and planning for table locks.
DELIMITER $$

DROP PROCEDURE IF EXISTS normalize_sims_utf8mb4_collation $$
CREATE PROCEDURE normalize_sims_utf8mb4_collation()
BEGIN
  DECLARE finished BOOLEAN DEFAULT FALSE;
  DECLARE current_table VARCHAR(64);
  DECLARE table_cursor CURSOR FOR
    SELECT table_info.table_name
    FROM information_schema.tables table_info
    WHERE table_info.table_schema = DATABASE()
      AND table_info.table_type = 'BASE TABLE'
      AND (
        (table_info.table_collation IS NOT NULL
          AND table_info.table_collation <> 'utf8mb4_unicode_ci')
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

  IF COALESCE(@apply_sims_collation_migration, 0) = 1 THEN
    SET @migration_sql = CONCAT(
      'ALTER DATABASE `', REPLACE(DATABASE(), '`', '``'),
      '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
    );
    PREPARE migration_statement FROM @migration_sql;
    EXECUTE migration_statement;
    DEALLOCATE PREPARE migration_statement;

    OPEN table_cursor;
    convert_tables: LOOP
      FETCH table_cursor INTO current_table;
      IF finished THEN
        LEAVE convert_tables;
      END IF;
      SET @migration_sql = CONCAT(
        'ALTER TABLE `', REPLACE(DATABASE(), '`', '``'),
        '`.`', REPLACE(current_table, '`', '``'),
        '` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
      );
      PREPARE migration_statement FROM @migration_sql;
      EXECUTE migration_statement;
      DEALLOCATE PREPARE migration_statement;
    END LOOP;
    CLOSE table_cursor;
  END IF;
END $$

DELIMITER ;

SET @apply_sims_collation_migration = COALESCE(@apply_sims_collation_migration, 0);
CALL normalize_sims_utf8mb4_collation();
DROP PROCEDURE normalize_sims_utf8mb4_collation;

-- After executing the reviewed statements, these queries should return no rows.
SELECT table_name, table_collation
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_type = 'BASE TABLE'
  AND table_collation IS NOT NULL
  AND table_collation <> 'utf8mb4_unicode_ci'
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
