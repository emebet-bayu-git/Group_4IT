import { Router } from 'express'
import multer from 'multer'
import { activateRole, changeTemporaryPassword, login, logout } from '../controllers/authController.js'
import { getStaffProfile, updateStaffProfile } from '../controllers/profileController.js'
import { authenticateUser, authorizeRoles } from '../middleware/authMiddleware.js'

const router = Router()
const staffRoles = ['Super Admin', 'School Admin', 'Registrar', 'Principal', 'Vice Principal', 'Supervisor', 'Unit Leader', 'Teacher']
const profilePhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (['image/jpeg', 'image/png'].includes(file.mimetype)) return callback(null, true)
    const error = new Error('Profile photos must be JPEG or PNG images.')
    error.status = 400
    return callback(error)
  },
})

router.post('/login', login)
router.get('/me', authenticateUser, (req, res) => res.json({
  id: req.user.id,
  name: req.user.name,
  role: req.user.role,
  effectiveRoles: req.user.effectiveRoles,
  assignedRoles: req.user.assignedRoles,
}))
router.post('/activate-role', authenticateUser, activateRole)
router.post('/logout', authenticateUser, logout)
router.post('/change-password', authenticateUser, changeTemporaryPassword)
router.get('/profile', authenticateUser, authorizeRoles(...staffRoles), getStaffProfile)
router.put('/profile', authenticateUser, authorizeRoles(...staffRoles), profilePhotoUpload.single('profilePhoto'), updateStaffProfile)

export default router
