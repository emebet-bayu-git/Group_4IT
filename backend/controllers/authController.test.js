import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { pool } from '../config/db.js'
import passwordResetMailer from '../utils/passwordResetMailer.js'
import {
  activateRole,
  completeSystemAdministratorPasswordReset,
  login,
  requestSystemAdministratorPasswordReset,
  verifySystemAdministratorPasswordReset,
} from './authController.js'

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

function createTransactionConnection(execute) {
  return {
    execute,
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  }
}

function waitForImmediateWork() {
  return new Promise((resolve) => setImmediate(resolve))
}

function useTestJwtSecret(t) {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })
}

test('a single-role user cannot activate an unassigned role', async (t) => {
  t.mock.method(pool, 'execute', async () => assert.fail('Unassigned roles must be rejected before database access'))
  const res = createResponse()

  await activateRole({
    body: { role: 'Teacher' },
    user: {
      id: 12,
      role: 'Vice Principal',
      assignedRoles: ['Vice Principal'],
    },
  }, res, (error) => { throw error })

  assert.equal(res.statusCode, 403)
  assert.match(res.body.message, /not assigned to your account/)
})

test('a multi-role user cannot activate a role outside the assigned list', async (t) => {
  t.mock.method(pool, 'execute', async () => assert.fail('Unassigned roles must be rejected before database access'))
  const res = createResponse()

  await activateRole({
    body: { role: 'Principal' },
    user: {
      id: 12,
      role: 'Vice Principal',
      assignedRoles: ['Vice Principal', 'Teacher'],
    },
  }, res, (error) => { throw error })

  assert.equal(res.statusCode, 403)
  assert.match(res.body.message, /not assigned to your account/)
})

test('a multi-role user can activate an assigned role only', async (t) => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.includes('SELECT id, full_name, school_id AS schoolId, token_version')) {
      assert.deepEqual(parameters, [12])
      return [[{ id: 12, full_name: 'Tiru Demeke', schoolId: 7, token_version: 2 }]]
    }
    if (query.includes('session_timeout_minutes')) return [[{ session_timeout_minutes: 480 }]]
    assert.fail(`Unexpected query: ${query}`)
  })

  const res = createResponse()
  await activateRole({
    body: { role: 'Teacher' },
    user: {
      id: 12,
      role: 'Vice Principal',
      assignedRoles: ['Vice Principal', 'Teacher'],
    },
  }, res, (error) => { throw error })

  assert.equal(res.statusCode, 200)
  assert.equal(res.body.role, 'Teacher')
  assert.deepEqual(res.body.assignedRoles, ['Vice Principal', 'Teacher'])
})

test('a transferred-out source account is blocked while the destination student can sign in', async (t) => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })
  let passwordComparisons = 0
  t.mock.method(bcrypt, 'compare', async () => {
    passwordComparisons += 1
    return true
  })
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.includes('email = ? AS matched_by_email')) {
      const sourceAccount = Number(parameters[4]) === 61
      return [[{
        id: sourceAccount ? 61 : 69,
        full_name: sourceAccount ? 'Demam Ayale (GIMBA)' : 'Demam Ayale (ENESSE)',
        password: 'password-hash',
        role: 'Student',
        schoolId: sourceAccount ? 1 : 2,
        avatar_path: null,
        is_active: sourceAccount ? false : true,
        failed_login_attempts: 0,
        locked_until: null,
        is_locked: 0,
        matched_by_email: 0,
        is_transferred_out: sourceAccount ? 1 : 0,
        token_version: 1,
        registration_source: 'registrar',
        must_change_password: false,
      }]]
    }
    if (query.includes("setting_key = 'is_system_active'")) return [[]]
    if (query.includes('UPDATE users SET failed_login_attempts = 0')) return [{ affectedRows: 1 }]
    if (query.includes('SELECT account.role AS primaryRole')) {
      return [[{ primaryRole: 'Student', previousRole: null, role: 'Student' }]]
    }
    if (query.includes('SELECT session_timeout_minutes')) return [[{ session_timeout_minutes: 480 }]]
    if (query.includes('INSERT INTO activity_logs')) return [{ affectedRows: 1 }]
    assert.fail(`Unexpected login query: ${query}`)
  })

  const sourceResponse = createResponse()
  await login({ body: { identifier: '61', password: 'student-password' } }, sourceResponse, (error) => { throw error })
  assert.equal(sourceResponse.statusCode, 403)
  assert.match(sourceResponse.body.message, /transferred to another school/)
  assert.equal(passwordComparisons, 0)

  const destinationResponse = createResponse()
  await login({ body: { identifier: '69', password: 'student-password' } }, destinationResponse, (error) => { throw error })
  assert.equal(destinationResponse.statusCode, 200)
  assert.equal(destinationResponse.body.role, 'Student')
  assert.equal(destinationResponse.body.identifier, '69')
  assert.equal(passwordComparisons, 1)
})

