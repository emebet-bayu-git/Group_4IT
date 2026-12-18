import React, { useEffect, useState } from 'react'
import axios from 'axios'
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarDays,
  CreditCard,
  FileText,
  GraduationCap,
  LockKeyhole,
  Search,
  ShieldCheck,
  Users,
  Bell,
  Cloud,
  Headphones,
} from 'lucide-react'
import HeroCarousel from '../components/HeroCarousel.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const quickFeatures = [
  {
    title: 'Secure & Reliable',
    description: 'Your data is safe with us.',
    icon: ShieldCheck,
  },
  {
    title: 'Role-Based Access',
    description: 'Different roles for better management.',
    icon: LockKeyhole,
  },
  {
    title: 'Online Access',
    description: 'Access anytime, anywhere.',
    icon: Cloud,
  },
  {
    title: 'Comprehensive Reports',
    description: 'Get detailed academic reports.',
    icon: BarChart3,
  },
  {
    title: 'Dedicated Support',
    description: 'We are here to help.',
    icon: Headphones,
  },
]

const quickAccess = [
  { title: 'Student Registration', icon: GraduationCap, className: 'bg-sky-100 text-sky-900' },
  { title: 'Search Student', icon: Search, className: 'bg-emerald-100 text-emerald-900' },
  { title: 'View Results', icon: FileText, className: 'bg-violet-100 text-violet-900' },
  { title: 'Download Transcript', icon: BookOpen, className: 'bg-amber-100 text-amber-900' },
  { title: 'Academic Record Card', icon: CreditCard, className: 'bg-cyan-100 text-cyan-900' },
  { title: 'Reports', icon: BarChart3, className: 'bg-lime-100 text-lime-900' },
]

const fallbackImages = [
  {
    id: 1,
    imageUrl: '/school-images/Amhara%20Region%20School%20Assembly.png',
    title: 'Amhara Region School Assembly',
    description: 'Students gather in front of Amhara Region Secondary School for assembly.',
  },
  {
    id: 2,
    imageUrl: '/school-images/secondary-school-student-life.png',
    title: 'Secondary School Student Life',
    description: 'Students gather for a school assembly.',
  },
  {
    id: 3,
    imageUrl: '/school-images/grade-9-12-flag-raising-ceremony.png',
    title: 'Grade 9–12 Flag Raising Ceremony',
    description: 'Students gather beneath the Ethiopian flag for the school ceremony.',
  },
]

const numberFormat = new Intl.NumberFormat()

