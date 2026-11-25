import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import AdminDashboard from '../components/AdminDashboard.jsx'
import AdminWorkspace from '../components/AdminWorkspace.jsx'
import AcademicInfrastructureView from '../components/AcademicInfrastructureView.jsx'
import RoleAssignView from '../components/RoleAssignView.jsx'
import DashboardLayout, { dashboardMenuByRole } from '../components/DashboardLayout.jsx'
import ReportCardView from '../components/ReportCardView.jsx'
import StudentDashboard from '../components/StudentDashboard.jsx'
import StudentList from '../components/StudentList.jsx'
import SchoolStaffOversightView from '../components/SchoolStaffOversightView.jsx'
import TeacherDashboard from '../components/TeacherDashboard.jsx'
import GradeEntryView from '../components/GradeEntryView.jsx'
import TranscriptView from '../components/TranscriptView.jsx'
import RegistrarResultsView from '../components/RegistrarResultsView.jsx'
import RegistrarDashboard from '../components/RegistrarDashboard.jsx'
import LeadershipResultsView from '../components/LeadershipResultsView.jsx'
import PrincipalWorkspaceOverview from '../components/PrincipalWorkspaceOverview.jsx'
import PrincipalPromotionStatusView from '../components/PrincipalPromotionStatusView.jsx'
import SectionAllocationView from '../components/SectionAllocationView.jsx'
import ReEnrollmentView from '../components/ReEnrollmentView.jsx'
import AcademicVicePrincipalWorkspace from '../components/AcademicVicePrincipalWorkspace.jsx'
import UnitLeaderResultsView from '../components/UnitLeaderResultsView.jsx'
import UnitLeaderAssignmentView from '../components/UnitLeaderAssignmentView.jsx'
import RegisterStaffView from '../components/RegisterStaffView.jsx'
import { readSessionToken } from './LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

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
    'grade-entry': ['Grade Entry', 'Enter and review grades for your assigned classes.'],
    roster: ['Student Roster', 'View students assigned to your classes.'],
  },
  Principal: {
    overview: ['Leadership Overview', 'Review your school leadership responsibilities.'],
    'promotion-status': ['Pass & Fail Students', 'Review annual promotion decisions and subject pass rates for your school.'],
    'subject-overview': ['Subject Pass & Fail Overview', 'Review pass and fail rates for every school subject.'],
    'leadership-results': ['Review Unit Leader Results', 'Review Unit Leader submissions available to the Registrar.'],
  },
  'Vice Principal': {
    overview: ['Academic Overview', 'Review section coverage, curriculum assignment gaps, homeroom allocation, and teacher period loads.'],
    'teacher-assignments': ['View Teacher Assignments', 'Assign qualified teachers to required curriculum subjects in each active section.'],
    'subject-assignments': ['Subject Assignment', 'Assign a teacher to each curriculum subject for the selected class.'],
    'unit-leader-assignments': ['Unit Leader Assignment', 'Assign staff members to one or more registered grade sections.'],
    'homeroom-management': ['Homeroom Teacher Management', 'Assign an eligible homeroom teacher to each section for the active academic year.'],
    'teacher-workloads': ['Teacher Workload & Schedule Overview', 'Review weekly teacher loads and section subject assignments.'],
    'leadership-results': ['Review Unit Leader Results', 'Review Unit Leader submissions available to the Registrar.'],
  },
  Supervisor: {
    overview: ['Leadership Overview', 'Review your school leadership responsibilities.'],
  },
  'Unit Leader': {
    overview: ['Unit Leadership Overview', 'Review and support the classes assigned to your unit.'],
    'assigned-classes': ['Assigned Classes & Grades', 'View the classes, grades, and subjects assigned to you.'],
    'student-list': ['Student List', 'View students in one of your assigned classes.'],
    'submit-marks': ['Submit Marks', 'Review and submit marks to the Registrar.'],
    'received-results': ['Received Marks & Results', 'Receive subject marks and consolidate them before Registrar submission.'],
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

export default function DashboardPage({ user, onLogout, onUserUpdated }) {
  const { t } = useTranslation()
  const [activeTask, setActiveTask] = useState(() => dashboardMenuByRole[user.systemRole || user.role]?.[0]?.id || 'overview')
  const [studentProfile, setStudentProfile] = useState(null)
  const [studentProfileError, setStudentProfileError] = useState('')
  const [selectedTeacherClassId, setSelectedTeacherClassId] = useState('')
  const [dashboardStats, setDashboardStats] = useState(null)
  const [dashboardStatsLoading, setDashboardStatsLoading] = useState(false)
  const [dashboardStatsError, setDashboardStatsError] = useState('')
  const [academicPeriod, setAcademicPeriod] = useState(null)
  const role = user.systemRole || user.role
  const refreshAcademicPeriod = async () => {
    try {
      const { data } = await axios.get('/api/workspace-academic-period', {
        headers: { Authorization: `Bearer ${readSessionToken()}` },
      })
      setAcademicPeriod(data)
    } catch {
      setAcademicPeriod(null)
    }
  }
  const refreshAcademicConfiguration = async () => {
    await Promise.all([refreshDashboardStats(), refreshAcademicPeriod()])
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
  const roleTasks = dashboardMenuByRole[role] ?? []
  const initialTask = roleTasks[0]?.id || 'overview'
  const currentTask = roleTasks.some((item) => item.id === activeTask) ? activeTask : initialTask
  const navigateTask = (task) => {
    if (roleTasks.some((item) => item.id === task)) setActiveTask(task)
  }
  useEffect(() => {
    if (!roleTasks.some((item) => item.id === activeTask)) setActiveTask(initialTask)
  }, [role, initialTask, activeTask, roleTasks])
  useEffect(() => {
    if (role !== 'School Admin') {
      setDashboardStats(null)
      return undefined
    }
    refreshDashboardStats()
    return undefined
  }, [role])
  useEffect(() => {
    const handleAcademicContextChange = () => refreshAcademicPeriod()
    window.addEventListener('academic-context-changed', handleAcademicContextChange)
    let channel
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel('academic-context')
      channel.addEventListener('message', handleAcademicContextChange)
    }
    return () => {
      window.removeEventListener('academic-context-changed', handleAcademicContextChange)
      channel?.close()
    }
  }, [role])
  useEffect(() => {
    let active = true
    axios.get('/api/workspace-academic-period', {
      headers: { Authorization: `Bearer ${readSessionToken()}` },
    }).then(({ data }) => {
      if (active) setAcademicPeriod(data)
    }).catch(() => {
      if (active) setAcademicPeriod(null)
    })
    return () => { active = false }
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
    if (currentTask === 'overview') {
      content = <AdminDashboard
        stats={dashboardStats}
        loading={dashboardStatsLoading}
        error={dashboardStatsError}
      />
    } else if (currentTask === 'role-assign') {
      content = <RoleAssignView />
    } else if (currentTask === 'student-rosters') {
      content = <StudentList viewOnly />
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
    } else if (currentTask === 'section-results') {
      content = <RegistrarResultsView />
    }
  } else if (role === 'Teacher') {
    if (currentTask === 'overview') {
      content = <TeacherDashboard
        teacherName={user.name || user.identifier}
        onEnterGrades={(classItem) => { setSelectedTeacherClassId(String(classItem.id)); navigateTask('grade-entry') }}
        onViewRoster={(classItem) => { setSelectedTeacherClassId(String(classItem.id)); navigateTask('roster') }}
      />
    } else if (currentTask === 'grade-entry' || currentTask === 'roster') {
      content = <GradeEntryView initialAssignmentId={selectedTeacherClassId} readOnly={currentTask === 'roster'} />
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
    }
  } else if (role === 'Principal') {
    if (currentTask === 'overview') {
      content = <PrincipalWorkspaceOverview />
    } else if (currentTask === 'promotion-status') {
      content = <PrincipalPromotionStatusView />
    } else if (currentTask === 'subject-overview') {
      content = <PrincipalPromotionStatusView view="subjects" />
    } else if (currentTask === 'leadership-results') {
      content = <LeadershipResultsView />
    }
  } else if (role === 'Vice Principal' && ['overview', 'teacher-assignments', 'subject-assignments', 'homeroom-management', 'teacher-workloads'].includes(currentTask)) {
    content = <AcademicVicePrincipalWorkspace view={currentTask} />
  } else if (role === 'Vice Principal' && currentTask === 'unit-leader-assignments') {
    content = <UnitLeaderAssignmentView />
  } else if (['Principal', 'Vice Principal'].includes(role) && currentTask === 'leadership-results') {
    content = <LeadershipResultsView />
  }

  return (
    <DashboardLayout
      user={user}
      activeTask={currentTask}
      onNavigate={navigateTask}
      onLogout={onLogout}
      onUserUpdated={onUserUpdated}
    >
      {content}
    </DashboardLayout>
  )
}
