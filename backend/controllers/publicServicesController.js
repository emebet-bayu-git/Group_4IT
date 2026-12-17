import { pool } from '../config/db.js'

function readFilter(query, name, maximumLength) {
  const value = query?.[name]
  if (value === undefined) return ''
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length <= maximumLength ? trimmed : null
}

function readJsonArray(value, fieldName) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new Error(`The public services query returned an invalid ${fieldName} value.`)
  }
  return parsed
}

export async function listPublicServices(req, res, next) {
  const role = readFilter(req.query, 'role', 40)
  const category = readFilter(req.query, 'category', 80)
  const search = readFilter(req.query, 'search', 100)
  if (role === null || category === null || search === null) {
    return res.status(400).json({ message: 'Service filters must be single values within the allowed length.' })
  }

  const conditions = ['is_active = TRUE']
  const parameters = []
  if (role) {
    conditions.push(`JSON_CONTAINS(allowed_roles, JSON_QUOTE(?))
      AND EXISTS (SELECT 1 FROM \`roles\` active_role
                  WHERE active_role.name = ? AND active_role.is_active = TRUE)`)
    parameters.push(role, role)
  }
  if (category) {
    conditions.push('category = ?')
    parameters.push(category)
  }
  if (search) {
    conditions.push(`(title_en LIKE ? OR title_am LIKE ? OR summary_en LIKE ? OR summary_am LIKE ?
      OR category_en LIKE ? OR category_am LIKE ? OR CAST(allowed_roles AS CHAR) LIKE ?
      OR CAST(details_en AS CHAR) LIKE ? OR CAST(details_am AS CHAR) LIKE ?)`)
    const searchTerm = `%${search}%`
    parameters.push(...Array(9).fill(searchTerm))
  }

  try {
    const [servicesResult, categoriesResult, rolesResult] = await Promise.all([
      pool.execute(
        `SELECT id, slug, title_en AS titleEn, title_am AS titleAm,
                summary_en AS summaryEn, summary_am AS summaryAm,
                category, category_en AS categoryEn, category_am AS categoryAm,
                allowed_roles AS allowedRoles, details_en AS detailsEn,
                details_am AS detailsAm, sort_order AS sortOrder
         FROM services
         WHERE ${conditions.join(' AND ')}
         ORDER BY sort_order, title_en, id`,
        parameters
      ),
      pool.execute(
        `SELECT category AS slug, MIN(category_en) AS titleEn,
                MIN(category_am) AS titleAm
         FROM services
         WHERE is_active = TRUE
         GROUP BY category
         ORDER BY MIN(sort_order), titleEn`
      ),
      pool.execute(
        'SELECT name FROM `roles` WHERE is_active = TRUE ORDER BY name'
      ),
    ])
    const roles = rolesResult[0].map((item) => item.name)
    const services = servicesResult[0].map((service) => ({
      ...service,
      allowedRoles: readJsonArray(service.allowedRoles, 'allowed_roles')
        .filter((name) => roles.includes(name)),
      detailsEn: readJsonArray(service.detailsEn, 'details_en'),
      detailsAm: readJsonArray(service.detailsAm, 'details_am'),
    }))
    return res.json({
      services,
      categories: categoriesResult[0],
      roles,
    })
  } catch (error) {
    return next(error)
  }
}
