import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { pool } from '../config/db.js'
import { recordActivity } from '../utils/activityLog.js'
import passwordResetMailer from '../utils/passwordResetMailer.js'
import { getAssignedRoles, normalizeRole } from '../utils/effectiveRoles.js'
import { hasActingPrincipalAuthority as checkActingPrincipalAuthority } from './resultApprovalController.js'
import { existingPublicUploadPathSql } from '../utils/uploadedFileStorage.js'

const rolePriority = ['Super Admin', 'School Admin', 'Principal', 'Vice Principal', 'Supervisor', 'Registrar', 'Unit Leader', 'Teacher', 'Student']

function getDefaultRole(roles) {
  return rolePriority.find((role) => roles.includes(role)) || roles[0]
}

function createSessionToken(user, sessionTimeoutMinutes, role = user.role) {
  return jwt.sign(
    { sub: String(user.id), role, name: user.full_name, ver: user.token_version },
    process.env.JWT_SECRET,
    { expiresIn: `${sessionTimeoutMinutes}m` }
  )
}

function isSystemAdministratorRole(role) {
  return normalizeRole(role) === 'Super Admin'
    || (typeof role === 'string' && role.trim().toLowerCase() === 'admin')
}

function isValidJwtSecret() {
  return typeof process.env.JWT_SECRET === 'string'
    && process.env.JWT_SECRET.length >= 32
    && !process.env.JWT_SECRET.startsWith('replace-with-')
}

const PASSWORD_RESET_REQUEST_MESSAGE = 'If an eligible account matches and recovery limits allow, a verification code will be sent to its registered email address. The code expires in 10 minutes.'
const PASSWORD_RESET_CODE_ERROR = 'The verification code is invalid or expired. Request a new code and try again.'
const PASSWORD_RESET_OTP_TTL_MINUTES = 10
const PASSWORD_RESET_OTP_MAX_ATTEMPTS = 5

function createPasswordResetOtp() {
  return String(crypto.randomInt(10_000_000, 100_000_000))
}

function hashPasswordResetOtp(userId, otp) {
  return crypto.createHmac('sha256', process.env.JWT_SECRET)
    .update(`${userId}:${otp}`)
    .digest('hex')
}

function passwordResetOtpMatches(userId, otp, storedHash) {
  if (typeof storedHash !== 'string' || !/^[a-f0-9]{64}$/i.test(storedHash)) return false
  const expectedHash = Buffer.from(hashPasswordResetOtp(userId, otp), 'hex')
  const actualHash = Buffer.from(storedHash, 'hex')
  return expectedHash.length === actualHash.length && crypto.timingSafeEqual(expectedHash, actualHash)
}

function isValidPasswordResetIdentifier(identifier) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)
    || /^[a-zA-Z0-9._-]{3,60}$/.test(identifier)
    || (/^\d+$/.test(identifier) && Number.isSafeInteger(Number(identifier)) && Number(identifier) > 0)
}

async function storePasswordResetOtp(userId, otpHash) {
  const connection = await pool.getConnection()
  try {
    await connection.beginTransaction()
    await connection.execute(
      `INSERT IGNORE INTO password_reset_otps
       (user_id, otp_hash, expires_at, attempt_count, request_count, request_window_started_at, last_requested_at)
       VALUES (?, ?, DATE_SUB(NOW(), INTERVAL 1 SECOND), 0, 0, NOW(), DATE_SUB(NOW(), INTERVAL 1 MINUTE))`,
      [userId, hashPasswordResetOtp(userId, crypto.randomBytes(32).toString('hex'))]
    )
    const [[rateLimit]] = await connection.execute(
      `SELECT request_count,
              request_window_started_at > DATE_SUB(NOW(), INTERVAL 1 HOUR) AS in_window,
              last_requested_at > DATE_SUB(NOW(), INTERVAL 1 MINUTE) AS cooling_down
       FROM password_reset_otps WHERE user_id = ? FOR UPDATE`,
      [userId]
    )
    if (!rateLimit) {
      await connection.commit()
      return false
    }
    if ((Number(rateLimit.in_window) === 1 && Number(rateLimit.request_count) >= 5)
      || Number(rateLimit.cooling_down) === 1) {
      await connection.commit()
      return false
    }

    await connection.execute(
      `UPDATE password_reset_otps
       SET otp_hash = ?, expires_at = DATE_ADD(NOW(), INTERVAL ${PASSWORD_RESET_OTP_TTL_MINUTES} MINUTE),
           attempt_count = 0,
           request_count = IF(request_window_started_at <= DATE_SUB(NOW(), INTERVAL 1 HOUR), 1, request_count + 1),
           request_window_started_at = IF(request_window_started_at <= DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(), request_window_started_at),
           last_requested_at = NOW()
       WHERE user_id = ?`,
      [otpHash, userId]
    )
    await connection.commit()
    return true
  } catch (error) {
    try {
      await connection.rollback()
    } catch {
      console.error('Unable to roll back the password reset OTP transaction.')
    }
    throw error
  } finally {
    connection.release()
  }
}

