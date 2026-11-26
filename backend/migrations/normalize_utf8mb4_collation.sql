-- Reviewable collation migration for the currently selected SIMS database.
-- Back up the database and test generated ALTER statements on a staging copy first.
-- ALTER TABLE ... CONVERT can rebuild and lock large tables; this script does not
-- execute generated DDL automatically.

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
