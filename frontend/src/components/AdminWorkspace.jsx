import React, { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import { Building2, GraduationCap, School, Users } from 'lucide-react'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicYearEc } from '../utils/academicYearFormat.js'
import { normalizeRole } from '../../../shared/roles.js'
import ResetPasswordInput from './ResetPasswordInput.jsx'

const capabilities = ['users', 'setup', 'security', 'health', 'delegations', 'archive']
const capabilityLabels = {
  users: 'User accounts',
  setup: 'Academic & school setup',
  security: 'Security policy',
  health: 'Server health',
  delegations: 'Temporary delegations',
  archive: 'Student archive & purge',
}
const grades = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']
const blankYear = { name: '', startDate: '', endDate: '', isActive: false }
const blankTerm = { academicYearId: '', name: '', startDate: '', endDate: '', isActive: false }
const blankSection = { gradeLevel: 'Grade 9', sectionName: '', isActive: true }
const blankSchool = { school_id: '', school_name: '', school_name_am: '', school_code: '', address: '', region: '', zone: '', wereda: '', campus_city: '', campus_latitude: '', campus_longitude: '', contact: '', contact_details: '', phone_numbers: '', email_addresses: '', operating_hours: '', school_stamp_url: '', logo_path: '', principal_signature_url: '', vice_principal_signature_url: '', registrar_signature_url: '', teacher_signature_url: '' }
const blankRegisteredSchool = { name: '', code: '', region: '', zone: '', wereda: '', contactDetails: '', stamp: null, logo: null, stampPath: '', logoPath: '' }
const blankUser = { name: '', email: '', role: 'School Admin', schoolId: '' }
const auditRoleOptions = [
  'Super Admin', 'School Admin', 'Admin', 'Principal', 'Vice Principal',
  'Supervisor', 'Registrar', 'Teacher', 'Unit Leader', 'Student',
]
const auditActionLabels = {
  'user.login': 'USER_LOGIN',
  'user.logout': 'USER_LOGOUT',
  'user.login_failed': 'LOGIN_FAILED',
  'account.locked': 'ACCOUNT_LOCKED',
  'user.registered': 'USER_REGISTERED',
  'student.registered': 'USER_REGISTERED',
  'evaluation.submitted': 'SUBMIT_EVALUATION',
  'teacher.subject_assigned': 'COURSE_ASSIGNMENT',
  'teacher.subject_unassigned': 'COURSE_ASSIGNMENT',
  'teacher.workload.updated': 'COURSE_ASSIGNMENT',
  'system.configuration_updated': 'CONFIG_UPDATED',
  'activity_logs.cleared': 'LOGS_CLEARED',
}
const workspaceTitles = {
  overview: 'System Overview',
  schools: 'Register School',
  'role-assign': 'Role Assign',
  'all-users': 'Register School Admin',
  'view-users': 'View Users',
  'audit-logs': 'System Security & Audit Logs',
  infrastructure: 'Database & Infrastructure Setup',
  'system-access': 'System Enable/Disable',
  'academic-infrastructure': 'Academic Infrastructure',
  'school-profile': 'School Profile & Metadata',
  'staff-registration': 'Register Staff',
  'staff-oversight': 'School Staff Oversight',
  'student-rosters': 'Student Rosters',
}

function SectionTitle({ title, description, children }) {
  const { t } = useTranslation()
  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-panel sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-bold text-slate-900">{t(title)}</h2><p className="mt-1 text-sm text-slate-500">{t(description)}</p></div>
        {children}
      </div>
    </section>
  )
}

function Field({ label, ...props }) {
  const { t } = useTranslation()
  return <label className="block text-sm font-medium text-slate-700">{t(label)}<input {...props} placeholder={props.placeholder ? t(props.placeholder) : undefined} className={`mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100 ${props.className || ''}`} /></label>
}

function getWorkspaceErrorMessage(error, fallback) {
  if (error.response?.status === 503) {
    return 'Administrative service is temporarily unavailable. Please try again.'
  }
  const message = error.response?.data?.message
  return message || fallback
}

function getAuditActionLabel(action) {
  const value = String(action || 'unknown')
  return auditActionLabels[value] || value.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toUpperCase()
}

function getAuditRoleLabel(role) {
  const value = String(role || '').toLowerCase()
  if (['super admin', 'school admin', 'admin'].includes(value)) return 'ADMIN'
  if (['principal', 'vice principal', 'supervisor', 'head'].includes(value)) return 'HEAD'
  if (value === 'student') return 'STUDENT'
  return value ? value.toUpperCase() : 'SYSTEM'
}

function getAuditRoleClass(role) {
  const label = getAuditRoleLabel(role)
  if (label === 'ADMIN') return 'bg-primary-100 text-primary-800'
  if (label === 'HEAD') return 'bg-emerald-100 text-emerald-800'
  if (label === 'STUDENT') return 'bg-blue-100 text-blue-800'
  return 'bg-slate-100 text-slate-700'
}

function getAuditActionClass(action) {
  const label = getAuditActionLabel(action)
  if (label === 'USER_LOGIN') return 'bg-emerald-50 text-emerald-700'
  if (label === 'ACCOUNT_LOCKED' || label === 'LOGIN_FAILED') return 'bg-red-50 text-red-700'
  if (label === 'USER_REGISTERED') return 'bg-blue-50 text-blue-700'
  if (label === 'SUBMIT_EVALUATION') return 'bg-violet-50 text-violet-700'
  if (label === 'COURSE_ASSIGNMENT') return 'bg-teal-50 text-teal-700'
  if (label === 'CONFIG_UPDATED') return 'bg-amber-50 text-amber-800'
  return 'bg-slate-100 text-slate-700'
}

