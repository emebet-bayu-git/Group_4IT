import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { migrateUploadDirectories } from './migrateUploadsToDatabase.js'

test('imports existing public and private uploads without deleting their local copies', async () => {
  const rootDirectory = await mkdtemp(path.join(os.tmpdir(), 'sims-upload-migration-'))
  const publicFile = path.join(rootDirectory, 'uploads', 'students', 'student.jpg')
  const privateFile = path.join(rootDirectory, 'private_uploads', 'prior-school-transcripts', 'record.pdf')
  await mkdir(path.dirname(publicFile), { recursive: true })
  await mkdir(path.dirname(privateFile), { recursive: true })
  await writeFile(publicFile, Buffer.from('student photo'))
  await writeFile(privateFile, Buffer.from('transcript'))
  const saved = []

  try {
    const summary = await migrateUploadDirectories({
      rootDirectory,
      ensureSchema: async () => {},
      saveFile: async (key, file) => saved.push({ key, file }),
    })

    assert.deepEqual(summary, { files: 2, bytes: 23 })
    assert.deepEqual(saved.map(({ key, file }) => [key, file.mimetype]).sort(), [
      ['private_uploads/prior-school-transcripts/record.pdf', 'application/pdf'],
      ['uploads/students/student.jpg', 'image/jpeg'],
    ])
    assert.equal((await readFile(publicFile)).toString(), 'student photo')
    assert.equal((await readFile(privateFile)).toString(), 'transcript')
  } finally {
    await rm(rootDirectory, { recursive: true, force: true })
  }
})
