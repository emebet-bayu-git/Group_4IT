import assert from 'node:assert/strict'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import { pool } from '../config/db.js'
import { updateStaffProfile } from './profileController.js'

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

function createRequest(body) {
  return {
    body,
    files: {},
    user: { id: 8, role: 'Teacher', assignedRoles: ['Teacher'] },
  }
}

test('profile details save when password fields are omitted or trimmed empty', async (t) => {
  let updateCount = 0
  t.mock.method(bcrypt, 'compare', async () => {
    assert.fail('Profile-only updates must not compare passwords.')
  })
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.startsWith('UPDATE users SET')) {
      updateCount += 1
      assert.doesNotMatch(query, /password|token_version/i)
      assert.deepEqual(parameters, ['New Name', 'new@example.com', '+251911111111', 'Science', 8])
      return [{ affectedRows: 1 }]
    }
    if (query.includes('token_version AS tokenVersion')) {
      return [[{
        id: 8,
        name: 'New Name',
        email: 'new@example.com',
        phone: '+251911111111',
        department: 'Science',
        role: 'Teacher',
        tokenVersion: 4,
      }]]
    }
    assert.fail(`Unexpected profile query: ${query}`)
  })

  const profileFields = {
    name: 'New Name',
    email: 'new@example.com',
    phone: '+251911111111',
    department: 'Science',
  }
  for (const body of [
    profileFields,
    { ...profileFields, currentPassword: '', newPassword: '' },
    { ...profileFields, currentPassword: '   ', newPassword: ' \t ' },
  ]) {
    const response = createResponse()
    await updateStaffProfile(createRequest(body), response, (error) => { throw error })
    assert.equal(response.statusCode, 200)
    assert.equal(response.body.profile.name, 'New Name')
    assert.equal('token' in response.body, false)
  }
  assert.equal(updateCount, 3)
})

test('profile update rejects non-image bytes even when metadata claims JPEG', async (t) => {
  t.mock.method(pool, 'execute', async () => {
    assert.fail('Unsupported profile photos must be rejected before database access.')
  })

  const request = createRequest({})
  request.files.profilePhoto = [{
    originalname: 'photo.jpg',
    mimetype: 'image/jpeg',
    buffer: Buffer.from('not an image'),
  }]
  const response = createResponse()

  await updateStaffProfile(request, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.match(response.body.message, /valid JPEG, PNG, or WebP/)
})

test('profile update validates and changes password when both password fields are non-empty', async (t) => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })
  let comparedPassword
  let hashedPassword
  t.mock.method(bcrypt, 'compare', async (value, hash) => {
    comparedPassword = [value, hash]
    return true
  })
  t.mock.method(bcrypt, 'hash', async (value, rounds) => {
    hashedPassword = [value, rounds]
    return 'new-password-hash'
  })
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.includes('SELECT password FROM users')) {
      assert.deepEqual(parameters, [8])
      return [[{ password: 'current-password-hash' }]]
    }
    if (query.includes('min_password_length AS minPasswordLength')) {
      return [[{ minPasswordLength: 8, requireMixedCase: false, requireNumber: false }]]
    }
    if (query.startsWith('UPDATE users SET')) {
      assert.match(query, /password = \?.*token_version = token_version \+ 1/s)
      assert.deepEqual(parameters, ['New Name', 'new@example.com', null, null, 'new-password-hash', 8])
      return [{ affectedRows: 1 }]
    }
    if (query.includes('token_version AS tokenVersion')) {
      return [[{
        id: 8,
        name: 'New Name',
        email: 'new@example.com',
        phone: null,
        department: null,
        role: 'Teacher',
        tokenVersion: 5,
      }]]
    }
    if (query.includes('session_timeout_minutes AS sessionTimeoutMinutes')) {
      return [[{ sessionTimeoutMinutes: 480 }]]
    }
    assert.fail(`Unexpected profile query: ${query}`)
  })

  const response = createResponse()
  await updateStaffProfile(createRequest({
    name: 'New Name',
    email: 'new@example.com',
    phone: '',
    department: '',
    currentPassword: 'current-password',
    newPassword: 'New-password',
  }), response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(comparedPassword, ['current-password', 'current-password-hash'])
  assert.deepEqual(hashedPassword, ['New-password', 10])
  assert.equal(response.body.profile.name, 'New Name')
  assert.equal(typeof response.body.token, 'string')
})
