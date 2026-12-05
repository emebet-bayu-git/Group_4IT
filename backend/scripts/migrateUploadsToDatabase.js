import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { pool } from '../config/db.js'
import { ensureUploadedFilesSchema } from '../config/ensureUploadedFilesSchema.js'
import { saveUploadedFile } from '../utils/uploadedFileStorage.js'

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url))
const projectDirectory = path.resolve(scriptDirectory, '../..')
const mimeTypes = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.csv': 'text/csv',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

async function listFiles(directory, relativeDirectory = '') {
  let entries
  try {
    entries = await readdir(path.join(directory, relativeDirectory), { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT' && !relativeDirectory) return []
    throw error
  }

  const files = []
  for (const entry of entries) {
    const relativePath = path.join(relativeDirectory, entry.name)
    if (entry.isDirectory()) {
      files.push(...await listFiles(directory, relativePath))
    } else if (entry.isFile()) {
      files.push(path.join(directory, relativePath))
    }
  }
  return files
}

export async function migrateUploadDirectories({
  rootDirectory = projectDirectory,
  ensureSchema = ensureUploadedFilesSchema,
  saveFile = saveUploadedFile,
} = {}) {
  await ensureSchema()
  const sources = [
    { directory: path.join(rootDirectory, 'uploads'), storagePrefix: 'uploads' },
    { directory: path.join(rootDirectory, 'private_uploads'), storagePrefix: 'private_uploads' },
  ]
  const summary = { files: 0, bytes: 0 }

  for (const source of sources) {
    const files = await listFiles(source.directory)
    for (const filePath of files) {
      const buffer = await readFile(filePath)
      const relativePath = path.relative(source.directory, filePath).split(path.sep).join('/')
      const storageKey = `${source.storagePrefix}/${relativePath}`
      const extension = path.extname(filePath).toLowerCase()
      await saveFile(storageKey, {
        buffer,
        mimetype: mimeTypes[extension] || 'application/octet-stream',
        originalname: path.basename(filePath),
      })
      summary.files += 1
      summary.bytes += buffer.length
    }
  }

  return summary
}

if (process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const summary = await migrateUploadDirectories()
    console.info(`Imported ${summary.files} uploaded files (${summary.bytes} bytes) into MySQL.`)
    console.info('Original files were left in place; remove them only after verifying the migrated uploads.')
  } catch (error) {
    console.error('Upload migration failed; original files were left in place.', error)
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}
