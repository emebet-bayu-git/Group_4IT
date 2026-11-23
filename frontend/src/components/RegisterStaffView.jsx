import React, { useState } from 'react'
import WoredaTeacherRegistrationView from './WoredaTeacherRegistrationView.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

export default function RegisterStaffView() {
  const { t } = useTranslation()
  const [activeForm, setActiveForm] = useState(null)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('Teacher registration')}>
        <button
          type="button"
          aria-pressed={activeForm === 'teacher'}
          onClick={() => setActiveForm((current) => current === 'teacher' ? null : 'teacher')}
          className={`rounded-md border px-4 py-2 text-sm font-semibold transition ${
            activeForm === 'teacher'
              ? 'border-primary-800 bg-primary-800 text-white'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          {t('Register Teacher')}
        </button>
        {activeForm && (
          <button
            type="button"
            onClick={() => setActiveForm(null)}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            {t('Close form')}
          </button>
        )}
      </div>
      {activeForm === 'teacher' && <WoredaTeacherRegistrationView />}
    </div>
  )
}
