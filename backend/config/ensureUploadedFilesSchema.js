import { pool } from './db.js'

export async function ensureUploadedFilesSchema() {
  await pool.query(`CREATE TABLE IF NOT EXISTS uploaded_files (
    storage_key VARCHAR(500) NOT NULL,
    mime_type VARCHAR(127) NOT NULL,
    original_name VARCHAR(255) NULL,
    content LONGBLOB NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (storage_key)
  ) ENGINE=InnoDB CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
}
