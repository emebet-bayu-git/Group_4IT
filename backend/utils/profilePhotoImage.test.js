import assert from 'node:assert/strict'
import test from 'node:test'
import { getProfilePhotoFormat } from './profilePhotoImage.js'

const jpegSignature = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const webpSignature = Buffer.from('RIFF\x00\x00\x00\x00WEBP')

test('detects scanned and Telegram JPEG, PNG, and WebP files from their signatures', () => {
  const cases = [
    [{ originalname: 'SCANNED.JPG', mimetype: 'application/octet-stream', buffer: jpegSignature }, { extension: '.jpg', mimeType: 'image/jpeg' }],
    [{ originalname: 'telegram.jpeg', mimetype: 'image/pjpeg', buffer: jpegSignature }, { extension: '.jpg', mimeType: 'image/jpeg' }],
    [{ originalname: 'SCAN.PNG', mimetype: '', buffer: pngSignature }, { extension: '.png', mimeType: 'image/png' }],
    [{ originalname: 'telegram.WEBP', mimetype: 'image/webp', buffer: webpSignature }, { extension: '.webp', mimeType: 'image/webp' }],
  ]

  for (const [file, expectedFormat] of cases) {
    assert.deepEqual(getProfilePhotoFormat(file), expectedFormat)
  }
})

test('rejects unsupported or incomplete image signatures regardless of metadata', () => {
  assert.equal(getProfilePhotoFormat({
    originalname: 'not-an-image.jpg',
    mimetype: 'image/jpeg',
    buffer: Buffer.from('not an image'),
  }), null)
  assert.equal(getProfilePhotoFormat({ buffer: Buffer.from([0xff, 0xd8]) }), null)
  assert.equal(getProfilePhotoFormat({ buffer: 'not a buffer' }), null)
})
