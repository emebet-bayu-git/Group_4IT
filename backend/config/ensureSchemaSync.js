import { pool } from './db.js'

const targetCharacterSet = 'utf8mb4'
const targetCollation = 'utf8mb4_unicode_ci'
const quoteIdentifier = (identifier) => `\`${String(identifier).replace(/`/g, '``')}\``
const defaultHomeImages = [
  {
    title: 'Amhara Region School Assembly',
    description: 'School assembly at Amhara Region Secondary School.',
    imagePath: '/school-images/Amhara%20Region%20School%20Assembly.png',
  },
  {
    title: 'Secondary School Student Life',
    description: 'Students gather for a school assembly.',
    imagePath: '/school-images/secondary-school-student-life.png',
  },
  {
    title: 'Grade 9–12 Flag Raising Ceremony',
    description: 'Students gather beneath the Ethiopian flag for the school ceremony.',
    imagePath: '/school-images/grade-9-12-flag-raising-ceremony.png',
  },
]
const defaultServices = [
  {
    slug: 'student-registration',
    titleEn: 'Student Registration & Section Allocation',
    titleAm: 'የተማሪ ምዝገባና የክፍል ምደባ',
    summaryEn: 'Register new learners and place active students into the right grade and section.',
    summaryAm: 'አዲስ ተማሪዎችን ይመዝግቡ፤ ንቁ ተማሪዎችንም በትክክለኛው ክፍልና ምድብ ይመድቡ።',
    category: 'student-records',
    categoryEn: 'Student records',
    categoryAm: 'የተማሪ መዝገቦች',
    roles: ['Registrar', 'School Admin'],
    detailsEn: [
      'Capture student and guardian details for Grades 9–12.',
      'Review pending registrations and assign students to sections.',
      'Manage re-enrollment and school-to-school transfers.',
    ],
    detailsAm: [
      'ከ9ኛ እስከ 12ኛ ክፍል ያሉ ተማሪዎችንና አሳዳጊዎቻቸውን መረጃ ያስገቡ።',
      'በመጠባበቅ ላይ ያሉ ምዝገባዎችን ይመርምሩና ተማሪዎችን ወደ ክፍሎች ይመድቡ።',
      'ዳግም ምዝገባንና ከትምህርት ቤት ወደ ትምህርት ቤት ዝውውርን ያስተዳድሩ።',
    ],
    sortOrder: 10,
  },
  {
    slug: 'attendance-management',
    titleEn: 'Attendance Management & Inline Reports',
    titleAm: 'የመገኘት አስተዳደርና ፈጣን ሪፖርቶች',
    summaryEn: 'Record daily attendance and review submitted attendance summaries.',
    summaryAm: 'ዕለታዊ መገኘትን ይመዝግቡና የቀረቡ የመገኘት ማጠቃለያዎችን ይመርምሩ።',
    category: 'attendance',
    categoryEn: 'Attendance',
    categoryAm: 'መገኘት',
    roles: ['Teacher', 'Registrar', 'School Admin', 'Principal', 'Vice Principal'],
    detailsEn: [
      'Take class attendance for assigned sections.',
      'Correct attendance records through authorized school workflows.',
      'Review daily, monthly, and semester attendance reports.',
    ],
    detailsAm: [
      'ለተመደቡ ክፍሎች የተማሪ መገኘትን ይመዝግቡ።',
      'የመገኘት መዝገቦችን በተፈቀደ የትምህርት ቤት ሂደት ያርሙ።',
      'ዕለታዊ፣ ወርሃዊና የሴሚስተር የመገኘት ሪፖርቶችን ይመልከቱ።',
    ],
    sortOrder: 20,
  },
  {
    slug: 'marks-and-academic-review',
    titleEn: 'Marks Entry & Academic Review',
    titleAm: 'የውጤት ማስገባትና የትምህርት ግምገማ',
    summaryEn: 'Enter marks, submit results, and review approved academic summaries.',
    summaryAm: 'ነጥቦችን ያስገቡ፣ ውጤቶችን ያቅርቡና የጸደቁ የትምህርት ማጠቃለያዎችን ይመልከቱ።',
    category: 'academic-results',
    categoryEn: 'Academic results',
    categoryAm: 'የትምህርት ውጤቶች',
    roles: ['Teacher', 'Unit Leader', 'Registrar', 'Principal', 'Vice Principal'],
    detailsEn: [
      'Enter assessment and final-exam marks for assigned classes.',
      'Submit subject or section results for review.',
      'Review approved student summaries and promotion information.',
    ],
    detailsAm: [
      'ለተመደቡ ክፍሎች የምዘናና የመጨረሻ ፈተና ነጥቦችን ያስገቡ።',
      'የትምህርት ወይም የክፍል ውጤቶችን ለግምገማ ያቅርቡ።',
      'የጸደቁ የተማሪ ማጠቃለያዎችንና የደረጃ ማሳደጊያ መረጃዎችን ይመልከቱ።',
    ],
    sortOrder: 30,
  },
  {
    slug: 'inter-school-transfers',
    titleEn: 'Inter-School Transfer Workflow',
    titleAm: 'የትምህርት ቤቶች መካከል የዝውውር ሂደት',
    summaryEn: 'Coordinate student transfers and the secure exchange of academic records.',
    summaryAm: 'የተማሪ ዝውውሮችንና የትምህርት መዝገቦችን ደህንነቱ በተጠበቀ መንገድ ማስተላለፍን ያስተባብሩ።',
    category: 'transfers-transcripts',
    categoryEn: 'Transfers & transcripts',
    categoryAm: 'ዝውውርና ትራንስክሪፕቶች',
    roles: ['Registrar', 'School Admin'],
    detailsEn: [
      'Review transfer requests from receiving schools.',
      'Accept or return transferred student results for correction.',
      'Preserve the student’s existing academic history without duplicate accounts.',
    ],
    detailsAm: [
      'ከተቀባይ ትምህርት ቤቶች የሚመጡ የዝውውር ጥያቄዎችን ይመርምሩ።',
      'የተዘዋወሩ የተማሪ ውጤቶችን ይቀበሉ ወይም ለማስተካከያ ይመልሱ።',
      'የተማሪውን ነባር የትምህርት ታሪክ ያለ ተደጋጋሚ መለያ ይጠብቁ።',
    ],
    sortOrder: 40,
  },
  {
    slug: 'transcript-and-result-access',
    titleEn: 'Transcript / Result Access',
    titleAm: 'የትራንስክሪፕትና ውጤት መዳረሻ',
    summaryEn: 'Access approved report cards, permanent records, and transcript services.',
    summaryAm: 'የጸደቁ ሪፖርት ካርዶችን፣ ቋሚ መዝገቦችንና የትራንስክሪፕት አገልግሎቶችን ያግኙ።',
    category: 'transfers-transcripts',
    categoryEn: 'Transfers & transcripts',
    categoryAm: 'ዝውውርና ትራንስክሪፕቶች',
    roles: ['Student', 'Registrar'],
    detailsEn: [
      'Students can view approved report cards and academic records.',
      'Registrars can search records and prepare authorized transcripts.',
      'Transferred-out students should contact the receiving-school registrar for access.',
    ],
    detailsAm: [
      'ተማሪዎች የጸደቁ ሪፖርት ካርዶችንና የትምህርት መዝገቦችን ማየት ይችላሉ።',
      'ሬጅስትራሮች መዝገቦችን ፈልገው የተፈቀዱ ትራንስክሪፕቶችን ማዘጋጀት ይችላሉ።',
      'የተዘዋወሩ ተማሪዎች መዳረሻ ለማግኘት የተቀባይ ትምህርት ቤቱን ሬጅስትራር ያነጋግሩ።',
    ],
    sortOrder: 50,
  },
]

