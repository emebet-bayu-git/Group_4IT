import express from 'express'
import multer from 'multer'
import { pool } from './config/db.js'
import { ensureAuthenticationSchema } from './config/ensureAuthenticationSchema.js'
import { ensureAdminWorkspaceSchema } from './config/ensureAdminWorkspaceSchema.js'
import { ensureUploadedFilesSchema } from './config/ensureUploadedFilesSchema.js'
import { ensureSchemaSync } from './config/ensureSchemaSync.js'
import { ensureLocalDefaultAdmin } from './config/ensureLocalDefaultAdmin.js'
import { isSystemAdminReadRouteAvailableDuringStartup } from './utils/workspaceReadiness.js'
import { getUploadedFile } from './utils/uploadedFileStorage.js'
import authRoutes from './routes/authRoutes.js'
import dashboardRoutes from './routes/dashboardRoutes.js'
import adminRoutes from './routes/adminRoutes.js'
import academicRoutes from './routes/academicRoutes.js'
import schoolRoutes from './routes/schoolRoutes.js'

const app = express()
const port = Number(process.env.PORT || process.env.API_PORT || 4000)
let authenticationReady = false
let workspaceReady = false
let uploadedFilesReady = false
const missingUploadImage = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="8" fill="#e2e8f0"/><path d="M12 50 25 35l8 9 7-7 12 13H12Z" fill="#94a3b8"/><circle cx="23" cy="21" r="5" fill="#94a3b8"/></svg>',
)

app.use(express.json({ limit: '2mb' }))
app.get('/uploads/*', async (req, res, next) => {
  if (!uploadedFilesReady) {
    return res.status(503).json({ message: 'Persistent upload storage is temporarily unavailable.' })
  }
  try {
    const file = await getUploadedFile(`uploads/${req.params[0]}`)
    if (!file) {
      res.set({
        'Content-Type': 'image/svg+xml',
        'Content-Length': String(missingUploadImage.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      return res.status(200).send(missingUploadImage)
    }
    res.set({
      'Content-Type': file.mimeType,
      'Content-Length': String(file.content.length),
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    })
    return res.send(file.content)
  } catch (error) {
    return next(error)
  }
})
app.get('/api/health', async (_req, res) => {
  let database = 'unavailable'
  try {
    await pool.query('SELECT 1')
    database = 'connected'
  } catch (error) {
    console.error('Health check could not reach the database:', error.message)
  }
  const ready = database === 'connected' && authenticationReady && workspaceReady && uploadedFilesReady
  res.json({
    ok: ready,
    status: ready ? 'ready' : 'degraded',
    database,
    authenticationReady,
    workspaceReady,
    uploadedFilesReady,
  })
})
app.use('/api', (_req, res, next) => {
  const readOnlySystemAdminRoute = isSystemAdminReadRouteAvailableDuringStartup(_req.method, _req.path)
  if (authenticationReady && (_req.path.startsWith('/auth') || workspaceReady || readOnlySystemAdminRoute)) return next()
  return res.status(503).json({
    message: !authenticationReady
      ? 'The authentication service is temporarily unavailable.'
      : 'The administrative service is temporarily unavailable.',
  })
})
app.use('/api/auth', authRoutes)
app.use('/api/schools', schoolRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/school-admin', adminRoutes)
app.use('/api/system-admin', adminRoutes)
app.use('/api/academic', academicRoutes)
app.use('/api', dashboardRoutes)

app.use((error, req, res, _next) => {
  if (error instanceof multer.MulterError) return res.status(400).json({ message: error.message })
  if (error.status === 400) return res.status(400).json({ message: error.message })
  if (error.status === 413) return res.status(413).json({ message: 'Request body exceeds the allowed size.' })
  if (error.code === 'ER_BAD_FIELD_ERROR' || error.code === 'ER_NO_SUCH_TABLE') {
    console.error('A database query failed because a required SIMS table or field is unavailable:', {
      ...req.sectionResultErrorContext,
      code: error.code,
      sqlMessage: error.sqlMessage || null,
      message: error.message,
      stack: error.stack,
    })
    return res.status(503).json({
      message: 'A required service is temporarily unavailable. Please try again later.',
    })
  }
  console.error('Unhandled API error:', req.sectionResultErrorContext
    ? { ...req.sectionResultErrorContext, error }
    : error)
  res.status(500).json({ message: error.message || 'Internal server error.' })
})

const server = app.listen(port, '127.0.0.1', () => {
  console.log(`School SIMS API listening on http://127.0.0.1:${port}`)
  console.log(`Database readiness: http://127.0.0.1:${port}/api/health`)
})

async function initializeDatabase() {
  try {
    await ensureAuthenticationSchema()
    await ensureUploadedFilesSchema()
    uploadedFilesReady = true
  } catch (error) {
    console.error('Unable to prepare the SIMS authentication and upload-storage schema; authenticated API routes will remain unavailable:', error)
    return
  }

  try {
    await ensureAdminWorkspaceSchema()
    await ensureSchemaSync()
    workspaceReady = true
    console.log('SIMS admin workspace schema is ready.')
  } catch (error) {
    console.error('Unable to prepare the SIMS admin workspace schema; workspace API routes will remain unavailable:', error)
  }

  if (workspaceReady) {
    try {
      await ensureLocalDefaultAdmin()
    } catch (error) {
      console.error('Unable to initialize the local default administrator:', error)
    }
  }
  authenticationReady = true
  console.log('SIMS authentication schema is ready.')
  if (!workspaceReady) {
    console.error('SIMS workspace readiness is false; check the schema initialization error above.')
  }
}

initializeDatabase()

function shutdown() {
  server.close(() => {
    pool.end().finally(() => process.exit(0))
  })
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