function formatAnnouncementDate(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function announcementDate(announcement) {
  return announcement.eventDate || announcement.publishedAt
}

export default function HomePage({ onNavigate = () => {} }) {
  const { t } = useTranslation()
  const [homeImages, setHomeImages] = useState(fallbackImages)
  const [stats, setStats] = useState(null)
  const [statsLoading, setStatsLoading] = useState(true)
  const [statsError, setStatsError] = useState(false)
  const [announcements, setAnnouncements] = useState([])
  const [announcementsLoading, setAnnouncementsLoading] = useState(true)
  const [announcementsError, setAnnouncementsError] = useState(false)

  useEffect(() => {
    let ignore = false
    axios.get('/api/home-images')
      .then(({ data }) => {
        const images = Array.isArray(data) ? data : data.items || []
        if (!ignore && images.length) setHomeImages(images)
      })
      .catch((error) => console.error('Unable to load home images:', error.message))
    return () => { ignore = true }
  }, [])

  useEffect(() => {
    let active = true
    axios.get('/api/home-stats')
      .then(({ data }) => {
        if (!active) return
        if (!data || typeof data !== 'object'
          || !Number.isFinite(data.activeStudents)
          || !Number.isFinite(data.activeSchools)
          || !Number.isFinite(data.systemRoles)
          || !(data.approvedResultsPassRate === null || Number.isFinite(data.approvedResultsPassRate))) {
          throw new Error('The home statistics response is invalid.')
        }
        setStats(data)
      })
      .catch((error) => {
        if (!active) return
        setStatsError(true)
        console.error('Unable to load public home statistics:', error.message)
      })
      .finally(() => { if (active) setStatsLoading(false) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    axios.get('/api/announcements', { params: { limit: 3 } })
      .then(({ data }) => {
        if (!active) return
        if (!Array.isArray(data)) throw new Error('The announcements response is invalid.')
        setAnnouncements(data)
      })
      .catch((error) => {
        if (!active) return
        setAnnouncementsError(true)
        console.error('Unable to load public announcements:', error.message)
      })
      .finally(() => { if (active) setAnnouncementsLoading(false) })
    return () => { active = false }
  }, [])

  const statsItems = [
    { value: stats?.activeStudents, label: 'Registered Students', icon: GraduationCap },
    { value: stats?.activeSchools, label: 'High Schools', icon: Users },
    { value: stats?.approvedResultsPassRate, label: 'Approved Results Pass Rate', icon: BarChart3, percentage: true },
    { value: stats?.systemRoles, label: 'System Roles', icon: LockKeyhole },
  ]

  const renderStat = ({ value, percentage }) => {
    if (statsLoading) return <span className="inline-block h-8 w-20 animate-pulse rounded bg-slate-200" aria-label={t('Loading statistic')} />
    if (statsError) return '—'
    if (value === null || value === undefined) return 'N/A'
    return percentage
      ? `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`
      : numberFormat.format(Number(value))
  }

  return (
    <div id="home" className="flex-1 bg-slate-50">
      <main className="flex-grow">
        <section className="relative h-[450px] w-full overflow-hidden bg-slate-200 shadow-lg md:h-[550px]" aria-label={t('Home image carousel')}>
          <HeroCarousel
            slides={homeImages.map((image, index) => ({
              id: image.id ?? index,
              imageUrl: image.imageUrl || image.image_path,
              title: image.title,
              description: image.description,
            }))}
            variant="hero"
            showControls
            showCaption={false}
          />
        </section>

        <header className="bg-white px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <p className="inline-flex rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-bold uppercase tracking-[0.16em] text-[#0077A8]">
              {t('AMHARA REGION')}
            </p>
            <h1 id="home-title" className="mt-3 max-w-5xl text-3xl font-extrabold leading-tight text-[#0f2a5e] sm:text-4xl lg:text-5xl">
              {t('Web-Based Student Information Management System for Secondary Schools in Amhara Region')}
            </h1>
            <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600 sm:text-base">
              {t('A centralized system for managing schools, students, teachers, results and academic records.')}
            </p>
            <div className="pointer-events-auto mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="inline-flex items-center gap-2 rounded-lg bg-[var(--sims-brand-cyan)] px-5 py-3 text-sm font-bold text-white shadow transition hover:bg-[#0077A8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0f2a5e] focus-visible:ring-offset-2"
              >
                {t('Explore System')} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('about')}
                className="inline-flex items-center gap-2 rounded-lg border border-[#0f2a5e] px-5 py-3 text-sm font-bold text-[#0f2a5e] transition hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0f2a5e] focus-visible:ring-offset-2"
              >
                <BookOpen className="h-4 w-4" aria-hidden="true" /> {t('Learn More')}
              </button>
            </div>
          </div>
        </header>

        <section className="px-4 py-4 sm:px-6" aria-label={t('School statistics')}>
          <div className="mx-auto grid max-w-7xl grid-cols-2 divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white py-4 shadow-sm md:grid-cols-4">
            {statsItems.map(({ value, label, icon: Icon, percentage }) => (
              <div key={label} className="px-3 py-2 text-center">
                <Icon className="mx-auto mb-2 h-7 w-7 text-emerald-700" aria-hidden="true" />
                <p className="text-2xl font-bold text-slate-900" aria-live="polite">
                  {renderStat({ value, percentage })}
                </p>
                <p className="mt-1 text-xs font-medium text-slate-600 sm:text-sm">{t(label)}</p>
              </div>
            ))}
          </div>
          {statsError && <p role="status" className="mx-auto mt-2 max-w-7xl text-center text-sm text-amber-800">{t('Live statistics are temporarily unavailable.')}</p>}
        </section>

        <section className="mx-auto grid max-w-7xl gap-5 px-4 py-3 sm:px-6 lg:grid-cols-[1.2fr_1fr]" aria-label={t('School information and services')}>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between bg-emerald-800 px-5 py-3 text-white">
              <h2 className="flex items-center gap-2 font-bold"><Bell className="h-5 w-5" aria-hidden="true" />{t('Recent Announcements')}</h2>
              <button type="button" onClick={() => onNavigate('announcements')} className="inline-flex items-center gap-1 text-sm font-semibold hover:underline">
                {t('View All')} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {announcementsLoading ? (
              <div className="space-y-3 p-4" role="status" aria-label={t('Loading announcements')}>
                {[0, 1, 2].map((item) => <div key={item} className="h-12 animate-pulse rounded bg-slate-100" />)}
              </div>
            ) : announcementsError ? (
              <p role="alert" className="p-6 text-sm text-amber-800">{t('Announcements are temporarily unavailable.')}</p>
            ) : announcements.length === 0 ? (
              <p className="p-6 text-sm text-slate-600">{t('There are no published announcements yet.')}</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {announcements.map((announcement) => (
                  <li key={announcement.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate('announcement', announcement.id)}
                      className="flex w-full items-start justify-between gap-3 px-5 py-3 text-left transition hover:bg-slate-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-bold text-slate-900">{announcement.title}</span>
                        <span className="mt-1 line-clamp-2 block text-sm text-slate-600">{announcement.description}</span>
                      </span>
                      <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-800">
                        <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />{t(formatAnnouncementDate(announcementDate(announcement)))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <h2 className="flex items-center gap-2 bg-emerald-800 px-5 py-3 font-bold text-white">
              <LockKeyhole className="h-5 w-5" aria-hidden="true" />{t('Quick Access')}
            </h2>
            <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3">
              {quickAccess.map(({ title, icon: Icon, className }) => (
                <button
                  type="button"
                  key={title}
                  onClick={() => onNavigate('login')}
                  className={`flex min-h-20 flex-col items-center justify-center gap-1 rounded-lg px-2 py-3 text-center text-sm font-bold transition hover:brightness-95 ${className}`}
                  aria-label={t('{action} (login required)', { action: title })}
                >
                  <Icon className="h-6 w-6" aria-hidden="true" />
                  <span>{t(title)}</span>
                </button>
              ))}
            </div>
            <p className="px-4 pb-3 text-center text-xs text-slate-500">{t('Sign in with an authorized school account to access these services.')}</p>
          </div>
        </section>

        <section id="features" className="bg-sky-50 px-6 py-12 sm:py-14">
          <div className="mx-auto max-w-7xl">
            <div className="mb-8 flex items-center justify-center gap-4 text-center">
              <span className="hidden h-px w-20 bg-sky-700 sm:block" />
              <h2 className="text-2xl font-extrabold text-slate-900 md:text-3xl">{t('Our Features')}</h2>
              <span className="hidden h-px w-20 bg-sky-700 sm:block" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {quickFeatures.map(({ title, description, icon: Icon }) => (
                <article key={title} className="rounded-xl border border-slate-200 bg-white p-5 text-center shadow-sm transition hover:-translate-y-1 hover:shadow-md">
                  <span className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-sky-50 text-sky-700">
                    <Icon className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <h3 className="mb-1 mt-3 font-bold text-slate-900">{t(title)}</h3>
                  <p className="text-sm leading-5 text-slate-600">{t(description)}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}
