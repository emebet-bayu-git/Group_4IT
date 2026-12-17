import { pool } from '../config/db.js'
import { getFeaturedHomeImages, getPublicSchoolData } from '../utils/publicSchoolData.js'

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const leadershipRoles = ['Principal', 'Headmaster', 'Vice Principal', 'IT Registrar', 'Registrar']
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

function splitContactValues(value) {
  if (typeof value !== 'string' || !value.trim()) return []
  return value.split(/[;,/\n]+/).map((part) => part.trim()).filter(Boolean)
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
    const schoolId = Number.isSafeInteger(Number(school.school_id)) && Number(school.school_id) > 0
      ? Number(school.school_id)
      : 1
    const rolePlaceholders = leadershipRoles.map(() => '?').join(', ')
    const staffRolePlaceholders = staffRoles.map(() => '?').join(', ')
    const [leadershipResult, countsResult, images] = await Promise.all([
      pool.execute(
        `SELECT person.id, person.full_name AS name, person.avatar_path AS avatarPath,
                CASE
                  WHEN MAX(candidate.role IN ('Principal', 'Headmaster')) THEN 'Principal'
                  WHEN MAX(candidate.role = 'Vice Principal') THEN 'Vice Principal'
                  WHEN MAX(candidate.role = 'IT Registrar') THEN 'IT Registrar'
                  ELSE 'Registrar'
                END AS title
         FROM users person
         JOIN (
           SELECT assigned.user_id, assigned.role
           FROM user_roles assigned
           JOIN roles catalog ON catalog.name = assigned.role AND catalog.is_active = TRUE
           WHERE assigned.is_active = TRUE AND assigned.role IN (${rolePlaceholders})
           UNION
           SELECT account.id AS user_id, account.role
           FROM users account
           WHERE account.role IN (${rolePlaceholders})
         ) candidate ON candidate.user_id = person.id
         WHERE person.school_id = ? AND person.is_active = TRUE
         GROUP BY person.id, person.full_name, person.avatar_path
         ORDER BY FIELD(title, 'Principal', 'Vice Principal', 'IT Registrar', 'Registrar'), person.full_name`,
        [...leadershipRoles, ...leadershipRoles, schoolId]
      ),
      pool.execute(
        `SELECT
           (SELECT COUNT(*) FROM students student
            JOIN users account ON account.id = student.user_id
            WHERE student.status = 'Active' AND account.role = 'Student'
              AND account.is_active = TRUE AND account.school_id = ?) AS registeredStudents,
           (SELECT COUNT(*) FROM schools
            WHERE status = 'active' AND is_active = TRUE) AS activeSchools,
           (SELECT COUNT(DISTINCT staff.id) FROM users staff
            WHERE staff.school_id = ? AND staff.is_active = TRUE
              AND (staff.role IN (${staffRolePlaceholders})
                OR EXISTS (
                  SELECT 1 FROM user_roles assigned
                  WHERE assigned.user_id = staff.id AND assigned.is_active = TRUE
                    AND assigned.role IN (${staffRolePlaceholders})
                ))) AS activeStaff,
           (SELECT COUNT(*) FROM roles WHERE is_active = TRUE) AS systemRoles`,
        [schoolId, schoolId, ...staffRoles, ...staffRoles]
      ),
      getFeaturedHomeImages(),
    ])
    const counts = countsResult[0][0]
    return res.json({
      school,
      images,
      bannerImageUrl: images[0]?.imageUrl || null,
      leadership: leadershipResult[0],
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
    const [school, images] = await Promise.all([
      getPublicSchoolData(),
      getFeaturedHomeImages(),
    ])
    const legacyContacts = splitContactValues(school.contact)
    const phoneSource = school.phone_numbers || school.phone_number || school.phone
    const emailSource = school.email_addresses || school.email || school.contact_email
    const phoneNumbers = splitContactValues(phoneSource)
    const emailAddresses = splitContactValues(emailSource)
    if (!phoneNumbers.length) phoneNumbers.push(...legacyContacts.filter((value) => !emailPattern.test(value)))
    if (!emailAddresses.length) emailAddresses.push(...legacyContacts.filter((value) => emailPattern.test(value)))
    return res.json({
      schoolName: school.school_name || null,
      schoolNameAm: school.school_name_am || null,
      address: school.address || null,
      location: [school.region, school.zone, school.wereda].filter(Boolean).join(', ') || null,
      phoneNumbers,
      emailAddresses,
      contactDetails: school.contact_details || null,
      operatingHours: school.operating_hours || null,
      images,
      bannerImageUrl: images[0]?.imageUrl || null,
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
    const [result] = await pool.execute(
      `INSERT INTO contact_messages (full_name, email, subject, message)
       VALUES (?, ?, ?, ?)`,
      [fullName, email, subject, message]
    )
    return res.status(201).json({
      message: 'Your message was sent successfully.',
      messageId: Number(result.insertId),
    })
  } catch (error) {
    return next(error)
  }
}
