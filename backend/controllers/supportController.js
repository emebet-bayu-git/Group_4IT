import { randomBytes } from 'node:crypto'
import { pool } from '../config/db.js'

const ticketCategories = new Set([
  'account_access',
  'role_permissions',
  'student_records',
  'attendance',
  'academic_results',
  'photo_upload',
  'academic_year',
  'other',
])

const textErrorMessages = {
  fullName: 'Enter your name (2–120 characters).',
  role: 'Choose a role from the available list.',
  school: 'Enter your school name (2–150 characters).',
  subject: 'Enter a subject (3–150 characters).',
  message: 'Enter a message (10–5000 characters).',
}

function readText(value, field, minLength, maxLength, errors) {
  if (typeof value !== 'string') {
    errors[field] = 'This field is required.'
    return ''
  }
  const text = value.trim()
  if (text.length < minLength || text.length > maxLength) {
    errors[field] = textErrorMessages[field]
  }
  return text
}

export async function listPublicRoles(_req, res, next) {
  try {
    const [roles] = await pool.execute(
      'SELECT name FROM `roles` WHERE is_active = TRUE ORDER BY name'
    )
    return res.json(roles.map((role) => role.name))
  } catch (error) {
    return next(error)
  }
}

export async function createSupportTicket(req, res, next) {
  const errors = {}
  const fullName = readText(req.body?.fullName, 'fullName', 2, 120, errors)
  const role = readText(req.body?.role, 'role', 2, 40, errors)
  const school = readText(req.body?.school, 'school', 2, 150, errors)
  const subject = readText(req.body?.subject, 'subject', 3, 150, errors)
  const message = readText(req.body?.message, 'message', 10, 5000, errors)
  const category = typeof req.body?.category === 'string' ? req.body.category : ''

  if (!ticketCategories.has(category)) {
    errors.category = 'Choose a valid support category.'
  }

  if (Object.keys(errors).length) {
    return res.status(400).json({ message: 'Please correct the highlighted fields.', errors })
  }

  try {
    const [roles] = await pool.execute(
      'SELECT name FROM `roles` WHERE name = ? AND is_active = TRUE LIMIT 1',
      [role]
    )
    if (!roles.length) {
      return res.status(400).json({
        message: 'Please choose an active system role.',
        errors: { role: 'Choose a role listed by the system.' },
      })
    }

    const ticketId = randomBytes(8).toString('hex').toUpperCase()
    await pool.execute(
      `INSERT INTO support_tickets
        (ticket_code, full_name, role_name, school_name, category, subject, message)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [ticketId, fullName, role, school, category, subject, message]
    )

    return res.status(201).json({
      ticketId,
      message: 'Your help request has been submitted.',
    })
  } catch (error) {
    return next(error)
  }
}