function getAuditDetailsText(value) {
  if (value == null || value === '') return '—'
  let details = value
  if (typeof details === 'string') {
    try {
      details = JSON.parse(details)
    } catch {
      return details
    }
  }
  if (typeof details !== 'object') return String(details)
  if (typeof details.description === 'string') return details.description
  return Object.entries(details)
    .map(([key, item]) => `${key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`).replaceAll('_', ' ')}: ${typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item)}`)
    .join(' · ')
}

export default function AdminWorkspace({ activeTask, user }) {
  const { t } = useTranslation()
  const [access, setAccess] = useState(null)
  const [users, setUsers] = useState([])
  const [schools, setSchools] = useState([])
  const [systemOverview, setSystemOverview] = useState([])
  const [activityLogs, setActivityLogs] = useState([])
  const [auditSearch, setAuditSearch] = useState('')
  const [auditRoleFilter, setAuditRoleFilter] = useState('')
  const [auditActionFilter, setAuditActionFilter] = useState('')
  const [newSchool, setNewSchool] = useState(blankRegisteredSchool)
  const [editingSchoolId, setEditingSchoolId] = useState(null)
  const [registrationRole, setRegistrationRole] = useState(activeTask === 'staff-registration' ? 'Registrar' : 'School Admin')
  const [newUser, setNewUser] = useState({ ...blankUser, role: activeTask === 'staff-registration' ? 'Registrar' : 'School Admin' })
  const [setup, setSetup] = useState({ years: [], terms: [], sections: [], school: { ...blankSchool } })
  const [delegations, setDelegations] = useState([])
  const [archived, setArchived] = useState([])
  const [graduates, setGraduates] = useState([])
  const [graduationCandidates, setGraduationCandidates] = useState([])
  const [verificationCode, setVerificationCode] = useState('')
  const [health, setHealth] = useState(null)
  const [newDelegation, setNewDelegation] = useState({ userId: '', permissions: [], durationMinutes: 60 })
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [systemStatus, setSystemStatus] = useState({ isSystemActive: true, closureMessage: '' })
  const [closureMessage, setClosureMessage] = useState('')
  const loadRequestRef = useRef(null)

  const request = async (method, url, data) => axios({
    method,
    url: `/api/admin${url}`,
    data,
    headers: { Authorization: `Bearer ${readSessionToken()}` },
  })
  const requestSchool = async (method, url, data) => axios({
    method,
    url: `/api/schools${url}`,
    data,
    headers: { Authorization: `Bearer ${readSessionToken()}` },
  })

  const isProtectedDefaultAdmin = (user) => (
    normalizeRole(user?.role) === 'Super Admin' && String(user.email || '').trim().toLowerCase() === 'admin@gmail.com'
  )

  const load = (section = activeTask) => {
    if (loadRequestRef.current?.section === section) {
      return loadRequestRef.current.promise
    }

    const pendingLoad = { section, promise: null }
    loadRequestRef.current = pendingLoad
    setLoading(true)
    setError('')
    pendingLoad.promise = (async () => {
      try {
        const { data: rawAccessData } = await request('get', '/access')
        if (!rawAccessData || typeof rawAccessData !== 'object'
          || (rawAccessData.isSuperAdmin !== true && !normalizeRole(rawAccessData.role))) {
          throw new Error('The administrative access response was invalid.')
        }
        const accessRole = normalizeRole(rawAccessData?.role)
        const accessData = {
          ...rawAccessData,
          role: accessRole || rawAccessData?.role,
          isSuperAdmin: rawAccessData?.isSuperAdmin === true || accessRole === 'Super Admin',
        }
        setAccess(accessData)
        const granted = new Set(accessData.isSuperAdmin ? capabilities : accessData.permissions || [])
        const tasks = []
        if (section === 'overview' && accessData.isSuperAdmin) {
          tasks.push(request('get', '/system-overview').then(({ data }) => setSystemOverview(data)))
        }
        if (section === 'schools' && accessData.isSuperAdmin) {
          tasks.push(request('get', '/schools').then(({ data }) => setSchools(data)))
        }
        if (section === 'system-access' && accessData.isSuperAdmin) {
          tasks.push(axios.get('/api/system-admin/status', { headers: { Authorization: `Bearer ${readSessionToken()}` } }).then(({ data }) => {
            const active = data.isSystemActive !== false
            setSystemStatus({ isSystemActive: active, closureMessage: data.closureMessage || '' })
            setClosureMessage(data.closureMessage || '')
          }))
        }
        if (section === 'all-users') {
          tasks.push(request('get', '/schools').then(({ data }) => setSchools(data)))
        }
        if (section === 'view-users' && accessData.isSuperAdmin) {
          tasks.push(request('get', '/school-admins').then(({ data }) => setUsers(data)))
        }
        if (section === 'audit-logs' && accessData.isSuperAdmin) {
          tasks.push(request('get', '/activity-logs').then(({ data }) => setActivityLogs(data)))
        }
        if (['academic-infrastructure', 'school-profile', 'staff-registration'].includes(section)
          && (granted.has('setup') || accessData.role === 'School Admin')) {
          tasks.push(request('get', '/setup').then(({ data }) => setSetup({
            ...data,
            school: {
              ...blankSchool,
              ...data.school,
            },
            years: data.years.map((item) => ({ ...item, isActive: Boolean(item.isActive) })),
            terms: data.terms.map((item) => ({ ...item, name: String(item.name || '').replace(/^(?:term|semester|semister)\s*/i, 'Semester ').trim(), isActive: Boolean(item.isActive) })),
            sections: data.sections.map((item) => ({ ...item, isActive: Boolean(item.isActive) })),
          })))
        }
        if (['audit-logs', 'infrastructure'].includes(section) && granted.has('health')) {
          tasks.push(request('get', '/health').then(({ data }) => setHealth(data)))
        }
        await Promise.all(tasks)
      } catch (requestError) {
        const message = getWorkspaceErrorMessage(requestError, 'Unable to load administrative workspace.')
        setError(message)
        toast.error(t(message), { id: 'admin-workspace-load' })
      } finally {
        if (loadRequestRef.current === pendingLoad) {
          loadRequestRef.current = null
          setLoading(false)
        }
      }
    })()
    return pendingLoad.promise
  }

  useEffect(() => { load() }, [activeTask])
  useEffect(() => {
    if (activeTask !== 'audit-logs') return undefined
    const timer = window.setInterval(() => {
      request('get', '/activity-logs')
        .then(({ data }) => setActivityLogs(data))
        .catch((requestError) => {
          const message = getWorkspaceErrorMessage(requestError, 'Unable to refresh audit logs.')
          setError(message)
          toast.error(t(message))
        })
    }, 15000)
    return () => window.clearInterval(timer)
  }, [activeTask])
  const permitted = useMemo(() => new Set(access?.isSuperAdmin ? capabilities : access?.permissions || []), [access])
  const overviewTotals = useMemo(() => systemOverview.reduce((totals, school) => ({
    activeSchools: totals.activeSchools + Number(school.status === 'active'),
    totalRegisteredStudents: totals.totalRegisteredStudents + Number(school.totalRegisteredStudents || 0),
    totalActiveTeachers: totals.totalActiveTeachers + Number(school.totalActiveTeachers || 0),
  }), { activeSchools: 0, totalRegisteredStudents: 0, totalActiveTeachers: 0 }), [systemOverview])
  const auditActionOptions = useMemo(
    () => [...new Set(activityLogs.map((entry) => getAuditActionLabel(entry.action)))].sort(),
    [activityLogs]
  )
  const filteredActivityLogs = useMemo(() => {
    const query = auditSearch.trim().toLowerCase()
    return activityLogs.filter((entry) => {
      const actorRole = String(entry.actor_role || '')
      const actionLabel = getAuditActionLabel(entry.action)
      const detailsText = getAuditDetailsText(entry.details)
      const searchableText = [
        entry.actor_display_name,
        entry.actor_id,
        actorRole,
        actionLabel,
        entry.action,
        entry.module,
        detailsText,
        entry.ip_address,
      ].join(' ').toLowerCase()
      return (!query || searchableText.includes(query))
        && (!auditRoleFilter || actorRole === auditRoleFilter)
        && (!auditActionFilter || actionLabel === auditActionFilter)
    })
  }, [activityLogs, auditActionFilter, auditRoleFilter, auditSearch])
  const isSuperAdmin = Boolean(access && (
    access.isSuperAdmin === true || normalizeRole(access.role) === 'Super Admin'
  ))
  const isSchoolAdmin = normalizeRole(access?.role) === 'School Admin'
  const canManageSetup = (permitted.has('setup') || isSchoolAdmin) && ['academic-infrastructure', 'school-profile'].includes(activeTask)
  const canRegisterUsers = permitted.has('users') && activeTask === 'all-users'
    || isSchoolAdmin && activeTask === 'staff-registration'

  useEffect(() => {
    if (isSchoolAdmin && canRegisterUsers && registrationRole !== 'Registrar') {
      setRegistrationRole('Registrar')
      setNewUser((current) => ({ ...current, role: 'Registrar' }))
    }
  }, [activeTask, canRegisterUsers, isSchoolAdmin, registrationRole])

  const doAction = async (action, successMessage) => {
    setBusy(true); setError(''); setVerificationCode('')
    try {
      await action()
      if (successMessage) toast.success(t(successMessage))
      await load(activeTask)
      return true
    } catch (requestError) {
      const message = getWorkspaceErrorMessage(requestError, 'The requested change could not be completed.')
      setError(message)
      toast.error(t(message))
      return false
    } finally { setBusy(false) }
  }
  const clearActivityLogs = () => {
    if (!window.confirm(t('Clear all activity logs? This cannot be undone. The clear action itself will be retained in the audit log.'))) return
    doAction(() => request('delete', '/activity-logs'), 'Activity logs cleared.')
  }

  const updateSetup = (key, value) => setSetup((current) => ({ ...current, [key]: value }))
  const updateSchool = (key, value) => setSetup((current) => ({ ...current, school: { ...current.school, [key]: value } }))
  const registerSchool = async (event) => {
    event.preventDefault()
    await doAction(async () => {
      const formData = new FormData()
      Object.entries(newSchool).forEach(([key, value]) => {
        if (['name', 'code', 'region', 'zone', 'wereda', 'contactDetails'].includes(key) && value) {
          formData.append(key, value)
        } else if (['stamp', 'logo'].includes(key) && value) {
          formData.append(key, value)
        }
      })
      if (editingSchoolId) {
        await requestSchool('put', `/${editingSchoolId}`, formData)
      } else {
        await request('post', '/schools', formData)
      }
      setNewSchool(blankRegisteredSchool)
      setEditingSchoolId(null)
    }, editingSchoolId ? 'School updated.' : 'School registered.')
  }
  const editSchool = (school) => {
    setNewSchool({
      name: school.name || '',
      code: school.code || '',
      region: school.region || '',
      zone: school.zone || '',
      wereda: school.wereda || '',
      contactDetails: school.contact_details || '',
      stamp: null,
      logo: null,
      stampPath: school.stamp_path || '',
      logoPath: school.logo_path || '',
    })
    setEditingSchoolId(school.id)
  }
  const cancelSchoolEdit = () => {
    setNewSchool(blankRegisteredSchool)
    setEditingSchoolId(null)
  }
  const deleteSchool = async (school) => {
    if (!window.confirm(t('Are you sure you want to delete this school? This permanently removes associated school data.'))) return
    await doAction(() => requestSchool('delete', `/${school.id}`), 'School deleted.')
  }
  const registerUser = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const { schoolId, ...userDetails } = newUser
      await request('post', '/users', { ...userDetails, school_id: schoolId, role: registrationRole })
      setNewUser({ ...blankUser, role: registrationRole })
      toast.success(t('Successfully registered {role}.', { role: t(registrationRole) }))
      await load(activeTask)
    } catch (requestError) {
      const message = requestError.response?.data?.message || 'Registration failed. Please try again.'
      toast.error(t(message))
    } finally {
      setBusy(false)
    }
  }
  const uploadAsset = async (type, file) => {
    if (!file) return
    const formData = new FormData()
    formData.append('assetType', type)
    formData.append('asset', file)
    setBusy(true); setError('')
    try {
      const { data } = await request('post', '/school-assets', formData)
      updateSchool(data.settingKey, data.path)
      const assetLabels = {
        logo: 'School logo',
        stamp: 'Official stamp',
        'principal-signature': 'Principal signature',
        'vice-principal-signature': 'Vice Principal signature',
        'registrar-signature': 'Registrar signature',
      }
      const assetLabel = assetLabels[type] || 'School asset'
      const message = t('{asset} uploaded.', { asset: t(assetLabel) })
      toast.success(message)
    } catch (requestError) {
      const message = getWorkspaceErrorMessage(requestError, 'Unable to upload school image.')
      setError(message)
      toast.error(t(message))
    } finally { setBusy(false) }
  }

  if (loading && !access) return <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('Loading {workspace}…', { workspace: t(workspaceTitles[activeTask] || 'workspace') })}</p>

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-900">{t(workspaceTitles[activeTask] || 'Administration')}</h2>
        {loading && <p role="status" className="mt-1 text-xs text-slate-500">{t('Refreshing workspace data…')}</p>}
      </div>
      {verificationCode && <p className="rounded-md border border-primary-200 bg-primary-50 p-3 text-sm text-primary-900">{t('Transcript verification code')}: <strong className="select-all font-mono">{verificationCode}</strong></p>}
      {!access && !error && <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('Loading workspace…')}</p>}
      {access && !isSuperAdmin && ['schools', 'all-users', 'view-users', 'audit-logs', 'infrastructure'].includes(activeTask) && <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{t('This system-level workspace is available to Super Admins only.')}</p>}

      {isSuperAdmin && activeTask === 'overview' && <>
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label={t('System metrics')}>
          {[
            { label: 'Total schools', value: systemOverview.length, icon: Building2, accent: 'bg-primary-50 text-primary-700' },
            { label: 'Active schools', value: overviewTotals.activeSchools, icon: School, accent: 'bg-success-50 text-success-700' },
            { label: 'Total Registered Students', value: overviewTotals.totalRegisteredStudents, icon: Users, accent: 'bg-warning-50 text-warning-700' },
            { label: 'Total Active Teachers', value: overviewTotals.totalActiveTeachers, icon: GraduationCap, accent: 'bg-danger-50 text-danger-700' },
          ].map(({ label, value, icon: Icon, accent }) => <article key={label} className="rounded-lg border border-slate-200 bg-white p-5 shadow-panel">
            <div className={`grid h-10 w-10 place-items-center rounded-md ${accent}`}><Icon className="h-5 w-5" /></div>
            <p className="mt-4 text-sm font-medium text-slate-500">{t(label)}</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{loading ? '—' : Number(value).toLocaleString()}</p>
          </article>)}
        </section>
        <SectionTitle title="School status and users by school" description="Review each school's status, School Admin assignment, and user and academic totals.">
          <div className="w-full overflow-x-auto">
            <table className="min-w-[1050px] w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="p-3">{t('School')}</th>
                  <th className="p-3">{t('Status')}</th>
                  <th className="p-3">{t('School Admin')}</th>
                  <th className="p-3">{t('Total users')}</th>
                  <th className="p-3">{t('Total Registered Students')}</th>
                  <th className="p-3">{t('Total Active Teachers')}</th>
                  <th className="p-3">{t('Active Classes / Sections')}</th>
                  <th className="p-3">{t('Current semester')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {systemOverview.map((school) => <tr key={school.id}>
                  <td className="p-3"><strong className="block text-slate-800">{school.name}</strong><span className="text-xs text-slate-500">{school.code}</span></td>
                  <td className="p-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${school.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{t(school.status === 'active' ? 'Active' : 'Inactive')}</span></td>
                  <td className="p-3">{school.schoolAdmins || t('No School Admin assigned')}</td>
                  <td className="p-3 font-semibold">{Number(school.totalUsers || 0).toLocaleString()}</td>
                  <td className="p-3">{Number(school.totalRegisteredStudents || 0).toLocaleString()}</td>
                  <td className="p-3">{Number(school.totalActiveTeachers || 0).toLocaleString()}</td>
                  <td className="p-3">{Number(school.totalActiveSections || 0).toLocaleString()}</td>
                  <td className="p-3">{school.semester ? t(school.semester) : t('Not configured')}{school.academicYear && <span className="mt-1 block text-xs text-slate-500">{formatAcademicYearEc(school.academicYear)}</span>}</td>
                </tr>)}
              </tbody>
            </table>
            {!systemOverview.length && !loading && <p className="p-3 text-sm text-slate-500">{t('No schools have been registered yet.')}</p>}
          </div>
        </SectionTitle>
      </>}

      {isSuperAdmin && activeTask === 'schools' && <>
        <SectionTitle title="Register a school" description="Add an institution and its official contact and identity information.">
          <form key={editingSchoolId || 'new-school'} onSubmit={registerSchool} className="w-full space-y-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="School name" required maxLength={150} value={newSchool.name} onChange={(event) => setNewSchool({ ...newSchool, name: event.target.value })} />
              <Field label="School code" required maxLength={50} value={newSchool.code} onChange={(event) => setNewSchool({ ...newSchool, code: event.target.value })} />
              <Field label="Region" maxLength={100} value={newSchool.region} onChange={(event) => setNewSchool({ ...newSchool, region: event.target.value })} />
              <Field label="Zone" maxLength={100} value={newSchool.zone} onChange={(event) => setNewSchool({ ...newSchool, zone: event.target.value })} />
              <Field label="Wereda" maxLength={100} value={newSchool.wereda} onChange={(event) => setNewSchool({ ...newSchool, wereda: event.target.value })} />
              <Field label="Contact details" maxLength={255} placeholder="Phone or email" value={newSchool.contactDetails} onChange={(event) => setNewSchool({ ...newSchool, contactDetails: event.target.value })} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-slate-700">
                {t('Official stamp (optional; JPEG, PNG, WebP; max 3 MB)')}
                {editingSchoolId && newSchool.stampPath && <a className="mt-2 flex w-fit flex-col text-primary-700 underline" href={newSchool.stampPath} target="_blank" rel="noreferrer"><span>{t('Current stamp')}</span><img src={newSchool.stampPath} alt={t('Current stamp')} className="mt-1 h-16 w-16 rounded border border-slate-200 object-contain" /></a>}
                <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => setNewSchool({ ...newSchool, stamp: event.target.files?.[0] || null })} className="mt-1 block w-full rounded-md border border-slate-300 p-2 text-sm" />
              </label>
              <label className="block text-sm font-medium text-slate-700">
                {t('School logo (optional; JPEG, PNG, WebP; max 3 MB)')}
                {editingSchoolId && newSchool.logoPath && <a className="mt-2 flex w-fit flex-col text-primary-700 underline" href={newSchool.logoPath} target="_blank" rel="noreferrer"><span>{t('Current logo')}</span><img src={newSchool.logoPath} alt={t('Current logo')} className="mt-1 h-16 w-16 rounded border border-slate-200 object-contain" /></a>}
                <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => setNewSchool({ ...newSchool, logo: event.target.files?.[0] || null })} className="mt-1 block w-full rounded-md border border-slate-300 p-2 text-sm" />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button disabled={busy} className="rounded-md bg-primary-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{t(editingSchoolId ? 'Update school' : 'Register school')}</button>
              {editingSchoolId && <button type="button" disabled={busy} onClick={cancelSchoolEdit} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">{t('Cancel edit')}</button>}
            </div>
          </form>
        </SectionTitle>
        <SectionTitle title="Registered schools" description="Review and activate or deactivate institutions in the system.">
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">{t('School')}</th><th className="p-3">{t('Code')}</th><th className="p-3">{t('Location')}</th><th className="p-3">{t('Contact')}</th><th className="p-3">{t('Status')}</th><th className="p-3">{t('Actions')}</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{schools.map((school) => <tr key={school.id}><td className="p-3 font-semibold">{school.name}</td><td className="p-3">{school.code}</td><td className="p-3">{[school.region, school.zone, school.wereda].filter(Boolean).join(', ') || '—'}</td><td className="p-3">{school.contact_details || '—'}</td><td className="p-3">{t(school.status)}</td><td className="p-3"><div className="flex flex-wrap gap-1"><button type="button" disabled={busy} onClick={() => editSchool(school)} aria-label={t('Edit school')} title={t('Edit school')} className="rounded border border-slate-300 px-2 py-1.5 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50">✏️ {t('Edit')}</button><button type="button" disabled={busy} onClick={() => doAction(() => request('patch', `/schools/${school.id}/status`, { status: school.status === 'active' ? 'inactive' : 'active' }), 'School status updated.')} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50">{t(school.status === 'active' ? 'Deactivate' : 'Activate')}</button><button type="button" disabled={busy} onClick={() => deleteSchool(school)} aria-label={t('Delete school')} title={t('Delete school')} className="rounded border border-danger-200 px-2 py-1.5 text-xs font-semibold text-danger-700 hover:bg-danger-50 disabled:opacity-50">🗑️ {t('Delete')}</button></div></td></tr>)}</tbody>
            </table>
            {!schools.length && !loading && <p className="p-3 text-sm text-slate-500">{t('No schools have been registered yet.')}</p>}
          </div>
        </SectionTitle>
      </>}

      {canRegisterUsers && <SectionTitle
        title={isSuperAdmin ? 'Register School Admin' : isSchoolAdmin ? 'Register School Staff' : 'User accounts'}
        description={isSuperAdmin
          ? 'Create a new School Admin account and assign it to an active school.'
          : isSchoolAdmin ? '' : 'Activate accounts, manage roles, reset passwords, and clear login lockouts.'}
      >
        <form onSubmit={registerUser} className="w-full space-y-4 rounded-md bg-slate-50 p-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={registrationRole === 'Student' ? 'Student name' : 'Name'} required maxLength={100} autoComplete="name" value={newUser.name} onChange={(event) => setNewUser({ ...newUser, name: event.target.value })} />
            <Field label="Email" type="email" required maxLength={100} autoComplete="email" value={newUser.email} onChange={(event) => setNewUser({ ...newUser, email: event.target.value })} />
            {isSchoolAdmin
              ? <p className="self-end rounded-md bg-white p-3 text-sm text-slate-600">{t('New accounts will be assigned to your school.')}</p>
              : <label className="block text-sm font-medium text-slate-700">{t(registrationRole === 'School Admin' ? 'Assigned School ID' : 'Assigned School')}<select required value={newUser.schoolId} onChange={(event) => setNewUser({ ...newUser, schoolId: event.target.value })} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"><option value="">{t('Select an active school')}</option>{schools.filter((school) => school.status === 'active').map((school) => <option key={school.id} value={school.id}>{registrationRole === 'School Admin' ? `${school.id} — ${school.name}` : school.name}</option>)}</select></label>}
          </div>
          <button disabled={busy || (!isSchoolAdmin && !schools.some((school) => school.status === 'active'))} className="rounded-md bg-primary-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? t('Registering…') : t('Register {role}', { role: t(registrationRole) })}</button>
        </form>
      </SectionTitle>}

      {isSuperAdmin && activeTask === 'view-users' && <SectionTitle title="View Users" description="Manage School Admin accounts, account status, and login credentials.">
        <div className="w-full overflow-x-auto">
          <table className="min-w-[850px] w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">{t('User')}</th><th className="p-3">{t('Role')}</th><th className="p-3">{t('Assigned schools')}</th><th className="p-3">{t('Status / lock')}</th><th className="p-3">{t('Actions')}</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{users.map((user) => {
              const protectedDefaultAdmin = isProtectedDefaultAdmin(user)
              return <tr key={user.id}>
                <td className="p-3"><strong className="block text-slate-800">{user.name}</strong><span className="text-xs text-slate-500">ID {user.id} · {user.email}</span></td>
                <td className="p-3">{t(user.role)}</td>
                <td className="p-3">{Array.isArray(user.assignedSchools) && user.assignedSchools.length
                  ? <ul className="space-y-2">{user.assignedSchools.map((school) => {
                    const location = [school.region, school.zone, school.woreda].filter(Boolean).join(' | ')
                    return <li key={school.id} className="text-slate-700">
                      <span className="block font-semibold">{school.name}{school.code ? ` (${school.code})` : ''}</span>
                      {location && <span className="mt-0.5 block text-xs text-slate-500">{location}</span>}
                    </li>
                  })}</ul>
                  : <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">{t('Unassigned / No School')}</span>}</td>
                <td className="p-3">
                  <span className={user.isActive ? 'text-emerald-700' : 'text-danger-700'}>{t(user.isActive ? 'Enabled' : 'Disabled')}</span>
                  {user.lockedUntil && <span className="mt-1 block text-xs text-amber-700">{t('Locked until {date}', { date: new Date(user.lockedUntil).toLocaleString() })}</span>}
                  {Number(user.failedLoginAttempts) > 0 && <span className="mt-1 block text-xs text-amber-700">{t('Failed sign-in attempts: {count}', { count: user.failedLoginAttempts })}</span>}
                </td>
                <td className="space-x-2 p-3">
                  {protectedDefaultAdmin
                    ? <span className="text-xs font-semibold text-slate-500">{t('Protected')}</span>
                    : <>
                      <button disabled={busy} onClick={() => doAction(() => request('patch', `/users/${user.id}`, { isActive: !user.isActive }), 'Account status updated.')} className="rounded border border-slate-300 px-2 py-1.5 text-xs font-semibold">{t(user.isActive ? 'Disable' : 'Enable')}</button>
                      {(Number(user.failedLoginAttempts) > 0 || user.lockedUntil) && <button disabled={busy} onClick={() => doAction(() => request('post', `/users/${user.id}/unlock`), 'Account unlocked.')} className="rounded border border-slate-300 px-2 py-1.5 text-xs font-semibold">{t('Unlock')}</button>}
                      <ResetPasswordInput user={user} busy={busy} onReset={(password) => doAction(() => request('post', `/users/${user.id}/reset-password`, { password }), 'Password reset and account unlocked.')} />
                      {normalizeRole(user.role) === 'School Admin' && <button
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(t('Delete School Admin {name}? This removes the account, but keeps the school and its records.', { name: user.name }))) {
                            doAction(() => request('delete', `/users/${user.id}`), 'School Admin account deleted.')
                          }
                        }}
                        className="rounded border border-red-300 px-2 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                      >{t('Delete')}</button>}
                    </>}
                </td>
              </tr>
            })}</tbody>
          </table>
          {!users.length && !loading && <p className="p-3 text-sm text-slate-500">{t('No School Admin accounts have been registered yet.')}</p>}
        </div>
      </SectionTitle>}

      {isSuperAdmin && activeTask === 'system-access' && <SectionTitle title="Regional System Control" description="Open or close the regional SIMS for all non-administrator users.">
        <div className="w-full max-w-2xl space-y-5">
          <div className={`rounded-lg border p-4 ${systemStatus.isSystemActive ? 'border-emerald-200 bg-emerald-50' : 'border-amber-300 bg-amber-50'}`}>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{t('Current status')}</p>
            <p className={`mt-1 text-lg font-bold ${systemStatus.isSystemActive ? 'text-emerald-700' : 'text-amber-800'}`}>
              {systemStatus.isSystemActive ? t('System Open / Active') : t('System Closed / Maintenance Mode')}
            </p>
          </div>
          <label className="block text-sm font-medium text-slate-700">
            {t('Closure or maintenance message')}
            <textarea
              rows="3"
              maxLength={500}
              value={closureMessage}
              onChange={(event) => setClosureMessage(event.target.value)}
              placeholder={t('Enter a message users will see while the system is closed.')}
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => doAction(async () => {
              const { data } = await axios.put(
                '/api/system-admin/toggle-status',
                { isSystemActive: !systemStatus.isSystemActive, closureMessage: closureMessage.trim() },
                { headers: { Authorization: `Bearer ${readSessionToken()}` } }
              )
              setSystemStatus({
                isSystemActive: data.isSystemActive,
                closureMessage: data.closureMessage || '',
              })
              setClosureMessage(data.closureMessage || '')
            }, systemStatus.isSystemActive ? 'System closed successfully.' : 'System opened successfully.')}
            className={`rounded-md px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50 ${systemStatus.isSystemActive ? 'bg-danger-700 hover:bg-danger-800' : 'bg-emerald-700 hover:bg-emerald-800'}`}
          >
            {busy ? t('Updating…') : systemStatus.isSystemActive ? t('Close System') : t('Open System')}
          </button>
        </div>
      </SectionTitle>}

      {canManageSetup && ['academic-infrastructure', 'school-profile'].includes(activeTask) && <SectionTitle title={activeTask === 'school-profile' ? 'School Profile & Metadata' : 'Academic Infrastructure'} description={activeTask === 'school-profile' ? 'Review and update your assigned school information.' : 'Maintain academic years, semesters, active grade sections, and school metadata.'}>
        {activeTask === 'school-profile' ? <div className="w-full space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="School name" required maxLength={150} value={setup.school.school_name || ''} onChange={(event) => updateSchool('school_name', event.target.value)} />
            <Field label="School code" value={setup.school.school_code || ''} readOnly />
            <Field label="School address" maxLength={255} value={setup.school.address || ''} onChange={(event) => updateSchool('address', event.target.value)} />
            <Field label="Region" maxLength={100} value={setup.school.region || ''} onChange={(event) => updateSchool('region', event.target.value)} />
            <Field label="Zone" maxLength={100} value={setup.school.zone || ''} onChange={(event) => updateSchool('zone', event.target.value)} />
            <Field label="Woreda" maxLength={100} value={setup.school.wereda || ''} onChange={(event) => updateSchool('wereda', event.target.value)} />
            <Field label="Campus city" maxLength={100} value={setup.school.campus_city || ''} onChange={(event) => updateSchool('campus_city', event.target.value)} />
            <Field label="Campus latitude" type="number" step="any" min="-90" max="90" value={setup.school.campus_latitude || ''} onChange={(event) => updateSchool('campus_latitude', event.target.value)} />
            <Field label="Campus longitude" type="number" step="any" min="-180" max="180" value={setup.school.campus_longitude || ''} onChange={(event) => updateSchool('campus_longitude', event.target.value)} />
            <Field label="Contact information" maxLength={255} placeholder="Phone or email" value={setup.school.contact_details || setup.school.contact || ''} onChange={(event) => updateSchool('contact_details', event.target.value)} />
            <p className="text-sm text-slate-500 sm:col-span-2 lg:col-span-3">{t('Enter only the verified campus city and GPS coordinates. The map and directions stay unavailable until valid coordinates are saved.')}</p>
          </div>
          {isSuperAdmin && <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div>
              <h3 className="font-semibold text-slate-900">{t('Public contact details')}</h3>
              <p className="mt-1 text-sm text-slate-600">{t('These verified details appear on the public Contact page. Separate multiple phone numbers or email addresses with commas.')}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="School name in Amharic" maxLength={150} value={setup.school.school_name_am || ''} onChange={(event) => updateSchool('school_name_am', event.target.value)} />
              <Field label="Public phone numbers" maxLength={500} value={setup.school.phone_numbers || ''} onChange={(event) => updateSchool('phone_numbers', event.target.value)} />
              <Field label="Public email addresses" type="text" maxLength={500} value={setup.school.email_addresses || ''} onChange={(event) => updateSchool('email_addresses', event.target.value)} />
              <Field label="Operating hours" maxLength={500} value={setup.school.operating_hours || ''} onChange={(event) => updateSchool('operating_hours', event.target.value)} />
            </div>
          </div>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-3">
              <Field label="Logo URL" maxLength={500} value={setup.school.logo_path || ''} onChange={(event) => updateSchool('logo_path', event.target.value)} />
              <label className="block text-sm font-medium text-slate-700">{t('Upload school logo (JPEG, PNG, WebP; max 3 MB)')}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadAsset('logo', event.target.files?.[0])} className="mt-1 block w-full text-sm" /></label>
              {setup.school.logo_path && <img src={setup.school.logo_path} alt={t('School logo')} className="h-16 max-w-48 object-contain" />}
            </div>
            <div className="space-y-3">
              <Field label="Official stamp URL" maxLength={500} value={setup.school.school_stamp_url || ''} onChange={(event) => updateSchool('school_stamp_url', event.target.value)} />
              <label className="block text-sm font-medium text-slate-700">{t('Upload official stamp (JPEG, PNG, WebP; max 3 MB)')}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadAsset('stamp', event.target.files?.[0])} className="mt-1 block w-full text-sm" /></label>
              {setup.school.school_stamp_url && <img src={setup.school.school_stamp_url} alt={t('Official school stamp')} className="h-16 max-w-48 object-contain" />}
            </div>
            <div className="space-y-3">
              <Field label="Principal signature URL" maxLength={500} value={setup.school.principal_signature_url || ''} onChange={(event) => updateSchool('principal_signature_url', event.target.value)} />
              <label className="block text-sm font-medium text-slate-700">{t('Upload principal digital signature (JPEG, PNG, WebP; max 3 MB)')}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadAsset('principal-signature', event.target.files?.[0])} className="mt-1 block w-full text-sm" /></label>
              {setup.school.principal_signature_url && <img src={setup.school.principal_signature_url} alt={t('Principal digital signature')} className="h-16 max-w-48 object-contain" />}
            </div>
            <div className="space-y-3">
              <Field label="Vice Principal signature URL" maxLength={500} value={setup.school.vice_principal_signature_url || ''} onChange={(event) => updateSchool('vice_principal_signature_url', event.target.value)} />
              <label className="block text-sm font-medium text-slate-700">{t('Upload Vice Principal digital signature (JPEG, PNG, WebP; max 3 MB)')}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadAsset('vice-principal-signature', event.target.files?.[0])} className="mt-1 block w-full text-sm" /></label>
              {setup.school.vice_principal_signature_url && <img src={setup.school.vice_principal_signature_url} alt={t('Vice Principal digital signature')} className="h-16 max-w-48 object-contain" />}
            </div>
            <div className="space-y-3">
              <Field label="Registrar signature URL" maxLength={500} value={setup.school.registrar_signature_url || ''} onChange={(event) => updateSchool('registrar_signature_url', event.target.value)} />
              <label className="block text-sm font-medium text-slate-700">{t('Upload Registrar digital signature (JPEG, PNG, WebP; max 3 MB)')}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadAsset('registrar-signature', event.target.files?.[0])} className="mt-1 block w-full text-sm" /></label>
              {setup.school.registrar_signature_url && <img src={setup.school.registrar_signature_url} alt={t('Registrar digital signature')} className="h-16 max-w-48 object-contain" />}
            </div>
            <div className="space-y-3">
              <Field label="Teacher signature URL" maxLength={500} value={setup.school.teacher_signature_url || ''} onChange={(event) => updateSchool('teacher_signature_url', event.target.value)} />
              <label className="block text-sm font-medium text-slate-700">{t('Upload default teacher signature (JPEG, PNG, WebP; max 3 MB)')}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadAsset('teacher-signature', event.target.files?.[0])} className="mt-1 block w-full text-sm" /></label>
              {setup.school.teacher_signature_url && <img src={setup.school.teacher_signature_url} alt={t('Default teacher signature')} className="h-16 max-w-48 object-contain" />}
            </div>
          </div>
          <button disabled={busy} onClick={() => {
            const { school_name, address, region, zone, wereda, campus_city, campus_latitude, campus_longitude, contact_details, logo_path, school_stamp_url, principal_signature_url, vice_principal_signature_url, registrar_signature_url, teacher_signature_url } = setup.school
            const publicContact = isSuperAdmin
              ? { school_name_am: setup.school.school_name_am || '', phone_numbers: setup.school.phone_numbers || '', email_addresses: setup.school.email_addresses || '', operating_hours: setup.school.operating_hours || '' }
              : {}
            doAction(() => request('put', '/setup', { school: { school_name, address, region, zone, wereda, campus_city, campus_latitude, campus_longitude, contact_details, logo_path, school_stamp_url, principal_signature_url, vice_principal_signature_url, registrar_signature_url, teacher_signature_url, ...publicContact } }), 'School profile saved.')
          }} className="rounded-md bg-primary-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{t('Save school profile')}</button>
        </div> : <div className="w-full space-y-6">
          {activeTask === 'system-access' && <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(setup.school).map(([key, value]) => <Field key={key} label={key.replaceAll('_', ' ')} value={value || ''} onChange={(event) => updateSchool(key, event.target.value)} />)}</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium text-slate-700">{t('Upload school logo (JPEG, PNG, WebP; max 3 MB)')}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadAsset('logo', event.target.files?.[0])} className="mt-1 block w-full text-sm" />{setup.school.logo_path && <img src={setup.school.logo_path} alt={t('Current school logo')} className="mt-2 h-16 max-w-48 object-contain" />}</label>
              <label className="block text-sm font-medium text-slate-700">{t('Upload official stamp (JPEG, PNG, WebP; max 3 MB)')}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadAsset('stamp', event.target.files?.[0])} className="mt-1 block w-full text-sm" />{setup.school.stamp_path && <img src={setup.school.stamp_path} alt={t('Current official stamp')} className="mt-2 h-16 max-w-48 object-contain" />}</label>
            </div>
          </>}
          <div><div className="mb-1 flex items-center justify-between gap-3"><h3 className="font-semibold text-slate-800">{t('Academic years')}</h3><button onClick={() => updateSetup('years', [...setup.years, { ...blankYear }])} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold">{t('Add year')}</button></div>
            <p className="mb-3 text-sm text-slate-500">{t('Define each school year and its dates. Mark the year currently in progress as active; only one year can be active at a time.')}</p>
            {setup.years.map((year, index) => <div key={`${year.id || 'new'}-${index}`} className="mb-2 grid gap-2 rounded-md bg-slate-50 p-3 sm:grid-cols-4">
              <Field label="Academic year name" placeholder="e.g. 2026/2027" value={year.name} onChange={(event) => updateSetup('years', setup.years.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} />
              <Field label="First day of the school year" type="date" value={year.startDate?.slice(0, 10) || ''} onChange={(event) => updateSetup('years', setup.years.map((item, i) => i === index ? { ...item, startDate: event.target.value } : item))} />
              <Field label="Last day of the school year" type="date" value={year.endDate?.slice(0, 10) || ''} onChange={(event) => updateSetup('years', setup.years.map((item, i) => i === index ? { ...item, endDate: event.target.value } : item))} />
              <label title={t('The active year is used for current student and teacher records.')} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(year.isActive)} onChange={(event) => updateSetup('years', setup.years.map((item, i) => i === index ? { ...item, isActive: event.target.checked } : { ...item, isActive: false }))} />{t('Current academic year')}</label>
            </div>)}
          </div>
          <div><div className="mb-1 flex items-center justify-between gap-3"><h3 className="font-semibold text-slate-800">{t('Semesters')}</h3><button onClick={() => updateSetup('terms', [...setup.terms, { ...blankTerm }])} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold">{t('Add semester')}</button></div>
            <p className="mb-3 text-sm text-slate-500">{t('Break a school year into semesters, link each semester to its year, and enter its dates. Mark the semester currently in progress as current.')}</p>
            {setup.terms.map((term, index) => <div key={term.id || `semester-${index}`} className="mb-2 grid gap-2 rounded-md bg-slate-50 p-3 sm:grid-cols-4">
              <label className="block text-sm font-medium text-slate-700">{t('School year')}<select value={term.academicYearId} onChange={(event) => updateSetup('terms', setup.terms.map((item, i) => i === index ? { ...item, academicYearId: event.target.value } : item))} className="mt-1 block w-full rounded border border-slate-300 p-2"><option value="">{t('Choose a school year')}</option>{setup.years.filter((year) => year.id).map((year) => <option key={year.id} value={year.id}>{formatAcademicYearEc(year.name)}</option>)}</select></label>
              <Field label="Semester name" placeholder="e.g. Semester 1" value={term.name} onChange={(event) => updateSetup('terms', setup.terms.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} />
              <Field label="First day of the semester" type="date" value={term.startDate?.slice(0, 10) || ''} onChange={(event) => updateSetup('terms', setup.terms.map((item, i) => i === index ? { ...item, startDate: event.target.value } : item))} />
              <Field label="Last day of the semester" type="date" value={term.endDate?.slice(0, 10) || ''} onChange={(event) => updateSetup('terms', setup.terms.map((item, i) => i === index ? { ...item, endDate: event.target.value } : item))} />
              <label title={t('The current semester is shown in teacher workspaces and used when saving grades.')} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(term.isActive)} onChange={(event) => updateSetup('terms', setup.terms.map((item, i) => i === index ? { ...item, isActive: event.target.checked } : { ...item, isActive: false }))} />{t('Current semester')}</label>
            </div>)}
          </div>
          <div><div className="mb-1 flex items-center justify-between gap-3"><h3 className="font-semibold text-slate-800">{t('Grade sections (9–12)')}</h3><button onClick={() => updateSetup('sections', [...setup.sections, { ...blankSection }])} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold">{t('Add grade section')}</button></div>
            <p className="mb-3 text-sm text-slate-500">{t('Create the class groups used for enrollment and teacher assignments. Add one row per grade and section, such as Grade 10 · Section A.')}</p>
            <div className="space-y-2">{setup.sections.map((section, index) => <div key={section.id || `section-${index}`} className="flex flex-wrap items-center gap-2 rounded-md bg-slate-50 p-3">
              <label className="block text-sm font-medium text-slate-700">{t('Grade')}<select aria-label={t('Grade level')} value={section.gradeLevel} onChange={(event) => updateSetup('sections', setup.sections.map((item, i) => i === index ? { ...item, gradeLevel: event.target.value } : item))} className="mt-1 rounded border border-slate-300 p-2">{grades.map((grade) => <option key={grade}>{t(grade)}</option>)}</select></label>
              <label className="block text-sm font-medium text-slate-700">{t('Section name')}<input required maxLength={30} value={section.sectionName} onChange={(event) => updateSetup('sections', setup.sections.map((item, i) => i === index ? { ...item, sectionName: event.target.value } : item))} placeholder={t('e.g. Section A')} className="mt-1 rounded border border-slate-300 p-2 text-sm" /></label>
              <label title={t('Only active sections can be assigned to teachers or selected during enrollment.')} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(section.isActive)} onChange={(event) => updateSetup('sections', setup.sections.map((item, i) => i === index ? { ...item, isActive: event.target.checked } : item))} />{t('Available for enrollment')}</label>
            </div>)}</div>
          </div>
          <button disabled={busy} onClick={() => doAction(() => request('put', '/setup', { ...setup, school: activeTask === 'system-access' ? setup.school : {} }), 'Academic configuration saved.')} className="rounded-md bg-primary-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{t('Save academic configuration')}</button>
        </div>}
      </SectionTitle>}

      {permitted.has('health') && health && ['audit-logs', 'infrastructure'].includes(activeTask) && <SectionTitle title="System health" description="Live API process and database connection measurements.">
        <div className="grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-4">{[
          ['Overall', health.status], ['Database', `${health.database.status} · ${health.database.responseMs} ms`],
          ['Process uptime', `${health.process.uptimeSeconds}s`], ['Process RSS', `${Math.round(health.process.memoryBytes / 1024 / 1024)} MB`],
          ['Host platform', health.host.platform], ['CPU cores', health.host.cpus],
          ['Free memory', `${Math.round(health.host.freeMemoryBytes / 1024 / 1024)} MB`],
          ['Total memory', `${Math.round(health.host.totalMemoryBytes / 1024 / 1024)} MB`],
        ].map(([label, value]) => <div key={label} className="rounded bg-slate-50 p-3"><p className="text-xs text-slate-500">{t(label)}</p><p className="mt-1 font-bold text-slate-800">{typeof value === 'string' ? t(value) : value}</p></div>)}</div>
      </SectionTitle>}

      {isSuperAdmin && activeTask === 'audit-logs' && <section className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 shadow-panel sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">{t('Admin Dashboard')} <span className="px-1 text-slate-400">/</span> {t('System Administration')}</p>
            <h2 className="mt-2 text-xl font-bold text-slate-900">{t('System Security & Action Audit Logs')}</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-500">{t('Real-time log of user registrations, logins, evaluation submissions, course assignments, and account locks.')}</p>
            <p className="mt-1 text-xs text-slate-400">{t('Updates automatically every 15 seconds.')}</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="max-w-[150px] text-right sm:max-w-none">
              <p className="truncate text-xs font-semibold text-slate-800 sm:text-sm">{user?.name || t('System Administrator')}</p>
              <p className="text-[10px] text-slate-500 sm:text-xs">{t(user?.role || 'Super Admin')}</p>
            </div>
            <button type="button" disabled={busy || loading} onClick={clearActivityLogs} className="rounded-md border border-red-300 px-3 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-50">{t('Clear Logs')}</button>
          </div>
        </div>

        <div className="grid gap-3 rounded-lg bg-slate-50 p-3 md:grid-cols-4">
          <label className="block text-sm font-medium text-slate-700">
            {t('Search audit records')}
            <input value={auditSearch} onChange={(event) => setAuditSearch(event.target.value)} placeholder={t('Actor, action, details, or IP address')} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100" />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            {t('Filter by role')}
            <select value={auditRoleFilter} onChange={(event) => setAuditRoleFilter(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100">
              <option value="">{t('All roles')}</option>
              {auditRoleOptions.map((role) => <option key={role} value={role}>{t(role)}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-slate-700">
            {t('Filter by action event')}
            <select value={auditActionFilter} onChange={(event) => setAuditActionFilter(event.target.value)} className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100">
              <option value="">{t('All action events')}</option>
              {auditActionOptions.map((action) => <option key={action} value={action}>{t(action)}</option>)}
            </select>
          </label>
          <div className="flex items-end">
            <button type="button" onClick={() => { setAuditSearch(''); setAuditRoleFilter(''); setAuditActionFilter('') }} className="rounded-md px-3 py-2 text-sm font-semibold text-primary-800 hover:bg-primary-50">{t('Clear filters')}</button>
          </div>
        </div>

        <div className="w-full overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="whitespace-nowrap px-4 py-3">{t('Timestamp')}</th>
                <th className="whitespace-nowrap px-4 py-3">{t('Actor / User')}</th>
                <th className="whitespace-nowrap px-4 py-3">{t('Role')}</th>
                <th className="whitespace-nowrap px-4 py-3">{t('Action Event')}</th>
                <th className="px-4 py-3">{t('Details')}</th>
                <th className="whitespace-nowrap px-4 py-3">{t('IP Address')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredActivityLogs.map((entry) => {
                const timestamp = new Date(entry.created_at)
                const detailsText = getAuditDetailsText(entry.details)
                return <tr key={entry.id} className="transition-colors hover:bg-emerald-50/40">
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{Number.isNaN(timestamp.getTime()) ? '—' : timestamp.toLocaleString()}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-800">{entry.actor_display_name || (entry.actor_id ? `${t('User')} #${entry.actor_id}` : t('System'))}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-bold tracking-wide ${getAuditRoleClass(entry.actor_role)}`}>{t(getAuditRoleLabel(entry.actor_role))}</span></td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-bold tracking-wide ${getAuditActionClass(entry.action)}`}>{t(getAuditActionLabel(entry.action))}</span></td>
                  <td title={detailsText} className="max-w-md px-4 py-3 text-slate-600"><span className="line-clamp-2 break-words">{detailsText}</span></td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-600">{entry.ip_address || '—'}</td>
                </tr>
              })}
            </tbody>
          </table>
          {!filteredActivityLogs.length && <p className="p-4 text-sm text-slate-500">{activityLogs.length ? t('No audit records match the selected filters.') : loading ? t('Loading audit records…') : t('No activity events have been recorded yet.')}</p>}
        </div>
        <p className="text-xs text-slate-500">{t('Showing {count} matching records from the latest 500.', { count: filteredActivityLogs.length })}</p>
      </section>}

    </div>
  )
}
