import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { isFailingMark } from '../../../shared/promotionRules.js'
import { formatAcademicPeriodEc } from '../utils/academicYearFormat.js'

const authConfig = () => ({ headers: { Authorization: 'Bearer ' + readSessionToken() } })

const isActingPrincipalDelegationError = (error) => error.response?.status === 403
  && error.response?.data?.message === 'An active Acting Principal delegation is required for this workspace.'

export default function LeadershipResultsView({ onAuthorityLost }) {
  const { t } = useTranslation()
  const [submissions, setSubmissions] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [details, setDetails] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadingDetails, setLoadingDetails] = useState(false)
  const [approving, setApproving] = useState(false)
  const [approvalAuthority, setApprovalAuthority] = useState({ canApprove: false, actingPrincipal: false })
  const requestId = useRef(0)

  const loadSubmissions = async () => {
    setLoading(true)
    try {
      const { data } = await axios.get('/api/leadership/section-results', authConfig())
      const available = Array.isArray(data?.submissions) ? data.submissions : []
      setSubmissions(available)
      setApprovalAuthority(data?.approvalAuthority || { canApprove: false, actingPrincipal: false })
      setSelectedId((current) => available.some((item) => String(item.id) === current)
        ? current : String(available[0]?.id || ''))
    } catch (error) {
      if (onAuthorityLost && isActingPrincipalDelegationError(error)) {
        onAuthorityLost()
        return
      }
      toast.error(t(error.response?.data?.message || 'Unable to load submitted section results.'))
    } finally {
      setLoading(false)
    }
  }

  const loadDetails = async (id) => {
    const request = ++requestId.current
    if (!id) {
      setDetails(null)
      setLoadingDetails(false)
      return
    }
    setDetails(null)
    setLoadingDetails(true)
    try {
      const { data } = await axios.get(`/api/leadership/section-results/${id}`, authConfig())
      if (request === requestId.current) setDetails(data)
    } catch (error) {
      if (request === requestId.current) {
        setDetails(null)
        if (onAuthorityLost && isActingPrincipalDelegationError(error)) onAuthorityLost()
        else toast.error(t(error.response?.data?.message || 'Unable to load submitted section results.'))
      }
    } finally {
      if (request === requestId.current) setLoadingDetails(false)
    }
  }

  useEffect(() => { loadSubmissions() }, [])
  useEffect(() => { loadDetails(selectedId) }, [selectedId])

  const approve = async () => {
    if (!details?.submission?.id || !approvalAuthority.canApprove
      || !details.complete || details.submission.status !== 'submitted_to_principal') return
    if (!window.confirm(t('Approve these final section results?'))) return
    setApproving(true)
    try {
      await axios.post(`/api/leadership/section-results/${details.submission.id}/approve`, {}, authConfig())
      toast.success(t('Section results approved.'))
      await loadSubmissions()
    } catch (error) {
      if (onAuthorityLost && isActingPrincipalDelegationError(error)) onAuthorityLost()
      else toast.error(t(error.response?.data?.message || 'Unable to approve section results.'))
    } finally {
      setApproving(false)
    }
  }

  const statusLabel = (status) => status === 'published'
    ? 'Archived'
    : status === 'approved_by_principal' ? 'Approved · returned to Registrar' : 'Awaiting Principal approval'

  return (
    <section className="space-y-5" aria-labelledby="leadership-results-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Leadership workspace')}</p>
        <h1 id="leadership-results-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Final result approvals')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('The Registrar verifies section results and submits them to the Principal. Approved results return to the Registrar for archiving.')}</p>
        {approvalAuthority.actingPrincipal && <p className="mt-2 inline-flex rounded-full bg-warning-50 px-3 py-1 text-xs font-semibold text-warning-800">{t('Acting Principal delegation is active')}</p>}
      </header>
      {loading ? <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading submitted results…')}</p>
        : !submissions.length ? <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('No section results have been submitted.')}</p>
          : <div className="grid gap-5 xl:grid-cols-[minmax(240px,0.8fr)_minmax(0,2fr)]">
            <div className="space-y-2">
              {submissions.map((item) => <button key={item.id} type="button" onClick={() => setSelectedId(String(item.id))} className={`w-full rounded-lg border p-4 text-left shadow-panel ${selectedId === String(item.id) ? 'border-primary-400 bg-primary-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                <span className="flex items-start justify-between gap-2"><span className="font-bold text-slate-900">{t(item.gradeLevel)} · {t(item.sectionName)}</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.status === 'approved_by_principal' || item.status === 'published' ? 'bg-success-50 text-success-700' : 'bg-warning-50 text-warning-800'}`}>{t(statusLabel(item.status))}</span></span>
                <span className="mt-2 block text-xs text-slate-600">{formatAcademicPeriodEc(item.academicYear, t(item.semester))}</span>
                <span className="mt-1 block text-xs text-slate-500">{t('Submitted by {name}', { name: item.submittedBy })}</span>
              </button>)}
            </div>
            {loadingDetails && <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading submitted marksheet…')}</p>}
            {details && <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4">
                <div><h2 className="font-bold text-slate-900">{t(details.submission.gradeLevel)} · {t(details.submission.sectionName)}</h2><p className="mt-1 text-xs text-slate-500">{formatAcademicPeriodEc(details.submission.academicYear, t(details.submission.semester))} · {details.students?.length || 0} {t('students')}</p></div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${details.submission.status === 'approved_by_principal' || details.submission.status === 'published' ? 'bg-success-50 text-success-700' : 'bg-warning-50 text-warning-800'}`}>{t(statusLabel(details.submission.status))}</span>
                  {approvalAuthority.canApprove && details.submission.status === 'submitted_to_principal'
                    && <button type="button" disabled={approving || !details.complete} onClick={approve} className="rounded-md bg-primary-800 px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{approving ? t('Approving…') : t(approvalAuthority.actingPrincipal ? 'Approve as Acting Principal' : 'Approve final results')}</button>}
                </div>
              </div>
              {details.submission.approvalContext && <div className="border-b border-slate-100 px-4 py-2 text-xs text-slate-600">
                <p>{details.submission.approvalContext}</p>
                {details.submission.delegatedByName && <p className="mt-1">{t('Delegated by {name}', { name: details.submission.delegatedByName })}</p>}
              </div>}
              {approvalAuthority.canApprove && !details.complete && details.submission.status === 'submitted_to_principal'
                && <p className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-sm text-amber-900">{t('Incomplete results cannot be approved until all subject grades are present.')}</p>}
              {details.approvalHistory?.length > 0 && <div className="border-b border-slate-100 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                <p className="font-semibold">{t('Approval audit history')}</p>
                {details.approvalHistory.map((entry) => <p key={`${entry.approvedByUserId}-${entry.approvedAt}`} className="mt-1">
                  {entry.approvalContext}{entry.delegatedByName ? ` · ${t('Delegated by {name}', { name: entry.delegatedByName })}` : ''}
                </p>)}
              </div>}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">{t('Student')}</th>{(details.subjects || []).map((subject) => <th key={subject.assignmentId} className="px-4 py-3">{t(subject.subject)}</th>)}<th className="px-4 py-3">{t('Failed subjects')}</th><th className="px-4 py-3">{t('Average (%)')}</th><th className="px-4 py-3">{t('Promotion status')}</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">{(details.students || []).map((student) => {
                    const decision = {
                      average: student.averageScore,
                      failedSubjectCount: student.failedCount,
                      promotionStatus: student.promotionStatus,
                    }
                    return <tr key={student.id}>
                      <td className="px-4 py-3 font-semibold text-slate-900">{student.name}</td>
                      {(student.results || []).map((result) => <td key={result.assignmentId} className={`px-4 py-3 tabular-nums ${isFailingMark(result.total100) ? 'font-bold text-red-700' : 'text-slate-700'}`}>
                        {result.total100 === null ? '—' : `${Number(result.total100).toFixed(2)} (${Number(result.assessment40).toFixed(2)} + ${Number(result.final60).toFixed(2)})`}
                      </td>)}
                      <td className="px-4 py-3">{decision.failedSubjectCount}</td>
                      <td className="px-4 py-3 tabular-nums">{decision.average === null ? '—' : `${decision.average.toFixed(2)}%`}</td>
                      <td className={`px-4 py-3 font-semibold ${decision.promotionStatus === 'Retained' ? 'text-red-700' : decision.promotionStatus === 'Promoted' ? 'text-success-700' : 'text-slate-500'}`}>{t(decision.promotionStatus || '—')}</td>
                    </tr>
                  })}
                  {!details.students?.length && <tr><td colSpan={Math.max(1, (details.subjects?.length || 0) + 4)} className="px-4 py-8 text-center text-slate-500">{t('No active students are enrolled in this section.')}</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>}
          </div>}
    </section>
  )
}
