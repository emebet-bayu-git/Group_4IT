import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { GraduationCap, Search, ShieldCheck, Users } from 'lucide-react'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import ResultApprovalDelegationPanel from './ResultApprovalDelegationPanel.jsx'

const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })

const isActingPrincipalDelegationError = (error) => error.response?.status === 403
  && error.response?.data?.message === 'An active Acting Principal delegation is required for this workspace.'

export default function PrincipalWorkspaceOverview({ isActingPrincipal = false, onAuthorityLost }) {
  const { t } = useTranslation()
  const [overview, setOverview] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('All')
  const [statusFilter, setStatusFilter] = useState('All')

  useEffect(() => {
    let active = true
    axios.get('/api/principal/overview', authConfig())
      .then(({ data }) => {
        if (active) {
          setOverview(data)
          setError('')
        }
      })
      .catch((requestError) => {
        if (!active) return
        if (onAuthorityLost && isActingPrincipalDelegationError(requestError)) onAuthorityLost()
        else setError(requestError.response?.data?.message || 'Unable to load Principal workspace overview.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  const roles = overview?.roles || []
  const users = overview?.users || []
  const filteredUsers = useMemo(() => {
    const search = query.trim().toLowerCase()
    return users.filter((user) => {
      if (roleFilter !== 'All' && user.role !== roleFilter) return false
      if (statusFilter === 'Active' && !user.isActive) return false
      if (statusFilter === 'Inactive' && user.isActive) return false
      return !search || [
        user.name,
        user.email,
        user.username,
        user.employeeId,
        user.studentNumber,
        user.identifier,
        user.role,
      ].some((value) => String(value || '').toLowerCase().includes(search))
    })
  }, [users, roleFilter, statusFilter, query])

  const cards = [
    { label: 'All Students', value: overview?.summary?.allStudents, icon: Users, tone: 'bg-primary-50 text-primary-700' },
    { label: 'All Teachers', value: overview?.summary?.allTeachers, icon: GraduationCap, tone: 'bg-success-50 text-success-700' },
    { label: 'Total Users', value: overview?.summary?.totalUsers, icon: ShieldCheck, tone: 'bg-warning-50 text-warning-700' },
  ]

  return (
    <section className="space-y-6" aria-labelledby="principal-overview-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Principal workspace')}</p>
        <h1 id="principal-overview-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Leadership Overview')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('Users and role counts for your school only.')}</p>
      </header>

      {!isActingPrincipal && <ResultApprovalDelegationPanel />}

      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">{t(error)}</p>}
      <section className="space-y-3" aria-label={t('School user counts')}>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map(({ label, value, icon: Icon, tone }) => (
            <article key={label} className="rounded-lg border border-slate-200 bg-white p-5 shadow-panel">
              <div className={`grid h-10 w-10 place-items-center rounded-md ${tone}`}><Icon className="h-5 w-5" /></div>
              <p className="mt-4 text-sm font-medium text-slate-500">{t(label)}</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{loading ? '—' : Number(value || 0).toLocaleString()}</p>
            </article>
          ))}
        </div>
        <div>
          <h2 className="font-bold text-slate-900">{t('Users by Role')}</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {roles.map(({ role, count }) => {
              const Icon = role === 'Student' ? Users : role === 'Teacher' ? GraduationCap : ShieldCheck
              return (
                <article key={role} className="rounded-lg border border-slate-200 bg-white p-5 shadow-panel">
                  <div className="grid h-10 w-10 place-items-center rounded-md bg-slate-100 text-slate-700"><Icon className="h-5 w-5" /></div>
                  <p className="mt-4 text-sm font-medium text-slate-500">{t(role)}</p>
                  <p className="mt-1 text-2xl font-bold text-slate-900">{loading ? '—' : Number(count || 0).toLocaleString()}</p>
                </article>
              )
            })}
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel" aria-labelledby="school-users-heading">
        <div className="border-b border-slate-200 p-4 sm:p-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="school-users-heading" className="font-bold text-slate-900">{t('Users in this school')}</h2>
              <p className="mt-1 text-sm text-slate-500">{t('Filter users by role or status, or search their name and account identifiers.')}</p>
            </div>
            <span className="text-sm text-slate-500">{t('{count} users', { count: filteredUsers.length })}</span>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <label className="relative block sm:col-span-1">
              <span className="sr-only">{t('Search users')}</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search name, email or username')} className="h-10 w-full rounded-md border border-slate-300 pl-9 pr-3 text-sm" />
            </label>
            <label className="block text-sm">
              <span className="sr-only">{t('Filter by role')}</span>
              <select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3">
                <option value="All">{t('All roles')}</option>
                {roles.map(({ role }) => <option key={role} value={role}>{t(role)}</option>)}
              </select>
            </label>
            <label className="block text-sm">
              <span className="sr-only">{t('Filter by status')}</span>
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3">
                <option value="All">{t('All statuses')}</option>
                <option value="Active">{t('Active')}</option>
                <option value="Inactive">{t('Inactive')}</option>
              </select>
            </label>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">{t('Name')}</th>
                <th className="px-4 py-3">{t('Email / Identifier')}</th>
                <th className="px-4 py-3">{t('Role')}</th>
                <th className="px-4 py-3">{t('Status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.map((user) => (
                <tr key={user.id}>
                  <td className="px-4 py-3 font-semibold text-slate-900">{user.name}</td>
                  <td className="px-4 py-3 text-slate-700">{user.email || user.identifier}</td>
                  <td className="px-4 py-3">{t(user.role)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${user.isActive ? 'bg-success-50 text-success-700' : 'bg-slate-100 text-slate-600'}`}>
                      {t(user.isActive ? 'Active' : 'Inactive')}
                    </span>
                  </td>
                </tr>
              ))}
              {!loading && !filteredUsers.length && (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-500">{t('No users match these filters.')}</td></tr>
              )}
              {loading && (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-500">{t('Loading school users…')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  )
}