test('login rejects an inactive account when MySQL returns the boolean as string zero', async (t) => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })
  let passwordComparisons = 0
  t.mock.method(bcrypt, 'compare', async () => {
    passwordComparisons += 1
    return true
  })
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('email = ? AS matched_by_email')) {
      return [[{
        id: 79,
        full_name: 'Demam Ayale',
        password: 'password-hash',
        role: 'Student',
        schoolId: 1,
        is_active: '0',
        is_transferred_out: 0,
        registration_source: 'registrar',
      }]]
    }
    assert.fail(`Unexpected login query: ${query}`)
  })

  const response = createResponse()
  await login({ body: { identifier: '79', password: 'student-password' } }, response, (error) => { throw error })

  assert.equal(response.statusCode, 403)
  assert.equal(passwordComparisons, 0)
})

test('password reset requests return the same response for non-admin and unknown accounts', async (t) => {
  useTestJwtSecret(t)
  t.mock.method(passwordResetMailer, 'isConfigured', () => true)
  t.mock.method(passwordResetMailer, 'sendOtp', async () => assert.fail('Ineligible accounts must not receive email'))
  t.mock.method(pool, 'execute', async (_query, parameters) => {
    if (parameters[0] === 'student@example.test') {
      return [[{ id: 21, email: 'student@example.test', role: 'Student', is_active: 1 }]]
    }
    return [[]]
  })
  t.mock.method(pool, 'getConnection', async () => assert.fail('Ineligible accounts must not create OTP records'))

  const responses = []
  for (const identifier of ['student@example.test', 'missing@example.test']) {
    const response = createResponse()
    await requestSystemAdministratorPasswordReset({ body: { identifier } }, response, (error) => { throw error })
    responses.push(response)
  }

  assert.equal(responses[0].statusCode, 202)
  assert.deepEqual(responses[0].body, responses[1].body)
  assert.match(responses[0].body.message, /If an eligible account matches/)
})

