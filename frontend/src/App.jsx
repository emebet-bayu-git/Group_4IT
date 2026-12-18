import React, { useEffect, useState } from 'react'
import axios from 'axios'
import AboutPage from './pages/AboutPage.jsx'
import AnnouncementPage from './pages/AnnouncementPage.jsx'
import ContactPage from './pages/ContactPage.jsx'
import DashboardPage from './pages/DashboardPage.jsx'
import HomePage from './pages/HomePage.jsx'
import ServicesPage from './pages/ServicesPage.jsx'
import SupportPage from './pages/SupportPage.jsx'
import LoginPage, {
  clearSession,
  readSessionToken,
  readSessionUser,
  updateSessionPasswordStatus,
  updateSessionRole,
  updateSessionToken,
  updateSessionUser,
} from './pages/LoginPage.jsx'
import PasswordResetPage from './pages/PasswordResetPage.jsx'
import MainLayout from './components/MainLayout.jsx'
import { AcademicProvider } from './contexts/AcademicContext.jsx'
import { I18nProvider } from './i18n/I18nContext.jsx'
import { normalizeRole } from '../../shared/roles.js'
import { toast, Toaster } from 'react-hot-toast'
import { AlertTriangle, CheckCircle, XCircle } from 'lucide-react'

const toastClassName = 'flex items-center gap-2 rounded-lg border px-4 py-3 shadow-md'

const publicPaths = {
  home: '/',
  login: '/login',
  about: '/about',
  services: '/services',
  support: '/support',
  contact: '/contact',
  announcements: '/announcements',
}

function readPublicView() {
  if (/^\/announcements\/[1-9]\d*$/.test(window.location.pathname)) return 'announcement-detail'
  return Object.keys(publicPaths).find((view) => publicPaths[view] === window.location.pathname) || 'home'
}

function readAnnouncementId() {
  const match = window.location.pathname.match(/^\/announcements\/([1-9]\d*)$/)
  return match ? match[1] : null
}

function readServiceSlug() {
  return new URLSearchParams(window.location.search).get('service') || null
}

