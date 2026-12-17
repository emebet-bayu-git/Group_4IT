import React, { useEffect, useState } from 'react'
import axios from 'axios'
import {
  BookOpenText,
  GraduationCap,
  History,
  Lightbulb,
  LockKeyhole,
  School,
  ShieldCheck,
  Target,
  UsersRound,
} from 'lucide-react'
import PublicPageHero from '../components/PublicPageHero.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const aboutSections = [
  { key: 'overview', title: 'School overview', icon: BookOpenText },
  { key: 'history', title: 'Our history', icon: History },
  { key: 'mission', title: 'Mission', icon: Target },
  { key: 'vision', title: 'Vision', icon: Lightbulb },
  { key: 'core_values', title: 'Core values', icon: ShieldCheck },
]

const statistics = [
  { key: 'registeredStudents', label: 'Registered Students', icon: GraduationCap },
  { key: 'activeSchools', label: 'High Schools', icon: School },
  { key: 'activeStaff', label: 'Teachers & Staff', icon: UsersRound },
  { key: 'systemRoles', label: 'System Roles', icon: LockKeyhole },
]

function initials(name) {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || '')
    .join('')
    .toLocaleUpperCase()
}

function LeadershipAvatar({ leader }) {
  const [imageFailed, setImageFailed] = useState(false)
  return (
    <div className="mx-auto grid h-20 w-20 place-items-center overflow-hidden rounded-full bg-emerald-100 text-lg font-bold text-emerald-900">
      {leader.avatarPath && !imageFailed
        ? <img src={leader.avatarPath} alt="" className="h-full w-full object-cover" onError={() => setImageFailed(true)} />
        : initials(leader.name)}
    </div>
  )
}

function parseValues(value) {
  if (typeof value !== 'string') return []
  return value.split(/[;,\n]+/).map((item) => item.trim()).filter(Boolean)
}

export default function AboutPage({ onHome }) {
  const { t, language } = useTranslation()
  const [about, setAbout] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [requestNumber, setRequestNumber] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(false)
    axios.get('/api/public/about')
      .then(({ data }) => {
        if (!data || typeof data !== 'object'
          || !data.school || typeof data.school !== 'object'
          || !Array.isArray(data.images)
          || !Array.isArray(data.leadership)
          || !data.statistics || typeof data.statistics !== 'object') {
          throw new Error('The public about response is invalid.')
        }
        if (active) setAbout(data)
      })
      .catch((requestError) => {
        if (!active) return
        setError(true)
        console.error('Unable to load public about information:', requestError.message)
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [requestNumber])

  const school = about?.school || {}
  const leaders = about?.leadership || []
  const schoolName = language === 'am'
    ? school.school_name_am || t('Amhara Region Secondary School')
    : school.school_name || t('Amhara Region Secondary School')

  return (
    <main className="flex-1 bg-slate-50 text-slate-900">
      <PublicPageHero
        title="About Our Institution"
        schoolName={schoolName}
        description={school.overview}
        images={about?.images || []}
        onHome={onHome}
      />

      <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        {error && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <span>{t('About information is temporarily unavailable.')}</span>
            <button type="button" onClick={() => setRequestNumber((number) => number + 1)} className="rounded-md border border-amber-400 px-3 py-1.5 font-semibold hover:bg-amber-100">{t('Try again')}</button>
          </div>
        )}

        <section aria-label={t('School statistics')} className="grid grid-cols-2 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:grid-cols-4">
          {statistics.map(({ key, label, icon: Icon }) => (
            <article key={key} className="border-b border-r border-slate-100 px-3 py-5 text-center last:border-r-0 md:border-b-0">
              <Icon className="mx-auto h-6 w-6 text-emerald-700" aria-hidden="true" />
              <p className="mt-2 text-2xl font-extrabold text-slate-900" aria-live="polite">
                {loading ? <span className="mx-auto block h-7 w-16 animate-pulse rounded bg-slate-100" aria-label={t('Loading statistic')} />
                  : error ? '—'
                    : Number.isFinite(about?.statistics?.[key]) ? new Intl.NumberFormat().format(about.statistics[key]) : 'N/A'}
              </p>
              <p className="mt-1 text-xs font-medium text-slate-600 sm:text-sm">{t(label)}</p>
            </article>
          ))}
        </section>

        <section aria-label={t('School information')} className="grid gap-4 md:grid-cols-2">
          {aboutSections.map(({ key, title, icon: Icon }) => {
            const value = school[key]
            const values = key === 'core_values' ? parseValues(value) : []
            return (
              <article key={key} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <h2 className="flex items-center gap-3 text-lg font-bold text-slate-900">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-800">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  {t(title)}
                </h2>
                {loading ? (
                  <div className="mt-4 space-y-2" role="status" aria-label={t('Loading school information')}>
                    <div className="h-4 animate-pulse rounded bg-slate-100" />
                    <div className="h-4 w-4/5 animate-pulse rounded bg-slate-100" />
                  </div>
                ) : error || !value ? (
                  <p className="mt-4 text-sm leading-6 text-slate-500">{t('This information has not been configured yet.')}</p>
                ) : values.length ? (
                  <ul className="mt-4 flex flex-wrap gap-2">
                    {values.map((item) => <li key={item} className="rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-900">{item}</li>)}
                  </ul>
                ) : (
                  <p className="mt-4 whitespace-pre-line text-sm leading-7 text-slate-700">{value}</p>
                )}
              </article>
            )
          })}
        </section>

        <section aria-labelledby="leadership-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="mb-6">
            <p className="text-sm font-bold uppercase tracking-wider text-emerald-700">{t('Leadership')}</p>
            <h2 id="leadership-heading" className="mt-2 text-2xl font-extrabold text-slate-900">{t('Administration & leadership')}</h2>
          </div>
          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-label={t('Loading leadership')}>
              {[0, 1, 2].map((item) => <div key={item} className="h-44 animate-pulse rounded-xl bg-slate-100" />)}
            </div>
          ) : error ? (
            <p className="text-sm text-slate-500">{t('Leadership information is temporarily unavailable.')}</p>
          ) : leaders.length ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {leaders.map((leader) => (
                <article key={`${leader.id}-${leader.title}`} className="rounded-xl border border-slate-200 p-5 text-center">
                  <LeadershipAvatar leader={leader} />
                  <h3 className="mt-4 font-bold text-slate-900">{leader.name}</h3>
                  <p className="mt-1 text-sm font-semibold text-emerald-800">{t(leader.title)}</p>
                </article>
              ))}
            </div>
          ) : (
            <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">{t('No leadership information is available yet.')}</p>
          )}
        </section>
      </div>
    </main>
  )
}