async function issuePasswordResetOtp(user) {
  let otpHash
  try {
    const otp = createPasswordResetOtp()
    otpHash = hashPasswordResetOtp(user.id, otp)
    if (!await storePasswordResetOtp(user.id, otpHash)) return

    try {
      await passwordResetMailer.sendOtp({
        to: user.email,
        otp,
        expiresInMinutes: PASSWORD_RESET_OTP_TTL_MINUTES,
      })
    } catch {
      console.error('Password reset OTP email delivery failed; the verification code was invalidated.')
      try {
        await pool.execute(
          'DELETE FROM password_reset_otps WHERE user_id = ? AND otp_hash = ?',
          [user.id, otpHash]
        )
      } catch {
        console.error('Unable to invalidate the undelivered password reset OTP.')
      }
    }
  } catch {
    console.error('Unable to prepare a password reset email.')
  }
}

function isPasswordMeetsResetPolicy(password, policy) {
  const minimumLength = Math.max(8, Number(policy.min_password_length) || 8)
  return password.length >= minimumLength
    && /[A-Z]/.test(password)
    && /[a-z]/.test(password)
    && /\d/.test(password)
    && /[^A-Za-z0-9]/.test(password)
}

export async function login(req, res, next) {
  const { identifier, studentId, password } = req.body ?? {}
  const normalizedId = String(identifier ?? studentId ?? '').trim()
  const normalizedEmail = normalizedId.toLowerCase()
  const normalizedUsername = normalizedId.toLowerCase()
  const numericId = Number(normalizedId)

  const isNumericId = /^\d+$/.test(normalizedId) && Number.isSafeInteger(numericId) && numericId > 0
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
  const isUsername = /^[a-zA-Z0-9._-]{3,60}$/.test(normalizedId)
  if ((!isNumericId && !isEmail && !isUsername) || typeof password !== 'string' || !password) {
    return res.status(400).json({ message: 'Enter a valid email address, username, or school ID and password.' })
  }

  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET.startsWith('replace-with-')) {
    return res.status(500).json({ message: 'Server authentication is not configured. Set JWT_SECRET to a unique random value of at least 32 characters in backend/.env, then restart the API.' })
  }

  try {
    const [users] = await pool.execute(
      `SELECT id, full_name, password, role, school_id AS schoolId,
              ${existingPublicUploadPathSql('users.avatar_path', 'uploads/staff-avatars')} AS avatar_path,
              is_active, failed_login_attempts,
              locked_until, locked_until IS NOT NULL AND locked_until > NOW() AS is_locked,
              email = ? AS matched_by_email,
              EXISTS (
                SELECT 1 FROM students transferredStudent
                WHERE transferredStudent.school_id = users.school_id
                  AND (
                    transferredStudent.user_id = users.id
                    OR (NULLIF(TRIM(transferredStudent.email), '') IS NOT NULL
                      AND (LOWER(TRIM(users.email)) = LOWER(TRIM(transferredStudent.email))
                        OR LOWER(TRIM(users.username)) = LOWER(TRIM(transferredStudent.email))))
                  )
                  AND (LOWER(TRIM(COALESCE(transferredStudent.academic_status, '')))
                       IN ('transferred', 'transferred out')
                    OR LOWER(TRIM(COALESCE(transferredStudent.section_status, '')))
                       IN ('transferred', 'transferred out')
                    OR LOWER(TRIM(COALESCE(transferredStudent.status, '')))
                       IN ('transferred', 'transferred out', 'archived'))
              ) AS is_transferred_out,
              token_version, registration_source, must_change_password
       FROM users
       WHERE email = ? OR username = ? OR (? = TRUE AND id = ?)
       ORDER BY (email = ? OR username = ?) DESC
       LIMIT 1`,
      [normalizedEmail, normalizedEmail, normalizedUsername, isNumericId, isNumericId ? numericId : 0,
        normalizedEmail, normalizedUsername]
    )
    const user = users[0]
    console.info('[auth.login] account lookup', {
      foundByEmail: Number(user?.matched_by_email) === 1,
    })
    if (Number(user?.is_transferred_out) === 1) {
      return res.status(403).json({
        message: 'This student record has been transferred to another school and can no longer access this school account.',
        code: 'STUDENT_TRANSFERRED_OUT',
      })
    }
    if (!user) {
      return res.status(403).json({ message: 'Account not authorized or pending admin registration' })
    }
    if (Number(user.is_active) !== 1) {
      const isStudent = normalizeRole(user.role) === 'Student'
      return res.status(403).json(isStudent
        ? {
          message: 'This student account is inactive or has been transferred out and cannot access this school.',
          code: 'STUDENT_ACCOUNT_INACTIVE',
        }
        : {
          message: 'This account is inactive and cannot sign in.',
          code: 'ACCOUNT_INACTIVE',
        })
    }
    if (!['admin', 'registrar'].includes(user.registration_source)) {
      return res.status(403).json({ message: 'Account not authorized or pending admin registration' })
    }
    if (normalizeRole(user.role) !== 'Super Admin') {
      const [statusRows] = await pool.execute(
        `SELECT setting_value FROM school_settings
         WHERE setting_key = 'is_system_active' AND school_id = 1 LIMIT 1`
      )
      if (statusRows[0]?.setting_value === 'false') {
        const [messageRows] = await pool.execute(
          `SELECT setting_value FROM school_settings
           WHERE setting_key = 'closure_message' AND school_id = 1 LIMIT 1`
        )
        return res.status(503).json({
          message: messageRows[0]?.setting_value?.trim()
            || 'The regional SIMS is temporarily closed for maintenance.',
        })
      }
    }
    if (Number(user.is_locked) === 1) {
      return res.status(423).json({ message: 'This account is temporarily locked after failed sign-in attempts.' })
    }
    if (user.locked_until) {
      await pool.execute(
        `UPDATE users SET failed_login_attempts = 0, locked_until = NULL
         WHERE id = ? AND locked_until <= NOW()`,
        [user.id]
      )
    }
    const passwordMatches = await bcrypt.compare(password, user.password)
    console.info('[auth.login] password comparison', { matched: passwordMatches })
    if (!passwordMatches) {
      const [policies] = await pool.execute(
        'SELECT max_failed_logins, lockout_minutes FROM system_security_policy WHERE id = 1'
      )
      const policy = policies[0] ?? { max_failed_logins: 5, lockout_minutes: 15 }
      await pool.execute(
        `UPDATE users SET
         locked_until = IF(failed_login_attempts + 1 >= ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), NULL),
         failed_login_attempts = failed_login_attempts + 1
         WHERE id = ?`,
        [policy.max_failed_logins, policy.lockout_minutes, user.id]
      )
      const actor = { id: user.id, name: user.full_name, role: user.role }
      await recordActivity(pool, req, {
        actor,
        action: 'user.login_failed',
        module: 'auth',
        details: { reason: 'invalid_credentials' },
      })
      if (Number(user.failed_login_attempts) + 1 >= Number(policy.max_failed_logins)) {
        await recordActivity(pool, req, {
          actor,
          action: 'account.locked',
          module: 'security',
          details: { lockoutMinutes: Number(policy.lockout_minutes), reason: 'failed_login_limit' },
        })
      }
      return res.status(401).json({ message: 'Invalid email or school ID and password.' })
    }
    await pool.execute('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?', [user.id])
    const assignedRoles = await getAssignedRoles(user)
    if (!assignedRoles.length) {
      return res.status(403).json({ message: 'This account role cannot access the SIMS dashboard.' })
    }
    const role = getDefaultRole(assignedRoles)
    const hasActingPrincipalAuthority = role === 'Vice Principal'
      ? await checkActingPrincipalAuthority(pool, user.schoolId, user.id)
      : false

    const [policies] = await pool.execute(
      'SELECT session_timeout_minutes FROM system_security_policy WHERE id = 1'
    )
    const sessionTimeoutMinutes = Number(policies[0]?.session_timeout_minutes) || 480
    const token = createSessionToken(user, sessionTimeoutMinutes, role)
    await recordActivity(pool, req, {
      actor: { id: user.id, name: user.full_name, role },
      action: 'user.login',
      module: 'auth',
      details: { outcome: 'success' },
    })
    return res.json({
      token,
      role,
      systemRole: role,
      effectiveRoles: assignedRoles,
      assignedRoles,
      hasActingPrincipalAuthority,
      name: user.full_name,
      identifier: String(user.id),
      avatarPath: user.avatar_path,
      mustChangePassword: Boolean(user.must_change_password),
    })
  } catch (error) {
    return next(error)
  }
}

