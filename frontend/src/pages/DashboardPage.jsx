import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import AdminDashboard from '../components/AdminDashboard.jsx'
import AdminWorkspace from '../components/AdminWorkspace.jsx'
import AcademicInfrastructureView from '../components/AcademicInfrastructureView.jsx'
import RoleAssignView from '../components/RoleAssignView.jsx'
import DashboardLayout, { getDashboardMenuItems } from '../components/DashboardLayout.jsx'
import ReportCardView from '../components/ReportCardView.jsx'
import StudentDashboard from '../components/StudentDashboard.jsx'
import StudentList from '../components/StudentList.jsx'
import SchoolStaffOversightView from '../components/SchoolStaffOversightView.jsx'
import TeacherDashboard from '../components/TeacherDashboard.jsx'
import GradeEntryView from '../components/GradeEntryView.jsx'
import TranscriptView from '../components/TranscriptView.jsx'
import RegistrarTransferResultsView from '../components/RegistrarTransferResultsView.jsx'
import RegistrarResultsView from '../components/RegistrarResultsView.jsx'
import RegistrarDashboard from '../components/RegistrarDashboard.jsx'
import LeadershipResultsView from '../components/LeadershipResultsView.jsx'
import PrincipalWorkspaceOverview from '../components/PrincipalWorkspaceOverview.jsx'
import PrincipalPromotionStatusView from '../components/PrincipalPromotionStatusView.jsx'
import SectionAllocationView from '../components/SectionAllocationView.jsx'
import UnitLeaderAssignmentView from '../components/UnitLeaderAssignmentView.jsx'
import ReEnrollmentView from '../components/ReEnrollmentView.jsx'
import AcademicVicePrincipalWorkspace from '../components/AcademicVicePrincipalWorkspace.jsx'
import UnitLeaderResultsView from '../components/UnitLeaderResultsView.jsx'
import AttendanceView from '../components/AttendanceView.jsx'
import AttendanceReportsView from '../components/AttendanceReportsView.jsx'
import TeacherAttendanceView, { TeacherAttendanceReportsView } from '../components/TeacherAttendanceView.jsx'
import SupervisorTotalReportsView from '../components/SupervisorTotalReportsView.jsx'
import {
  ClassScheduleApprovalView,
  ClassScheduleManagementView,
  MyClassScheduleView,
} from '../components/ClassScheduleViews.jsx'
import RegisterStaffView from '../components/RegisterStaffView.jsx'
import { readSessionToken, updateSessionActingPrincipalAuthority } from './LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { useAcademicContext } from '../contexts/AcademicContext.jsx'
import { normalizeRole } from '../../../shared/roles.js'

