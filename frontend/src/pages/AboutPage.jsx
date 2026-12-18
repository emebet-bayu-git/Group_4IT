import React, { useEffect, useState } from 'react'
import axios from 'axios'
import {
  BookOpenText,
  CalendarDays,
  GraduationCap,
  History,
  Lightbulb,
  LockKeyhole,
  MapPin,
  School,
  ShieldCheck,
  Target,
  UsersRound,
} from 'lucide-react'
import PublicPageHero from '../components/PublicPageHero.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const narrativeSections = [
  { key: 'overview', title: 'System & Regional Overview', icon: BookOpenText },
  { key: 'history', title: 'Our history', icon: History },
]

const directionSections = [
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

function parseValues(value) {
  if (typeof value !== 'string') return []
  return value.split(/[;,\n]+/).map((item) => item.trim()).filter(Boolean)
}

function localizedText(school, key, language) {
  const translatedValue = language === 'am' ? school[`${key}_am`] : null
  return translatedValue || school[key] || ''
}

function ContentSkeleton({ t }) {
  return (
    <div className="mt-4 space-y-3" role="status" aria-label={t('Loading school information')}>
      <div className="h-4 animate-pulse rounded bg-slate-100" />
      <div className="h-4 w-5/6 animate-pulse rounded bg-slate-100" />
      <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
    </div>
  )
}

function SchoolContent({ section, school, language, loading, error, t }) {
  const value = localizedText(school, section.key, language)
  const values = section.key === 'core_values' ? parseValues(value) : []

  if (loading) return <ContentSkeleton t={t} />
  if (error) return null
  if (!String(value || '').trim()) {
    return (
      <p role="status" className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500">
        {t('The {field} section is being updated.', { field: t(section.title).toLocaleLowerCase() })}
      </p>
    )
  }
  if (section.key === 'core_values') {
    return (
      <ul className="mt-4 flex flex-wrap gap-2">
        {values.map((item) => (
          <li key={item} className="rounded-full bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-900">
            {t(item)}
          </li>
        ))}
      </ul>
    )
  }
  return <p className="mt-4 whitespace-pre-line text-sm leading-7 text-slate-700 sm:text-base">{value}</p>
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
          || !data.regionalMetadata || typeof data.regionalMetadata !== 'object'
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
  const regionalMetadata = about?.regionalMetadata || {}
  const schoolName = language === 'am'
    ? regionalMetadata.organizationNameAm || 'አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤቶች'
    : regionalMetadata.organizationName || 'Amhara Region Secondary Schools'
  const systemName = language === 'am'
    ? regionalMetadata.systemNameAm || t('Amhara Region SIMS')
    : regionalMetadata.systemName || t('Amhara Region SIMS')
  const regionalFacts = [
    { label: 'Region', value: language === 'am' ? regionalMetadata.regionAm : regionalMetadata.region, fallback: 'Amhara Region', icon: MapPin },
    { label: 'Scope', value: language === 'am' ? regionalMetadata.scopeAm : regionalMetadata.scope, fallback: 'All Participating Secondary Schools', icon: School },
    { label: 'Academic context', value: language === 'am' ? regionalMetadata.academicContextAm : regionalMetadata.academicContext, fallback: '2019 E.C.', icon: CalendarDays },
  ]

  return (
    <main className="flex-1 bg-slate-50 text-slate-900">
      <PublicPageHero
        title="About the Regional System"
        schoolName={schoolName}
        description={t('A regional school community advancing learning and student success.')}
        onHome={onHome}
        short
      />

      <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        {error && !loading && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600 shadow-sm">
            <span>{t('About information is temporarily unavailable.')}</span>
            <button
              type="button"
              onClick={() => setRequestNumber((number) => number + 1)}
              className="rounded-lg border border-blue-200 px-3 py-1.5 font-semibold text-blue-800 transition hover:bg-blue-50"
            >
              {t('Try again')}
            </button>
          </div>
        )}

        <section aria-label={t('School statistics')} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {statistics.map(({ key, label, icon: Icon }) => {
            const value = about?.statistics?.[key]
            const numericValue = Number(value)
            return (
              <article key={key} className="rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md">
                <span className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-blue-50 text-blue-800">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="mt-3 text-3xl font-extrabold tabular-nums text-slate-900" aria-live="polite">
                  {loading
                    ? <span className="mx-auto block h-8 w-20 animate-pulse rounded bg-slate-100" aria-label={t('Loading statistic')} />
                    : error || value === null || value === undefined || !Number.isFinite(numericValue)
                      ? '—'
                      : new Intl.NumberFormat().format(numericValue)}
                </p>
                <p className="mt-1 text-sm font-medium text-slate-600">{t(label)}</p>
              </article>
            )
          })}
        </section>

        <section aria-label={t('School information')} className="grid items-start gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-700">{t('Regional school network')}</p>
            <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">{t('A foundation for every learner')}</h2>
            <div className="mt-6 divide-y divide-slate-100">
              {narrativeSections.map(({ key, title, icon: Icon }) => (
                <article key={key} className="py-5 first:pt-0 last:pb-0">
                  <h3 className="flex items-center gap-3 text-lg font-bold text-slate-900">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-800">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    {t(title)}
                  </h3>
                  <SchoolContent
                    section={{ key, title }}
                    school={school}
                    language={language}
                    loading={loading}
                    error={error}
                    t={t}
                  />
                </article>
              ))}
            </div>
          </div>

          <aside className="h-full rounded-2xl border border-blue-950/10 bg-gradient-to-br from-[#0f2a5e] to-blue-900 p-5 text-white shadow-sm sm:p-7">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-200">{t('Regional school network')}</p>
              <h2 className="text-lg font-bold text-white">{t('Institution at a glance')}</h2>
              <p className="mt-2 text-2xl font-extrabold">{systemName}</p>
              <dl className="mt-6 grid gap-3 sm:grid-cols-2">
                {regionalFacts.map(({ label, value, fallback, icon: Icon }) => (
                  <div key={label} className={`flex items-start gap-2.5 rounded-xl border border-white/10 bg-white/10 p-3 ${label === 'Scope' ? 'sm:col-span-2' : ''}`}>
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-blue-200" aria-hidden="true" />
                    <div>
                      <dt className="text-xs font-medium text-white/75">{t(label)}</dt>
                      <dd className="mt-0.5 text-sm font-semibold text-white">{value || t(fallback)}</dd>
                    </div>
                  </div>
                ))}
              </dl>
            </div>
          </aside>
        </section>

        <section aria-label={t('Mission, vision, and values')} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {directionSections.map((section) => {
            const Icon = section.icon
            return (
              <article key={section.key} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <h2 className="flex items-center gap-3 text-lg font-bold text-slate-900">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-800">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  {t(section.title)}
                </h2>
                <SchoolContent
                  section={section}
                  school={school}
                  language={language}
                  loading={loading}
                  error={error}
                  t={t}
                />
              </article>
            )
          })}
        </section>

      </div>
    </main>
  )
}
