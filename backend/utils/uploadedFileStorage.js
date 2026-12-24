import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { pool } from '../config/db.js'

export function normalizeStoredFileKey(value) {
  if (typeof value !== 'string') throw new TypeError('A stored-file key must be text.')
  const key = value.replace(/\\/g, '/').replace(/^\/+/, '')
  const segments = key.split('/')
  if (key.length > 500
    || !/^(?:uploads|private_uploads)\//.test(key)
    || segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new TypeError('The stored-file key is invalid.')
  }
  return key
}

export function existingPublicUploadPathSql(columnExpression, legacyDirectory = '') {
  const normalizedPath = `TRIM(LEADING '/' FROM REPLACE(REPLACE(${columnExpression}, CHAR(92), '/'), 'uploads/uploads/', 'uploads/'))`
  const legacyKey = /^uploads\/[a-z0-9/_-]+$/i.test(legacyDirectory)
    ? `CONCAT('${legacyDirectory}/', ${columnExpression})`
    : ''
  return `CASE
    WHEN ${columnExpression} LIKE 'http://%' OR ${columnExpression} LIKE 'https://%'
      THEN ${columnExpression}
    WHEN ${normalizedPath} LIKE 'uploads/%'
      AND EXISTS (
        SELECT 1 FROM uploaded_files storedImage
        WHERE storedImage.storage_key = ${normalizedPath}
      )
      THEN CONCAT('/', ${normalizedPath})
    ${legacyKey ? `WHEN INSTR(REPLACE(${columnExpression}, CHAR(92), '/'), '/') = 0
      AND EXISTS (
        SELECT 1 FROM uploaded_files storedImage
        WHERE storedImage.storage_key = ${legacyKey}
      )
      THEN CONCAT('/', ${legacyKey})` : ''}
    ELSE NULL
  END`
}

export async function saveUploadedFile(storageKey, file, executor = pool) {
  const key = normalizeStoredFileKey(storageKey)
  if (!Buffer.isBuffer(file?.buffer)) throw new TypeError('Uploaded file content must be a Buffer.')
  const mimeType = typeof file.mimetype === 'string' && file.mimetype.length <= 127
    ? file.mimetype
    : 'application/octet-stream'
  const originalName = typeof file.originalname === 'string'
    ? path.basename(file.originalname.replace(/\\/g, '/')).slice(0, 255)
    : null
  await executor.execute(
    `INSERT INTO uploaded_files (storage_key, mime_type, original_name, content)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE mime_type = VALUES(mime_type),
       original_name = VALUES(original_name), content = VALUES(content)`,
    [key, mimeType, originalName, file.buffer]
  )
  return key
}

export async function getUploadedFile(storageKey, executor = pool) {
  const key = normalizeStoredFileKey(storageKey)
  const [[file]] = await executor.execute(
    `SELECT storage_key AS storageKey, mime_type AS mimeType,
            original_name AS originalName, content
     FROM uploaded_files WHERE storage_key = ? LIMIT 1`,
    [key]
  )
  return file ?? null
}

export async function deleteUploadedFile(storageKey, executor = pool) {
  const key = normalizeStoredFileKey(storageKey)
  await executor.execute('DELETE FROM uploaded_files WHERE storage_key = ?', [key])
}

export async function deletePublicUpload(publicUrl, executor = pool) {
  if (typeof publicUrl !== 'string' || !publicUrl.startsWith('/uploads/')) return
  await deleteUploadedFile(publicUrl.slice(1), executor)
}

export async function copyUploadedFile(sourceKey, destinationKey, executor = pool) {
  const source = await getUploadedFile(sourceKey, executor)
  if (!source) return null
  await saveUploadedFile(destinationKey, {
    buffer: source.content,
    mimetype: source.mimeType,
    originalname: source.originalName,
  }, executor)
  return normalizeStoredFileKey(destinationKey)
}

export function createDatabaseUploadStorage(directory, {
  saveFile = saveUploadedFile,
  removeFile = deleteUploadedFile,
} = {}) {
  const normalizedDirectory = normalizeStoredFileKey(`${directory}/_placeholder`)
    .replace(/\/_placeholder$/, '')

  return {
    _handleFile(_req, file, callback) {
      const chunks = []
      let callbackCalled = false
      const finish = (error, info) => {
        if (callbackCalled) return
        callbackCalled = true
        callback(error, info)
      }

      file.stream.on('data', (chunk) => chunks.push(chunk))
      file.stream.once('error', (error) => finish(error))
      file.stream.once('end', async () => {
        if (callbackCalled) return
        const extension = path.extname(file.originalname).toLowerCase()
        const filename = `${Date.now()}-${randomBytes(12).toString('hex')}${extension}`
        const storageKey = `${normalizedDirectory}/${filename}`
        const buffer = Buffer.concat(chunks)
        try {
          await saveFile(storageKey, {
            buffer,
            mimetype: file.mimetype,
            originalname: file.originalname,
          })
          finish(null, { filename, path: storageKey, storageKey, size: buffer.length })
        } catch (error) {
          finish(error)
        }
      })
    },

    _removeFile(_req, file, callback) {
      const storageKey = file.storageKey || file.path
      if (!storageKey) return callback(null)
      removeFile(storageKey).then(() => callback(null), callback)
    },
  }
}
