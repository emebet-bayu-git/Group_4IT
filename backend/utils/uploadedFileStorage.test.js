import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import {
  createDatabaseUploadStorage,
  existingPublicUploadPathSql,
  normalizeStoredFileKey,
  saveUploadedFile,
} from './uploadedFileStorage.js'

test('normalizes upload keys and rejects paths outside the storage roots', () => {
  assert.equal(normalizeStoredFileKey('/uploads/students/photo.png'), 'uploads/students/photo.png')
  assert.equal(normalizeStoredFileKey('private_uploads/transcripts/file.pdf'), 'private_uploads/transcripts/file.pdf')
  assert.throws(() => normalizeStoredFileKey('uploads/../secrets.txt'), /invalid/)
  assert.throws(() => normalizeStoredFileKey('C:\\uploads\\photo.png'), /invalid/)
})

test('public image fields normalize upload prefixes and return null for missing stored files', () => {
  const expression = existingPublicUploadPathSql('users.avatar_path', 'uploads/staff-avatars')
  assert.match(expression, /uploads\/uploads\//)
  assert.match(expression, /uploads\/staff-avatars/)
  assert.match(expression, /CHAR\(92\)/)
  assert.match(expression, /FROM uploaded_files storedImage/)
  assert.match(expression, /THEN CONCAT\('\/'/)
  assert.match(expression, /ELSE NULL/)
})

test('saves uploaded file bytes and metadata through the supplied database executor', async () => {
  const statements = []
  const executor = {
    async execute(...statement) {
      statements.push(statement)
    },
  }
  const buffer = Buffer.from('file contents')

  const key = await saveUploadedFile('/uploads/gallery/photo.png', {
    buffer,
    mimetype: 'image/png',
    originalname: 'photo.png',
  }, executor)

  assert.equal(key, 'uploads/gallery/photo.png')
  assert.deepEqual(statements[0][1], ['uploads/gallery/photo.png', 'image/png', 'photo.png', buffer])
})

test('Multer storage preserves original image bytes in MySQL and removes failed uploads by key', async () => {
  const saved = []
  const removed = []
  const imageBytes = Buffer.alloc(256 * 1024, 0x5a)
  const storage = createDatabaseUploadStorage('uploads/gallery', {
    saveFile: async (key, file) => saved.push({ key, file }),
    removeFile: async (key) => removed.push(key),
  })
  const file = {
    originalname: 'student.png',
    mimetype: 'image/png',
    stream: Readable.from([imageBytes.subarray(0, 64 * 1024), imageBytes.subarray(64 * 1024)]),
  }
  const stored = await new Promise((resolve, reject) => {
    storage._handleFile({}, file, (error, info) => error ? reject(error) : resolve(info))
  })

  assert.match(stored.storageKey, /^uploads\/gallery\/\d+-[a-f0-9]{24}\.png$/)
  assert.equal(stored.size, imageBytes.length)
  assert.equal(saved[0].key, stored.storageKey)
  assert.deepEqual(saved[0].file.buffer, imageBytes)

  await new Promise((resolve, reject) => {
    storage._removeFile({}, stored, (error) => error ? reject(error) : resolve())
  })
  assert.deepEqual(removed, [stored.storageKey])
})
