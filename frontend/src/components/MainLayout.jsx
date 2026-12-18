import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { ArrowRight, ChevronDown, GraduationCap, Menu, X } from 'lucide-react'
import AppFooter from './AppFooter.jsx'
import LanguageSwitcher from './LanguageSwitcher.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

export default function MainLayout({ children, onNavigate, currentPage = 'home' }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [servicesOpen, setServicesOpen] = useState(false)
  const [services, setServices] = useState([])
  const [servicesLoading, setServicesLoading] = useState(true)
  const [servicesError, setServicesError] = useState(false)
  const servicesButtonRef = useRef(null)
  const mobileServicesButtonRef = useRef(null)
  const { t, language } = useTranslation()
  const navText = 'public-nav-item rounded-md px-3 py-2 transition'
  const navSubmenuHover = 'hover:bg-sky-50 focus:bg-sky-50'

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
        className={`flex w-full items-center justify-between border-b border-slate-100 text-left transition last:border-b-0 ${navSubmenuHover} focus:outline-none ${compact ? 'rounded-md px-3 py-2' : 'px-4 py-3'}`}
      >
        <span className="block truncate text-sm font-bold text-slate-900">{getServiceLabel(service, 'title')}</span>
        <ArrowRight className="ml-3 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
      </a>
    ))
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <nav className="public-navigation relative z-20 flex items-center justify-between gap-3 bg-[var(--sims-brand-cyan)] px-4 py-3 text-white shadow-md sm:px-6" aria-label={t('Main navigation')}>
        <button onClick={() => navigate('home')} className="flex min-w-0 items-center gap-2.5 text-left">
          <GraduationCap className="h-9 w-9 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold leading-5 sm:text-base">{t('Amhara Region Secondary School')}</span>
            <span className="block truncate text-xs font-medium leading-4 text-white/90 sm:text-sm">{t('Student Information Management System')}</span>
          </span>
        </button>
        <div className="flex items-center gap-3">
          <LanguageSwitcher />
          <div className="hidden items-center gap-4 text-sm font-medium lg:flex xl:gap-6">
            <button onClick={() => navigate('home')} aria-current={currentPage === 'home' ? 'page' : undefined} className={navText}>{t('Home')}</button>
            <button onClick={() => navigate('about')} aria-current={currentPage === 'about' ? 'page' : undefined} className={navText}>{t('About')}</button>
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
                aria-current={currentPage === 'services' ? 'page' : undefined}
                className={`${navText} inline-flex items-center gap-1`}
              >
                {t('Services')} <ChevronDown className={`h-4 w-4 transition-transform ${servicesOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>
              {servicesOpen && (
                <div role="menu" aria-label={t('Available services')} className="absolute right-0 top-full z-30 max-h-[min(70vh,32rem)] w-[min(92vw,25rem)] overflow-y-auto rounded-md border border-slate-200 bg-white py-1 text-slate-900 shadow-lg">
                  {renderServiceLinks()}
                  <div className="border-t border-slate-100 px-1 pt-1">
                    <a href="/services" role="menuitem" onClick={(event) => { event.preventDefault(); navigate('services') }} className="block w-full rounded px-3 py-2 text-left text-sm font-bold text-[#0077A8] transition hover:bg-sky-50">
                      {t('View All Services')} <span aria-hidden="true">→</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
            <button onClick={() => navigate('support')} aria-current={currentPage === 'support' ? 'page' : undefined} className={navText}>{t('Support')}</button>
            <button onClick={() => navigate('contact')} aria-current={currentPage === 'contact' ? 'page' : undefined} className={navText}>{t('Contact')}</button>
            <button onClick={() => navigate('login')} aria-current={currentPage === 'login' ? 'page' : undefined} className="public-nav-login rounded-md px-4 py-2 text-white transition">{t('Login')}</button>
          </div>
          <button
            onClick={() => {
              setMenuOpen((open) => !open)
              setServicesOpen(false)
            }}
            className="public-nav-item rounded-md p-2 transition lg:hidden"
            aria-label={menuOpen ? t('Close navigation menu') : t('Open navigation menu')}
            aria-expanded={menuOpen}
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
        {menuOpen && (
          <div className="absolute left-0 right-0 top-full border-t border-white/20 bg-[var(--sims-brand-cyan)] px-6 py-4 text-white lg:hidden">
            <div className="flex flex-col gap-3 text-sm font-medium">
              <button onClick={() => navigate('home')} aria-current={currentPage === 'home' ? 'page' : undefined} className={`${navText} py-1 text-left`}>{t('Home')}</button>
              <button onClick={() => navigate('about')} aria-current={currentPage === 'about' ? 'page' : undefined} className={`${navText} py-1 text-left`}>{t('About')}</button>
              <div data-services-dropdown>
                <button
                  ref={mobileServicesButtonRef}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={servicesOpen}
                  aria-current={currentPage === 'services' ? 'page' : undefined}
                  onClick={() => setServicesOpen((open) => !open)}
                  className={`${navText} flex w-full items-center justify-between py-1 text-left`}
                >
                  {t('Services')} <ChevronDown className={`h-4 w-4 transition-transform ${servicesOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                </button>
                {servicesOpen && (
                  <div role="menu" aria-label={t('Available services')} className="mt-2 max-h-64 overflow-y-auto rounded-md border border-slate-200 bg-white px-1 py-1 text-slate-900 shadow-lg">
                    {renderServiceLinks(true)}
                    <a href="/services" role="menuitem" onClick={(event) => { event.preventDefault(); navigate('services') }} className="mt-1 block w-full rounded border-t border-slate-200 px-3 py-2 text-left text-sm font-bold text-[#0077A8]">
                      {t('View All Services')} <span aria-hidden="true">→</span>
                    </a>
                  </div>
                )}
              </div>
              <button onClick={() => navigate('support')} aria-current={currentPage === 'support' ? 'page' : undefined} className={`${navText} py-1 text-left`}>{t('Support')}</button>
              <button onClick={() => navigate('contact')} aria-current={currentPage === 'contact' ? 'page' : undefined} className={`${navText} py-1 text-left`}>{t('Contact')}</button>
              <button onClick={() => navigate('login')} aria-current={currentPage === 'login' ? 'page' : undefined} className="public-nav-login mt-1 rounded-md px-4 py-2.5 text-left text-white transition">{t('Login')}</button>
            </div>
          </div>
        )}
      </nav>
      <div className="flex flex-1 flex-col">
        {children}
      </div>
      <AppFooter />
    </div>
  )
}