export async function requestSystemAdministratorPasswordReset(req, res, next) {
  if (!isValidJwtSecret()) {
    return res.status(500).json({ message: 'Server authentication is not configured.' })
  }
  if (!passwordResetMailer.isConfigured()) {
    return res.status(503).json({ message: 'Password recovery email delivery is unavailable. Please contact your System Administrator.' })
  }

  const identifier = String(req.body?.identifier ?? '').trim()
  if (!isValidPasswordResetIdentifier(identifier)) {
    return res.status(202).json({ message: PASSWORD_RESET_REQUEST_MESSAGE })
  }
  const normalizedIdentifier = identifier.toLowerCase()
  const isNumericId = /^\d+$/.test(identifier)
    && Number.isSafeInteger(Number(identifier))
    && Number(identifier) > 0

  try {
    const [users] = await pool.execute(
      `SELECT id, email, role, is_active
       FROM users
       WHERE LOWER(TRIM(email)) = ? OR LOWER(TRIM(username)) = ?
         OR (? = TRUE AND id = ?)
       ORDER BY (LOWER(TRIM(email)) = ? OR LOWER(TRIM(username)) = ?) DESC
       LIMIT 1`,
      [normalizedIdentifier, normalizedIdentifier, isNumericId, isNumericId ? Number(identifier) : 0,
        normalizedIdentifier, normalizedIdentifier]
    )
    const user = users[0]
    if (user && Number(user.is_active) === 1 && isSystemAdministratorRole(user.role)
      && typeof user.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email)) {
      setImmediate(() => { void issuePasswordResetOtp(user) })
    }
    return res.status(202).json({ message: PASSWORD_RESET_REQUEST_MESSAGE })
  } catch (error) {
    return next(error)
  }
}

