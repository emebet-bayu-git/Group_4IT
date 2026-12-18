import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { ArrowRight, BookOpenCheck, ClipboardCheck, GraduationCap, Search, ShieldCheck, Users } from 'lucide-react'
import { useTranslation } from '../i18n/I18nContext.jsx'

const serviceIcons = {
  'student-records': GraduationCap,
  attendance: ClipboardCheck,
  'academic-results': BookOpenCheck,
  'transfers-transcripts': Users,
}

function localizedValue(item, field, language) {
  return (language === 'am' ? item[`${field}Am`] : item[`${field}En`])
    || item[`${field}En`]
    || ''
}

export default function ServicesPage({ onNavigate, onSelectionChange, selectedServiceSlug = null }) {
  const { t, language } = useTranslation()
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [category, setCategory] = useState('')
  const [role, setRole] = useState('')
  const [services, setServices] = useState([])
  const [categories, setCategories] = useState([])
  const [roles, setRoles] = useState([])
  const [selectedSlug, setSelectedSlug] = useState(selectedServiceSlug)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    setSelectedSlug(selectedServiceSlug)
  }, [selectedServiceSlug])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError(false)
    axios.get('/api/public/services', {
      params: {
        ...(role ? { role } : {}),
        ...(category ? { category } : {}),
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
      },
    })
      .then(({ data }) => {
        if (!Array.isArray(data?.services)
          || !Array.isArray(data.categories)
          || !Array.isArray(data.roles)
          || data.services.some((service) => !service
            || typeof service.slug !== 'string'
            || typeof service.titleEn !== 'string'
            || typeof service.titleAm !== 'string'
            || typeof service.summaryEn !== 'string'
            || typeof service.summaryAm !== 'string'
            || !Array.isArray(service.allowedRoles)
            || !Array.isArray(service.detailsEn)
            || !Array.isArray(service.detailsAm))
          || data.categories.some((item) => !item
            || typeof item.slug !== 'string'
            || typeof item.titleEn !== 'string'
            || typeof item.titleAm !== 'string')
          || data.roles.some((item) => typeof item !== 'string')) {
          throw new Error('The public services response is invalid.')
        }
        if (!active) return
        setServices(data.services)
        setCategories(data.categories)
        setRoles(data.roles)
      })
      .catch((error) => {
        if (!active) return
        setLoadError(true)
        console.error('Unable to load public services:', error.message)
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [role, category, debouncedSearch, retryCount])

  const selectedService = useMemo(
    () => services.find((service) => service.slug === selectedSlug || String(service.id) === selectedSlug) || null,
    [services, selectedSlug]
  )
  const selectedDetails = selectedService
    ? (language === 'am' ? selectedService.detailsAm : selectedService.detailsEn)
    : []
  const SelectedServiceIcon = selectedService
    ? serviceIcons[selectedService.category] || ShieldCheck
    : ShieldCheck

  const selectService = (service) => {
    setSearch('')
    setDebouncedSearch('')
    setCategory('')
    setRole('')
    setSelectedSlug(service.slug)
    onSelectionChange?.(service.slug)
    const url = new URL(window.location.href)
    url.searchParams.set('service', service.slug)
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }

  const clearSelectedService = () => {
    setSelectedSlug(null)
    onSelectionChange?.(null)
    const url = new URL(window.location.href)
    url.searchParams.delete('service')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }

  const changeFilter = (setter, value) => {
    setter(value)
    clearSelectedService()
  }

  return (
    <main className="flex-1 bg-slate-50 text-slate-900">
      <header className="bg-gradient-to-r from-blue-950 via-blue-900 to-blue-800 px-4 py-12 text-white sm:px-6 sm:py-16">
        <div className="mx-auto max-w-7xl">
          <p className="text-sm font-bold uppercase tracking-[0.15em] text-sky-200">{t('Amhara Region Secondary School')}</p>
          <h1 className="mt-3 text-3xl font-extrabold sm:text-4xl">{t('Services')}</h1>
          <p className="mt-3 max-w-3xl leading-7 text-blue-100">{t('Explore the student information services available to authorized school staff and students.')}</p>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
        {!selectedSlug && (
          <>
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
              <label className="relative block">
                <span className="sr-only">{t('Search services')}</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => changeFilter(setSearch, event.target.value)}
                  placeholder={t('Search services')}
                  className="h-12 w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                <span className="sr-only">{t('Filter services by role')}</span>
                <select
                  value={role}
                  onChange={(event) => changeFilter(setRole, event.target.value)}
                  disabled={roles.length === 0}
                  className="h-12 w-full rounded-lg border border-slate-300 bg-white px-3 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100"
                >
                  <option value="">{t('All roles')}</option>
                  {roles.map((item) => <option key={item} value={item}>{t(item)}</option>)}
                </select>
              </label>
            </div>

            <div className="mt-5 flex gap-2 overflow-x-auto pb-2" role="tablist" aria-label={t('Service categories')}>
              <button
                type="button"
                role="tab"
                aria-selected={!category}
                onClick={() => changeFilter(setCategory, '')}
                className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition ${!category ? 'bg-blue-900 text-white' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}
              >
                {t('All services')}
              </button>
              {categories.map((item) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={category === item.slug}
                  key={item.slug}
                  onClick={() => changeFilter(setCategory, item.slug)}
                  className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition ${category === item.slug ? 'bg-blue-900 text-white' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}
                >
                  {localizedValue(item, 'title', language)}
                </button>
              ))}
            </div>
          </>
        )}

        {loading ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2" role="status" aria-label={t('Loading services')}>
            {[0, 1, 2, 3].map((item) => <div key={item} className="h-52 animate-pulse rounded-xl bg-slate-200" />)}
          </div>
        ) : loadError ? (
          <div role="alert" className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-6 text-center text-amber-900">
            <p>{t('Services are temporarily unavailable.')}</p>
            <button type="button" onClick={() => setRetryCount((count) => count + 1)} className="mt-3 font-semibold underline">{t('Try again')}</button>
          </div>
        ) : services.length === 0 ? (
          <div className="mt-6 rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-600">
            <p>{t(search || role || category ? 'No services match your search and filters.' : 'No active services are available yet.')}</p>
            {(search || role || category) && (
              <button type="button" onClick={() => {
                setSearch('')
                setRole('')
                setCategory('')
                clearSelectedService()
              }} className="mt-3 font-semibold text-blue-800 underline">{t('Show all services')}</button>
            )}
          </div>
        ) : selectedSlug && !selectedService ? (
          <div className="mx-auto mt-6 max-w-3xl rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-700">
            <p>{t('The selected service is not currently available.')}</p>
            <button type="button" onClick={clearSelectedService} className="mt-3 font-semibold text-blue-800 underline">{t('Show all services')}</button>
          </div>
        ) : selectedService ? (
          <section className="mx-auto mt-6 max-w-4xl" aria-live="polite">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <label className="block w-full text-sm font-semibold text-slate-700 sm:max-w-sm">
                <span className="mb-1 block">{t('Change service')}</span>
                <select
                  aria-label={t('Change service')}
                  value={selectedService.slug}
                  onChange={(event) => {
                    const nextService = services.find((service) => service.slug === event.target.value)
                    if (nextService) selectService(nextService)
                  }}
                  className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                >
                  {services.map((service) => (
                    <option key={service.id || service.slug} value={service.slug}>
                      {localizedValue(service, 'title', language)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={clearSelectedService} className="text-left text-sm font-semibold text-blue-800 hover:underline sm:text-right">
                {t('Show all services')}
              </button>
            </div>

            <article className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
              <div className="flex items-start gap-4">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-800">
                  <SelectedServiceIcon className="h-6 w-6" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-blue-800">{localizedValue(selectedService, 'category', language)}</p>
                  <h2 className="mt-1 text-2xl font-extrabold text-slate-900">{localizedValue(selectedService, 'title', language)}</h2>
                  <p className="mt-2 leading-6 text-slate-600">{localizedValue(selectedService, 'summary', language)}</p>
                </div>
              </div>

              <div className="mt-6 border-t border-slate-200 pt-5">
                <h3 className="text-sm font-bold text-slate-900">{t('Service functions & capabilities')}</h3>
                {selectedDetails.length > 0 ? (
                  <ul className="mt-3 space-y-3">
                    {selectedDetails.map((item) => (
                      <li key={item} className="flex gap-2 text-sm leading-6 text-slate-700">
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-700" />
                        {item}
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-3 text-sm text-slate-600">{t('Service functions have not been configured yet.')}</p>}
              </div>

              <div className="mt-6 border-t border-slate-200 pt-5">
                <h3 className="text-sm font-bold text-slate-900">{t('Typical access roles')}</h3>
                {selectedService.allowedRoles.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {selectedService.allowedRoles.map((item) => (
                      <span key={item} className="rounded-full bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-900">{t(item)}</span>
                    ))}
                  </div>
                ) : <p className="mt-2 text-sm text-slate-600">{t('Permitted roles have not been configured yet.')}</p>}
                <p className="mt-3 text-xs leading-5 text-slate-500">{t('Your assigned permissions are verified after login.')}</p>
              </div>

              <button type="button" onClick={() => onNavigate('login')} className="mt-6 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-900 px-4 py-3 text-sm font-bold text-white transition hover:bg-blue-800">
                {t('Login to continue')} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </article>
          </section>
        ) : (
          <div className="mt-5 grid items-start gap-4 sm:grid-cols-2">
            {services.map((service) => {
              const Icon = serviceIcons[service.category] || ShieldCheck
              return (
                <button
                  type="button"
                  key={service.id || service.slug}
                  onClick={() => selectService(service)}
                  className="rounded-xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                >
                  <span className="grid h-11 w-11 place-items-center rounded-lg bg-blue-50 text-blue-800"><Icon className="h-6 w-6" aria-hidden="true" /></span>
                  <span className="mt-4 block text-lg font-bold text-slate-900">{localizedValue(service, 'title', language)}</span>
                  <span className="mt-2 block text-sm leading-6 text-slate-600">{localizedValue(service, 'summary', language)}</span>
                  <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-blue-800">{t('View service details')} <ArrowRight className="h-4 w-4" aria-hidden="true" /></span>
                </button>
              )
            })}
          </div>
        )}
      </section>
    </main>
  )
}
