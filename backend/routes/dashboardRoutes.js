import { Router } from 'express'
import multer from 'multer'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assignRegistrarSections, bulkImportStudents, checkInRegistrarStudent, cleanupPrematureGrade10Sections, deleteStudent, downloadStudentImportTemplate, getAcademicOptions, getHomeImages, getPublicSchoolProfile, getRegistrarSectionAllocation, getStudent, getStudentProfile, getWorkspaceAcademicPeriod, listRegistrarReEnrollment, listStudents, previewRegistrarSections, registerStudent, transferRegistrarStudent, unassignRegistrarSection, updateStudent, uploadHomeImage } from '../controllers/dashboardController.js'
import {
  deleteTeacherClassGrade,
  approveLeadershipSectionSubmission,
  getLeadershipSectionSubmission,
  getMyPermanentAcademicRecords,
  getRegistrarStudentAcademicRecords,
  getStudentApprovedReportCard,
  searchRegistrarTranscriptStudents,
  getRegistrarSectionSubmission,
  getRegistrarSectionReportCards,
  returnRegistrarSectionSubmission,
  submitRegistrarSectionSubmission,
  getTeacherAdvisorSectionResults,
  getTeacherClassGrades,
  markRegistrarStudentTransferredOut,
  listRegistrarSectionSubmissions,
  listLeadershipSectionSubmissions,
  listTeacherAdvisorSections,
  listTeacherClasses,
  listUnitLeaderSections,
  getUnitLeaderSectionResults,
  returnUnitLeaderSubject,
  submitUnitLeaderSectionResults,
  publishRegistrarSectionSubmission,
  saveTeacherClassGrades,
  submitTeacherClassGrades,
  submitTeacherAdvisorSectionResults,
} from '../controllers/teacherController.js'
import {
  getResultApprovalDelegation,
  grantResultApprovalDelegation,
  revokeResultApprovalDelegation,
} from '../controllers/resultApprovalController.js'
import { authenticateUser, authorizeRoles, requireSchoolAdmin } from '../middleware/authMiddleware.js'
import {
  getPrincipalPromotionStatus,
  getPrincipalWorkspaceOverview,
} from '../controllers/principalController.js'
import {
  createAcademicSection,
  getAcademicVicePrincipalWorkspace,
  saveAcademicSectionStream,
  saveAcademicHomeroomTeacher,
  saveAcademicSubjectWeeklyPeriods,
  saveAcademicSubjectTeacher,
} from '../controllers/academicVicePrincipalController.js'
import {
  createUnitLeaderAssignment,
  deleteUnitLeaderAssignment,
  listUnitLeaderAssignments,
  updateUnitLeaderAssignment,
} from '../controllers/unitLeaderAssignmentController.js'

const router = Router()
const directory = path.dirname(fileURLToPath(import.meta.url))
const uploadDirectory = path.resolve(directory, '../../uploads/gallery')
fs.mkdirSync(uploadDirectory, { recursive: true })

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, uploadDirectory),
  filename: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase()
    callback(null, `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${extension}`)
  },
})
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (/^image\/(jpeg|png|webp)$/.test(file.mimetype)) callback(null, true)
    else callback(new Error('Only JPEG, PNG, and WebP images are allowed.'))
  },
})

