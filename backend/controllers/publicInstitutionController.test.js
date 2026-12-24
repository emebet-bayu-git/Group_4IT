import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import {
  createPublicContactMessage,
  getPublicAbout,
  getPublicContact,
} from './publicInstitutionController.js'
import { getPublicSchoolData } from '../utils/publicSchoolData.js'
import passwordResetMailer from '../utils/passwordResetMailer.js'

function createResponse() {
  return {
    body: null,
    statusCode: 200,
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

function mockSchoolData(t, { schoolId = '2', settings = {}, school = {} } = {}) {
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('FROM school_settings')) {
      return [[
        { settingKey: 'school_id', settingValue: schoolId },
        ...Object.entries(settings).map(([settingKey, settingValue]) => ({ settingKey, settingValue })),
      ]]
    }
    if (query.includes('FROM schools WHERE id = ?')) return [[{ school_id: Number(schoolId), ...school }]]
    if (query.includes('FROM schools')) return [[{ id: Number(schoolId), name: school.school_name || 'Bahir Dar Secondary School', code: 'BD-02' }]]
    assert.fail(`Unexpected public school data query: ${query}`)
  })
}

test('public contact returns configured regional details and active schools without duplicates', async (t) => {
  mockSchoolData(t, {
    settings: {
      regional_office_name: 'Amhara Region Education Bureau',
      regional_office_address: 'Bahir Dar, Amhara Region, Ethiopia',
      regional_office_phone_numbers: '+251 58 220 1234; +251 58 220 5678;  +251 58 220 1234 ',
      regional_office_email_addresses: 'info@example.edu.et; INFO@example.edu.et',
      regional_office_operating_hours: 'Monday-Friday, 8:30 AM-5:00 PM',
      support_phone: '+251 911 456 789',
      support_email: 'sims.helpdesk@example.gov.et',
      support_response_time: 'Response within 24 hours',
      collaboration_name: 'Mekdela Amba University',
      collaboration_subtitle: 'Collaboration & Bureau Office',
      collaboration_address: 'Amhara Region Education Bureau',
      collaboration_location: 'Bahir Dar, Ethiopia',
    },
    school: {
      school_name: 'ENESSE',
    },
  })
  const response = createResponse()

  await getPublicContact({}, response, (error) => { throw error })

  assert.equal(response.body.schoolName, 'Amhara Region Secondary School')
  assert.equal(response.body.schoolNameAm, 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት')
  assert.deepEqual(response.body.regionalOffice, {
    name: 'Amhara Region Education Bureau',
    address: 'Bahir Dar, Amhara Region, Ethiopia',
    phoneNumbers: ['+251 58 220 1234', '+251 58 220 5678'],
    emailAddresses: ['info@example.edu.et'],
    operatingHours: 'Monday-Friday, 8:30 AM-5:00 PM',
  })
  assert.deepEqual(response.body.technicalSupport, {
    phone: '+251 911 456 789',
    email: 'sims.helpdesk@example.gov.et',
    responseTime: 'Response within 24 hours',
  })
  assert.deepEqual(response.body.collaboration, {
    name: 'Mekdela Amba University',
    subtitle: 'Collaboration & Bureau Office',
    address: 'Amhara Region Education Bureau',
    location: 'Bahir Dar, Ethiopia',
  })
  assert.deepEqual(response.body.schools, [{ id: 2, name: 'ENESSE', code: 'BD-02' }])
  assert.doesNotMatch(JSON.stringify(response.body), /AMHARA, EAST GOJJAM|Main office/)
  assert.equal(Object.hasOwn(response.body, 'images'), false)
  assert.equal(Object.hasOwn(response.body, 'bannerImageUrl'), false)
})

test('public contact safely returns empty configured contact lists', async (t) => {
  mockSchoolData(t, {
    settings: { regional_office_phone_numbers: '', regional_office_email_addresses: '' },
  })
  const response = createResponse()

  await getPublicContact({}, response, (error) => { throw error })

  assert.deepEqual(response.body.regionalOffice.phoneNumbers, [])
  assert.deepEqual(response.body.regionalOffice.emailAddresses, [])
})

test('public school settings replace generated migration names and include the Amharic name', async (t) => {
  mockSchoolData(t, {
    settings: {
      school_name: 'Amhara Region Secondary School',
      school_name_am: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት',
      overview_am: 'በአማራ ክልል የሚገኝ ትምህርት ቤት።',
      mission_am: 'ጥራት ያለው ትምህርት መስጠት።',
    },
    school: {
      school_name: 'School 2',
      address: '',
    },
  })

  const school = await getPublicSchoolData()

  assert.equal(school.school_name, 'Amhara Region Secondary School')
  assert.equal(school.school_name_am, 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት')
  assert.equal(school.overview_am, 'በአማራ ክልል የሚገኝ ትምህርት ቤት።')
  assert.equal(school.mission_am, 'ጥራት ያለው ትምህርት መስጠት።')
})

test('public school profile omits logo paths missing from uploaded-file storage', async (t) => {
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('FROM school_settings')) {
      assert.match(query, /FROM uploaded_files storedImage/)
      return [[
        { settingKey: 'school_id', settingValue: '4' },
        { settingKey: 'logo_path', settingValue: null },
      ]]
    }
    if (query.includes('FROM schools WHERE id = ?')) {
      assert.match(query, /FROM uploaded_files storedImage/)
      assert.deepEqual(parameters, [4])
      return [[{
        school_id: 4,
        school_name: 'ENESSE',
        logo_path: null,
      }]]
    }
    assert.fail(`Unexpected public school profile query: ${query}`)
  })

  const school = await getPublicSchoolData()

  assert.equal(school.school_name, 'ENESSE')
  assert.equal(school.logo_path, null)
})

