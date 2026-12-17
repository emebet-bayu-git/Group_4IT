import { pool } from '../config/db.js'

const publicAnnouncementColumns = `
  id,
  title,
  body AS description,
  COALESCE(event_date, published_at) AS eventDate,
  published_at AS publishedAt
`

export async function getPublicHomeStats(_req, res, next) {
  try {
    const [students, schools, results, roles] = await Promise.all([
      pool.execute(
        `SELECT COUNT(*) AS total
         FROM students student
         JOIN users account ON account.id = student.user_id
         WHERE student.status = 'Active'
           AND account.role = 'Student'
           AND account.is_active = TRUE`
      ),
      pool.execute(
        `SELECT COUNT(*) AS total
         FROM schools
         WHERE status = 'active' AND is_active = TRUE`
      ),
      pool.execute(
        `SELECT COUNT(*) AS resultCount,
                SUM(average_100 >= 50) AS passingCount
         FROM approved_student_term_summaries`
      ),
      pool.execute(
        `SELECT COUNT(*) AS total FROM \`roles\` WHERE is_active = TRUE`
      ),
    ])
    const resultCount = Number(results[0][0].resultCount || 0)
    const passRate = resultCount
      ? Math.round((Number(results[0][0].passingCount || 0) / resultCount) * 1000) / 10
      : null

    return res.json({
      activeStudents: Number(students[0][0].total),
      activeSchools: Number(schools[0][0].total),
      approvedResultsPassRate: passRate,
      systemRoles: Number(roles[0][0].total),
    })
  } catch (error) {
    return next(error)
  }
}

export async function listPublicAnnouncements(req, res, next) {
  const requestedLimit = req.query.limit === undefined
    ? 20
    : typeof req.query.limit === 'string' ? Number(req.query.limit) : NaN
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
    return res.status(400).json({ message: 'Announcement limit must be an integer between 1 and 100.' })
  }

  try {
    const [announcements] = await pool.execute(
      `SELECT ${publicAnnouncementColumns}
       FROM announcements
       WHERE is_active = TRUE AND status = 'published'
         AND published_at <= CURRENT_TIMESTAMP
       ORDER BY COALESCE(event_date, published_at) DESC, id DESC
       LIMIT ?`,
      [requestedLimit]
    )
    return res.json(announcements)
  } catch (error) {
    return next(error)
  }
}

export async function getPublicAnnouncement(req, res, next) {
  if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(Number(req.params.id))) {
    return res.status(400).json({ message: 'Announcement ID must be a positive integer.' })
  }

  try {
    const [announcements] = await pool.execute(
      `SELECT ${publicAnnouncementColumns}
       FROM announcements
       WHERE id = ? AND is_active = TRUE AND status = 'published'
         AND published_at <= CURRENT_TIMESTAMP
       LIMIT 1`,
      [req.params.id]
    )
    if (!announcements.length) {
      return res.status(404).json({ message: 'Announcement not found.' })
    }
    return res.json(announcements[0])
  } catch (error) {
    return next(error)
  }
}