const taskDetails = {
  'Super Admin': {
    schools: ['Register School', 'Manage registered schools and add new institutions.'],
    'all-users': ['Register School Admin', 'Create a new School Admin account and assign it to an active school.'],
    'view-users': ['View Users', 'View School Admin accounts and their assigned schools.'],
    'system-access': ['System Enable/Disable', 'Control system-wide settings and administrative features.'],
    'audit-logs': ['System Security & Audit Logs', 'Inspect system-wide audit activity and security events.'],
  },
  'School Admin': {
    'academic-infrastructure': ['Academic Infrastructure', 'Manage semesters, grade levels, and sections for this school.'],
    'teacher-attendance-reports': ['Teacher Attendance Reports', 'Review submitted daily teacher attendance reports for this school.'],
    'subject-register': ['Subject Register', 'Register and manage subjects for each grade in your school curriculum.'],
    'school-profile': ['School Profile & Metadata', 'Manage school stamp, header, and profile information.'],
    'staff-registration': ['Register School Staff', ''],
    'staff-oversight': ['School Staff Oversight', 'Review staff and operational assignments for this school.'],
    'role-assign': ['Role Assign', 'Assign school leadership roles to teachers and registrars.'],
    'student-rosters': ['Student Rosters', 'Review roster and enrollment status for this school only.'],
  },
  Admin: {},
  Registrar: {},
  Teacher: {
    schedule: ['Class Schedule', 'View your teaching timetable for the active semester.'],
    'grade-entry': ['Marks Entry', 'Enter and review marks for your assigned classes.'],
    roster: ['Student Roster', 'View students assigned to your classes.'],
    'section-results': ['Section Results Review', 'Review marks for every subject in your homeroom section and submit them to the Registrar.'],
  },
  Principal: {
    overview: ['Leadership Overview', 'Review your school leadership responsibilities.'],
    'promotion-status': ['Pass & Fail Students', 'Review annual promotion decisions and subject pass rates for your school.'],
    'subject-overview': ['Subject Pass & Fail Overview', 'Review pass and fail rates for every school subject.'],
    'leadership-results': ['Review Student Results', 'Review and approve submitted student results.'],
    'schedule-approval': ['Class Schedule Approval', 'Review and publish timetable drafts for your school.'],
    'teacher-attendance-reports': ['Teacher Attendance Reports', 'Review submitted daily teacher attendance reports for this school.'],
  },
  'Vice Principal': {
    overview: ['Academic Overview', 'Review section coverage, curriculum assignment gaps, homeroom allocation, and teacher period loads.'],
    'teacher-assignments': ['View Teacher Assignments', 'Assign qualified teachers to required curriculum subjects in each active section.'],
    'subject-assignments': ['Subject Assignment', 'Assign a teacher to each curriculum subject for the selected class.'],
    'class-schedule-management': ['Class Schedule Management', 'Build draft timetables for sections and academic periods.'],
    'teacher-workloads': ['Teacher Workload & Schedule Overview', 'Review weekly teacher loads and section subject assignments.'],
    'leadership-results': ['Review Student Results', 'Review and approve submitted student results.'],
    'acting-principal-overview': ['Leadership Overview', 'Review school leadership information while acting under delegated Principal authority.'],
    'promotion-status': ['Pass & Fail Students', 'Review annual promotion decisions and subject pass rates for your school.'],
    'subject-overview': ['Subject Pass & Fail Overview', 'Review pass and fail rates for every school subject.'],
  },
  Supervisor: {
    overview: ['Leadership Overview', 'Review live school, student, pass-rate, and dispatch totals in your assigned region.'],
    'total-reports': ['Total Reports & Analytics', 'Review regional enrollment, attendance, and academic outcomes.'],
    'generate-total-report': ['Generate Total Report', 'Choose the reporting scope and academic period.'],
    'report-pdf': ['PDF Export & Download', 'Open a print-ready report and save it as a PDF.'],
    'dispatch-reports': ['Dispatch Reports', 'Send reports, review saved dispatch history, and re-download report snapshots.'],
  },
  'Unit Leader': {
    overview: ['Unit Leadership Overview', 'Review and support the classes assigned to your unit.'],
    attendance: ['Student Attendance', 'Record daily attendance for your assigned sections and monitor unauthorized absences.'],
    'staff-attendance': ['Teacher Attendance', 'Record teacher roll-call and monitor consecutive unauthorized absences.'],
    'assigned-classes': ['Assigned Classes & Grades', 'View the classes, grades, and subjects assigned to you.'],
    'student-list': ['Student List', 'View students in one of your assigned classes.'],
    'submit-marks': ['Submit Marks', 'Review and submit marks to the Registrar.'],
    'received-results': ['Section Results Review & Submission', 'Review marks for every subject in your assigned section and submit them to the Registrar.'],
    'attendance-reports': ['Submitted Attendance Reports', 'Inspect submitted monthly and semester attendance summaries.'],
  },
  Student: {
    schedule: ['Class Schedule', 'Check your classes and daily schedule.'],
  },
}

function TaskPlaceholder({ role, task, t }) {
  const detail = taskDetails[role]?.[task]
  if (!detail) return null

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-panel">
      <p className="text-sm font-semibold text-primary-700">{t('{role} workspace', { role: t(role) })}</p>
      <h1 className="mt-1 text-2xl font-bold text-slate-900">{t(detail[0])}</h1>
      <p className="mt-2 text-sm text-slate-600">{t(detail[1])}</p>
      <p className="mt-6 rounded-md bg-slate-50 p-4 text-sm leading-6 text-slate-600">
        {t('This task is ready to connect to the school records service.')}
      </p>
    </section>
  )
}