router.get('/home-images', getHomeImages)
router.get('/school-profile', getPublicSchoolProfile)
router.get('/workspace-academic-period', authenticateUser, getWorkspaceAcademicPeriod)
router.get('/academic-options', authenticateUser, authorizeRoles('Registrar'), getAcademicOptions)
router.get('/students/me', authenticateUser, getStudentProfile)
router.get('/teacher/classes', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), listTeacherClasses)
router.get('/vice-principal/academic-workspace', authenticateUser, authorizeRoles('Vice Principal'), getAcademicVicePrincipalWorkspace)
router.post('/vice-principal/sections', authenticateUser, authorizeRoles('Vice Principal'), createAcademicSection)
router.put('/vice-principal/sections/:sectionId/stream', authenticateUser, authorizeRoles('Vice Principal'), saveAcademicSectionStream)
router.put('/vice-principal/sections/:sectionId/subjects/:subjectId', authenticateUser, authorizeRoles('Vice Principal'), saveAcademicSubjectTeacher)
router.put('/vice-principal/sections/:sectionId/subjects/:subjectId/weekly-periods', authenticateUser, authorizeRoles('Vice Principal'), saveAcademicSubjectWeeklyPeriods)
router.put('/vice-principal/sections/:sectionId/homeroom', authenticateUser, authorizeRoles('Vice Principal'), saveAcademicHomeroomTeacher)
router.get('/vice-principal/unit-leader-assignments', authenticateUser, authorizeRoles('Vice Principal'), listUnitLeaderAssignments)
router.post('/vice-principal/unit-leader-assignments', authenticateUser, authorizeRoles('Vice Principal'), createUnitLeaderAssignment)
router.put('/vice-principal/unit-leader-assignments/:id', authenticateUser, authorizeRoles('Vice Principal'), updateUnitLeaderAssignment)
router.delete('/vice-principal/unit-leader-assignments/:id', authenticateUser, authorizeRoles('Vice Principal'), deleteUnitLeaderAssignment)
router.get('/leadership/section-results', authenticateUser, authorizeRoles('Principal', 'Vice Principal'), listLeadershipSectionSubmissions)
router.get('/leadership/section-results/:id', authenticateUser, authorizeRoles('Principal', 'Vice Principal'), getLeadershipSectionSubmission)
router.post('/leadership/section-results/:id/approve', authenticateUser, authorizeRoles('Principal', 'Vice Principal'), approveLeadershipSectionSubmission)
router.get('/result-approval/delegation', authenticateUser, authorizeRoles('Principal', 'School Admin'), getResultApprovalDelegation)
router.post('/result-approval/delegation', authenticateUser, authorizeRoles('Principal', 'School Admin'), grantResultApprovalDelegation)
router.delete('/result-approval/delegation/:id', authenticateUser, authorizeRoles('Principal', 'School Admin'), revokeResultApprovalDelegation)
router.get('/principal/overview', authenticateUser, authorizeRoles('Principal'), getPrincipalWorkspaceOverview)
router.get('/principal/promotion-status', authenticateUser, authorizeRoles('Principal'), getPrincipalPromotionStatus)
router.get('/student/report-card', authenticateUser, authorizeRoles('Student'), getStudentApprovedReportCard)
router.get('/student/academic-records', authenticateUser, authorizeRoles('Student'), getMyPermanentAcademicRecords)
router.get('/registrar/transcripts/search', authenticateUser, authorizeRoles('Registrar'), searchRegistrarTranscriptStudents)
router.get('/registrar/academic-records/:studentId', authenticateUser, authorizeRoles('Registrar'), getRegistrarStudentAcademicRecords)
router.post('/registrar/students/:studentId/transfer-out', authenticateUser, authorizeRoles('Registrar'), markRegistrarStudentTransferredOut)
router.get('/registrar/section-allocation', authenticateUser, authorizeRoles('Registrar'), getRegistrarSectionAllocation)
router.post('/registrar/section-allocation/preview', authenticateUser, authorizeRoles('Registrar'), previewRegistrarSections)
router.post('/registrar/assign-sections', authenticateUser, authorizeRoles('Registrar'), assignRegistrarSections)
router.post('/registrar/section-allocation/:studentId/transfer', authenticateUser, authorizeRoles('Registrar'), transferRegistrarStudent)
router.post('/registrar/section-allocation/:studentId/unassign', authenticateUser, authorizeRoles('Registrar'), unassignRegistrarSection)
router.post('/registrar/section-allocation/cleanup-premature', authenticateUser, authorizeRoles('Registrar'), cleanupPrematureGrade10Sections)
router.get('/registrar/re-enrollment', authenticateUser, authorizeRoles('Registrar'), listRegistrarReEnrollment)
router.post('/registrar/re-enrollment/:id/check-in', authenticateUser, authorizeRoles('Registrar'), checkInRegistrarStudent)
router.get('/unit-leader/sections', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), listUnitLeaderSections)
router.get('/unit-leader/sections/:id/results', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), getUnitLeaderSectionResults)
router.post('/unit-leader/sections/:id/subjects/:assignmentId/return', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), returnUnitLeaderSubject)
router.post('/unit-leader/sections/:id/submit', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), submitUnitLeaderSectionResults)
router.get('/teacher/classes/:id/grades', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), getTeacherClassGrades)
router.put('/teacher/classes/:id/grades', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), saveTeacherClassGrades)
router.post('/teacher/classes/:id/submit', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), submitTeacherClassGrades)
router.delete('/teacher/classes/:id/grades/:studentId', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), deleteTeacherClassGrade)
router.get('/registrar/section-results', authenticateUser, authorizeRoles('Registrar'), listRegistrarSectionSubmissions)
router.get('/registrar/section-results/:id', authenticateUser, authorizeRoles('Registrar'), getRegistrarSectionSubmission)
router.get('/registrar/section-results/:id/report-cards', authenticateUser, authorizeRoles('Registrar'), getRegistrarSectionReportCards)
router.post('/registrar/section-results/:id/submit-to-principal', authenticateUser, authorizeRoles('Registrar'), submitRegistrarSectionSubmission)
router.post('/registrar/section-results/:id/return-for-correction', authenticateUser, authorizeRoles('Registrar'), returnRegistrarSectionSubmission)
router.post('/registrar/section-results/:id/publish', authenticateUser, authorizeRoles('Registrar'), publishRegistrarSectionSubmission)
router.get('/students', authenticateUser, authorizeRoles('School Admin', 'Registrar'), listStudents)
const studentBulkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (/\.(xlsx|csv)$/i.test(file.originalname)) callback(null, true)
    else callback(new Error('Choose an .xlsx or .csv file.'))
  },
})
router.get('/students/bulk-template', authenticateUser, authorizeRoles('Registrar'), downloadStudentImportTemplate)
router.post('/students/bulk-import', authenticateUser, authorizeRoles('Registrar'), studentBulkUpload.single('file'), bulkImportStudents)
const studentPhotoDirectory = path.resolve(directory, '../../uploads/students')
fs.mkdirSync(studentPhotoDirectory, { recursive: true })
const studentPhotoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, studentPhotoDirectory),
    filename: (_req, file, callback) => {
      const extension = path.extname(file.originalname).toLowerCase()
      callback(null, `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${extension}`)
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, callback) => {
    if (/^image\/(jpeg|png|webp)$/.test(file.mimetype)) callback(null, true)
    else callback(new Error('Student photos must be JPEG, PNG, or WebP images.'))
  },
})
const studentPhotoFields = studentPhotoUpload.fields([
  { name: 'photo', maxCount: 1 },
  { name: 'parent_photo', maxCount: 1 },
  { name: 'parentPhoto', maxCount: 1 },
])
const attachStudentPhotos = (req, _res, next) => {
  req.file = req.files?.photo?.[0] || null
  req.parentPhotoFile = req.files?.parent_photo?.[0] || req.files?.parentPhoto?.[0] || null
  next()
}
router.post('/students', authenticateUser, authorizeRoles('Registrar'), studentPhotoFields, attachStudentPhotos, registerStudent)
router.get('/students/:id', authenticateUser, authorizeRoles('School Admin', 'Registrar'), getStudent)
router.put('/students/:id', authenticateUser, authorizeRoles('Registrar'), studentPhotoFields, attachStudentPhotos, updateStudent)
router.delete('/students/:id', authenticateUser, authorizeRoles('Registrar'), deleteStudent)
router.post('/admin/upload-image', requireSchoolAdmin, upload.single('image'), uploadHomeImage)

export default router
