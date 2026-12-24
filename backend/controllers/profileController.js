import bcrypt from 'bcryptjs'
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { pool } from '../config/db.js'
import { getProfilePhotoFormat } from '../utils/profilePhotoImage.js'
import { getStaffSignatureImageExtension } from '../utils/staffSignatureImage.js'
import {
  deleteUploadedFile,
  existingPublicUploadPathSql,
  saveUploadedFile,
} from '../utils/uploadedFileStorage.js'

async function removeManagedImage(directory, storedPath, filenamePattern, description) {
  const filename = typeof storedPath === 'string' ? storedPath.split('/').pop() : ''
  if (!filenamePattern.test(filename)) return
  try {
    await deleteUploadedFile(`${directory}/${filename}`)
  } catch (error) {
    console.error(`Unable to remove previous staff ${description}:`, error.message)
  }
}

export async function getStaffProfile(req, res, next) {
  try {
    const [rows] = await pool.execute(
      `SELECT id, full_name AS name, email, phone, department, role,
              ${existingPublicUploadPathSql('users.avatar_path', 'uploads/staff-avatars')} AS avatarPath,
              ${existingPublicUploadPathSql('users.signature_url', 'uploads/staff-signatures')} AS signatureUrl
       FROM users WHERE id = ? LIMIT 1`,
      [req.user.id]
    )
    if (!rows.length) return res.status(404).json({ message: 'Your account could not be found.' })
    return res.json({ ...rows[0], role: req.user.role, assignedRoles: req.user.assignedRoles })
  } catch (error) {
    return next(error)
  }
}

