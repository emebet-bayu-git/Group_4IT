import { pool } from './db.js'

const targetCharacterSet = 'utf8mb4'
const targetCollation = 'utf8mb4_unicode_ci'
const quoteIdentifier = (identifier) => `\`${String(identifier).replace(/`/g, '``')}\``

async function ensureTable(tableName, createStatement) {
  const [existing] = await pool.execute(
    `SELECT 1 FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name = ? AND table_type = 'BASE TABLE'
     LIMIT 1`,
    [tableName]
  )
  if (existing.length) return false
  await pool.query(createStatement)
  console.info(`[schema-sync] Created missing table "${tableName}".`)
  return true
}

async function ensureIndex(tableName, indexName, columns) {
  const [indexes] = await pool.execute(
    `SELECT index_name AS indexName, non_unique AS nonUnique,
            GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS indexColumns
     FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = ?
     GROUP BY index_name, non_unique`,
    [tableName]
  )
  const desiredSignature = columns.join(',')
  const namedIndex = indexes.find((index) => index.indexName === indexName)
  if (namedIndex) {
    if (Number(namedIndex.nonUnique) !== 1 || namedIndex.indexColumns !== desiredSignature) {
      throw new Error(`Index "${indexName}" on "${tableName}" has an unexpected definition.`)
    }
    return false
  }
  if (indexes.some((index) => (
    Number(index.nonUnique) === 1 && index.indexColumns === desiredSignature
  ))) return false

  await pool.query(
    `ALTER TABLE ${quoteIdentifier(tableName)} ADD INDEX ${quoteIdentifier(indexName)} `
      + `(${columns.map(quoteIdentifier).join(', ')})`
  )
  console.info(`[schema-sync] Added index "${indexName}" on "${tableName}".`)
  return true
}

async function assertCollationConversionHasNoUniqueKeyCollisions(tableName) {
  const [indexes] = await pool.execute(
    `SELECT statistic.index_name AS indexName,
            statistic.seq_in_index AS sequenceNumber,
            statistic.column_name AS columnName,
            statistic.sub_part AS prefixLength,
            column_info.character_set_name AS characterSet,
            column_info.collation_name AS collation
     FROM information_schema.statistics statistic
     LEFT JOIN information_schema.columns column_info
       ON column_info.table_schema = statistic.table_schema
       AND column_info.table_name = statistic.table_name
       AND column_info.column_name = statistic.column_name
     WHERE statistic.table_schema = DATABASE()
       AND statistic.table_name = ? AND statistic.non_unique = 0
     ORDER BY statistic.index_name, statistic.seq_in_index`,
    [tableName]
  )
  const indexesByName = new Map()
  for (const index of indexes) {
    const parts = indexesByName.get(index.indexName) || []
    parts.push(index)
    indexesByName.set(index.indexName, parts)
  }

  for (const [indexName, parts] of indexesByName) {
    const indexedTextColumnNeedsConversion = parts.some((part) => (
      part.characterSet && (
        part.characterSet !== targetCharacterSet || part.collation !== targetCollation
      )
    ))
    if (!indexedTextColumnNeedsConversion) continue
    if (parts.some((part) => !part.columnName)) {
      throw new Error(`Cannot safely preflight expression index "${indexName}" on "${tableName}".`)
    }

    const groupedColumns = parts.map((part) => {
      const column = quoteIdentifier(part.columnName)
      const expression = part.characterSet
        ? `CONVERT(${column} USING ${targetCharacterSet}) COLLATE ${targetCollation}`
        : column
      return part.prefixLength ? `LEFT(${expression}, ${Number(part.prefixLength)})` : expression
    })
    const nonNullColumns = parts.map((part) => (
      `${quoteIdentifier(part.columnName)} IS NOT NULL`
    ))
    const [collisions] = await pool.query(
      `SELECT 1 FROM ${quoteIdentifier(tableName)}
       WHERE ${nonNullColumns.join(' AND ')}
       GROUP BY ${groupedColumns.join(', ')}
       HAVING COUNT(*) > 1
       LIMIT 1`
    )
    if (collisions.length) {
      throw new Error(
        `Collation sync stopped: unique index "${indexName}" on "${tableName}" `
        + `would contain duplicate values under ${targetCollation}.`
      )
    }
  }
}

