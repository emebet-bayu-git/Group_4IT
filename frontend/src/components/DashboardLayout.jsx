import React, { useEffect, useState } from 'react'
import axios from 'axios'
import LanguageSwitcher from './LanguageSwitcher.jsx'
import ProfileView from './ProfileView.jsx'
import ResilientImage from './ResilientImage.jsx'
import { toast } from 'react-hot-toast'
import { useSchoolProfile } from './SchoolIdentity.jsx'
import { useAcademicContext } from '../contexts/AcademicContext.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { hasMultipleAssignedRoles, normalizeRole } from '../../../shared/roles.js'
import {
  Bell,
  BadgeCheck,
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  CalendarDays,
  ChevronDown,
  ClipboardCheck,
  FileText,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  School,
  Send,
  Settings,
  Users,
  UserRound,
  X,
} from 'lucide-react'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicPeriodEc } from '../utils/academicYearFormat.js'

export const dashboardMenuByRole = {
  'Super Admin': [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'schools', label: 'Register School', icon: School },
    { id: 'all-users', label: 'Register School Admin', icon: UserRound },
    { id: 'view-users', label: 'View Users', icon: Users },
    { id: 'system-access', label: 'System Enable/Disable', icon: Settings },
    { id: 'audit-logs', label: 'System Security & Audit Logs', icon: ClipboardCheck },
  ],
  'School Admin': [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'teacher-attendance-reports', label: 'Teacher Attendance Reports', icon: ClipboardCheck },
    { id: 'staff-oversight', label: 'School Staff Oversight', icon: UserRound },
    { id: 'academic-infrastructure', label: 'Academic Infrastructure', icon: BookOpen },
    { id: 'subject-register', label: 'Subject Register', icon: BookOpen },
    { id: 'school-profile', label: 'School Profile & Metadata', icon: Settings },
    { id: 'staff-registration', label: 'Register Staff', icon: UserRound },
    { id: 'role-assign', label: 'Role Assign', icon: BadgeCheck },
    { id: 'student-rosters', label: 'Student Rosters', icon: Users },
  ],
  Admin: [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'students', label: 'Students', icon: Users },
    { id: 'system-access', label: 'System Administration', icon: Settings },
  ],
  Registrar: [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'student-records', label: 'Student Records', icon: Users },
    { id: 're-enrollment', label: 'Student Re-Enrollment / Check-In', icon: ClipboardCheck },
    { id: 'section-allocation', label: 'Student Section Allocation', icon: Users },
    { id: 'transcripts', label: 'Grade 9–12 Transcripts', icon: FileText },
    { id: 'transfer-results', label: 'Transfer Results', icon: ArrowLeftRight },
    { id: 'section-results', label: 'Submitted Section Results', icon: ClipboardCheck },
    { id: 'year-card-search', label: 'Print Any Year Card', icon: Printer },
  ],
  Teacher: [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'schedule', label: 'Class Schedule', icon: CalendarDays },
    { id: 'grade-entry', label: 'Marks Entry', icon: GraduationCap },
    { id: 'roster', label: 'Student Roster', icon: Users },
    { id: 'section-results', label: 'Section Results Review', icon: ClipboardCheck },
  ],
  'Vice Principal': [
    { id: 'overview', label: 'Academic Overview', icon: LayoutDashboard },
    { id: 'class-schedule-management', label: 'Class Schedule Management', icon: CalendarDays },
    { id: 'teacher-assignments', label: 'View Teacher Assignments', icon: BookOpen },
    { id: 'subject-assignments', label: 'Subject Assignment', icon: BookOpen },
    { id: 'unit-leader-assignments', label: 'Unit Leader Assignment', icon: Users },
  ],
  Principal: [
    { id: 'overview', label: 'Leadership Overview', icon: LayoutDashboard },
    { id: 'teacher-attendance-reports', label: 'Teacher Attendance Reports', icon: ClipboardCheck },
    { id: 'schedule-approval', label: 'Class Schedule Approval', icon: CalendarDays },
    { id: 'promotion-status', label: 'Pass & Fail Students', icon: ClipboardCheck },
    { id: 'subject-overview', label: 'Subject Pass & Fail Overview', icon: BookOpen },
    { id: 'leadership-results', label: 'Review Student Results', icon: ClipboardCheck },
  ],
  Supervisor: [
    { id: 'overview', label: 'Leadership Overview', icon: LayoutDashboard },
    { id: 'total-reports', label: 'Total Reports & Analytics', icon: FileText },
    { id: 'generate-total-report', label: 'Generate Total Report', icon: BarChart3 },
    { id: 'report-pdf', label: 'PDF Export & Download', icon: Printer },
    { id: 'dispatch-reports', label: 'Dispatch Reports', icon: Send },
  ],
  'Unit Leader': [
    { id: 'overview', label: 'Unit Leadership Overview', icon: LayoutDashboard },
    { id: 'attendance', label: 'Student Attendance', icon: CalendarDays },
    { id: 'staff-attendance', label: 'Teacher Attendance', icon: CalendarDays },
    { id: 'attendance-reports', label: 'Submitted Attendance Reports', icon: CalendarDays },
    { id: 'assigned-classes', label: 'Assigned Classes & Grades', icon: GraduationCap },
    { id: 'student-list', label: 'Student List', icon: Users },
    { id: 'submit-marks', label: 'Submit Marks', icon: ClipboardCheck },
    { id: 'received-results', label: 'Section Results Review & Submission', icon: ClipboardCheck },
  ],
  Student: [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'grades', label: 'View Grades', icon: GraduationCap },
    { id: 'transcript', label: 'Transcript', icon: FileText },
    { id: 'schedule', label: 'Class Schedule', icon: CalendarDays },
  ],
}

