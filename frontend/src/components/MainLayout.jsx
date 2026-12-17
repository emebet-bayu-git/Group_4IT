import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { ChevronDown, GraduationCap, Menu, X } from 'lucide-react'
import AppFooter from './AppFooter.jsx'
import LanguageSwitcher from './LanguageSwitcher.jsx'
import { useSchoolProfile } from './SchoolIdentity.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

export default function MainLayout({ children, onNavigate }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [servicesOpen, setServicesOpen] = useState(false)
  const [services, setServices] = useState([])
  const [servicesLoading, setServicesLoading] = useState(true)
  const [servicesError, setServicesError] = useState(false)
  const servicesButtonRef = useRef(null)
  const mobileServicesButtonRef = useRef(null)
  const school = useSchoolProfile()
  const { t, language } = useTranslation()
  const schoolName = school.school_name || t('Student Information Management System')

  const navigate = (page, serviceSlug) => {
    setMenuOpen(false)
    setServicesOpen(false)
    onNavigate(page, serviceSlug)
  }

  useEffect(() => {
    let active = true
    axios.get('/api/public/services')
      .then(({ data }) => {
        if (!Array.isArray(data?.services)
          || data.services.some((service) => !service
            || typeof service.slug !== 'string'
            || typeof service.titleEn !== 'string'
            || typeof service.titleAm !== 'string'
            || typeof service.summaryEn !== 'string'
            || typeof service.summaryAm !== 'string'
            || typeof service.categoryEn !== 'string'
            || typeof service.categoryAm !== 'string'
            || !Array.isArray(service.allowedRoles))) {
          throw new Error('The public services response is invalid.')
        }
        if (active) setServices(data.services)
      })
      .catch((error) => {
        if (!active) return
        setServicesError(true)
        console.error('Unable to load public navigation services:', error.message)
      })
      .finally(() => { if (active) setServicesLoading(false) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!servicesOpen) return undefined
    const handlePointerDown = (event) => {
      if (!(event.target instanceof Element)
        || !event.target.closest('[data-services-dropdown]')) {
        setServicesOpen(false)
      }
    }
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape') return
      setServicesOpen(false)
      const focusTarget = menuOpen ? mobileServicesButtonRef.current : servicesButtonRef.current
      focusTarget?.focus()
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen, servicesOpen])

  const getServiceLabel = (service, field) => (
    (language === 'am' ? service[`${field}Am`] : service[`${field}En`])
      || service[`${field}En`]
      || ''
  )

  const renderServiceLinks = (compact = false) => {
    if (servicesLoading) {
      return <p role="status" className="px-4 py-3 text-sm text-slate-500">{t('Loading available services…')}</p>
    }
    if (servicesError) {
      return <p role="status" className="px-4 py-3 text-sm text-amber-800">{t('Services are temporarily unavailable.')}</p>
    }
    if (!services.length) {
      return <p role="status" className="px-4 py-3 text-sm text-slate-500">{t('No active services are available yet.')}</p>
    }
    return services.map((service) => (
      <a
        key={service.id || service.slug}
        href={`/services?service=${encodeURIComponent(service.slug)}`}
        role="menuitem"
        onClick={(event) => {
          event.preventDefault()
          navigate('services', service.slug)
        }}
        className={`block w-full text-left transition hover:bg-emerald-50 focus:bg-emerald-50 focus:outline-none ${compact ? 'rounded-md px-3 py-2' : 'px-4 py-3'}`}
      >
        <span className="block truncate text-sm font-bold text-slate-900">{getServiceLabel(service, 'title')}</span>
      </a>
    ))
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <nav className="relative z-20 flex items-center justify-between gap-3 bg-emerald-700 px-4 py-3 text-white shadow-md sm:px-6" aria-label={t('Main navigation')}>
        <button onClick={() => navigate('home')} className="flex min-w-0 items-center gap-2.5 text-left">
          <GraduationCap className="h-9 w-9 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            <span lang="am" className="block truncate text-sm font-bold leading-5 sm:text-base">አማራ ክልል ሁለተኛ ደረጃ ትምህርት ቤት</span>
            <span lang="en" className="block truncate text-xs font-medium leading-4 text-emerald-100 sm:text-sm">Amhara Region Secondary School</span>
          </span>
        </button>
        <div className="flex items-center gap-3">
          <LanguageSwitcher />
          <div className="hidden items-center gap-4 text-sm font-medium lg:flex xl:gap-6">
            <button onClick={() => navigate('home')} className="transition hover:text-emerald-100">{t('Home')}</button>
            <button onClick={() => navigate('about')} className="transition hover:text-emerald-100">{t('About')}</button>
            <div
              data-services-dropdown
              className="relative"
              onMouseEnter={() => setServicesOpen(true)}
              onMouseLeave={() => setServicesOpen(false)}
            >
              <button
                ref={servicesButtonRef}
                type="button"
                onClick={() => setServicesOpen(true)}
                aria-haspopup="menu"
                aria-expanded={servicesOpen}
                className="inline-flex items-center gap-1 transition hover:text-emerald-100"
              >
                {t('Services')} <ChevronDown className={`h-4 w-4 transition-transform ${servicesOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>
              {servicesOpen && (
                <div role="menu" aria-label={t('Available services')} className="absolute right-0 top-full z-30 max-h-[min(70vh,32rem)] w-[min(92vw,25rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white py-2 text-slate-900 shadow-xl">
                  {renderServiceLinks()}
                  <div className="border-t border-slate-100 px-4 pt-2">
                    <a href="/services" role="menuitem" onClick={(event) => { event.preventDefault(); navigate('services') }} className="block w-full rounded-md px-3 py-2 text-left text-sm font-bold text-emerald-800 transition hover:bg-emerald-50">
                      {t('View All Services')} <span aria-hidden="true">→</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
            <button onClick={() => navigate('support')} className="transition hover:text-emerald-100">{t('Support')}</button>
            <button onClick={() => navigate('contact')} className="transition hover:text-emerald-100">{t('Contact')}</button>
            <button onClick={() => navigate('login')} className="rounded-md bg-emerald-900 px-4 py-2 transition hover:bg-emerald-950">{t('Login')}</button>
          </div>
          <button
            onClick={() => {
              setMenuOpen((open) => !open)
              setServicesOpen(false)
            }}
            className="rounded-md p-2 transition hover:bg-emerald-800 lg:hidden"
            aria-label={menuOpen ? t('Close navigation menu') : t('Open navigation menu')}
            aria-expanded={menuOpen}
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
        {menuOpen && (
          <div className="absolute left-0 right-0 top-full border-t border-emerald-600 bg-emerald-700 px-6 py-4 lg:hidden">
            <div className="flex flex-col gap-3 text-sm font-medium">
              <button onClick={() => navigate('home')} className="py-1 text-left hover:text-emerald-100">{t('Home')}</button>
              <button onClick={() => navigate('about')} className="py-1 text-left hover:text-emerald-100">{t('About')}</button>
              <div data-services-dropdown>
                <button
                  ref={mobileServicesButtonRef}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={servicesOpen}
                  onClick={() => setServicesOpen((open) => !open)}
                  className="flex w-full items-center justify-between py-1 text-left hover:text-emerald-100"
                >
                  {t('Services')} <ChevronDown className={`h-4 w-4 transition-transform ${servicesOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                </button>
                {servicesOpen && (
                  <div role="menu" aria-label={t('Available services')} className="mt-2 max-h-64 overflow-y-auto rounded-lg bg-white p-2 text-slate-900 shadow-inner">
                    {renderServiceLinks(true)}
                    <a href="/services" role="menuitem" onClick={(event) => { event.preventDefault(); navigate('services') }} className="mt-1 block w-full rounded-md border-t border-slate-200 px-3 py-2 text-left text-sm font-bold text-emerald-800">
                      {t('View All Services')} <span aria-hidden="true">→</span>
                    </a>
                  </div>
                )}
              </div>
              <button onClick={() => navigate('support')} className="py-1 text-left hover:text-emerald-100">{t('Support')}</button>
              <button onClick={() => navigate('contact')} className="py-1 text-left hover:text-emerald-100">{t('Contact')}</button>
              <button onClick={() => navigate('login')} className="mt-1 rounded-md bg-emerald-900 px-4 py-2.5 text-left hover:bg-emerald-950">{t('Login')}</button>
            </div>
          </div>
        )}
      </nav>
      <div className="flex flex-1 flex-col">
        {children}
      </div>
      <AppFooter schoolName={schoolName} />
    </div>
  )
}