test('password reset requests fail closed when SMTP is not configured', async (t) => {
  useTestJwtSecret(t)
  t.mock.method(passwordResetMailer, 'isConfigured', () => false)
  t.mock.method(pool, 'execute', async () => assert.fail('Do not look up accounts when email delivery is unavailable'))

  const response = createResponse()
  await requestSystemAdministratorPasswordReset({
    body: { identifier: 'admin@example.test' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 503)
  assert.equal(response.body.message, 'Password recovery email delivery is unavailable. Please contact your System Administrator.')
})

test('password reset requests email a short-lived OTP and store only its keyed hash', async (t) => {
  useTestJwtSecret(t)
  t.mock.method(passwordResetMailer, 'isConfigured', () => true)
  let mailedCode
  let emailCount = 0
  t.mock.method(passwordResetMailer, 'sendOtp', async (message) => {
    mailedCode = message
    emailCount += 1
  })
  let storedOtpHash
  let requestCount = 0
  t.mock.method(pool, 'execute', async (query) => {
    assert.match(query, /LOWER\(TRIM\(email\)\)/)
    return [[{
      id: 3,
      email: 'admin@example.test',
      role: 'Super Admin',
      is_active: 1,
    }]]
  })
  t.mock.method(pool, 'getConnection', async () => createTransactionConnection(async (query, parameters) => {
    if (query.includes('INSERT IGNORE INTO password_reset_otps')) return [{ affectedRows: 1 }]
    if (query.includes('SELECT request_count')) {
      return [[{ request_count: requestCount, in_window: 1, cooling_down: requestCount ? 1 : 0 }]]
    }
    if (query.includes('UPDATE password_reset_otps')) {
      storedOtpHash = parameters[0]
      requestCount += 1
      return [{ affectedRows: 1 }]
    }
    assert.fail(`Unexpected OTP storage query: ${query}`)
  }))

  const response = createResponse()
  await requestSystemAdministratorPasswordReset({
    body: { identifier: 'ADMIN@example.test' },
  }, response, (error) => { throw error })
  await waitForImmediateWork()
  const limitedResponse = createResponse()
  await requestSystemAdministratorPasswordReset({
    body: { identifier: 'ADMIN@example.test' },
  }, limitedResponse, (error) => { throw error })
  await waitForImmediateWork()

  assert.equal(response.statusCode, 202)
  assert.equal(limitedResponse.statusCode, 202)
  assert.deepEqual(response.body, limitedResponse.body)
  assert.match(mailedCode.to, /admin@example\.test/)
  assert.match(mailedCode.otp, /^\d{8}$/)
  assert.equal(mailedCode.expiresInMinutes, 10)
  assert.equal(storedOtpHash.length, 64)
  assert.notEqual(storedOtpHash, mailedCode.otp)
  assert.equal(response.body.message, 'If an eligible account matches and recovery limits allow, a verification code will be sent to its registered email address. The code expires in 10 minutes.')
  assert.equal(emailCount, 1)
})

test('password reset verification expires bad OTP attempts after the configured limit', async (t) => {
  useTestJwtSecret(t)
  let attemptCountUpdate = 0
  t.mock.method(pool, 'getConnection', async () => createTransactionConnection(async (query, parameters) => {
    if (query.includes('INNER JOIN password_reset_otps')) {
      assert.deepEqual(parameters, [
        'admin@example.test',
        'admin@example.test',
        false,
        0,
        'admin@example.test',
        'admin@example.test',
      ])
      return [[{
        id: 3,
        role: 'Super Admin',
        is_active: 1,
        token_version: 2,
        otp_hash: crypto.createHmac('sha256', process.env.JWT_SECRET).update('3:12345678').digest('hex'),
        attempt_count: 4,
        is_unexpired: 1,
      }]]
    }
    if (query.includes('SET expires_at = IF(attempt_count + 1')) {
      assert.deepEqual(parameters, [5, 3])
      attemptCountUpdate += 1
      return [{ affectedRows: 1 }]
    }
    assert.fail(`Unexpected OTP verification query: ${query}`)
  }))

  const response = createResponse()
  await verifySystemAdministratorPasswordReset({
    body: { identifier: 'ADMIN@example.test', otp: '87654321' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.equal(response.body.message, 'The verification code is invalid or expired. Request a new code and try again.')
  assert.equal(attemptCountUpdate, 1)
})

test('password reset verification rejects and removes expired OTPs', async (t) => {
  useTestJwtSecret(t)
  let challengeRemoved = false
  t.mock.method(pool, 'getConnection', async () => createTransactionConnection(async (query) => {
    if (query.includes('INNER JOIN password_reset_otps')) {
      return [[{
        id: 3,
        role: 'Super Admin',
        is_active: 1,
        token_version: 2,
        otp_hash: crypto.createHmac('sha256', process.env.JWT_SECRET).update('3:12345678').digest('hex'),
        attempt_count: 0,
        is_unexpired: 0,
      }]]
    }
    if (query.includes('DELETE FROM password_reset_otps')) {
      challengeRemoved = true
      return [{ affectedRows: 1 }]
    }
    assert.fail(`Unexpected expired OTP query: ${query}`)
  }))

  const response = createResponse()
  await verifySystemAdministratorPasswordReset({
    body: { identifier: 'admin@example.test', otp: '12345678' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.equal(response.body.message, 'The verification code is invalid or expired. Request a new code and try again.')
  assert.equal(challengeRemoved, true)
})

test('password reset OTP is single-use and produces a purpose-bound reset token', async (t) => {
  useTestJwtSecret(t)
  let otpConsumed = false
  t.mock.method(pool, 'getConnection', async () => createTransactionConnection(async (query) => {
    if (query.includes('INNER JOIN password_reset_otps')) {
      if (otpConsumed) return [[]]
      return [[{
        id: 3,
        role: 'Super Admin',
        is_active: 1,
        token_version: 2,
        otp_hash: crypto.createHmac('sha256', process.env.JWT_SECRET).update('3:12345678').digest('hex'),
        attempt_count: 0,
        is_unexpired: 1,
      }]]
    }
    if (query.includes('DELETE FROM password_reset_otps')) {
      otpConsumed = true
      return [{ affectedRows: 1 }]
    }
    assert.fail(`Unexpected OTP verification query: ${query}`)
  }))

  const verifiedResponse = createResponse()
  await verifySystemAdministratorPasswordReset({
    body: { identifier: 'admin@example.test', otp: '12345678' },
  }, verifiedResponse, (error) => { throw error })
  assert.equal(verifiedResponse.statusCode, 200)
  const claims = jwt.verify(verifiedResponse.body.resetToken, process.env.JWT_SECRET)
  assert.equal(claims.sub, '3')
  assert.equal(claims.ver, 2)
  assert.equal(claims.purpose, 'system_admin_password_reset')
  assert.ok(claims.exp - claims.iat <= 600)

  const replayResponse = createResponse()
  await verifySystemAdministratorPasswordReset({
    body: { identifier: 'admin@example.test', otp: '12345678' },
  }, replayResponse, (error) => { throw error })
  assert.equal(replayResponse.statusCode, 400)
  assert.equal(replayResponse.body.message, 'The verification code is invalid or expired. Request a new code and try again.')
})

test('password reset completion stores a hash and invalidates the verification token', async (t) => {
  useTestJwtSecret(t)
  const oldPassword = 'Old-admin-password9!'
  const newPassword = 'New-admin-password8!'
  let storedPasswordHash = await bcrypt.hash(oldPassword, 10)
  let storedTokenVersion = 2
  const resetToken = jwt.sign({
    sub: '3',
    ver: 2,
    purpose: 'system_admin_password_reset',
  }, process.env.JWT_SECRET, { expiresIn: '10m' })
  let updateCount = 0
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.includes('email = ? AS matched_by_email')) {
      return [[{
        id: 3,
        full_name: 'System Administrator',
        password: storedPasswordHash,
        role: 'Super Admin',
        schoolId: 1,
        avatar_path: null,
        is_active: 1,
        failed_login_attempts: 0,
        locked_until: null,
        is_locked: 0,
        matched_by_email: 1,
        is_transferred_out: 0,
        token_version: storedTokenVersion,
        registration_source: 'admin',
        must_change_password: false,
      }]]
    }
    if (query.includes('FROM users WHERE id = ? LIMIT 1')) {
      assert.deepEqual(parameters, [3])
      return [[{
        id: 3,
        full_name: 'System Administrator',
        role: 'Super Admin',
        password: storedPasswordHash,
        is_active: 1,
        token_version: storedTokenVersion,
      }]]
    }
    if (query.includes('SELECT min_password_length')) {
      return [[{
        min_password_length: 8,
        require_password_mixed_case: false,
        require_password_number: false,
      }]]
    }
    if (query.includes('UPDATE users SET password = ?')) {
      assert.equal(parameters[1], 3)
      assert.equal(parameters[2], 2)
      assert.equal(parameters[3], 'Super Admin')
      assert.match(query, /token_version = token_version \+ 1/)
      storedPasswordHash = parameters[0]
      storedTokenVersion += 1
      updateCount += 1
      return [{ affectedRows: 1 }]
    }
    if (query.includes('UPDATE users SET failed_login_attempts = 0')) return [{ affectedRows: 1 }]
    if (query.includes('locked_until = IF(failed_login_attempts + 1')) return [{ affectedRows: 1 }]
    if (query.includes('SELECT max_failed_logins')) {
      return [[{ max_failed_logins: 5, lockout_minutes: 15 }]]
    }
    if (query.includes('SELECT account.role AS primaryRole')) {
      return [[{ primaryRole: 'Super Admin', previousRole: null, role: null }]]
    }
    if (query.includes('SELECT session_timeout_minutes')) return [[{ session_timeout_minutes: 480 }]]
    if (query.includes('INSERT INTO activity_logs')) return [{ affectedRows: 1 }]
    assert.fail(`Unexpected password-reset query: ${query}`)
  })

  const response = createResponse()
  await completeSystemAdministratorPasswordReset({
    body: {
      resetToken,
      password: newPassword,
      confirmPassword: newPassword,
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.message, 'System Administrator password reset successfully.')
  assert.equal(updateCount, 1)
  assert.equal(await bcrypt.compare(newPassword, storedPasswordHash), true)
  assert.equal(await bcrypt.compare(oldPassword, storedPasswordHash), false)

  const newPasswordLogin = createResponse()
  await login({
    body: { identifier: 'admin@example.test', password: newPassword },
  }, newPasswordLogin, (error) => { throw error })
  assert.equal(newPasswordLogin.statusCode, 200)
  assert.equal(newPasswordLogin.body.role, 'Super Admin')

  const oldPasswordLogin = createResponse()
  await login({
    body: { identifier: 'admin@example.test', password: oldPassword },
  }, oldPasswordLogin, (error) => { throw error })
  assert.equal(oldPasswordLogin.statusCode, 401)

  const replayResponse = createResponse()
  await completeSystemAdministratorPasswordReset({
    body: {
      resetToken,
      password: 'Another-admin-password7!',
      confirmPassword: 'Another-admin-password7!',
    },
  }, replayResponse, (error) => { throw error })
  assert.equal(replayResponse.statusCode, 401)
  assert.equal(updateCount, 1)
})

test('password reset completion rejects mismatched or too-short passwords before database access', async (t) => {
  useTestJwtSecret(t)
  t.mock.method(pool, 'execute', async () => assert.fail('Invalid passwords must be rejected before database access'))
  const resetToken = jwt.sign({
    sub: '3',
    ver: 2,
    purpose: 'system_admin_password_reset',
  }, process.env.JWT_SECRET, { expiresIn: '10m' })

  const mismatchResponse = createResponse()
  await completeSystemAdministratorPasswordReset({
    body: { resetToken, password: 'new-password', confirmPassword: 'different-password' },
  }, mismatchResponse, (error) => { throw error })
  assert.equal(mismatchResponse.statusCode, 400)

  const shortPasswordResponse = createResponse()
  await completeSystemAdministratorPasswordReset({
    body: { resetToken, password: 'short', confirmPassword: 'short' },
  }, shortPasswordResponse, (error) => { throw error })
  assert.equal(shortPasswordResponse.statusCode, 400)
})

test('password reset completion rejects a password that lacks required character classes', async (t) => {
  useTestJwtSecret(t)
  t.mock.method(pool, 'execute', async (query) => {
    if (query.includes('FROM users WHERE id = ? LIMIT 1')) {
      return [[{
        id: 3,
        full_name: 'System Administrator',
        role: 'Super Admin',
        password: 'stored-hash',
        is_active: 1,
        token_version: 2,
      }]]
    }
    if (query.includes('SELECT min_password_length')) {
      return [[{
        min_password_length: 8,
        require_password_mixed_case: false,
        require_password_number: false,
      }]]
    }
    assert.fail(`Weak passwords must be rejected before updating the database: ${query}`)
  })
  const resetToken = jwt.sign({
    sub: '3',
    ver: 2,
    purpose: 'system_admin_password_reset',
  }, process.env.JWT_SECRET, { expiresIn: '10m' })

  const response = createResponse()
  await completeSystemAdministratorPasswordReset({
    body: { resetToken, password: 'lowercaseonly9', confirmPassword: 'lowercaseonly9' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.match(response.body.message, /uppercase letter, lowercase letter, number, and special character/)
})