export default function DashboardPage({ user, onLogout, onUserUpdated, onRoleChange }) {
  const { t } = useTranslation()
  const { period: activeAcademicPeriod, loading: academicPeriodLoading } = useAcademicContext()
  const sessionRole = normalizeRole(user.role || user.systemRole) || user.role || user.systemRole
  const assignedRoles = Array.isArray(user.assignedRoles)
    ? [...new Set(user.assignedRoles.map(normalizeRole).filter(Boolean))]
    : []
  const hasTeacherUnitLeaderRoles = assignedRoles.includes('Teacher') && assignedRoles.includes('Unit Leader')
  const role = hasTeacherUnitLeaderRoles
    ? 'Teacher'
    : assignedRoles.includes(sessionRole) ? sessionRole : assignedRoles[0] || sessionRole
  const [hasActingPrincipalAuthority, setHasActingPrincipalAuthority] = useState(false)
  const [hasActiveUnitLeaderAssignment, setHasActiveUnitLeaderAssignment] = useState(false)
  const [isHomeroomTeacher, setIsHomeroomTeacher] = useState(false)
  const assignmentAcademicYearId = useRef(activeAcademicPeriod?.academicYearId ?? null)
  const [activeTask, setActiveTask] = useState(() => getDashboardMenuItems(role)[0]?.id || 'overview')
  const [studentProfile, setStudentProfile] = useState(null)
  const [studentProfileError, setStudentProfileError] = useState('')
  const [selectedTeacherClassId, setSelectedTeacherClassId] = useState('')
  const [dashboardStats, setDashboardStats] = useState(null)
  const [dashboardStatsLoading, setDashboardStatsLoading] = useState(false)
  const [dashboardStatsError, setDashboardStatsError] = useState('')
  useEffect(() => {
    let active = true
    if (assignmentAcademicYearId.current !== activeAcademicPeriod?.academicYearId) {
      assignmentAcademicYearId.current = activeAcademicPeriod?.academicYearId ?? null
      setHasActiveUnitLeaderAssignment(false)
      setIsHomeroomTeacher(false)
    }
    if (role !== 'Teacher' || academicPeriodLoading || !activeAcademicPeriod?.academicYearId) {
      return () => { active = false }
    }

    const headers = {
      Authorization: `Bearer ${readSessionToken()}`,
      'X-Academic-Year-Id': String(activeAcademicPeriod.academicYearId),
      ...(activeAcademicPeriod.semesterId
        ? { 'X-Academic-Semester-Id': String(activeAcademicPeriod.semesterId) }
        : {}),
    }
    axios.get('/api/unit-leader/sections', { headers }).then(async ({ data }) => {
      if (typeof data?.hasActiveUnitLeaderAssignment !== 'boolean') {
        throw new Error('The Unit Leader assignment response is invalid.')
      }
      if (typeof data?.isHomeroomTeacher !== 'boolean') {
        throw new Error('The homeroom assignment response is invalid.')
      }
      if (!active) return
      const activeUnitLeaderAssignment = data.hasActiveUnitLeaderAssignment
      setHasActiveUnitLeaderAssignment(activeUnitLeaderAssignment)
      setIsHomeroomTeacher(data.isHomeroomTeacher)
      if (activeUnitLeaderAssignment && sessionRole === 'Teacher') {
        if (!onRoleChange) throw new Error('Unable to activate Unit Leader access for the selected assignment.')
        await onRoleChange('Unit Leader', activeAcademicPeriod, assignedRoles)
      }
    }).catch((error) => {
      if (!active) return
      toast.error(t(error.response?.data?.message || error.message || 'Unable to verify your teaching assignments.'), {
        id: 'teacher-unit-leader-assignment-load',
      })
    })
    return () => { active = false }
  }, [
    academicPeriodLoading,
    activeAcademicPeriod?.academicYearId,
    activeAcademicPeriod?.semesterId,
    assignedRoles.join('|'),
    onRoleChange,
    role,
    sessionRole,
    t,
  ])
  useEffect(() => {
    if (role !== 'Vice Principal') {
      setHasActingPrincipalAuthority(false)
      return undefined
    }

    let active = true
    let pending = false
    let failureLogged = false
    const refreshAuthority = async () => {
      if (!active || pending || document.visibilityState === 'hidden') return
      pending = true
      try {
        const headers = {
          Authorization: `Bearer ${readSessionToken()}`,
          ...(activeAcademicPeriod?.academicYearId
            ? { 'X-Academic-Year-Id': String(activeAcademicPeriod.academicYearId) }
            : {}),
          ...(activeAcademicPeriod?.semesterId
            ? { 'X-Academic-Semester-Id': String(activeAcademicPeriod.semesterId) }
            : {}),
        }
        const { data } = await axios.get('/api/auth/me', { headers })
        if (typeof data?.hasActingPrincipalAuthority !== 'boolean') {
          throw new Error('The session response is missing Acting Principal authority status.')
        }
        if (!active) return
        setHasActingPrincipalAuthority(data.hasActingPrincipalAuthority)
        updateSessionActingPrincipalAuthority(data.hasActingPrincipalAuthority)
        failureLogged = false
      } catch (error) {
        if (active) {
          setHasActingPrincipalAuthority(false)
          updateSessionActingPrincipalAuthority(false)
        }
        if (active && !failureLogged) {
          console.error('Unable to refresh Acting Principal authority:', {
            status: error.response?.status,
            message: error.message,
          })
          failureLogged = true
        }
      } finally {
        pending = false
      }
    }

    refreshAuthority()
    const interval = window.setInterval(refreshAuthority, 2000)
    window.addEventListener('focus', refreshAuthority)
    document.addEventListener('visibilitychange', refreshAuthority)
    return () => {
      active = false
      window.clearInterval(interval)
      window.removeEventListener('focus', refreshAuthority)
      document.removeEventListener('visibilitychange', refreshAuthority)
    }
  }, [activeAcademicPeriod?.academicYearId, activeAcademicPeriod?.semesterId, role])

  const handleActingPrincipalAuthorityLost = () => {
    setHasActingPrincipalAuthority(false)
    updateSessionActingPrincipalAuthority(false)
  }

  const refreshDashboardStats = async () => {
    setDashboardStatsLoading(true)
    setDashboardStatsError('')
    try {
      const { data } = await axios.get('/api/admin/dashboard-stats', {
        headers: { Authorization: `Bearer ${readSessionToken()}` },
      })
      setDashboardStats(data)
    } catch (error) {
      setDashboardStatsError(error.response?.data?.message || 'Unable to load school overview statistics.')
    }
    setDashboardStatsLoading(false)
  }
  const refreshAcademicConfiguration = () => refreshDashboardStats()
  const roleTasks = getDashboardMenuItems(
    role,
    hasActiveUnitLeaderAssignment,
    isHomeroomTeacher
  )
  const initialTask = roleTasks[0]?.id || 'overview'
  const legacyTask = role === 'Vice Principal'
    && activeTask === 'homeroom-management'
    ? 'subject-assignments'
    : activeTask
  const currentTask = roleTasks.some((item) => item.id === legacyTask) ? legacyTask : initialTask
  const navigateTask = (task) => {
    const nextTask = role === 'Vice Principal'
      && task === 'homeroom-management'
      ? 'subject-assignments'
      : task
    if (roleTasks.some((item) => item.id === nextTask)) setActiveTask(nextTask)
  }
  useEffect(() => {
    if (activeTask !== currentTask) setActiveTask(currentTask)
  }, [activeTask, currentTask])
  useEffect(() => {
    if (role !== 'School Admin') {
      setDashboardStats(null)
      return undefined
    }
    refreshDashboardStats()
    return undefined
  }, [role])
  useEffect(() => {
    if (role !== 'Student') return undefined
    let active = true
    axios.get('/api/students/me', {
      headers: { Authorization: `Bearer ${readSessionToken()}` },
    }).then(({ data }) => {
      if (active) setStudentProfile({ ...data, rollNumber: String(data.id) })
    }).catch((error) => {
      if (active) {
        const message = error.response?.data?.message || 'Unable to load your student profile.'
        setStudentProfileError(message)
        toast.error(t(message))
      }
    })
    return () => { active = false }
  }, [role])
  const saveStudent = async (student) => {
    const formData = new FormData()
    Object.entries(student).forEach(([key, value]) => {
      if (key === 'photoFile') {
        if (value) formData.append('photo', value)
      } else if (key === 'parentPhoto') {
        if (value) formData.append('parent_photo', value)
      } else {
        formData.append(key, value)
      }
    })
    const { data } = await axios.post('/api/students', formData, {
      headers: { Authorization: `Bearer ${readSessionToken()}` },
    })
    return data
  }

  let content = <TaskPlaceholder role={role} task={currentTask} t={t} />

  if (role === 'Super Admin') {
    if (currentTask === 'overview') {
      content = <AdminWorkspace activeTask="overview" user={user} />
    } else if (currentTask === 'schools' || currentTask === 'all-users' || currentTask === 'view-users' || currentTask === 'system-access' || currentTask === 'audit-logs') {
      content = <AdminWorkspace activeTask={currentTask} user={user} />
    }
  } else if (role === 'School Admin') {
    if (currentTask === 'teacher-attendance-reports') {
      content = <TeacherAttendanceReportsView audience="school-admin" />
    } else if (currentTask === 'overview') {
      content = <AdminDashboard
        stats={dashboardStats}
        loading={dashboardStatsLoading}
        error={dashboardStatsError}
      />
    } else if (currentTask === 'role-assign') {
      content = <RoleAssignView />
    } else if (currentTask === 'student-rosters') {
      content = <StudentList viewOnly canResetPasswords />
    } else if (currentTask === 'staff-oversight') {
      content = <SchoolStaffOversightView />
    } else if (currentTask === 'academic-infrastructure') {
      content = <AcademicInfrastructureView onConfigurationChange={refreshAcademicConfiguration} />
    } else if (currentTask === 'subject-register') {
      content = <AcademicVicePrincipalWorkspace view="subject-register" curriculumApiBase="/api/admin" />
    } else if (currentTask === 'staff-registration' || currentTask === 'school-profile') {
      content = currentTask === 'staff-registration'
        ? <RegisterStaffView />
        : <AdminWorkspace activeTask={currentTask} user={user} />
    }
  } else if (role === 'Admin') {
    if (currentTask === 'overview') {
      content = <AdminDashboard />
    } else if (currentTask === 'students') {
      content = <StudentList viewOnly />
    } else if (currentTask === 'system-access') {
      content = <AdminWorkspace activeTask={currentTask} user={user} />
    }
  } else if (role === 'Registrar') {
    if (currentTask === 'overview') {
      content = <RegistrarDashboard onNavigate={navigateTask} />
    } else if (currentTask === 'student-records') {
      content = <StudentList onRegisterStudent={saveStudent} onAction={(action, student) => window.alert(`${action}: ${student.name}`)} />
    } else if (currentTask === 're-enrollment') {
      content = <ReEnrollmentView />
    } else if (currentTask === 'section-allocation') {
      content = <SectionAllocationView />
    } else if (currentTask === 'transcripts') {
      content = <TranscriptView onBack={() => navigateTask('overview')} registrarMode />
    } else if (currentTask === 'transfer-results') {
      content = <RegistrarTransferResultsView />
    } else if (currentTask === 'section-results') {
      content = <RegistrarResultsView />
    } else if (currentTask === 'year-card-search') {
      content = <RegistrarResultsView reportCardsMode />
    }
  } else if (role === 'Teacher') {
    if (currentTask === 'attendance') {
      content = <AttendanceView homeroomOnly={isHomeroomTeacher && !hasActiveUnitLeaderAssignment} />
    } else if (currentTask === 'staff-attendance') {
      content = <TeacherAttendanceView />
    } else if (currentTask === 'attendance-reports') {
      content = <AttendanceReportsView />
    } else if (currentTask === 'received-results') {
      content = <UnitLeaderResultsView />
    } else if (currentTask === 'schedule') {
      content = <MyClassScheduleView role={role} />
    } else if (currentTask === 'overview') {
      content = <TeacherDashboard
        teacherName={user.name || user.identifier}
        academicPeriod={activeAcademicPeriod}
        onEnterGrades={(classItem) => { setSelectedTeacherClassId(String(classItem.id)); navigateTask('grade-entry') }}
        onViewRoster={(classItem) => { setSelectedTeacherClassId(String(classItem.id)); navigateTask('roster') }}
      />
    } else if (currentTask === 'grade-entry' || currentTask === 'roster') {
      content = <GradeEntryView initialAssignmentId={selectedTeacherClassId} readOnly={currentTask === 'roster'} />
    } else if (currentTask === 'section-results') {
      content = <UnitLeaderResultsView />
    }
  } else if (role === 'Unit Leader') {
    if (currentTask === 'overview') {
      content = (
        <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-panel">
          <h1 className="text-xl font-bold text-slate-900">{t('Unit Leadership Overview')}</h1>
          <p className="mt-2 text-sm text-slate-600">
            {t('Your Unit Leader assignments can cover multiple grades and sections.')}
          </p>
        </section>
      )
    } else if (currentTask === 'attendance-reports') {
      content = <AttendanceReportsView />
    } else if (currentTask === 'attendance') {
      content = <AttendanceView />
    } else if (currentTask === 'staff-attendance') {
      content = <TeacherAttendanceView />
    } else if (currentTask === 'assigned-classes') {
      content = <GradeEntryView readOnly workspaceTitle="Assigned Classes & Grades" submissionTarget="Unit Leader" />
    } else if (currentTask === 'student-list') {
      content = <GradeEntryView readOnly workspaceTitle="Student List" submissionTarget="Unit Leader" />
    } else if (currentTask === 'submit-marks') {
      content = <GradeEntryView workspaceTitle="Submit Marks" submissionTarget="Unit Leader" />
    } else if (currentTask === 'received-results') {
      content = <UnitLeaderResultsView />
    }
  } else if (role === 'Student') {
    if (currentTask === 'overview') {
      content = studentProfileError
        ? <p className="text-sm text-slate-600">{t(studentProfileError)}</p>
        : studentProfile
          ? <StudentDashboard student={studentProfile} onDownload={(documentName) => navigateTask(documentName === 'Official transcript' ? 'transcript' : 'grades')} />
          : <p role="status" className="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-600">{t('Loading your student profile…')}</p>
    } else if (currentTask === 'grades') {
      content = <ReportCardView onBack={() => navigateTask('overview')} />
    } else if (currentTask === 'transcript') {
      content = <TranscriptView onBack={() => navigateTask('overview')} />
    } else if (currentTask === 'schedule') {
      content = <MyClassScheduleView role={role} />
    }
  } else if (role === 'Principal') {
    if (currentTask === 'teacher-attendance-reports') {
      content = <TeacherAttendanceReportsView audience="principal" />
    } else if (currentTask === 'schedule-approval') {
      content = <ClassScheduleApprovalView />
    } else if (currentTask === 'overview') {
      content = <PrincipalWorkspaceOverview />
    } else if (currentTask === 'promotion-status') {
      content = <PrincipalPromotionStatusView />
    } else if (currentTask === 'subject-overview') {
      content = <PrincipalPromotionStatusView view="subjects" />
    } else if (currentTask === 'leadership-results') {
      content = <LeadershipResultsView />
    }
  } else if (role === 'Supervisor') {
    content = <SupervisorTotalReportsView activeTask={currentTask} />
  } else if (role === 'Vice Principal') {
    if (currentTask === 'unit-leader-assignments') {
      content = <UnitLeaderAssignmentView />
    } else if (currentTask === 'class-schedule-management') {
      content = <ClassScheduleManagementView />
    } else if (hasActingPrincipalAuthority && currentTask === 'schedule-approval') {
      content = <ClassScheduleApprovalView />
    } else if (hasActingPrincipalAuthority && currentTask === 'acting-principal-overview') {
      content = <PrincipalWorkspaceOverview
        isActingPrincipal
        onAuthorityLost={handleActingPrincipalAuthorityLost}
      />
    } else if (hasActingPrincipalAuthority && currentTask === 'promotion-status') {
      content = <PrincipalPromotionStatusView onAuthorityLost={handleActingPrincipalAuthorityLost} />
    } else if (hasActingPrincipalAuthority && currentTask === 'subject-overview') {
      content = <PrincipalPromotionStatusView
        view="subjects"
        onAuthorityLost={handleActingPrincipalAuthorityLost}
      />
    } else if (hasActingPrincipalAuthority && currentTask === 'leadership-results') {
      content = <LeadershipResultsView onAuthorityLost={handleActingPrincipalAuthorityLost} />
    } else if (['overview', 'teacher-assignments', 'subject-assignments', 'teacher-workloads'].includes(currentTask)) {
      content = <AcademicVicePrincipalWorkspace
        view={currentTask}
        onAuthorityLost={handleActingPrincipalAuthorityLost}
      />
    }
  }

  return (
    <DashboardLayout
      user={user}
      activeTask={currentTask}
      onNavigate={navigateTask}
      onLogout={onLogout}
      onUserUpdated={onUserUpdated}
      onRoleChange={onRoleChange}
      hasActingPrincipalAuthority={hasActingPrincipalAuthority}
      hasActiveUnitLeaderAssignment={hasActiveUnitLeaderAssignment}
      isHomeroomTeacher={isHomeroomTeacher}
    >
      {content}
    </DashboardLayout>
  )
}