export async function ensureSchemaSync() {
  const [[database]] = await pool.query(
    `SELECT schema_info.SCHEMA_NAME AS databaseName,
            schema_info.DEFAULT_COLLATION_NAME AS databaseCollation
     FROM information_schema.SCHEMATA schema_info
     WHERE schema_info.SCHEMA_NAME = DATABASE()`
  )
  if (!database?.databaseName) {
    throw new Error('No MySQL database is selected; schema sync cannot continue.')
  }

  await ensureTable('gallery_images', `CREATE TABLE IF NOT EXISTS gallery_images (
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
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureTable('role_tasks', `CREATE TABLE IF NOT EXISTS role_tasks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    role VARCHAR(40) NOT NULL,
    task_title VARCHAR(150) NOT NULL,
    task_description TEXT NOT NULL,
    action_route VARCHAR(100) NOT NULL,
    UNIQUE KEY unique_role_task (role, task_title)
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureIndex('students', 'idx_students_school_name', ['school_id', 'full_name'])
  await ensureIndex('activity_logs', 'idx_activity_logs_created', ['created_at'])

  const [tablesToConvert] = await pool.execute(
    `SELECT table_info.table_name AS tableName
     FROM information_schema.tables table_info
     WHERE table_info.table_schema = DATABASE()
       AND table_info.table_type = 'BASE TABLE'
       AND (
         table_info.table_collation IS NULL
         OR table_info.table_collation <> ?
         OR EXISTS (
           SELECT 1 FROM information_schema.columns column_info
           WHERE column_info.table_schema = table_info.table_schema
             AND column_info.table_name = table_info.table_name
             AND column_info.character_set_name IS NOT NULL
             AND (
               column_info.character_set_name <> ?
               OR column_info.collation_name <> ?
             )
         )
       )
     ORDER BY table_info.table_name`,
    [targetCollation, targetCharacterSet, targetCollation]
  )
  const tableNames = tablesToConvert.map((table) => table.tableName)
  for (const tableName of tableNames) {
    await assertCollationConversionHasNoUniqueKeyCollisions(tableName)
  }

  if (database.databaseCollation !== targetCollation) {
    await pool.query(
      `ALTER DATABASE ${quoteIdentifier(database.databaseName)} `
      + `CHARACTER SET ${targetCharacterSet} COLLATE ${targetCollation}`
    )
    console.info(`[schema-sync] Set database collation to ${targetCollation}.`)
  }

  for (const tableName of tableNames) {
    await pool.query(
      `ALTER TABLE ${quoteIdentifier(database.databaseName)}.${quoteIdentifier(tableName)} `
      + `CONVERT TO CHARACTER SET ${targetCharacterSet} COLLATE ${targetCollation}`
    )
    console.info(`[schema-sync] Converted table "${tableName}" to ${targetCollation}.`)
  }

  const [remainingMismatches] = await pool.execute(
    `SELECT table_info.table_name AS tableName
     FROM information_schema.tables table_info
     WHERE table_info.table_schema = DATABASE()
       AND table_info.table_type = 'BASE TABLE'
       AND (
         table_info.table_collation IS NULL
         OR table_info.table_collation <> ?
         OR EXISTS (
           SELECT 1 FROM information_schema.columns column_info
           WHERE column_info.table_schema = table_info.table_schema
             AND column_info.table_name = table_info.table_name
             AND column_info.character_set_name IS NOT NULL
             AND (
               column_info.character_set_name <> ?
               OR column_info.collation_name <> ?
             )
         )
       )
     LIMIT 1`,
    [targetCollation, targetCharacterSet, targetCollation]
  )
  if (remainingMismatches.length) {
    throw new Error(`Schema sync left a table with a non-target collation in "${database.databaseName}".`)
  }
  console.info(`[schema-sync] Database "${database.databaseName}" schema is synchronized.`)
}
