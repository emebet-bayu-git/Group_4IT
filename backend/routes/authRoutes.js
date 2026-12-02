import { Router } from 'express'
import multer from 'multer'
import { activateRole, changeTemporaryPassword, login, logout } from '../controllers/authController.js'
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
    const acceptedTypes = file.fieldname === 'profileSignature'
      ? ['image/jpeg', 'image/png', 'image/webp']
      : ['image/jpeg', 'image/png']
    if (acceptedTypes.includes(file.mimetype)) return callback(null, true)
    const error = new Error(file.fieldname === 'profileSignature'
      ? 'Staff signatures must be JPEG, PNG, or WebP images.'
      : 'Profile photos must be JPEG or PNG images.')
    error.status = 400
    return callback(error)
  },
})

router.post('/login', login)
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