test('public about returns regional metadata and aggregate live counts without leadership or photos', async (t) => {
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('FROM school_settings')) return [[
      { settingKey: 'school_id', settingValue: '2' },
      { settingKey: 'school_name_am', settingValue: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት' },
      { settingKey: 'overview_am', settingValue: 'ትምህርት ቤት' },
    ]]
    if (query.includes('FROM schools WHERE id = ?')) {
      return [[{ school_id: 2, school_name: 'ENESSE', region: 'Amhara', logo_path: '/private/school-logo.jpg' }]]
    }
    if (query.includes('AS registeredStudents')) {
      assert.match(query, /assigned\.role IN \(\?/)
      assert.doesNotMatch(query, /assigned\.role <> 'Student'/)
      assert.doesNotMatch(query, /account\.school_id = \?/)
      assert.doesNotMatch(query, /staff\.school_id = \?/)
      assert.equal(parameters.length, 18)
      assert.equal(parameters[0], 'Teacher')
      assert.equal(parameters[parameters.length - 1], 'Headmaster')
      return [[{ registeredStudents: 27, activeSchools: 3, activeStaff: 12, systemRoles: 9 }]]
    }
    assert.fail(`Unexpected public about query: ${query}`)
  })
  const response = createResponse()

  await getPublicAbout({}, response, (error) => { throw error })

  assert.equal(response.body.school.overview_am, 'ትምህርት ቤት')
  assert.deepEqual(response.body.regionalMetadata, {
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
  })
  assert.doesNotMatch(JSON.stringify(response.body), /ENESSE/)
  assert.equal(Object.hasOwn(response.body.school, 'school_id'), false)
  assert.equal(Object.hasOwn(response.body.school, 'logo_path'), false)
  assert.equal(Object.hasOwn(response.body, 'images'), false)
  assert.equal(Object.hasOwn(response.body, 'bannerImageUrl'), false)
  assert.equal(Object.hasOwn(response.body, 'leadership'), false)
  assert.deepEqual(response.body.statistics, {
    registeredStudents: 27,
    activeSchools: 3,
    activeStaff: 12,
    systemRoles: 9,
  })
})

test('contact message validation rejects invalid fields before database writes', async (t) => {
  t.mock.method(pool, 'execute', async () => assert.fail('Invalid contact messages must not be stored.'))
  const response = createResponse()

  await createPublicContactMessage({
    body: {
      fullName: 'A',
      email: 'not-an-email',
      phone: 'not-a-phone',
      role: 'Unknown',
      schoolNameOrId: 'invalid',
      subject: '',
      message: 'short',
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.equal(response.body.errors.fullName, 'Enter your full name (2–120 characters).')
  assert.equal(response.body.errors.email, 'Enter a valid email address.')
  assert.equal(response.body.errors.subject, 'Enter a subject (3–150 characters).')
  assert.equal(response.body.errors.message, 'Enter a message (10–5000 characters).')
  assert.equal(response.body.errors.phone, 'Enter a valid phone number.')
  assert.equal(response.body.errors.role, 'Select a valid role.')
  assert.equal(response.body.errors.schoolNameOrId, 'Select a valid school.')
})

test('contact messages validate school selection and store all fields with a ticket reference', async (t) => {
  const request = {
    fullName: '  Alemu Kebede  ',
    email: '  aleme@example.edu.et ',
    phone: '+251 911 000000',
    role: 'Teacher',
    schoolNameOrId: '2',
    subject: '  School information  ',
    message: '  Please send me the school contact details.  ',
    sendCopy: true,
  }
  t.mock.method(pool, 'execute', async (query, parameters) => {
    if (query.includes('FROM schools')) {
      assert.deepEqual(parameters, [2])
      return [[{ name: 'Bahir Dar Secondary School' }]]
    }
    assert.match(query, /INSERT INTO contact_messages/)
    assert.deepEqual(parameters, [
      'Alemu Kebede',
      'aleme@example.edu.et',
      '+251 911 000000',
      'Teacher',
      'Bahir Dar Secondary School',
      'School information',
      'Please send me the school contact details.',
      true,
    ])
    return [{ insertId: 42 }]
  })
  t.mock.method(passwordResetMailer, 'sendContactCopy', async (copy) => {
    assert.deepEqual(copy, {
      to: 'aleme@example.edu.et',
      fullName: 'Alemu Kebede',
      ticketNumber: 'SIMS-000042',
      subject: 'School information',
      message: 'Please send me the school contact details.',
    })
  })
  const response = createResponse()

  await createPublicContactMessage({ body: request }, response, (error) => { throw error })

  assert.equal(response.statusCode, 201)
  assert.deepEqual(response.body, {
    message: 'Your message was sent successfully.',
    messageId: 42,
    ticketNumber: 'SIMS-000042',
    copySent: true,
  })
})

test('contact inquiry remains saved and reports an unsent email copy', async (t) => {
  t.mock.method(pool, 'execute', async (query) => {
    assert.match(query, /INSERT INTO contact_messages/)
    return [{ insertId: 43 }]
  })
  t.mock.method(passwordResetMailer, 'sendContactCopy', async () => {
    throw new Error('SMTP is not configured.')
  })
  t.mock.method(console, 'error', () => {})
  const response = createResponse()

  await createPublicContactMessage({
    body: {
      fullName: 'Alemu Kebede',
      email: 'aleme@example.edu.et',
      role: 'Parent',
      schoolNameOrId: 'other',
      subject: 'School information',
      message: 'Please send me the school contact details.',
      sendCopy: true,
    },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 201)
  assert.equal(response.body.ticketNumber, 'SIMS-000043')
  assert.equal(response.body.copySent, false)
})
