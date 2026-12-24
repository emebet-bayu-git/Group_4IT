import { Router } from 'express'
import multer from 'multer'
import path from 'node:path'
import { createDatabaseUploadStorage } from '../utils/uploadedFileStorage.js'
import { getPublicAnnouncement, getPublicHomeStats, listPublicAnnouncements } from '../controllers/publicHomeController.js'
import {
  createPublicContactMessage,
  getPublicAbout,
  getPublicContact,
} from '../controllers/publicInstitutionController.js'
import { createSupportTicket, listPublicRoles } from '../controllers/supportController.js'
import { listPublicServices } from '../controllers/publicServicesController.js'
import { assignRegistrarSections, bulkImportStudents, checkInRegistrarStudent, cleanupPrematureGrade10Sections, deleteStudent, downloadStudentImportTemplate, getAcademicOptions, getHomeImages, getPublicSchoolProfile, getRegistrarSectionAllocation, getStudent, getStudentProfile, getWorkspaceAcademicPeriod, listRegistrarReEnrollment, listStudents, previewRegistrarSections, previewStudentBulkImport, registerStudent, transferRegistrarStudent, unassignRegistrarSection, updateStudent, uploadHomeImage } from '../controllers/dashboardController.js'
import {
  deleteTeacherClassGrade,
  approveLeadershipSectionSubmission,
  getLeadershipSectionSubmission,
  getMyPermanentAcademicRecords,
  getRegistrarStudentAcademicRecords,
  getRegistrarResultTransferOptions,
  getRegistrarResultTransferStudentPeriods,
  sendRegistrarStudentResults,
  listRegistrarIncomingResultTransfers,
  deleteRegistrarIncomingResultTransfer,
  acceptRegistrarIncomingResultTransfer,
  saveRegistrarPriorSchoolTranscriptRecord,
  deleteRegistrarPriorSchoolTranscriptRecord,
  downloadRegistrarPriorSchoolTranscriptAttachment,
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
  authorizePrincipalOrActing,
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
  dispatchSupervisorTotalReport,
  generateSupervisorTotalReport,
  getSupervisorReportDispatch,
  getSupervisorReportOptions,
} from '../controllers/supervisorReportController.js'
import {
  createAcademicSection,
  getAcademicHomeroomTeacher,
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
import {
  getAttendanceReportOptions,
  getAttendanceRecords,
  getAttendanceOptions,
  getAttendanceRoster,
  getAttendanceReportSummary,
  getSubmittedAttendanceReports,
  saveDailyAttendance,
  submitAttendanceReport,
  updateAttendanceRecord,
} from '../controllers/attendanceController.js'
import {
  getStaffAttendanceOptions,
  getStaffAttendanceReport,
  getStaffAttendanceRoster,
  saveStaffDailyAttendance,
} from '../controllers/staffAttendanceController.js'
import {
  getTeacherAttendanceOptions,
  getTeacherAttendanceReports,
  getTeacherAttendanceRoster,
  saveTeacherAttendanceDraft,
  submitTeacherAttendanceReport,
} from '../controllers/teacherAttendanceController.js'
import {
  getClassScheduleApprovals,
  getClassScheduleOptions,
  getManagedClassSchedule,
  getMyClassSchedule,
  saveManagedClassSchedule,
  updateClassScheduleStatus,
} from '../controllers/classScheduleController.js'

const router = Router()

const upload = multer({
  storage: createDatabaseUploadStorage('uploads/gallery'),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (/^image\/(jpeg|png|webp)$/.test(file.mimetype)) callback(null, true)
    else callback(new Error('Only JPEG, PNG, and WebP images are allowed.'))
  },
})
const priorTranscriptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase()
    const allowed = new Map([
      ['.pdf', 'application/pdf'],
      ['.jpg', 'image/jpeg'],
      ['.jpeg', 'image/jpeg'],
      ['.png', 'image/png'],
    ])
    if (allowed.get(extension) === file.mimetype) return callback(null, true)
    const error = new Error('Attach a PDF, JPEG, or PNG transcript file.')
    error.status = 400
    return callback(error)
  },
})