function AppContent() {
  const [authUser, setAuthUser] = useState(readSessionUser)
  const [publicView, setPublicView] = useState(readPublicView)
  const [announcementId, setAnnouncementId] = useState(readAnnouncementId)
  const [serviceSlug, setServiceSlug] = useState(readServiceSlug)
  const [servicesViewVersion, setServicesViewVersion] = useState(0)
  const [assignedRolesVerified, setAssignedRolesVerified] = useState(false)
  const [loginNotice, setLoginNotice] = useState('')

  useEffect(() => {
    const interceptorId = axios.interceptors.response.use(
      (response) => response,
      (error) => {
        const code = error.response?.data?.code
        const invalidSessionCodes = [
          'STUDENT_TRANSFERRED_OUT',
          'STUDENT_ACCOUNT_INACTIVE',
          'ACCOUNT_INACTIVE',
        ]
        const requestHeaders = error.config?.headers
        const hasAuthHeader = Boolean(requestHeaders?.Authorization || requestHeaders?.authorization)
        if (hasAuthHeader && readSessionToken() && invalidSessionCodes.includes(code)) {
          clearSession()
          setAuthUser(null)
          setAssignedRolesVerified(false)
          setLoginNotice(error.response?.data?.message
            || 'This account is inactive or has been transferred to another school.')
          if (window.location.pathname !== publicPaths.login) {
            window.history.replaceState({}, '', publicPaths.login)
          }
          setPublicView('login')
        }
        return Promise.reject(error)
      }
    )
    return () => axios.interceptors.response.eject(interceptorId)
  }, [])

  useEffect(() => {
    if (!authUser || authUser.mustChangePassword || assignedRolesVerified) return undefined
    let active = true
    axios.get('/api/auth/me', {
      headers: { Authorization: `Bearer ${readSessionToken()}` },
    }).then(async ({ data }) => {
      let role = normalizeRole(data.role)
      let assignedRoles = Array.isArray(data.assignedRoles)
        ? [...new Set(data.assignedRoles.map(normalizeRole).filter(Boolean))]
        : []
      let hasActingPrincipalAuthority = Boolean(data.hasActingPrincipalAuthority)
      if (!Array.isArray(data.assignedRoles)
        || data.assignedRoles.some((assignedRole) => !normalizeRole(assignedRole))
        || !assignedRoles.length) {
        throw new Error('Invalid authenticated role assignments.')
      }
      if (!assignedRoles.includes(role)) {
        const { data: activation } = await axios.post('/api/auth/activate-role', {
          role: assignedRoles[0],
        }, {
          headers: { Authorization: `Bearer ${readSessionToken()}` },
        })
        role = normalizeRole(activation.role)
        assignedRoles = Array.isArray(activation.assignedRoles)
          ? [...new Set(activation.assignedRoles.map(normalizeRole).filter(Boolean))]
          : []
        hasActingPrincipalAuthority = Boolean(activation.hasActingPrincipalAuthority)
        if (!activation.token
          || !Array.isArray(activation.assignedRoles)
          || activation.assignedRoles.some((assignedRole) => !normalizeRole(assignedRole))
          || !assignedRoles.includes(role)) {
          throw new Error('Invalid role activation response.')
        }
        updateSessionToken(activation.token)
      }
      if (!role || !assignedRoles.includes(role)) {
        throw new Error('Invalid authenticated role assignments.')
      }
      if (!active) return
      updateSessionRole(role, assignedRoles, hasActingPrincipalAuthority)
      setAuthUser((current) => current && ({
        ...current,
        role,
        systemRole: role,
        assignedRoles,
        hasActingPrincipalAuthority,
        name: data.name || current.name,
        identifier: String(data.id || current.identifier),
      }))
      setAssignedRolesVerified(true)
    }).catch((error) => {
      if (!active) return
      if (error.response?.status === 401) {
        clearSession()
        setAuthUser(null)
        return
      }
      toast.error(error.response?.data?.message || error.message || 'Unable to verify assigned workspace roles.')
    })
    return () => { active = false }
  }, [authUser?.identifier, authUser?.mustChangePassword, assignedRolesVerified])

  useEffect(() => {
    const handlePopState = () => {
      setPublicView(readPublicView())
      setAnnouncementId(readAnnouncementId())
      setServiceSlug(readServiceSlug())
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  const completeLogin = async (credentials) => {
    const { data } = await axios.post('/api/auth/login', {
      identifier: credentials.identifier,
      password: credentials.password,
    })
    const role = normalizeRole(data.role)
    const assignedRoles = Array.isArray(data.assignedRoles)
      ? [...new Set(data.assignedRoles.map(normalizeRole).filter(Boolean))]
      : []
    if (!data.token || !role) {
      throw new Error('Invalid authentication response.')
    }
    if (!Array.isArray(data.assignedRoles)
      || data.assignedRoles.some((assignedRole) => !normalizeRole(assignedRole))
      || !assignedRoles.includes(role)) {
      throw new Error('Invalid authentication response.')
    }
    const user = {
      role,
      systemRole: normalizeRole(data.systemRole) || role,
      assignedRoles,
      hasActingPrincipalAuthority: Boolean(data.hasActingPrincipalAuthority),
      name: data.name,
      identifier: data.identifier || credentials.identifier,
      avatarPath: data.avatarPath || '',
      mustChangePassword: Boolean(data.mustChangePassword),
    }
    setAuthUser(user)
    setAssignedRolesVerified(true)
    return { ...data, ...user }
  }

  const changeActiveRole = async (role, period = null, availableAssignedRoles = null) => {
    const nextRole = normalizeRole(role)
    const assignedRoles = Array.isArray(availableAssignedRoles)
      ? [...new Set(availableAssignedRoles.map(normalizeRole).filter(Boolean))]
      : Array.isArray(authUser?.assignedRoles) ? authUser.assignedRoles : []
    if (!nextRole || !assignedRoles.includes(nextRole)) {
      throw new Error('You cannot switch to a role that is not assigned to your account.')
    }
    if (nextRole === normalizeRole(authUser.role)) return

    const { data } = await axios.post('/api/auth/activate-role', { role: nextRole }, {
      headers: {
        Authorization: `Bearer ${readSessionToken()}`,
        ...(period?.academicYearId
          ? { 'X-Academic-Year-Id': String(period.academicYearId) }
          : {}),
        ...(period?.semesterId
          ? { 'X-Academic-Semester-Id': String(period.semesterId) }
          : {}),
      },
    })
    const activeRole = normalizeRole(data.role)
    const responseAssignedRoles = Array.isArray(data.assignedRoles)
      ? [...new Set(data.assignedRoles.map(normalizeRole).filter(Boolean))]
      : []
    if (!data.token || activeRole !== nextRole
      || !Array.isArray(data.assignedRoles)
      || data.assignedRoles.some((assignedRole) => !normalizeRole(assignedRole))
      || !responseAssignedRoles.includes(activeRole)) {
      throw new Error('Invalid role switch response.')
    }
    updateSessionToken(data.token)
    const hasActingPrincipalAuthority = Boolean(data.hasActingPrincipalAuthority)
    updateSessionRole(activeRole, responseAssignedRoles, hasActingPrincipalAuthority)
    setAuthUser((current) => ({
      ...current,
      role: activeRole,
      systemRole: activeRole,
      assignedRoles: responseAssignedRoles,
      hasActingPrincipalAuthority,
    }))
    setAssignedRolesVerified(true)
  }

  const logout = async () => {
    try {
      await axios.post('/api/auth/logout', {}, {
        headers: { Authorization: `Bearer ${readSessionToken()}` },
      })
    } catch {
      toast.error('The session was closed, but the logout event could not be recorded.')
    } finally {
      clearSession()
      setAuthUser(null)
      window.history.replaceState({}, '', publicPaths.login)
      setPublicView('login')
    }
  }

  if (authUser) {
    if (authUser.mustChangePassword) {
      return <PasswordResetPage
        user={authUser}
        onPasswordChanged={(token) => {
          updateSessionToken(token)
          updateSessionPasswordStatus(false)
          setAuthUser((current) => ({ ...current, mustChangePassword: false }))
        }}
        onLogout={logout}
      />
    }
    if (!assignedRolesVerified) {
      return <main className="grid min-h-screen place-items-center bg-slate-50 p-6">
        <p role="status" className="text-sm font-medium text-slate-600">Verifying your assigned workspace roles…</p>
      </main>
    }
    return (
      <AcademicProvider key={`${authUser.identifier}-${authUser.role}`} user={authUser}>
        <DashboardPage
          user={authUser}
          onRoleChange={changeActiveRole}
          onUserUpdated={(profile) => {
            updateSessionUser(profile)
            setAuthUser((current) => ({
              ...current,
              name: profile.name,
              identifier: String(profile.id),
              avatarPath: profile.avatarPath || '',
            }))
          }}
          onLogout={logout}
        />
      </AcademicProvider>
    )
  }

  const navigate = (page, id) => {
    const isAnnouncementDetail = page === 'announcement'
    const isServiceSelection = page === 'services' && typeof id === 'string' && id.length > 0
    if (page === 'services') setServicesViewVersion((version) => version + 1)
    let path = publicPaths[page] || publicPaths.home
    if (isAnnouncementDetail) path = `${publicPaths.announcements}/${encodeURIComponent(id)}`
    if (isServiceSelection) path = `${publicPaths.services}?service=${encodeURIComponent(id)}`
    const targetView = isAnnouncementDetail ? 'announcement-detail' : page
    const targetPath = path
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== targetPath) {
      window.history.pushState({}, '', targetPath)
    }
    setPublicView(targetView)
    setAnnouncementId(isAnnouncementDetail ? String(id) : null)
    setServiceSlug(isServiceSelection ? id : null)
  }

  return (
    <MainLayout currentPage={publicView} onNavigate={navigate}>
      {publicView === 'login' && <LoginPage
        notice={loginNotice}
        onNoticeDismiss={() => setLoginNotice('')}
        onBack={() => navigate('home')}
        onLogin={completeLogin}
      />}
      {publicView === 'about' && <AboutPage onHome={() => navigate('home')} />}
      {publicView === 'services' && <ServicesPage key={servicesViewVersion} selectedServiceSlug={serviceSlug} onSelectionChange={setServiceSlug} onNavigate={navigate} />}
      {publicView === 'support' && <SupportPage />}
      {publicView === 'contact' && <ContactPage onNavigate={navigate} />}
      {(publicView === 'announcements' || publicView === 'announcement-detail') && (
        <AnnouncementPage key={announcementId || 'announcements'} announcementId={announcementId} onNavigate={navigate} />
      )}
      {publicView === 'home' && <HomePage onNavigate={navigate} />}
    </MainLayout>
  )
}

export default function App() {
  return (
    <I18nProvider>
      <AppContent />
      <Toaster
        position="top-right"
        reverseOrder={false}
        toastOptions={{
          duration: 4000,
          success: {
            className: `${toastClassName} bg-emerald-50 border-emerald-200 text-emerald-800`,
            icon: <CheckCircle className="h-5 w-5 shrink-0 text-emerald-600" />,
          },
          error: {
            className: `${toastClassName} bg-red-50 border-red-200 text-red-800`,
            icon: <XCircle className="h-5 w-5 shrink-0 text-red-600" />,
          },
        }}
      />
    </I18nProvider>
  )
}
