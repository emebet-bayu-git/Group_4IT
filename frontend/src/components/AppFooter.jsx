import React from 'react'
import { MapPin } from 'lucide-react'
import { useTranslation } from '../i18n/I18nContext.jsx'

export default function AppFooter() {
  const { t } = useTranslation()
  return (
    <footer className="app-footer bg-[var(--sims-brand-cyan)] px-5 py-4 text-sm text-white sm:px-6">
      <div className="mx-auto flex w-full max-w-screen-2xl flex-col items-center justify-between gap-2 sm:flex-row">
        <p className="text-center sm:text-left">{t('© {year} {school} Information Management System. All rights reserved.', { year: new Date().getFullYear(), school: t('Amhara Region Secondary School') })}</p>
        <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4" aria-hidden="true" />{t('Amhara Region, Ethiopia')}</span>
      </div>
    </footer>
  )
}