async function seedDefaultServices() {
  for (const service of defaultServices) {
    await pool.execute(
      `INSERT IGNORE INTO services
        (slug, title_en, title_am, summary_en, summary_am, category, category_en,
         category_am, allowed_roles, details_en, details_am, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        service.slug,
        service.titleEn,
        service.titleAm,
        service.summaryEn,
        service.summaryAm,
        service.category,
        service.categoryEn,
        service.categoryAm,
        JSON.stringify(service.roles),
        JSON.stringify(service.detailsEn),
        JSON.stringify(service.detailsAm),
        service.sortOrder,
      ]
    )
  }
}

async function ensureTable(tableName, createStatement) {
  const [existing] = await pool.execute(
    `SELECT 1 FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name = ? AND table_type = 'BASE TABLE'
     LIMIT 1`,
    [tableName]
  )
  if (existing.length) return false
  await pool.query(createStatement)
  console.info(`[schema-sync] Created missing table "${tableName}".`)
  return true
}

export async function ensureDefaultHomeImages(executor = pool) {
  const [featuredImages] = await executor.execute(
    `SELECT image_path AS imagePath FROM gallery_images
     WHERE is_featured_home = TRUE AND is_active = TRUE`
  )
  const featuredImagePaths = new Set(featuredImages.map(({ imagePath }) => imagePath))
  for (const image of defaultHomeImages) {
    if (featuredImagePaths.size >= defaultHomeImages.length) break
    const [existingImages] = await executor.execute(
      'SELECT id FROM gallery_images WHERE image_path = ? LIMIT 1',
      [image.imagePath]
    )
    if (existingImages.length) continue
    await executor.execute(
      `INSERT INTO gallery_images
        (title, description, image_path, category, is_featured_home, is_active)
       VALUES (?, ?, ?, ?, TRUE, TRUE)`,
      [image.title, image.description, image.imagePath, 'School']
    )
    featuredImagePaths.add(image.imagePath)
  }
}

export async function ensureContactMessageColumns() {
  const requiredColumns = [
    { name: 'phone', definition: 'VARCHAR(40) NULL' },
    { name: 'role', definition: 'VARCHAR(40) NULL' },
    { name: 'school_name_or_id', definition: 'VARCHAR(255) NULL' },
    { name: 'send_copy', definition: 'BOOLEAN NOT NULL DEFAULT FALSE' },
  ]
  const [existingColumns] = await pool.execute(
    `SELECT column_name AS columnName
     FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'contact_messages'
       AND column_name IN (${requiredColumns.map(() => '?').join(', ')})`,
    requiredColumns.map(({ name }) => name)
  )
  const existingNames = new Set(existingColumns.map(({ columnName }) => columnName))
  for (const column of requiredColumns) {
    if (existingNames.has(column.name)) continue
    await pool.query(
      `ALTER TABLE contact_messages ADD COLUMN ${quoteIdentifier(column.name)} ${column.definition}`
    )
    console.info(`[schema-sync] Added column "${column.name}" to "contact_messages".`)
  }
}

async function ensureIndex(tableName, indexName, columns) {
  const [indexes] = await pool.execute(
    `SELECT index_name AS indexName, non_unique AS nonUnique,
            GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS indexColumns
     FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = ?
     GROUP BY index_name, non_unique`,
    [tableName]
  )
  const desiredSignature = columns.join(',')
  const namedIndex = indexes.find((index) => index.indexName === indexName)
  if (namedIndex) {
    if (Number(namedIndex.nonUnique) !== 1 || namedIndex.indexColumns !== desiredSignature) {
      throw new Error(`Index "${indexName}" on "${tableName}" has an unexpected definition.`)
    }
    return false
  }
  if (indexes.some((index) => (
    Number(index.nonUnique) === 1 && index.indexColumns === desiredSignature
  ))) return false

  await pool.query(
    `ALTER TABLE ${quoteIdentifier(tableName)} ADD INDEX ${quoteIdentifier(indexName)} `
      + `(${columns.map(quoteIdentifier).join(', ')})`
  )
  console.info(`[schema-sync] Added index "${indexName}" on "${tableName}".`)
  return true
}

async function assertCollationConversionHasNoUniqueKeyCollisions(tableName) {
  const [indexes] = await pool.execute(
    `SELECT statistic.index_name AS indexName,
            statistic.seq_in_index AS sequenceNumber,
            statistic.column_name AS columnName,
            statistic.sub_part AS prefixLength,
            column_info.character_set_name AS characterSet,
            column_info.collation_name AS collation
     FROM information_schema.statistics statistic
     LEFT JOIN information_schema.columns column_info
       ON column_info.table_schema = statistic.table_schema
       AND column_info.table_name = statistic.table_name
       AND column_info.column_name = statistic.column_name
     WHERE statistic.table_schema = DATABASE()
       AND statistic.table_name = ? AND statistic.non_unique = 0
     ORDER BY statistic.index_name, statistic.seq_in_index`,
    [tableName]
  )
  const indexesByName = new Map()
  for (const index of indexes) {
    const parts = indexesByName.get(index.indexName) || []
    parts.push(index)
    indexesByName.set(index.indexName, parts)
  }

  for (const [indexName, parts] of indexesByName) {
    const indexedTextColumnNeedsConversion = parts.some((part) => (
      part.characterSet && (
        part.characterSet !== targetCharacterSet || part.collation !== targetCollation
      )
    ))
    if (!indexedTextColumnNeedsConversion) continue
    if (parts.some((part) => !part.columnName)) {
      throw new Error(`Cannot safely preflight expression index "${indexName}" on "${tableName}".`)
    }

    const groupedColumns = parts.map((part) => {
      const column = quoteIdentifier(part.columnName)
      const expression = part.characterSet
        ? `CONVERT(${column} USING ${targetCharacterSet}) COLLATE ${targetCollation}`
        : column
      return part.prefixLength ? `LEFT(${expression}, ${Number(part.prefixLength)})` : expression
    })
    const nonNullColumns = parts.map((part) => (
      `${quoteIdentifier(part.columnName)} IS NOT NULL`
    ))
    const [collisions] = await pool.query(
      `SELECT 1 FROM ${quoteIdentifier(tableName)}
       WHERE ${nonNullColumns.join(' AND ')}
       GROUP BY ${groupedColumns.join(', ')}
       HAVING COUNT(*) > 1
       LIMIT 1`
    )
    if (collisions.length) {
      throw new Error(
        `Collation sync stopped: unique index "${indexName}" on "${tableName}" `
        + `would contain duplicate values under ${targetCollation}.`
      )
    }
  }
}

async function ensurePublicInstitutionDefaults() {
  const [[schoolIdSetting]] = await pool.execute(
    `SELECT setting_value AS settingValue FROM school_settings
     WHERE setting_key = 'school_id' LIMIT 1`
  )
  const configuredSchoolId = Number(schoolIdSetting?.settingValue)
  const preferredSchoolId = Number.isSafeInteger(configuredSchoolId) && configuredSchoolId > 0
    ? configuredSchoolId
    : 0
  const [activeSchools] = await pool.execute(
    `SELECT id, name, code FROM schools
     WHERE status = 'active' AND is_active = TRUE
     ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END,
              CASE WHEN code = 'default-school' THEN 0 ELSE 1 END, id`,
    [preferredSchoolId]
  )
  let school = activeSchools[0]

  if (!school) {
    const [existingSchools] = await pool.execute('SELECT id FROM schools LIMIT 1')
    if (existingSchools.length) return

    const [result] = await pool.execute(
      `INSERT INTO schools (name, code, status, is_active, address, region)
       VALUES (?, 'default-school', 'active', TRUE, ?, ?)`,
      ['Amhara Region Secondary School', 'Amhara Region, Ethiopia', 'Amhara Region']
    )
    school = {
      id: result.insertId,
      name: 'Amhara Region Secondary School',
      code: 'default-school',
    }
  }

  const schoolId = Number(school.id)
  if (school.code === 'default-school') {
    await pool.execute(
      `UPDATE schools
       SET name = IF(name = 'Default School', ?, name),
           address = IF(address IS NULL OR TRIM(address) = '' OR address = 'Central Administration', ?, address),
           region = IF(region IS NULL OR TRIM(region) = '', ?, region)
       WHERE id = ?`,
      ['Amhara Region Secondary School', 'Amhara Region, Ethiopia', 'Amhara Region', schoolId]
    )
  }

  if (schoolId !== preferredSchoolId) {
    await pool.execute(
      `INSERT INTO school_settings (setting_key, setting_value, school_id)
       VALUES ('school_id', ?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), school_id = VALUES(school_id)`,
      [String(schoolId), schoolId]
    )
  }

  const profileDefaults = [
    ['school_name', 'Amhara Region Secondary School'],
    ['school_name_am', 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት'],
    ['address', 'Amhara Region, Ethiopia'],
    ['region', 'Amhara Region'],
    ['overview', 'A web-based student information management system supporting secondary schools in the Amhara Region for the 2019 E.C. academic context.'],
    ['overview_am', 'በ2019 ዓ.ም. የትምህርት ዘመን በአማራ ክልል ያሉ ሁለተኛ ደረጃ ት/ቤቶችን በተማሪና ትምህርታዊ መረጃ አስተዳደር የሚደግፍ በድር ላይ የተመሰረተ ስርዓት ነው።'],
    ['history', 'The SIMS profile was established to support secondary-school administration and academic record management in the Amhara Region.'],
    ['history_am', 'የዚህ ስርዓት ታሪክ የተጀመረው በአማራ ክልል ሁለተኛ ደረጃ ት/ቤቶች አስተዳደርንና የትምህርት መዝገቦችን ለማሻሻል በተደረገ ጥረት ነው።'],
    ['mission', 'To support accurate, accessible student and academic information management for secondary schools in the Amhara Region.'],
    ['mission_am', 'በአማራ ክልል ሁለተኛ ደረጃ ት/ቤቶች ትክክለኛና ተደራሽ የተማሪ እና የትምህርት መረጃ አስተዳደርን መደገፍ።'],
    ['vision', 'A connected secondary-school community where reliable information supports every learner’s progress.'],
    ['vision_am', 'አስተማማኝ መረጃ የእያንዳንዱን ተማሪ ዕድገት የሚደግፍበት የተገናኘ የሁለተኛ ደረጃ ት/ቤቶች ማህበረሰብ መፍጠር።'],
    ['core_values', 'Accuracy; Accessibility; Accountability; Student success'],
    ['core_values_am', 'ትክክለኛነት; ተደራሽነት; ተጠያቂነት; የተማሪ ስኬት'],
    ['regional_office_name', 'Amhara Region Education Bureau'],
    ['regional_office_address', 'Bahir Dar, Amhara Region, Ethiopia (Near Regional Bureau Complex)'],
    ['regional_office_phone_numbers', '+251 58 220 1234; +251 58 220 5678'],
    ['regional_office_email_addresses', 'support.sims@amharaedu.gov.et; info@amharaedu.gov.et'],
    ['regional_office_operating_hours', 'Monday – Friday: 8:30 AM – 12:30 PM, 1:30 PM – 5:30 PM EAT'],
    ['support_phone', '+251 911 456 789'],
    ['support_email', 'sims.helpdesk@amhara.gov.et'],
    ['support_response_time', 'Response within 24 hours'],
    ['collaboration_name', 'Mekdela Amba University'],
    ['collaboration_subtitle', 'Collaboration & Bureau Office'],
    ['collaboration_address', 'Amhara Region Education Bureau'],
    ['collaboration_location', 'Bahir Dar, Ethiopia'],
  ]
  const profilePlaceholders = profileDefaults.map(() => '(?, ?, ?)').join(', ')
  await pool.execute(
    `INSERT INTO school_settings (setting_key, setting_value, school_id)
     VALUES ${profilePlaceholders}
     ON DUPLICATE KEY UPDATE
       setting_value = IF(setting_value IS NULL OR TRIM(setting_value) = '',
         VALUES(setting_value), setting_value)`,
    profileDefaults.flatMap(([key, value]) => [key, value, schoolId])
  )

  await ensureDefaultHomeImages()
}

export async function ensureSchemaSync() {
  const [[database]] = await pool.query(
    `SELECT schema_info.SCHEMA_NAME AS databaseName,
            schema_info.DEFAULT_COLLATION_NAME AS databaseCollation
     FROM information_schema.SCHEMATA schema_info
     WHERE schema_info.SCHEMA_NAME = DATABASE()`
  )
  if (!database?.databaseName) {
    throw new Error('No MySQL database is selected; schema sync cannot continue.')
  }

  await ensureTable('gallery_images', `CREATE TABLE IF NOT EXISTS gallery_images (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    title VARCHAR(150) NOT NULL,
    description VARCHAR(500) NULL,
    image_path VARCHAR(500) NOT NULL,
    category VARCHAR(80) NOT NULL DEFAULT 'Events',
    is_featured_home BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_featured_active (is_featured_home, is_active, created_at)
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureTable('role_tasks', `CREATE TABLE IF NOT EXISTS role_tasks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    role VARCHAR(40) NOT NULL,
    task_title VARCHAR(150) NOT NULL,
    task_description TEXT NOT NULL,
    action_route VARCHAR(100) NOT NULL,
    UNIQUE KEY unique_role_task (role, task_title)
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureTable('roles', `CREATE TABLE IF NOT EXISTS \`roles\` (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(40) NOT NULL UNIQUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureTable('services', `CREATE TABLE IF NOT EXISTS services (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    slug VARCHAR(100) NOT NULL,
    title_en VARCHAR(150) NOT NULL,
    title_am VARCHAR(150) NOT NULL,
    summary_en VARCHAR(500) NOT NULL,
    summary_am VARCHAR(500) NOT NULL,
    category VARCHAR(80) NOT NULL,
    category_en VARCHAR(100) NOT NULL,
    category_am VARCHAR(100) NOT NULL,
    allowed_roles JSON NOT NULL,
    details_en JSON NOT NULL,
    details_am JSON NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_services_slug (slug),
    INDEX idx_services_public (is_active, sort_order, id),
    INDEX idx_services_category (is_active, category, sort_order)
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureTable('announcements', `CREATE TABLE IF NOT EXISTS announcements (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    title VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    event_date DATETIME NULL,
    published_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status ENUM('draft', 'published') NOT NULL DEFAULT 'draft',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_public_announcements (is_active, status, published_at, event_date)
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureTable('support_tickets', `CREATE TABLE IF NOT EXISTS support_tickets (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    ticket_code CHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    role_name VARCHAR(40) NOT NULL,
    school_name VARCHAR(150) NOT NULL,
    category VARCHAR(40) NOT NULL,
    subject VARCHAR(150) NOT NULL,
    message TEXT NOT NULL,
    status ENUM('open', 'in_progress', 'resolved') NOT NULL DEFAULT 'open',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_support_tickets_code (ticket_code),
    INDEX idx_support_tickets_created (created_at)
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureTable('contact_messages', `CREATE TABLE IF NOT EXISTS contact_messages (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(254) NOT NULL,
    phone VARCHAR(40) NULL,
    \`role\` VARCHAR(40) NULL,
    school_name_or_id VARCHAR(255) NULL,
    subject VARCHAR(150) NOT NULL,
    message TEXT NOT NULL,
    send_copy BOOLEAN NOT NULL DEFAULT FALSE,
    status ENUM('new', 'in_progress', 'resolved') NOT NULL DEFAULT 'new',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_contact_messages_created (created_at)
  ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  await ensureContactMessageColumns()
  const systemRoles = [
    'Super Admin',
    'School Admin',
    'Registrar',
    'Principal',
    'Vice Principal',
    'Supervisor',
    'Unit Leader',
    'Teacher',
    'Student',
  ]
  for (const role of systemRoles) {
    await pool.execute('INSERT IGNORE INTO roles (name) VALUES (?)', [role])
  }
  await seedDefaultServices()
  await ensureIndex('students', 'idx_students_school_name', ['school_id', 'full_name'])
  await ensureIndex('activity_logs', 'idx_activity_logs_created', ['created_at'])

  const [tablesToConvert] = await pool.execute(
    `SELECT table_info.table_name AS tableName
     FROM information_schema.tables table_info
     WHERE table_info.table_schema = DATABASE()
       AND table_info.table_type = 'BASE TABLE'
       AND (
         table_info.table_collation IS NULL
         OR table_info.table_collation <> ?
         OR EXISTS (
           SELECT 1 FROM information_schema.columns column_info
           WHERE column_info.table_schema = table_info.table_schema
             AND column_info.table_name = table_info.table_name
             AND column_info.character_set_name IS NOT NULL
             AND (
               column_info.character_set_name <> ?
               OR column_info.collation_name <> ?
             )
         )
       )
     ORDER BY table_info.table_name`,
    [targetCollation, targetCharacterSet, targetCollation]
  )
  const tableNames = tablesToConvert.map((table) => table.tableName)
  for (const tableName of tableNames) {
    await assertCollationConversionHasNoUniqueKeyCollisions(tableName)
  }

  if (database.databaseCollation !== targetCollation) {
    await pool.query(
      `ALTER DATABASE ${quoteIdentifier(database.databaseName)} `
      + `CHARACTER SET ${targetCharacterSet} COLLATE ${targetCollation}`
    )
    console.info(`[schema-sync] Set database collation to ${targetCollation}.`)
  }

  for (const tableName of tableNames) {
    await pool.query(
      `ALTER TABLE ${quoteIdentifier(database.databaseName)}.${quoteIdentifier(tableName)} `
      + `CONVERT TO CHARACTER SET ${targetCharacterSet} COLLATE ${targetCollation}`
    )
    console.info(`[schema-sync] Converted table "${tableName}" to ${targetCollation}.`)
  }

  const [remainingMismatches] = await pool.execute(
    `SELECT table_info.table_name AS tableName
     FROM information_schema.tables table_info
     WHERE table_info.table_schema = DATABASE()
       AND table_info.table_type = 'BASE TABLE'
       AND (
         table_info.table_collation IS NULL
         OR table_info.table_collation <> ?
         OR EXISTS (
           SELECT 1 FROM information_schema.columns column_info
           WHERE column_info.table_schema = table_info.table_schema
             AND column_info.table_name = table_info.table_name
             AND column_info.character_set_name IS NOT NULL
             AND (
               column_info.character_set_name <> ?
               OR column_info.collation_name <> ?
             )
         )
       )
     LIMIT 1`,
    [targetCollation, targetCharacterSet, targetCollation]
  )
  if (remainingMismatches.length) {
    throw new Error(`Schema sync left a table with a non-target collation in "${database.databaseName}".`)
  }
  await ensurePublicInstitutionDefaults()
  console.info(`[schema-sync] Database "${database.databaseName}" schema is synchronized.`)
}
