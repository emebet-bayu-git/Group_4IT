import assert from 'node:assert/strict'
import test from 'node:test'
import { getStaffSignatureImageExtension } from './staffSignatureImage.js'

test('accepts supported staff signature image formats by content and MIME type', () => {
  assert.equal(getStaffSignatureImageExtension({
    mimetype: 'image/jpeg',
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00]),
  }), '.jpg')
  assert.equal(getStaffSignatureImageExtension({
    mimetype: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  }), '.png')
  assert.equal(getStaffSignatureImageExtension({
    mimetype: 'image/webp',
    buffer: Buffer.from('RIFF1234WEBPdata'),
  }), '.webp')
})

test('rejects mismatched, unsupported, or malformed staff signature images', () => {
  assert.equal(getStaffSignatureImageExtension({
    mimetype: 'image/png',
    buffer: Buffer.from([0xff, 0xd8, 0xff]),
  }), null)
  assert.equal(getStaffSignatureImageExtension({
    mimetype: 'image/gif',
    buffer: Buffer.from('GIF89a'),
  }), null)
  assert.equal(getStaffSignatureImageExtension({
    mimetype: 'image/webp',
    buffer: Buffer.from('RIFF1234WAVEdata'),
  }), null)
})
