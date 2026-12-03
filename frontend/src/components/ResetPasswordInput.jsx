import React, { useState } from 'react'
import { useTranslation } from '../i18n/I18nContext.jsx'

export default function ResetPasswordInput({ user, busy, onReset }) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')

  const reset = async () => {
    if (await onReset(password)) setPassword('')
  }

  return <span className="inline-flex items-center gap-1">
    <input
      aria-label={t('New password for {name}', { name: user.name })}
      type="password"
      autoComplete="new-password"
      value={password}
      onChange={(event) => setPassword(event.target.value)}
      placeholder={t('New password')}
      className="w-28 rounded border border-slate-300 px-2 py-1.5 text-xs"
    />
    <button
      type="button"
      disabled={busy || !password}
      onClick={reset}
      className="rounded border border-slate-300 px-2 py-1.5 text-xs font-semibold disabled:opacity-50"
    >
      {t('Reset')}
    </button>
  </span>
}