function dedupeDashboardMenuItems(items) {
  const seenRoutes = new Set()
  const seenLabels = new Set()
  return items.filter((item) => {
    const route = String(item.route ?? item.key ?? item.id ?? '')
    const label = String(item.label ?? '').trim().toLowerCase()
    if (seenRoutes.has(route) || seenLabels.has(label)) return false
    seenRoutes.add(route)
    seenLabels.add(label)
    return true
  })
}

export function getDashboardMenuItems(
  role,
  hasActiveUnitLeaderAssignment = false,
  isHomeroomTeacher = false
) {
  const items = dashboardMenuByRole[role] ?? []
  if (role !== 'Teacher') return dedupeDashboardMenuItems(items)
  if (hasActiveUnitLeaderAssignment) {
    return dedupeDashboardMenuItems([
      ...items.filter(({ id }) => id !== 'section-results'),
      { id: 'attendance', label: 'Student Attendance', icon: CalendarDays },
      { id: 'staff-attendance', label: 'Teacher Attendance', icon: CalendarDays },
      { id: 'attendance-reports', label: 'Submitted Attendance Reports', icon: FileText },
      { id: 'received-results', label: 'Section Results Review & Approval', icon: ClipboardCheck },
    ])
  }
  return isHomeroomTeacher
    ? dedupeDashboardMenuItems([...items, { id: 'attendance', label: 'Student Attendance', icon: CalendarDays }])
    : dedupeDashboardMenuItems(items)
}