export async function updateStaffProfile(req, res, next) {
  const body = req.body ?? {}
  const photoFile = req.files?.profilePhoto?.[0]
  const signatureFile = req.files?.profileSignature?.[0]
  const photoFormat = photoFile ? getProfilePhotoFormat(photoFile) : null
  const allowedFields = ['name', 'email', 'phone', 'department', 'currentPassword', 'newPassword']
  if (Object.keys(body).some((field) => !allowedFields.includes(field))) {
    return res.status(400).json({ message: 'The profile contains an unsupported field.' })
  }

  const assignments = []
  const values = []
  if (Object.hasOwn(body, 'name')) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 100) {
      return res.status(400).json({ message: 'Name is required and must be at most 100 characters.' })
    }
    assignments.push('full_name = ?')
    values.push(body.name.trim())
  }
  if (Object.hasOwn(body, 'email')) {
    if (typeof body.email !== 'string'
      || body.email.trim().length > 100
      || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) {
      return res.status(400).json({ message: 'Provide a valid email address of at most 100 characters.' })
    }
    assignments.push('email = ?')
    values.push(body.email.trim().toLowerCase())
  }
  if (Object.hasOwn(body, 'phone')) {
    const phone = typeof body.phone === 'string' ? body.phone.trim() : null
    if (phone === null || phone.length > 40 || (phone && (!/^\+?[\d\s().-]+$/.test(phone) || phone.replace(/\D/g, '').length < 7))) {
      return res.status(400).json({ message: 'Provide a valid phone number with at least 7 digits.' })
    }
    assignments.push('phone = ?')
    values.push(phone || null)
  }
  if (Object.hasOwn(body, 'department')) {
    if (typeof body.department !== 'string' || body.department.trim().length > 100) {
      return res.status(400).json({ message: 'Department must be at most 100 characters.' })
    }
    assignments.push('department = ?')
    values.push(body.department.trim() || null)
  }
  if (photoFile && !photoFormat) {
    return res.status(400).json({ message: 'Upload a valid JPEG, PNG, or WebP image.' })
  }
  if (signatureFile && !getStaffSignatureImageExtension(signatureFile)) {
    return res.status(400).json({ message: 'Upload a valid JPEG, PNG, or WebP signature image.' })
  }

  const passwordFields = ['currentPassword', 'newPassword']
  if (passwordFields.some((field) => Object.hasOwn(body, field) && typeof body[field] !== 'string')) {
    return res.status(400).json({ message: 'Password fields must be text.' })
  }
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : ''
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : ''
  const changingPassword = currentPassword.trim() !== '' || newPassword.trim() !== ''
  if (changingPassword && (!currentPassword.trim() || !newPassword.trim())) {
    return res.status(400).json({ message: 'Enter your current password and a new password to change credentials.' })
  }
  if (changingPassword) {
    try {
      const [[account]] = await pool.execute(
        'SELECT password FROM users WHERE id = ? LIMIT 1',
        [req.user.id]
      )
      if (!account || !(await bcrypt.compare(currentPassword, account.password))) {
        return res.status(401).json({ message: 'Your current password is incorrect.' })
      }

      const [[policy]] = await pool.execute(
        `SELECT min_password_length AS minPasswordLength,
                require_password_mixed_case AS requireMixedCase,
                require_password_number AS requireNumber
         FROM system_security_policy WHERE id = 1`
      )
      if (!policy) throw new Error('The system security policy is missing.')
      const meetsPolicy = newPassword.length >= Number(policy.minPasswordLength)
        && newPassword.length <= 72
        && (!policy.requireMixedCase || (/[a-z]/.test(newPassword) && /[A-Z]/.test(newPassword)))
        && (!policy.requireNumber || /\d/.test(newPassword))
      if (!meetsPolicy) {
        return res.status(400).json({ message: 'The new password does not meet the configured password policy.' })
      }
      assignments.push('password = ?', 'password_changed_at = NOW()', 'failed_login_attempts = 0', 'locked_until = NULL', 'token_version = token_version + 1')
      values.push(await bcrypt.hash(newPassword, 10))
    } catch (error) {
      if (error.code === 'ER_NO_SUCH_TABLE' || error.code === 'ER_BAD_FIELD_ERROR') return next(error)
      return next(error)
    }
  }

  if (!assignments.length && !photoFile && !signatureFile) {
    return res.status(400).json({ message: 'Update at least one profile field.' })
  }

  const newImageKeys = []
  let profileUpdated = false
  try {
    let oldAvatarPath = null
    let oldSignaturePath = null
    if (photoFile || signatureFile) {
      const [[currentProfile]] = await pool.execute(
        `SELECT avatar_path AS avatarPath, signature_url AS signatureUrl
         FROM users WHERE id = ? LIMIT 1`,
        [req.user.id]
      )
      if (!currentProfile) return res.status(404).json({ message: 'Your account could not be found.' })
      oldAvatarPath = currentProfile.avatarPath
      oldSignaturePath = currentProfile.signatureUrl
      if (photoFile) {
        const filename = `${req.user.id}-${crypto.randomUUID()}${photoFormat.extension}`
        const storageKey = `uploads/staff-avatars/${filename}`
        await saveUploadedFile(storageKey, { ...photoFile, mimetype: photoFormat.mimeType })
        const avatarPath = `/uploads/staff-avatars/${filename}`
        newImageKeys.push(storageKey)
        assignments.push('avatar_path = ?')
        values.push(avatarPath)
      }
      if (signatureFile) {
        const extension = getStaffSignatureImageExtension(signatureFile)
        const filename = `${req.user.id}-${crypto.randomUUID()}${extension}`
        const storageKey = `uploads/staff-signatures/${filename}`
        await saveUploadedFile(storageKey, signatureFile)
        const signaturePath = `/uploads/staff-signatures/${filename}`
        newImageKeys.push(storageKey)
        assignments.push('signature_url = ?')
        values.push(signaturePath)
      }
    }
    values.push(req.user.id)
    await pool.execute(`UPDATE users SET ${assignments.join(', ')} WHERE id = ?`, values)
    profileUpdated = true
    const [rows] = await pool.execute(
      `SELECT id, full_name AS name, email, phone, department, role,
              ${existingPublicUploadPathSql('users.avatar_path', 'uploads/staff-avatars')} AS avatarPath,
              ${existingPublicUploadPathSql('users.signature_url', 'uploads/staff-signatures')} AS signatureUrl,
              token_version AS tokenVersion
       FROM users WHERE id = ? LIMIT 1`,
      [req.user.id]
    )
    if (!rows.length) return res.status(404).json({ message: 'Your account could not be found.' })
    const profile = rows[0]
    profile.role = req.user.role
    profile.assignedRoles = req.user.assignedRoles
    let token
    if (changingPassword) {
      const [[policy]] = await pool.execute(
        'SELECT session_timeout_minutes AS sessionTimeoutMinutes FROM system_security_policy WHERE id = 1'
      )
      const sessionTimeoutMinutes = Number(policy?.sessionTimeoutMinutes) || 480
      token = jwt.sign(
        { sub: String(profile.id), role: req.user.role, name: profile.name, ver: profile.tokenVersion },
        process.env.JWT_SECRET,
        { expiresIn: `${sessionTimeoutMinutes}m` }
      )
    }
    delete profile.tokenVersion
    if (oldAvatarPath && oldAvatarPath !== profile.avatarPath) {
      await removeManagedImage('uploads/staff-avatars', oldAvatarPath, /^\d+-[a-f0-9-]+\.(?:jpe?g|png|webp)$/i, 'profile image')
    }
    if (oldSignaturePath && oldSignaturePath !== profile.signatureUrl) {
      await removeManagedImage('uploads/staff-signatures', oldSignaturePath, /^\d+-[a-f0-9-]+\.(?:jpg|png|webp)$/, 'signature image')
    }
    return res.json({ profile, ...(token ? { token } : {}) })
  } catch (error) {
    if (!profileUpdated) {
      for (const storageKey of newImageKeys) {
        await deleteUploadedFile(storageKey).catch((cleanupError) => {
          console.error('Unable to remove an unsaved staff profile image:', cleanupError.message)
        })
      }
    }
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'A user with this email address already exists.' })
    }
    return next(error)
  }
}
