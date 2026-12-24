import { pool } from '../config/db.js'
import { existingPublicUploadPathSql } from './uploadedFileStorage.js'

const publicSettingKeys = [
  'school_id',
  'school_name',
  'school_name_am',
  'address',
  'region',
  'zone',
  'wereda',
  'campus_city',
  'campus_latitude',
  'campus_longitude',
  'contact',
  'contact_details',
  'phone',
  'phone_number',
  'phone_numbers',
  'contact_email',
  'email',
  'email_addresses',
  'operating_hours',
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
  'logo_path',
  'stamp_path',
]

export async function getPublicSchoolData(executor = pool) {
  const [settings] = await executor.execute(
    `SELECT setting_key AS settingKey,
            CASE WHEN setting_key IN ('logo_path', 'stamp_path')
              THEN ${existingPublicUploadPathSql('setting_value', 'uploads/school-assets')}
              ELSE setting_value
            END AS settingValue
     FROM school_settings
     WHERE setting_key IN (${publicSettingKeys.map(() => '?').join(', ')})`,
    publicSettingKeys
  )
  const profile = Object.fromEntries(settings.map(({ settingKey, settingValue }) => [settingKey, settingValue]))
  const configuredSchoolId = Number(profile.school_id)
  const schoolId = Number.isSafeInteger(configuredSchoolId) && configuredSchoolId > 0
    ? configuredSchoolId
    : 1
  const [schools] = await executor.execute(
    `SELECT id AS school_id, name AS school_name, address, region, zone, wereda,
            contact, contact_details,
            ${existingPublicUploadPathSql('schools.logo_path', 'uploads/school-assets')} AS logo_path
     FROM schools WHERE id = ? AND is_active = TRUE LIMIT 1`,
    [schoolId]
  )
  const school = schools[0]
  if (!school) return profile

  const schoolName = school.school_name
  const hasGeneratedSchoolName = !schoolName
    || /^school \d+$/i.test(schoolName.trim())
    || schoolName.trim().toLowerCase() === 'default school'
  return {
    ...profile,
    ...school,
    school_name: hasGeneratedSchoolName ? profile.school_name || schoolName || '' : schoolName,
    address: school.address || profile.address || '',
    region: school.region || profile.region || '',
    zone: school.zone || profile.zone || '',
    wereda: school.wereda || profile.wereda || '',
    contact: school.contact || profile.contact || '',
    contact_details: school.contact_details || profile.contact_details || '',
    logo_path: school.logo_path || profile.logo_path || null,
  }
}

export async function getFeaturedHomeImages(executor = pool) {
  const [images] = await executor.execute(
    `SELECT id, title, description, image_path AS imageUrl, category, created_at AS createdAt
     FROM gallery_images
     WHERE is_featured_home = TRUE AND is_active = TRUE
     ORDER BY created_at DESC`
  )
  return images
}
