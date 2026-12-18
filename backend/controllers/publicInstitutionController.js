import { pool } from '../config/db.js'
import { getPublicSchoolData } from '../utils/publicSchoolData.js'
import passwordResetMailer from '../utils/passwordResetMailer.js'

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const staffRoles = [
  'Teacher',
  'Unit Leader',
  'Supervisor',
  'Registrar',
  'Principal',
  'Vice Principal',
  'School Admin',
  'Admin',
  'Headmaster',
]
const publicContactSettingKeys = [
  'regional_office_name',
  'regional_office_address',
  'regional_office_phone_numbers',
  'regional_office_email_addresses',
  'regional_office_operating_hours',
  'support_phone',
  'support_email',
  'support_response_time',
  'collaboration_name',
  'collaboration_subtitle',
  'collaboration_address',
  'collaboration_location',
]
const publicContactRoles = new Set([
  'Student',
  'Teacher',
  'Home Teacher',
  'Registrar',
  'Principal',
  'Vice Principal',
  'Supervisor',
  'School Admin',
  'System Admin',
  'Parent',
])

function splitContactValues(value) {
  if (typeof value !== 'string' || !value.trim()) return []
  return value.split(/[;,/\n]+/).map((part) => part.trim()).filter(Boolean)
}

function uniqueContactValues(values, normalize) {
  const seen = new Set()
  return values.filter((value) => {
    const key = normalize(value)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function readText(value, field, minLength, maxLength, errors, message) {
  if (typeof value !== 'string') {
    errors[field] = 'This field is required.'
    return ''
  }
  const text = value.trim()
  if (text.length < minLength || text.length > maxLength) errors[field] = message
  return text
}

export async function getPublicAbout(_req, res, next) {
  try {
    const school = await getPublicSchoolData()
    const staffRolePlaceholders = staffRoles.map(() => '?').join(', ')
    const [countsResult] = await pool.execute(
      `SELECT
           (SELECT COUNT(*) FROM students student
            JOIN users account ON account.id = student.user_id
            WHERE student.status = 'Active' AND account.role = 'Student'
              AND account.is_active = TRUE) AS registeredStudents,
           (SELECT COUNT(*) FROM schools
            WHERE status = 'active' AND is_active = TRUE) AS activeSchools,
           (SELECT COUNT(DISTINCT staff.id) FROM users staff
            WHERE staff.is_active = TRUE
              AND (staff.role IN (${staffRolePlaceholders})
                OR EXISTS (
                  SELECT 1 FROM user_roles assigned
                  WHERE assigned.user_id = staff.id AND assigned.is_active = TRUE
                    AND assigned.role IN (${staffRolePlaceholders})
                ))) AS activeStaff,
           (SELECT COUNT(*) FROM roles WHERE is_active = TRUE) AS systemRoles`,
      [...staffRoles, ...staffRoles]
    )
    const counts = countsResult[0]
    return res.json({
      school: Object.fromEntries([
        'overview',
        'overview_am',
        'history',
        'history_am',
        'mission',
        'mission_am',
        'vision',
        'vision_am',
        'core_values',
        'core_values_am',
      ].map((key) => [key, school[key] || ''])),
      regionalMetadata: {
        organizationName: 'Amhara Region Secondary Schools',
        organizationNameAm: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤቶች',
        systemName: 'Amhara Region SIMS',
        systemNameAm: 'የአማራ ክልል የተማሪ መረጃ ስርዓት',
        region: 'Amhara Region',
        regionAm: 'አማራ ክልል',
        scope: 'All Participating Secondary Schools',
        scopeAm: 'በአማራ ክልል የሚገኙ ሁሉም የሁለተኛ ደረጃ ትምህርት ቤቶች',
        academicContext: '2019 E.C.',
        academicContextAm: '2019 ዓ.ም.',
      },
      statistics: {
        registeredStudents: Number(counts.registeredStudents),
        activeSchools: Number(counts.activeSchools),
        activeStaff: Number(counts.activeStaff),
        systemRoles: Number(counts.systemRoles),
      },
    })
  } catch (error) {
    return next(error)
  }
}

export async function getPublicContact(_req, res, next) {
  try {
    const [settingsResult] = await pool.execute(
      `SELECT setting_key AS settingKey, setting_value AS settingValue
       FROM school_settings
       WHERE setting_key IN (${publicContactSettingKeys.map(() => '?').join(', ')})`,
      publicContactSettingKeys
    )
    const settings = Object.fromEntries(
      settingsResult.map(({ settingKey, settingValue }) => [settingKey, settingValue])
    )
    const [schools] = await pool.execute(
      `SELECT id, name, code
       FROM schools
       WHERE status = 'active' AND is_active = TRUE
         AND name IS NOT NULL AND TRIM(name) <> ''
       ORDER BY name, id`
    )
    const officePhoneNumbers = uniqueContactValues(
      splitContactValues(settings.regional_office_phone_numbers),
      (value) => value.replace(/\D/g, '')
    )
    const officeEmailAddresses = uniqueContactValues(
      splitContactValues(settings.regional_office_email_addresses),
      (value) => value.toLowerCase()
    )
    const regionalOffice = {
      name: settings.regional_office_name || 'Amhara Region Education Bureau',
      address: settings.regional_office_address || null,
      phoneNumbers: officePhoneNumbers,
      emailAddresses: officeEmailAddresses,
      operatingHours: settings.regional_office_operating_hours || null,
    }
    return res.json({
      schoolName: 'Amhara Region Secondary School',
      schoolNameAm: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት',
      regionalOffice,
      technicalSupport: {
        phone: settings.support_phone || null,
        email: settings.support_email || null,
        responseTime: settings.support_response_time || null,
      },
      collaboration: {
        name: settings.collaboration_name || null,
        subtitle: settings.collaboration_subtitle || null,
        address: settings.collaboration_address || null,
        location: settings.collaboration_location || null,
      },
      schools: schools.map((school) => ({
        id: Number(school.id),
        name: school.name,
        code: school.code || '',
      })),
      address: regionalOffice.address,
      location: null,
      phoneNumbers: officePhoneNumbers,
      emailAddresses: officeEmailAddresses,
      contactDetails: null,
      operatingHours: regionalOffice.operatingHours,
    })
  } catch (error) {
    return next(error)
  }
}

export async function createPublicContactMessage(req, res, next) {
  const errors = {}
  const fullName = readText(
    req.body?.fullName,
    'fullName',
    2,
    120,
    errors,
    'Enter your full name (2–120 characters).'
  )
  const email = readText(req.body?.email, 'email', 1, 254, errors, 'Enter a valid email address.')
  if (email && !emailPattern.test(email)) errors.email = 'Enter a valid email address.'
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : ''
  if ((req.body?.phone !== undefined && typeof req.body.phone !== 'string')
    || (phone && (!/^\+?[0-9\s().-]+$/.test(phone)
      || phone.replace(/\D/g, '').length < 7
      || phone.replace(/\D/g, '').length > 15
      || phone.length > 40))) {
    errors.phone = 'Enter a valid phone number.'
  }
  const role = typeof req.body?.role === 'string' ? req.body.role.trim() : ''
  if (!publicContactRoles.has(role)) errors.role = 'Select a valid role.'
  const schoolNameOrId = typeof req.body?.schoolNameOrId === 'string'
    ? req.body.schoolNameOrId.trim()
    : ''
  if (!schoolNameOrId || schoolNameOrId.length > 255) {
    errors.schoolNameOrId = 'Select a school or regional bureau.'
  } else if (schoolNameOrId !== 'other'
    && (!/^[1-9]\d*$/.test(schoolNameOrId)
      || !Number.isSafeInteger(Number(schoolNameOrId)))) {
    errors.schoolNameOrId = 'Select a valid school.'
  }
  const sendCopy = req.body?.sendCopy ?? false
  if (typeof sendCopy !== 'boolean') errors.sendCopy = 'Choose whether to send a copy.'
  const subject = readText(
    req.body?.subject,
    'subject',
    3,
    150,
    errors,
    'Enter a subject (3–150 characters).'
  )
  const message = readText(
    req.body?.message,
    'message',
    10,
    5000,
    errors,
    'Enter a message (10–5000 characters).'
  )

  if (Object.keys(errors).length) {
    return res.status(400).json({ message: 'Please correct the highlighted fields.', errors })
  }

  try {
    let submittedSchool = 'Other / Regional Bureau'
    if (schoolNameOrId !== 'other') {
      const [schools] = await pool.execute(
        `SELECT name FROM schools
         WHERE id = ? AND status = 'active' AND is_active = TRUE
           AND name IS NOT NULL AND TRIM(name) <> ''
         LIMIT 1`,
        [Number(schoolNameOrId)]
      )
      if (!schools.length) {
        return res.status(400).json({
          message: 'Please correct the highlighted fields.',
          errors: { schoolNameOrId: 'Select a valid school.' },
        })
      }
      submittedSchool = schools[0].name
    }
    const [result] = await pool.execute(
      `INSERT INTO contact_messages
        (full_name, email, phone, \`role\`, school_name_or_id, subject, message, send_copy)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [fullName, email, phone || null, role, submittedSchool, subject, message, sendCopy]
    )
    const messageId = Number(result.insertId)
    const ticketNumber = `SIMS-${String(messageId).padStart(6, '0')}`
    let copySent
    if (sendCopy) {
      try {
        await passwordResetMailer.sendContactCopy({
          to: email,
          fullName,
          ticketNumber,
          subject,
          message,
        })
        copySent = true
      } catch (error) {
        copySent = false
        console.error('Unable to send the requested contact-message copy:', error.message)
      }
    }
    return res.status(201).json({
      message: 'Your message was sent successfully.',
      messageId,
      ticketNumber,
      ...(sendCopy ? { copySent } : {}),
    })
  } catch (error) {
    return next(error)
  }
}