export async function verifySystemAdministratorPasswordReset(req, res, next) {
  if (!isValidJwtSecret()) {
    return res.status(500).json({ message: 'Server authentication is not configured.' })
  }
  const identifier = String(req.body?.identifier ?? '').trim()
  const otp = String(req.body?.otp ?? '').trim()
  if (!isValidPasswordResetIdentifier(identifier) || !/^\d{8}$/.test(otp)) {
    return res.status(400).json({ message: PASSWORD_RESET_CODE_ERROR })
  }
  const normalizedIdentifier = identifier.toLowerCase()
  const isNumericId = /^\d+$/.test(identifier)
    && Number.isSafeInteger(Number(identifier))
    && Number(identifier) > 0

  let connection
  try {
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[record]] = await connection.execute(
      `SELECT u.id, u.role, u.is_active, u.token_version, o.otp_hash, o.attempt_count,
              o.expires_at > NOW() AS is_unexpired
       FROM users u
       INNER JOIN password_reset_otps o ON o.user_id = u.id
       WHERE (LOWER(TRIM(u.email)) = ? OR LOWER(TRIM(u.username)) = ?
         OR (? = TRUE AND u.id = ?))
       ORDER BY (LOWER(TRIM(u.email)) = ? OR LOWER(TRIM(u.username)) = ?) DESC
       LIMIT 1 FOR UPDATE`,
      [normalizedIdentifier, normalizedIdentifier, isNumericId, isNumericId ? Number(identifier) : 0,
        normalizedIdentifier, normalizedIdentifier]
    )
    if (!record || Number(record.is_active) !== 1 || !isSystemAdministratorRole(record.role)
      || Number(record.is_unexpired) !== 1 || Number(record.attempt_count) >= PASSWORD_RESET_OTP_MAX_ATTEMPTS) {
      if (record && Number(record.is_unexpired) !== 1) {
        await connection.execute('DELETE FROM password_reset_otps WHERE user_id = ?', [record.id])
      }
      await connection.commit()
      return res.status(400).json({ message: PASSWORD_RESET_CODE_ERROR })
    }

    if (!passwordResetOtpMatches(record.id, otp, record.otp_hash)) {
      await connection.execute(
        `UPDATE password_reset_otps
         SET expires_at = IF(attempt_count + 1 >= ?, NOW(), expires_at),
             attempt_count = attempt_count + 1
         WHERE user_id = ?`,
        [PASSWORD_RESET_OTP_MAX_ATTEMPTS, record.id]
      )
      await connection.commit()
      return res.status(400).json({ message: PASSWORD_RESET_CODE_ERROR })
    }

    await connection.execute('DELETE FROM password_reset_otps WHERE user_id = ?', [record.id])
    await connection.commit()
    const resetToken = jwt.sign(
      {
        sub: String(record.id),
        ver: Number(record.token_version),
        purpose: 'system_admin_password_reset',
      },
      process.env.JWT_SECRET,
      { expiresIn: '10m' }
    )
    return res.json({ resetToken })
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback()
      } catch {
        console.error('Unable to roll back the password reset verification transaction.')
      }
    }
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function completeSystemAdministratorPasswordReset(req, res, next) {
  const { resetToken, password, confirmPassword } = req.body ?? {}
  if (typeof resetToken !== 'string' || !resetToken
    || typeof password !== 'string' || typeof confirmPassword !== 'string'
    || password !== confirmPassword) {
    return res.status(400).json({ message: 'Enter the same new password in both fields.' })
  }
  if (Buffer.byteLength(password, 'utf8') < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({ message: 'Password must be between 8 and 72 bytes.' })
  }
  if (!isValidJwtSecret()) {
    return res.status(500).json({ message: 'Server authentication is not configured.' })
  }

  let claims
  try {
    claims = jwt.verify(resetToken, process.env.JWT_SECRET)
  } catch {
    return res.status(401).json({ message: 'Password reset verification expired. Start the reset process again.' })
  }
  const userId = Number(claims.sub)
  const tokenVersion = Number(claims.ver)
  if (claims.purpose !== 'system_admin_password_reset'
    || !Number.isSafeInteger(userId) || userId < 1
    || !Number.isSafeInteger(tokenVersion) || tokenVersion < 0) {
    return res.status(401).json({ message: 'Password reset verification is invalid. Start the reset process again.' })
  }

  try {
    const [[user]] = await pool.execute(
      `SELECT id, full_name, role, password, is_active, token_version
       FROM users WHERE id = ? LIMIT 1`,
      [userId]
    )
    if (!user || Number(user.is_active) !== 1 || !isSystemAdministratorRole(user.role)
      || Number(user.token_version) !== tokenVersion) {
      return res.status(401).json({ message: 'Password reset verification expired. Start the reset process again.' })
    }

    const [policies] = await pool.execute(
      'SELECT min_password_length, require_password_mixed_case, require_password_number FROM system_security_policy WHERE id = 1'
    )
    const policy = policies[0] ?? {
      min_password_length: 8,
      require_password_mixed_case: false,
      require_password_number: false,
    }
    if (!isPasswordMeetsResetPolicy(password, policy)) {
      return res.status(400).json({
        message: `Password must be at least ${Math.max(8, Number(policy.min_password_length) || 8)} characters and include an uppercase letter, lowercase letter, number, and special character.`,
      })
    }
    if (await bcrypt.compare(password, user.password)) {
      return res.status(400).json({ message: 'Choose a password different from your current password.' })
    }

    const passwordHash = await bcrypt.hash(password, 10)
    const [result] = await pool.execute(
      `UPDATE users SET password = ?, must_change_password = FALSE, password_changed_at = NOW(),
       failed_login_attempts = 0, locked_until = NULL, token_version = token_version + 1
       WHERE id = ? AND token_version = ? AND is_active = TRUE AND role = ?`,
      [passwordHash, userId, tokenVersion, user.role]
    )
    if (!result.affectedRows) {
      return res.status(401).json({ message: 'Password reset verification expired. Start the reset process again.' })
    }
    await recordActivity(pool, req, {
      actor: { id: user.id, name: user.full_name, role: user.role },
      action: 'user.password_reset_completed',
      module: 'auth',
      details: { outcome: 'success' },
    })
    return res.json({ message: 'System Administrator password reset successfully.' })
  } catch (error) {
    return next(error)
  }
}

