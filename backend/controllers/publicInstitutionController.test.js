import assert from 'node:assert/strict'
import test from 'node:test'
import { pool } from '../config/db.js'
import {
  createPublicContactMessage,
  getPublicAbout,
  getPublicContact,
} from './publicInstitutionController.js'
import { getPublicSchoolData } from '../utils/publicSchoolData.js'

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
      assert.ok(parameters.includes('school_id'))
      return [[
        { settingKey: 'school_id', settingValue: schoolId },
        ...Object.entries(settings).map(([settingKey, settingValue]) => ({ settingKey, settingValue })),
      ]]
    }
    if (query.includes('FROM schools WHERE id = ?')) return [[{ school_id: Number(schoolId), ...school }]]
    if (query.includes('FROM gallery_images')) {
      return [[{
        id: 3,
        title: 'School assembly',
        imageUrl: '/uploads/gallery/assembly.jpg',
      }]]
    }
    assert.fail(`Unexpected public school data query: ${query}`)
  })
}

test('public contact details use configured school metadata and database gallery images', async (t) => {
  mockSchoolData(t, {
    settings: {
      phone_numbers: '+251 58 220 1234; +251 58 220 5678',
      email_addresses: 'info@example.edu.et',
      operating_hours: 'Monday–Friday, 8:30 AM–5:00 PM',
      school_name_am: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት',
    },
    school: {
      school_name: 'Bahir Dar Secondary School',
      address: 'Main Road',
      region: 'Amhara',
      zone: 'West Gojjam',
      contact: '+251 58 220 1234',
      contact_details: 'Main office',
    },
  })
  const response = createResponse()

  await getPublicContact({}, response, (error) => { throw error })

  assert.equal(response.body.schoolName, 'Bahir Dar Secondary School')
  assert.equal(response.body.schoolNameAm, 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት')
  assert.equal(response.body.address, 'Main Road')
  assert.equal(response.body.location, 'Amhara, West Gojjam')
  assert.deepEqual(response.body.phoneNumbers, ['+251 58 220 1234', '+251 58 220 5678'])
  assert.deepEqual(response.body.emailAddresses, ['info@example.edu.et'])
  assert.equal(response.body.operatingHours, 'Monday–Friday, 8:30 AM–5:00 PM')
  assert.equal(response.body.images[0].imageUrl, '/uploads/gallery/assembly.jpg')
  assert.equal(response.body.bannerImageUrl, '/uploads/gallery/assembly.jpg')
})

test('public contact metadata classifies legacy phone and email values correctly', async (t) => {
  mockSchoolData(t, {
    school: {
      school_name: 'Bahir Dar Secondary School',
      contact: 'office@example.edu.et; +251 58 220 1234',
    },
  })
  const response = createResponse()

  await getPublicContact({}, response, (error) => { throw error })

  assert.deepEqual(response.body.phoneNumbers, ['+251 58 220 1234'])
  assert.deepEqual(response.body.emailAddresses, ['office@example.edu.et'])
})

test('public school settings replace generated migration names and include the Amharic name', async (t) => {
  mockSchoolData(t, {
    settings: {
      school_name: 'Amhara Region Secondary School',
      school_name_am: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት',
    },
    school: {
      school_name: 'School 2',
      address: '',
    },
  })

  const school = await getPublicSchoolData()

  assert.equal(school.school_name, 'Amhara Region Secondary School')
  assert.equal(school.school_name_am, 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት')
})

test('public about details include live leadership and institution counts', async (t) => {
  t.mock.method(pool, 'execute', async (query, parameters = []) => {
    if (query.includes('FROM school_settings')) return [[
      { settingKey: 'school_id', settingValue: '2' },
      { settingKey: 'school_name_am', settingValue: 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት' },
    ]]
    if (query.includes('FROM schools WHERE id = ?')) return [[{ school_id: 2, school_name: 'Bahir Dar Secondary School' }]]
    if (query.includes('FROM gallery_images')) return [[]]
    if (query.includes('FROM users person')) {
      assert.match(query, /JOIN roles catalog/)
      assert.equal(parameters[parameters.length - 1], 2)
      return [[{ id: 14, name: 'Abebe Kebede', avatarPath: null, title: 'Principal' }]]
    }
    if (query.includes('AS registeredStudents')) {
      assert.match(query, /assigned\.role IN \(\?/)
      assert.doesNotMatch(query, /assigned\.role <> 'Student'/)
      assert.equal(parameters[0], 2)
      assert.equal(parameters[1], 2)
      assert.equal(parameters[2], 'Teacher')
      assert.equal(parameters[parameters.length - 1], 'Headmaster')
      return [[{ registeredStudents: 27, activeSchools: 3, activeStaff: 12, systemRoles: 9 }]]
    }
    assert.fail(`Unexpected public about query: ${query}`)
  })
  const response = createResponse()

  await getPublicAbout({}, response, (error) => { throw error })

  assert.equal(response.body.school.school_name, 'Bahir Dar Secondary School')
  assert.equal(response.body.school.school_name_am, 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት')
  assert.equal(response.body.bannerImageUrl, null)
  assert.deepEqual(response.body.leadership, [
    { id: 14, name: 'Abebe Kebede', avatarPath: null, title: 'Principal' },
  ])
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
    body: { fullName: 'A', email: 'not-an-email', subject: '', message: 'short' },
  }, response, (error) => { throw error })

  assert.equal(response.statusCode, 400)
  assert.equal(response.body.errors.fullName, 'Enter your full name (2–120 characters).')
  assert.equal(response.body.errors.email, 'Enter a valid email address.')
  assert.equal(response.body.errors.subject, 'Enter a subject (3–150 characters).')
  assert.equal(response.body.errors.message, 'Enter a message (10–5000 characters).')
})

test('contact messages are stored with parameterized values and return a reference', async (t) => {
  const request = {
    fullName: '  Alemu Kebede  ',
    email: '  aleme@example.edu.et ',
    subject: '  School information  ',
    message: '  Please send me the school contact details.  ',
  }
  t.mock.method(pool, 'execute', async (query, parameters) => {
    assert.match(query, /INSERT INTO contact_messages/)
    assert.deepEqual(parameters, [
      'Alemu Kebede',
      'aleme@example.edu.et',
      'School information',
      'Please send me the school contact details.',
    ])
    return [{ insertId: 42 }]
  })
  const response = createResponse()

  await createPublicContactMessage({ body: request }, response, (error) => { throw error })

  assert.equal(response.statusCode, 201)
  assert.deepEqual(response.body, {
    message: 'Your message was sent successfully.',
    messageId: 42,
  })
})
