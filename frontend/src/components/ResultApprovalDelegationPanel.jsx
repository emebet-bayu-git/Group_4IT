import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })

function formatDate(value) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
}

export default function ResultApprovalDelegationPanel() {
  const { t } = useTranslation()
  const [data, setData] = useState(null)
  const [vicePrincipalId, setVicePrincipalId] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const visibleDelegations = (data?.delegations || []).filter(
    (delegation) => String(delegation.status || '').toLowerCase() !== 'revoked'
  )

  const load = async () => {
    setLoading(true)
    try {
      const { data: response } = await axios.get('/api/result-approval/delegation', authConfig())
      setData(response)
      setVicePrincipalId((current) => current || String(
        response.currentDelegation?.vicePrincipalId || response.vicePrincipals?.[0]?.id || ''
      ))
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to load result-approval delegation settings.'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const grant = async (event) => {
    event.preventDefault()
    if (!vicePrincipalId) {
      toast.error(t('Select an active Vice Principal.'))
      return
    }
    if (data?.currentDelegation && !window.confirm(t('Granting a new delegation will revoke the current one. Continue?'))) return
    setBusy(true)
    try {
      await axios.post('/api/result-approval/delegation', {
        vicePrincipalId,
        endsAt: endsAt ? new Date(endsAt).toISOString() : null,
      }, authConfig())
      toast.success(t('Acting Principal result-approval delegation granted.'))
      setEndsAt('')
      await load()
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to grant this delegation.'))
    } finally {
      setBusy(false)
    }
  }

  const revoke = async () => {
    const active = data?.currentDelegation
    if (!active || !window.confirm(t('Revoke result-approval delegation for {name}?', {
      name: active.vicePrincipalName,
    }))) return
    setBusy(true)
    try {
      await axios.delete(`/api/result-approval/delegation/${active.id}`, authConfig())
      toast.success(t('Acting Principal result-approval delegation revoked.'))
      await load()
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to revoke this delegation.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 shadow-panel" aria-labelledby="result-approval-delegation-heading">
      <header>
        <h2 id="result-approval-delegation-heading" className="font-bold text-slate-900">{t('Acting Principal result approval')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('Grant a Vice Principal temporary authority to approve final results. The authority is checked again for every approval and can be revoked immediately.')}</p>
      </header>

      {data?.currentDelegation && <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-success-200 bg-success-50 p-3">
        <div className="text-sm text-success-900">
          <p className="font-semibold">{t('Active delegation: {name}', { name: data.currentDelegation.vicePrincipalName })}</p>
          <p className="mt-1 text-xs">{t('Granted by {name}', { name: data.currentDelegation.delegatedByName })}{data.currentDelegation.endsAt ? ` · ${t('Expires {date}', { date: formatDate(data.currentDelegation.endsAt) })}` : ` · ${t('No expiry')}`}</p>
        </div>
        <button type="button" disabled={busy} onClick={revoke} className="rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-semibold text-red-700 disabled:opacity-50">{t('Revoke now')}</button>
      </div>}

      <form onSubmit={grant} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <label className="block text-sm font-medium text-slate-700">
          {t('Vice Principal')}
          <select value={vicePrincipalId} onChange={(event) => setVicePrincipalId(event.target.value)} disabled={loading || busy || !data?.vicePrincipals?.length} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm disabled:bg-slate-100">
            <option value="">{loading ? t('Loading…') : t('Select a Vice Principal')}</option>
            {(data?.vicePrincipals || []).map((vicePrincipal) => <option key={vicePrincipal.id} value={vicePrincipal.id}>{vicePrincipal.name}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium text-slate-700">
          {t('Optional expiry')}
          <input type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} disabled={busy} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm" />
        </label>
        <button type="submit" disabled={loading || busy || !vicePrincipalId} className="h-10 rounded-md bg-primary-800 px-4 text-sm font-semibold text-white disabled:opacity-50">{busy ? t('Saving…') : t('Grant authority')}</button>
      </form>

      {visibleDelegations.length > 0 && <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>
            <th className="px-3 py-2">{t('Vice Principal')}</th>
            <th className="px-3 py-2">{t('Granted by')}</th>
            <th className="px-3 py-2">{t('Period')}</th>
            <th className="px-3 py-2">{t('Status')}</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">{visibleDelegations.map((delegation) => <tr key={delegation.id}>
            <td className="px-3 py-2 font-medium">{delegation.vicePrincipalName}</td>
            <td className="px-3 py-2">{delegation.delegatedByName} · {t(delegation.delegatedByRole)}
              {delegation.revokedByName && <p className="mt-1 text-xs text-slate-500">{t('Revoked by {name}', { name: delegation.revokedByName })} · {formatDate(delegation.revokedAt)}</p>}
            </td>
            <td className="px-3 py-2">{formatDate(delegation.startsAt)} – {delegation.endsAt ? formatDate(delegation.endsAt) : t('No expiry')}</td>
            <td className="px-3 py-2"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${delegation.status === 'active' ? 'bg-success-50 text-success-700' : 'bg-slate-100 text-slate-600'}`}>{t(delegation.status)}</span></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
  )
}
