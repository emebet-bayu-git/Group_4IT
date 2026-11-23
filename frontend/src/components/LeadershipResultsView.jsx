import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { evaluatePromotion, isFailingMark } from '../../../shared/promotionRules.js'

const authConfig = () => ({ headers: { Authorization: 'Bearer ' + readSessionToken() } })

export default function LeadershipResultsView() {
  const { t } = useTranslation()
  const [submissions, setSubmissions] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [details, setDetails] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadingDetails, setLoadingDetails] = useState(false)
  const requestId = useRef(0)

  const loadSubmissions = async () => {
    setLoading(true)
    try {
      const { data } = await axios.get('/api/leadership/section-results', authConfig())
      const available = Array.isArray(data?.submissions) ? data.submissions : []
      setSubmissions(available)
      setSelectedId((current) => available.some((item) => String(item.id) === current)
        ? current : String(available[0]?.id || ''))
    } catch (error) {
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
        toast.error(t(error.response?.data?.message || 'Unable to load submitted section results.'))
      }
    } finally {
      if (request === requestId.current) setLoadingDetails(false)
    }
  }

  useEffect(() => { loadSubmissions() }, [])
  useEffect(() => { loadDetails(selectedId) }, [selectedId])

  return (
    <section className="space-y-5" aria-labelledby="leadership-results-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Principal workspace')}</p>
        <h1 id="leadership-results-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Review Unit Leader submissions')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('Unit Leader submissions are immediately available to the Registrar; this page is for review.')}</p>
      </header>
      {loading ? <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading submitted results…')}</p>
        : !submissions.length ? <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('No section results have been submitted.')}</p>
          : <div className="grid gap-5 xl:grid-cols-[minmax(240px,0.8fr)_minmax(0,2fr)]">
            <div className="space-y-2">
              {submissions.map((item) => <button key={item.id} type="button" onClick={() => setSelectedId(String(item.id))} className={`w-full rounded-lg border p-4 text-left shadow-panel ${selectedId === String(item.id) ? 'border-primary-400 bg-primary-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                <span className="flex items-start justify-between gap-2"><span className="font-bold text-slate-900">{t(item.gradeLevel)} · {t(item.sectionName)}</span><span className="rounded-full bg-success-50 px-2 py-0.5 text-xs font-semibold text-success-700">{t(item.status === 'published' ? 'Archived' : 'Ready for Registrar')}</span></span>
                <span className="mt-2 block text-xs text-slate-600">{t(item.semester)} · {item.academicYear}</span>
                <span className="mt-1 block text-xs text-slate-500">{t('Submitted by {name}', { name: item.submittedBy })}</span>
              </button>)}
            </div>
            {loadingDetails && <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading submitted marksheet…')}</p>}
            {details && <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4">
                <div><h2 className="font-bold text-slate-900">{t(details.submission.gradeLevel)} · {t(details.submission.sectionName)}</h2><p className="mt-1 text-xs text-slate-500">{t(details.submission.semester)} · {details.submission.academicYear} · {details.students?.length || 0} {t('students')}</p></div>
                <span className="rounded-full bg-success-50 px-3 py-1 text-xs font-semibold text-success-700">{t(details.submission.status === 'published' ? 'Archived' : 'Ready for Registrar')}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">{t('Student')}</th>{(details.subjects || []).map((subject) => <th key={subject.assignmentId} className="px-4 py-3">{t(subject.subject)}</th>)}<th className="px-4 py-3">{t('Failed subjects')}</th><th className="px-4 py-3">{t('Promotion status')}</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">{(details.students || []).map((student) => {
                    const decision = evaluatePromotion((student.results || []).map((result) => result.total100))
                    return <tr key={student.id}>
                      <td className="px-4 py-3 font-semibold text-slate-900">{student.name}</td>
                      {(student.results || []).map((result) => <td key={result.assignmentId} className={`px-4 py-3 tabular-nums ${isFailingMark(result.total100) ? 'font-bold text-red-700' : 'text-slate-700'}`}>
                        {result.total100 === null ? '—' : `${Number(result.total100).toFixed(2)} (${Number(result.assessment40).toFixed(2)} + ${Number(result.final60).toFixed(2)})`}
                      </td>)}
                      <td className="px-4 py-3">{decision.promotionStatus ? decision.failedSubjectCount : '—'}</td>
                      <td className={`px-4 py-3 font-semibold ${decision.promotionStatus === 'Detained' ? 'text-red-700' : decision.promotionStatus === 'Promoted' ? 'text-success-700' : 'text-slate-500'}`}>{t(decision.promotionStatus || '—')}</td>
                    </tr>
                  })}
                  {!details.students?.length && <tr><td colSpan={Math.max(1, (details.subjects?.length || 0) + 3)} className="px-4 py-8 text-center text-slate-500">{t('No active students are enrolled in this section.')}</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>}
          </div>}
    </section>
  )
}