export default function DashboardLayout({
  children,
  user,
  activeTask = 'overview',
  onNavigate,
  onLogout,
  onUserUpdated,
  onRoleChange,
  hasActiveUnitLeaderAssignment = false,
  isHomeroomTeacher = false,
}) {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [roleSwitching, setRoleSwitching] = useState(false)
  const [periodAssignedRoles, setPeriodAssignedRoles] = useState(null)
  const school = useSchoolProfile()
  const { period: activeAcademicPeriod, loading: academicPeriodLoading, error: academicPeriodError } = useAcademicContext()
  const { t } = useTranslation()
  const schoolName = activeAcademicPeriod?.schoolName || school.school_name || t('Amhara Region Secondary School')
  const sessionRole = normalizeRole(user.role || user.systemRole) || user.role || user.systemRole
  const assignedRoles = [...new Set(
    (periodAssignedRoles ?? (Array.isArray(user.assignedRoles) ? user.assignedRoles : []))
      .map(normalizeRole)
      .filter(Boolean)
  )]
  const hasTeacherUnitLeaderRoles = assignedRoles.includes('Teacher') && assignedRoles.includes('Unit Leader')
  const role = hasTeacherUnitLeaderRoles
    ? 'Teacher'
    : assignedRoles.includes(sessionRole) ? sessionRole : assignedRoles[0] || sessionRole
  const roleBadge = role === 'Teacher' && hasActiveUnitLeaderAssignment
    ? `${t('Teacher')} · ${t('Unit Leader')}`
    : t(role)
  const userName = user.name || user.identifier || role
  const canEditProfile = ['Super Admin', 'School Admin', 'Registrar', 'Teacher', 'Principal', 'Vice Principal', 'Supervisor', 'Unit Leader'].includes(role)
  const sidebarBackground = ['Registrar', 'Supervisor', 'Vice Principal'].includes(role) ? 'bg-[#0F2A5E]' : 'bg-primary-900'
  const items = getDashboardMenuItems(
    role,
    hasActiveUnitLeaderAssignment,
    isHomeroomTeacher
  )
  const initials = userName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'U'

  useEffect(() => {
    if (academicPeriodLoading) return undefined
    if (!activeAcademicPeriod?.academicYearId) {
      setPeriodAssignedRoles(null)
      return undefined
    }

    let active = true
    setPeriodAssignedRoles(null)
    const headers = {
      Authorization: `Bearer ${readSessionToken()}`,
      'X-Academic-Year-Id': String(activeAcademicPeriod.academicYearId),
      ...(activeAcademicPeriod.semesterId
        ? { 'X-Academic-Semester-Id': String(activeAcademicPeriod.semesterId) }
        : {}),
    }
    axios.get('/api/auth/me', { headers }).then(async ({ data }) => {
      const roles = Array.isArray(data?.assignedRoles)
        ? [...new Set(data.assignedRoles.map(normalizeRole).filter(Boolean))]
        : []
      if (!Array.isArray(data?.assignedRoles)
        || data.assignedRoles.some((assignedRole) => !normalizeRole(assignedRole))
        || !roles.length) {
        throw new Error('Invalid assigned roles response.')
      }
      if (!active) return
      setPeriodAssignedRoles(roles)
      if (!roles.includes(sessionRole) && onRoleChange) {
        await onRoleChange(roles[0], activeAcademicPeriod, roles)
      }
    }).catch((error) => {
      if (!active) return
      setPeriodAssignedRoles(null)
      toast.error(t(error.response?.data?.message || error.message || 'Unable to verify roles for the selected academic period.'), {
        id: 'period-specific-role-load',
      })
    })
    return () => { active = false }
  }, [
    academicPeriodLoading,
    activeAcademicPeriod?.academicYearId,
    activeAcademicPeriod?.semesterId,
    onRoleChange,
    sessionRole,
    t,
  ])

  const selectTask = (id) => {
    onNavigate?.(id)
    setMobileOpen(false)
  }

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className={`flex h-16 items-center border-b border-primary-700 px-4 ${collapsed ? 'justify-center' : 'justify-between'}`}>
        {!collapsed && <div className="flex min-w-0 items-center gap-2.5 text-white"><div className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-white/10"><GraduationCap className="h-5 w-5" /></div><span className="min-w-0 truncate text-xs font-bold">{schoolName.toUpperCase()}</span></div>}
        <button className="hidden rounded-md p-2 text-primary-200 hover:bg-primary-700 hover:text-white lg:block" onClick={() => setCollapsed(!collapsed)} aria-label={t(collapsed ? 'Expand sidebar' : 'Collapse sidebar')}>{collapsed ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}</button>
        <button className="rounded-md p-2 text-primary-200 hover:bg-primary-700 lg:hidden" onClick={() => setMobileOpen(false)} aria-label={t('Close menu')}><X className="h-5 w-5" /></button>
      </div>
      <nav className="scrollbar-subtle flex-1 overflow-y-auto px-3 py-4" aria-label={t('{role} navigation', { role: t(role) })}>
        {!collapsed && <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-primary-300">{role === 'Super Admin' ? t('SYSTEM ADMIN WORKSPACE') : t('{role} workspace', { role: t(role) })}</p>}
        <ul className="space-y-1">
          {items.map(({ id, label, icon: Icon }) => (
            <li key={id}>
              <button
                type="button"
                onClick={() => selectTask(id)}
                aria-current={activeTask === id ? 'page' : undefined}
                className={`flex h-10 w-full items-center gap-3 rounded-md px-3 text-left text-sm font-medium transition ${activeTask === id ? 'bg-primary-700 text-white' : 'text-primary-100 hover:bg-primary-700/70 hover:text-white'} ${collapsed ? 'justify-center' : ''}`}
                title={collapsed ? t(label) : undefined}
              >
                <Icon className="h-5 w-5 shrink-0" />
                {!collapsed && <span className="truncate">{t(label)}</span>}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="border-t border-primary-700 p-3">
        <div className={`flex items-center gap-3 rounded-md p-2 ${collapsed ? 'justify-center' : ''}`}>
          <div className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-primary-500 text-sm font-bold text-white">{user.avatarPath ? <ResilientImage src={user.avatarPath} alt="" className="h-full w-full object-cover" fallback={<span>{initials}</span>} /> : initials}</div>
          {!collapsed && <div className="min-w-0"><p className="truncate text-sm font-semibold text-white">{userName}</p><p className="text-xs text-primary-300">{roleBadge}</p></div>}
        </div>
      </div>
    </div>
  )

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50">
      <aside className={`fixed inset-y-0 left-0 z-40 hidden ${sidebarBackground} transition-[width] lg:block ${collapsed ? 'w-20' : 'w-64'}`}>{sidebar}</aside>
      {mobileOpen && <><button type="button" className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden" onClick={() => setMobileOpen(false)} aria-label={t('Close navigation')} /><aside className={`fixed inset-y-0 left-0 z-50 w-72 ${sidebarBackground} lg:hidden`}>{sidebar}</aside></>}
      <div className={`flex h-screen min-w-0 flex-1 flex-col overflow-hidden transition-[margin] ${collapsed ? 'lg:ml-20' : 'lg:ml-64'}`}>
        <header className="dashboard-topbar sticky top-0 z-30 flex h-16 items-center justify-between gap-3 px-4 text-white shadow-sm sm:px-6">
          <div className="flex min-w-0 items-center gap-3"><button className="dashboard-header-action rounded-md p-2 text-white lg:hidden" onClick={() => setMobileOpen(true)} aria-label={t('Open menu')}><Menu className="h-5 w-5" /></button><div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-md bg-white/10">{school.logo_path ? <ResilientImage src={school.logo_path} alt="" className="h-full w-full object-contain" fallback={<GraduationCap className="h-6 w-6" />} /> : <GraduationCap className="h-6 w-6" />}</div><div className="min-w-0"><p className="truncate text-sm font-bold sm:text-base">{schoolName}</p><p className="truncate text-xs text-white/90">{academicPeriodLoading ? t('Loading academic period…') : academicPeriodError ? t(academicPeriodError) : formatAcademicPeriodEc(activeAcademicPeriod?.academicYear, activeAcademicPeriod?.semester ? t(activeAcademicPeriod.semester) : '') || t('No active academic period')}</p></div></div>
          <div className="flex items-center gap-1 sm:gap-3">
            <button className="dashboard-header-action relative rounded-md p-2 text-white" aria-label={t('Notifications')}><Bell className="h-5 w-5" /><span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-danger-500 ring-2 ring-[#00AEEF]" /></button>
            <LanguageSwitcher />
            {hasTeacherUnitLeaderRoles ? <span className="whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold text-white sm:text-sm">
              {roleBadge}
            </span> : hasMultipleAssignedRoles(assignedRoles) ? <select
              aria-label={t('Switch workspace role')}
              value={role}
              disabled={roleSwitching}
              onChange={async (event) => {
                const nextRole = event.target.value
                if (!onRoleChange || nextRole === sessionRole) return
                if (!assignedRoles.includes(normalizeRole(nextRole))) {
                  toast.error(t('You cannot switch to a role that is not assigned to your account.'))
                  return
                }
                setRoleSwitching(true)
                try {
                  await onRoleChange(nextRole, activeAcademicPeriod, assignedRoles)
                } catch (error) {
                  toast.error(t(error.response?.data?.message || error.message || 'Unable to switch workspace role.'))
                } finally {
                  setRoleSwitching(false)
                }
              }}
              className="max-w-36 rounded-md border border-white/50 bg-[#008CC2] px-2 py-1.5 text-xs font-semibold text-white outline-none disabled:opacity-60 sm:max-w-44 sm:text-sm"
            >
              {assignedRoles.map((assignedRole) => <option key={assignedRole} value={assignedRole} className="text-slate-900">{t(assignedRole)}</option>)}
            </select> : <span className="whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold text-white sm:text-sm">
              {t(role)}
            </span>}
            <div className="relative"><button type="button" onClick={() => setMenuOpen(!menuOpen)} className="dashboard-header-action flex items-center gap-2 rounded-md p-1.5 text-white" aria-label={t('Open account menu')} aria-expanded={menuOpen}><div className="grid h-8 w-8 place-items-center overflow-hidden rounded-full bg-white text-xs font-bold text-[#008CC2]">{user.avatarPath ? <ResilientImage src={user.avatarPath} alt="" className="h-full w-full object-cover" fallback={<span>{initials}</span>} /> : initials}</div><ChevronDown className="hidden h-4 w-4 text-white sm:block" /></button>{menuOpen && <div className="absolute right-0 mt-2 w-56 rounded-md border border-slate-200 bg-white p-1.5 text-slate-900 shadow-panel"><div className="px-3 py-2"><p className="truncate text-sm font-semibold">{userName}</p><p className="text-xs text-slate-500">{t(role)}</p></div>{canEditProfile && <button type="button" onClick={() => { setMenuOpen(false); setProfileOpen(true) }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-100"><UserRound className="h-4 w-4" />{t('My Profile')}</button>}</div>}</div>
            <button onClick={onLogout} className="dashboard-header-action flex items-center gap-2 rounded-md px-2.5 py-2 text-sm font-semibold text-white" aria-label={t('Log out')}><LogOut className="h-4 w-4" /><span className="hidden sm:inline">{t('Logout')}</span></button>
          </div>
        </header>
        <main className="scrollbar-subtle min-h-0 flex-1 overflow-y-auto"><div className="workspace-card-scope mx-auto w-full max-w-screen-2xl p-4 sm:p-6 lg:p-8"><div className="dashboard-welcome mb-6"><h1 className="text-2xl font-bold text-slate-900">{t('Welcome, {name}!', { name: userName })}</h1><p className="mt-1 text-sm text-slate-500">{role === 'Super Admin' ? t('SYSTEM ADMIN WORKSPACE') : t('{role} workspace', { role: t(role) })}</p></div>{children}</div></main>
      </div>
      {canEditProfile && <ProfileView open={profileOpen} onClose={() => setProfileOpen(false)} onProfileUpdated={onUserUpdated} />}
    </div>
  )
}
