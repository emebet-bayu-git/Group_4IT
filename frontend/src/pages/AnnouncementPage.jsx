import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { ArrowLeft, CalendarDays } from 'lucide-react'
import { useTranslation } from '../i18n/I18nContext.jsx'

function formatDate(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
}

function getDate(announcement) {
  return announcement.eventDate || announcement.publishedAt
}

export default function AnnouncementPage({ announcementId, onNavigate }) {
  const { t } = useTranslation()
  const [announcements, setAnnouncements] = useState([])
  const [announcement, setAnnouncement] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [notFound, setNotFound] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(false)
    setNotFound(false)
    setAnnouncement(null)
    setAnnouncements([])
    const request = announcementId
      ? axios.get(`/api/announcements/${encodeURIComponent(announcementId)}`)
      : axios.get('/api/announcements', { params: { limit: 100 } })

    request.then(({ data }) => {
      if (!active) return
      if (announcementId) {
        if (!data || typeof data !== 'object') throw new Error('The announcement response is invalid.')
        setAnnouncement(data)
      } else {
        if (!Array.isArray(data)) throw new Error('The announcements response is invalid.')
        setAnnouncements(data)
      }
    }).catch((requestError) => {
      if (!active) return
      if (requestError.response?.status === 404) setNotFound(true)
      else setError(true)
      console.error('Unable to load public announcement content:', requestError.message)
    }).finally(() => { if (active) setLoading(false) })

    return () => { active = false }
  }, [announcementId])

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6">
      <button
        type="button"
        onClick={() => onNavigate(announcementId ? 'announcements' : 'home')}
        className="mb-6 inline-flex items-center gap-2 rounded-md text-sm font-semibold text-emerald-800 hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        {t(announcementId ? 'All announcements' : 'Back to home')}
      </button>

      {loading ? (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-8 shadow-sm" role="status" aria-label={t('Loading announcements')}>
          <div className="h-8 w-2/3 animate-pulse rounded bg-slate-200" />
          <div className="h-4 w-40 animate-pulse rounded bg-slate-100" />
          <div className="h-28 animate-pulse rounded bg-slate-100" />
        </div>
      ) : error ? (
        <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
          {t('Announcement content is temporarily unavailable. Please try again later.')}
        </p>
      ) : notFound ? (
        <p role="alert" className="rounded-xl border border-slate-200 bg-white p-6 text-slate-700">{t('Announcement not found.')}</p>
      ) : announcementId ? (
        announcement ? (
          <article className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-9">
            <p className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-emerald-800">
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
              {t(formatDate(getDate(announcement)))}
            </p>
            <h1 className="text-3xl font-extrabold text-slate-900">{announcement.title}</h1>
            <div className="mt-6 whitespace-pre-wrap text-base leading-7 text-slate-700">{announcement.description}</div>
          </article>
        ) : (
          <p role="alert" className="rounded-xl border border-slate-200 bg-white p-6 text-slate-700">{t('Announcement not found.')}</p>
        )
      ) : (
        <section>
          <h1 className="mb-6 text-3xl font-extrabold text-slate-900">{t('All announcements')}</h1>
          {announcements.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">{t('There are no published announcements yet.')}</p>
          ) : (
            <ul className="space-y-3">
              {announcements.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate('announcement', item.id)}
                    className="w-full rounded-xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:border-emerald-300 hover:shadow-md"
                  >
                    <span className="mb-2 inline-flex items-center gap-2 text-xs font-semibold text-emerald-800">
                      <CalendarDays className="h-4 w-4" aria-hidden="true" />
                      {t(formatDate(getDate(item)))}
                    </span>
                    <span className="block text-lg font-bold text-slate-900">{item.title}</span>
                    <span className="mt-1 block text-sm leading-6 text-slate-600">{item.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  )
}
