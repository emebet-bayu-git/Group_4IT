import { Router } from 'express'
import multer from 'multer'
import {
  activateRole,
  changeTemporaryPassword,
  completeSystemAdministratorPasswordReset,
  login,
  logout,
  requestSystemAdministratorPasswordReset,
  verifySystemAdministratorPasswordReset,
} from '../controllers/authController.js'
import { hasActingPrincipalAuthority as checkActingPrincipalAuthority } from '../controllers/resultApprovalController.js'
import { pool } from '../config/db.js'
import { getStaffProfile, updateStaffProfile } from '../controllers/profileController.js'
import { authenticateUser, authorizeRoles } from '../middleware/authMiddleware.js'

const router = Router()
const staffRoles = ['Super Admin', 'School Admin', 'Registrar', 'Principal', 'Headmaster', 'Vice Principal', 'Supervisor', 'Unit Leader', 'Teacher']
const profileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, callback) => {
    if (file.fieldname === 'profilePhoto') return callback(null, true)
    const acceptedTypes = file.fieldname === 'profileSignature'
      ? ['image/jpeg', 'image/png', 'image/webp']
      : []
    if (acceptedTypes.includes(String(file.mimetype || '').toLowerCase())) return callback(null, true)
    const error = new Error('Staff signatures must be JPEG, PNG, or WebP images.')
    error.status = 400
    return callback(error)
  },
})

router.post('/login', login)
router.post('/password-reset/request', requestSystemAdministratorPasswordReset)
router.post('/password-reset/verify', verifySystemAdministratorPasswordReset)
router.post('/password-reset/complete', completeSystemAdministratorPasswordReset)
router.get('/me', authenticateUser, async (req, res, next) => {
  try {
    const hasActingPrincipalAuthority = req.user.role === 'Vice Principal'
      ? await checkActingPrincipalAuthority(pool, req.user.schoolId, req.user.id)
      : false
    return res.json({
      id: req.user.id,
      name: req.user.name,
      role: req.user.role,
      effectiveRoles: req.user.effectiveRoles,
      assignedRoles: req.user.assignedRoles,
      hasActingPrincipalAuthority,
    })
  } catch (error) {
    return next(error)
  }
})
router.post('/activate-role', authenticateUser, activateRole)
router.post('/logout', authenticateUser, logout)
router.post('/change-password', authenticateUser, changeTemporaryPassword)
router.get('/profile', authenticateUser, authorizeRoles(...staffRoles), getStaffProfile)
router.put('/profile', authenticateUser, authorizeRoles(...staffRoles), profileUpload.fields([
  { name: 'profilePhoto', maxCount: 1 },
  { name: 'profileSignature', maxCount: 1 },
]), updateStaffProfile)

export default router