export async function activateRole(req, res, next) {
  const role = normalizeRole(req.body?.role)
  const assignedRoles = Array.isArray(req.user.assignedRoles) ? req.user.assignedRoles : []
  if (!role || !assignedRoles.includes(role)) {
    return res.status(403).json({ message: 'You cannot switch to a role that is not assigned to your account.' })
  }
  try {
    const [[user]] = await pool.execute(
      'SELECT id, full_name, school_id AS schoolId, token_version FROM users WHERE id = ? AND is_active = TRUE LIMIT 1',
      [req.user.id]
    )
    if (!user) return res.status(401).json({ message: 'This account is unavailable. Sign in again or contact your administrator.' })
    const [policies] = await pool.execute(
      'SELECT session_timeout_minutes FROM system_security_policy WHERE id = 1'
    )
    const sessionTimeoutMinutes = Number(policies[0]?.session_timeout_minutes) || 480
    const hasActingPrincipalAuthority = role === 'Vice Principal'
      ? await checkActingPrincipalAuthority(pool, user.schoolId, user.id)
      : false
    return res.json({
      token: createSessionToken(user, sessionTimeoutMinutes, role),
      role,
      systemRole: role,
      effectiveRoles: assignedRoles,
      assignedRoles,
      hasActingPrincipalAuthority,
    })
  } catch (error) {
    return next(error)
  }
}