router.get('/home-images', getHomeImages)
router.get('/home-stats', getPublicHomeStats)
router.get('/announcements', listPublicAnnouncements)
router.get('/announcements/:id', getPublicAnnouncement)
router.get('/public-roles', listPublicRoles)
router.get('/public/services', listPublicServices)
router.post('/support-tickets', createSupportTicket)
router.get('/public/about', getPublicAbout)
router.get('/public/contact', getPublicContact)
router.post('/public/contact-messages', createPublicContactMessage)
router.get('/school-profile', getPublicSchoolProfile)
router.get('/workspace-academic-period', authenticateUser, getWorkspaceAcademicPeriod)
router.get('/attendance/options', authenticateUser, authorizeRoles('Unit Leader', 'Teacher'), getAttendanceOptions)
router.get('/attendance/roster', authenticateUser, authorizeRoles('Unit Leader', 'Teacher'), getAttendanceRoster)
router.put('/attendance/daily', authenticateUser, authorizeRoles('Unit Leader', 'Teacher'), saveDailyAttendance)
router.get('/attendance/reports/summary', authenticateUser, authorizeRoles('Unit Leader'), getAttendanceReportSummary)
router.post('/attendance/reports', authenticateUser, authorizeRoles('Unit Leader'), submitAttendanceReport)
router.get('/attendance/records', authenticateUser, authorizeRoles('Unit Leader'), getAttendanceRecords)
router.put('/attendance/records', authenticateUser, authorizeRoles('Unit Leader'), updateAttendanceRecord)
router.get('/attendance/reports/options', authenticateUser, authorizeRoles('Unit Leader'), getAttendanceReportOptions)
router.get('/attendance/reports', authenticateUser, authorizeRoles('Unit Leader'), getSubmittedAttendanceReports)
router.get('/staff-attendance/options', authenticateUser, authorizeRoles('Unit Leader'), getStaffAttendanceOptions)
router.get('/staff-attendance/roster', authenticateUser, authorizeRoles('Unit Leader'), getStaffAttendanceRoster)
router.put('/staff-attendance/daily', authenticateUser, authorizeRoles('Unit Leader'), saveStaffDailyAttendance)
router.get('/staff-attendance/reports', authenticateUser, authorizeRoles('Unit Leader'), getStaffAttendanceReport)
router.get('/teacher-attendance/options', authenticateUser, authorizeRoles('Unit Leader', 'Teacher'), getTeacherAttendanceOptions)
router.get('/teacher-attendance/roster', authenticateUser, authorizeRoles('Unit Leader', 'Teacher'), getTeacherAttendanceRoster)
router.put('/teacher-attendance/daily', authenticateUser, authorizeRoles('Unit Leader', 'Teacher'), saveTeacherAttendanceDraft)
router.post('/teacher-attendance/submit', authenticateUser, authorizeRoles('Unit Leader', 'Teacher'), submitTeacherAttendanceReport)
router.get('/principal/teacher-attendance-reports', authenticateUser, authorizePrincipalOrActing, getTeacherAttendanceReports)
router.get('/school-admin/teacher-attendance-reports', authenticateUser, authorizeRoles('School Admin'), getTeacherAttendanceReports)
router.get('/class-schedules/my', authenticateUser, authorizeRoles('Teacher', 'Unit Leader', 'Student'), getMyClassSchedule)
router.get('/class-schedules/options', authenticateUser, authorizeRoles('Vice Principal', 'Principal', 'Teacher', 'Unit Leader', 'Student'), getClassScheduleOptions)
router.get('/class-schedules/section', authenticateUser, authorizeRoles('Vice Principal'), getManagedClassSchedule)
router.put('/class-schedules/sections/:sectionId', authenticateUser, authorizeRoles('Vice Principal'), saveManagedClassSchedule)
router.get('/class-schedules/approvals', authenticateUser, authorizePrincipalOrActing, getClassScheduleApprovals)
router.put('/class-schedules/:scheduleId/status', authenticateUser, authorizeRoles('Vice Principal', 'Principal'), updateClassScheduleStatus)
router.get('/academic-options', authenticateUser, authorizeRoles('Registrar'), getAcademicOptions)
router.get('/students/me', authenticateUser, getStudentProfile)
router.get('/teacher/classes', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), listTeacherClasses)
router.get('/vice-principal/academic-workspace', authenticateUser, authorizeRoles('Vice Principal'), getAcademicVicePrincipalWorkspace)
router.post('/vice-principal/sections', authenticateUser, authorizeRoles('Vice Principal'), createAcademicSection)
router.put('/vice-principal/sections/:sectionId/stream', authenticateUser, authorizeRoles('Vice Principal'), saveAcademicSectionStream)
router.put('/vice-principal/sections/:sectionId/subjects/:subjectId', authenticateUser, authorizeRoles('Vice Principal'), saveAcademicSubjectTeacher)
router.put('/vice-principal/sections/:sectionId/subjects/:subjectId/weekly-periods', authenticateUser, authorizeRoles('Vice Principal'), saveAcademicSubjectWeeklyPeriods)
router.get('/vice-principal/sections/:sectionId/homeroom', authenticateUser, authorizeRoles('Vice Principal', 'Principal', 'School Admin'), getAcademicHomeroomTeacher)
router.put('/vice-principal/sections/:sectionId/homeroom', authenticateUser, authorizeRoles('Vice Principal'), saveAcademicHomeroomTeacher)
router.get('/vice-principal/unit-leader-assignments', authenticateUser, authorizeRoles('Vice Principal'), listUnitLeaderAssignments)
router.post('/vice-principal/unit-leader-assignments', authenticateUser, authorizeRoles('Vice Principal'), createUnitLeaderAssignment)
router.put('/vice-principal/unit-leader-assignments/:id', authenticateUser, authorizeRoles('Vice Principal'), updateUnitLeaderAssignment)
router.delete('/vice-principal/unit-leader-assignments/:id', authenticateUser, authorizeRoles('Vice Principal'), deleteUnitLeaderAssignment)
router.get('/leadership/section-results', authenticateUser, authorizePrincipalOrActing, listLeadershipSectionSubmissions)
router.get('/leadership/section-results/:id', authenticateUser, authorizePrincipalOrActing, getLeadershipSectionSubmission)
router.post('/leadership/section-results/:id/approve', authenticateUser, authorizePrincipalOrActing, approveLeadershipSectionSubmission)
router.get('/result-approval/delegation', authenticateUser, authorizeRoles('Principal', 'School Admin'), getResultApprovalDelegation)
router.post('/result-approval/delegation', authenticateUser, authorizeRoles('Principal', 'School Admin'), grantResultApprovalDelegation)
router.delete('/result-approval/delegation/:id', authenticateUser, authorizeRoles('Principal', 'School Admin'), revokeResultApprovalDelegation)
router.get('/principal/overview', authenticateUser, authorizePrincipalOrActing, getPrincipalWorkspaceOverview)
router.get('/principal/promotion-status', authenticateUser, authorizePrincipalOrActing, getPrincipalPromotionStatus)
router.get('/supervisor/reports/options', authenticateUser, authorizeRoles('Supervisor'), getSupervisorReportOptions)
router.post('/supervisor/reports/total', authenticateUser, authorizeRoles('Supervisor'), generateSupervisorTotalReport)
router.post('/supervisor/reports/dispatches', authenticateUser, authorizeRoles('Supervisor'), dispatchSupervisorTotalReport)
router.get('/supervisor/reports/dispatches/:id', authenticateUser, authorizeRoles('Supervisor'), getSupervisorReportDispatch)
router.get('/student/report-card', authenticateUser, authorizeRoles('Student'), getStudentApprovedReportCard)
router.get('/student/academic-records', authenticateUser, authorizeRoles('Student'), getMyPermanentAcademicRecords)
router.get('/registrar/transcripts/search', authenticateUser, authorizeRoles('Registrar'), searchRegistrarTranscriptStudents)
router.get('/registrar/result-transfers/options', authenticateUser, authorizeRoles('Registrar'), getRegistrarResultTransferOptions)
router.get('/registrar/result-transfers/incoming', authenticateUser, authorizeRoles('Registrar'), listRegistrarIncomingResultTransfers)
router.delete('/registrar/result-transfers/:transferId', authenticateUser, authorizeRoles('Registrar'), deleteRegistrarIncomingResultTransfer)
router.get('/registrar/result-transfers/students/:studentId/periods', authenticateUser, authorizeRoles('Registrar'), getRegistrarResultTransferStudentPeriods)
router.post('/registrar/result-transfers', authenticateUser, authorizeRoles('Registrar'), sendRegistrarStudentResults)
router.get('/registrar/academic-records/:studentId', authenticateUser, authorizeRoles('Registrar'), getRegistrarStudentAcademicRecords)
router.put('/registrar/academic-records/:studentId/prior-records', authenticateUser, authorizeRoles('Registrar'), priorTranscriptUpload.single('attachment'), saveRegistrarPriorSchoolTranscriptRecord)
router.delete('/registrar/academic-records/:studentId/prior-records/:recordId', authenticateUser, authorizeRoles('Registrar'), deleteRegistrarPriorSchoolTranscriptRecord)
router.get('/registrar/prior-school-records/:recordId/attachment', authenticateUser, authorizeRoles('Registrar'), downloadRegistrarPriorSchoolTranscriptAttachment)
router.post('/registrar/students/:studentId/transfer-out', authenticateUser, authorizeRoles('Registrar'), markRegistrarStudentTransferredOut)
router.get('/registrar/section-allocation', authenticateUser, authorizeRoles('Registrar'), getRegistrarSectionAllocation)
router.post('/registrar/section-allocation/preview', authenticateUser, authorizeRoles('Registrar'), previewRegistrarSections)
router.post('/registrar/assign-sections', authenticateUser, authorizeRoles('Registrar'), assignRegistrarSections)
router.post('/registrar/section-allocation/:studentId/transfer', authenticateUser, authorizeRoles('Registrar'), transferRegistrarStudent)
router.post('/registrar/section-allocation/:studentId/unassign', authenticateUser, authorizeRoles('Registrar'), unassignRegistrarSection)
router.post('/registrar/section-allocation/cleanup-premature', authenticateUser, authorizeRoles('Registrar'), cleanupPrematureGrade10Sections)
router.get('/admin/unit-leader-assignments', authenticateUser, authorizeRoles('School Admin'), listUnitLeaderAssignments)
router.post('/admin/unit-leader-assignments', authenticateUser, authorizeRoles('School Admin'), createUnitLeaderAssignment)
router.put('/admin/unit-leader-assignments/:id', authenticateUser, authorizeRoles('School Admin'), updateUnitLeaderAssignment)
router.delete('/admin/unit-leader-assignments/:id', authenticateUser, authorizeRoles('School Admin'), deleteUnitLeaderAssignment)
router.get('/registrar/re-enrollment', authenticateUser, authorizeRoles('Registrar'), listRegistrarReEnrollment)
router.post('/registrar/re-enrollment/:id/check-in', authenticateUser, authorizeRoles('Registrar'), checkInRegistrarStudent)
router.get('/unit-leader/sections', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), listUnitLeaderSections)
router.get('/unit-leader/sections/:id/results', authenticateUser, authorizeRoles('Teacher', 'Unit Leader'), getUnitLeaderSectionResults)
router.post('/unit-leader/sections/:id/subjects/:assignmentId/return', authenticateUser, authorizeRoles('Unit Leader'), returnUnitLeaderSubject)
router.post('/unit-leader/sections/:id/submit', authenticateUser, authorizeRoles('Unit Leader'), submitUnitLeaderSectionResults)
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
    else callback(Object.assign(new Error('Choose an .xlsx or .csv file.'), { status: 400 }))
  },
})
router.get('/students/bulk-template', authenticateUser, authorizeRoles('Registrar'), downloadStudentImportTemplate)
router.post('/students/bulk-preview', authenticateUser, authorizeRoles('Registrar'), studentBulkUpload.single('file'), previewStudentBulkImport)
router.post('/students/bulk-import', authenticateUser, authorizeRoles('Registrar'), studentBulkUpload.single('file'), bulkImportStudents)
const studentPhotoUpload = multer({
  storage: createDatabaseUploadStorage('uploads/students'),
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
router.post('/registrar/result-transfers/:transferId/accept', authenticateUser, authorizeRoles('Registrar'), studentPhotoFields, attachStudentPhotos, acceptRegistrarIncomingResultTransfer)
router.post('/students', authenticateUser, authorizeRoles('Registrar'), studentPhotoFields, attachStudentPhotos, registerStudent)
router.get('/students/:id', authenticateUser, authorizeRoles('School Admin', 'Registrar'), getStudent)
router.put('/students/:id', authenticateUser, authorizeRoles('Registrar'), studentPhotoFields, attachStudentPhotos, updateStudent)
router.delete('/students/:id', authenticateUser, authorizeRoles('Registrar'), deleteStudent)
router.post('/admin/upload-image', requireSchoolAdmin, upload.single('image'), uploadHomeImage)

export default router