export async function logout(req, res, next) {
  try {
    await recordActivity(pool, req, {
      action: 'user.logout',
      module: 'auth',
      details: { outcome: 'success' },
    })
    return res.json({ message: 'Logged out.' })
  } catch (error) {
    return next(error)
  }
}

export async function changeTemporaryPassword(req, res, next) {
  const { password, confirmPassword } = req.body ?? {}
  if (typeof password !== 'string' || typeof confirmPassword !== 'string' || password !== confirmPassword) {
    return res.status(400).json({ message: 'Enter the same new password in both fields.' })
  }
  if (Buffer.byteLength(password, 'utf8') < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({ message: 'Password must be between 8 and 72 bytes.' })
  }
  try {
    const [currentUsers] = await pool.execute(
      'SELECT password FROM users WHERE id = ? AND must_change_password = TRUE LIMIT 1',
      [req.user.id]
    )
    if (!currentUsers.length) {
      return res.status(409).json({ message: 'This account no longer requires a temporary password change. Sign in again.' })
    }
    if (await bcrypt.compare(password, currentUsers[0].password)) {
      return res.status(400).json({ message: 'Choose a password different from your temporary password.' })
    }
    const [policies] = await pool.execute(
      'SELECT min_password_length, require_password_mixed_case, require_password_number FROM system_security_policy WHERE id = 1'
    )
    const policy = policies[0] ?? {
      min_password_length: 8,
      require_password_mixed_case: false,
      require_password_number: false,
    }
    if (password.length < policy.min_password_length
      || (policy.require_password_mixed_case && !(/[a-z]/.test(password) && /[A-Z]/.test(password)))
      || (policy.require_password_number && !/\d/.test(password))) {
      return res.status(400).json({
        message: `Password must be at least ${policy.min_password_length} characters and meet the configured security policy.`,
      })
    }
    const passwordHash = await bcrypt.hash(password, 10)
    const [result] = await pool.execute(
      `UPDATE users SET password = ?, must_change_password = FALSE, password_changed_at = NOW(),
       failed_login_attempts = 0, locked_until = NULL, token_version = token_version + 1
       WHERE id = ? AND must_change_password = TRUE`,
      [passwordHash, req.user.id]
    )
    if (!result.affectedRows) {
      return res.status(409).json({ message: 'This account no longer requires a temporary password change. Sign in again.' })
    }
    const [[user]] = await pool.execute(
      'SELECT id, full_name, role, avatar_path, token_version FROM users WHERE id = ? LIMIT 1',
      [req.user.id]
    )
    const [timeoutRows] = await pool.execute(
      'SELECT session_timeout_minutes FROM system_security_policy WHERE id = 1'
    )
    const sessionTimeoutMinutes = Number(timeoutRows[0]?.session_timeout_minutes) || 480
    return res.json({
      token: createSessionToken(user, sessionTimeoutMinutes, req.user.role),
      message: 'Password changed successfully.',
    })
  } catch (error) {
    return next(error)
  }
}
