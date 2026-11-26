import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { ArrowLeft, CheckCircle2, Printer, RotateCcw, Send } from 'lucide-react'
import { toast } from 'react-hot-toast'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { evaluatePromotion, isFailingMark } from '../../../shared/promotionRules.js'

const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const displayMark = (mark) => mark === null || mark === undefined || !Number.isFinite(Number(mark))
  ? '—'
  : Number(mark).toFixed(2)

function getOptions(items, valueKey, labelKey = valueKey, labelForItem = null) {
  const options = new Map()
  items.forEach((item) => {
    const value = String(item[valueKey] ?? '')
    if (value && !options.has(value)) {
      options.set(value, labelForItem ? labelForItem(item) : item[labelKey])
    }
  })
  return [...options].map(([value, label]) => ({ value, label }))
}

function getSectionClassName(gradeLevel, sectionName) {
  const gradeNumber = String(gradeLevel).match(/\d+/)?.[0]
  const normalizedName = String(sectionName || '').trim()
  return gradeNumber
    ? normalizedName
      .replace(new RegExp(`^Grade\\s*${gradeNumber}\\s*[·.-]?\\s*`, 'i'), '')
      .replace(new RegExp(`^${gradeNumber}\\s*`, 'i'), '')
    : normalizedName
}

function getSectionDisplayName(gradeLevel, sectionName, t) {
  const className = getSectionClassName(gradeLevel, sectionName)
  return `${t(gradeLevel)} · ${t(className || sectionName)}`
}

export default function RegistrarResultsView() {
  const { t } = useTranslation()
  const [submissions, setSubmissions] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [selectedYearId, setSelectedYearId] = useState('')
  const [selectedTermId, setSelectedTermId] = useState('')
  const [selectedGrade, setSelectedGrade] = useState('')
  const [selectedSectionId, setSelectedSectionId] = useState('')
  const [selectedStudentId, setSelectedStudentId] = useState('')
  const [details, setDetails] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadingDetails, setLoadingDetails] = useState(false)
  const [busy, setBusy] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const [previewCards, setPreviewCards] = useState([])
  const detailsRequestId = useRef(0)
  const previewRequestId = useRef(0)

  const yearSubmissions = submissions.filter((submission) => (
    !selectedYearId || String(submission.academicYearId) === selectedYearId
  ))
  const termSubmissions = yearSubmissions.filter((submission) => (
    !selectedTermId || String(submission.termId) === selectedTermId
  ))
  const gradeSubmissions = termSubmissions.filter((submission) => (
    !selectedGrade || submission.gradeLevel === selectedGrade
  ))
  const academicYearOptions = getOptions(submissions, 'academicYearId', 'academicYear')
  const semesterOptions = getOptions(yearSubmissions, 'termId', 'semester')
  const gradeOptions = getOptions(termSubmissions, 'gradeLevel')
  const sectionOptions = getOptions(gradeSubmissions, 'sectionId', 'sectionName', (item) => (
    `${t(item.gradeLevel)} · ${t(getSectionClassName(item.gradeLevel, item.sectionName))}`
  ))
  const filteredSubmissions = gradeSubmissions.filter((submission) => (
    !selectedSectionId || String(submission.sectionId) === selectedSectionId
  ))
  const selectedSubmission = filteredSubmissions.find((submission) => String(submission.id) === selectedId)
    || filteredSubmissions[0]
  const detailsAreCurrent = String(details?.submission?.id || '') === String(selectedSubmission?.id || '')
  const visibleStudents = details?.students.filter((student) => (
    !selectedStudentId || String(student.id) === selectedStudentId
  )) || []
  const canPreviewReports = detailsAreCurrent
    && ['approved_by_principal', 'published'].includes(details?.submission.status)
  const canArchiveResults = detailsAreCurrent && details?.submission.status === 'approved_by_principal'
    && Boolean(details.submission.hasApprovalHistory)
  const canReviewSubmission = detailsAreCurrent && details?.submission.status === 'submitted_to_registrar'
  const statusLabel = (status) => ({
    submitted_to_registrar: 'Awaiting Registrar review',
    submitted_to_principal: 'Awaiting Principal approval',
    approved_by_principal: 'Approved · ready to archive',
    returned_to_unit_leader: 'Returned for correction',
    published: 'Archived',
  }[status] || status)

  const loadSubmissions = async () => {
    setLoading(true)
    try {
      const { data } = await axios.get('/api/registrar/section-results', authConfig())
      const available = data.submissions || []
      setSubmissions(available)
      setSelectedId((current) => available.some((submission) => String(submission.id) === current)
        ? current
        : String(available[0]?.id || ''))
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to load submitted section results.'))
    } finally {
      setLoading(false)
    }
  }

  const loadDetails = async (id) => {
    const requestId = ++detailsRequestId.current
    if (!id) {
      setDetails(null)
      setLoadingDetails(false)
      return
    }
    setDetails(null)
    setLoadingDetails(true)
    setSelectedStudentId('')
    try {
      const { data } = await axios.get(`/api/registrar/section-results/${id}`, authConfig())
      if (requestId === detailsRequestId.current) setDetails(data)
    } catch (requestError) {
      if (requestId === detailsRequestId.current) {
        setDetails(null)
        toast.error(t(requestError.response?.data?.message || 'Unable to load the submitted marksheet.'))
      }
    } finally {
      if (requestId === detailsRequestId.current) setLoadingDetails(false)
    }
  }

  useEffect(() => { loadSubmissions() }, [])
  useEffect(() => {
    loadDetails(selectedSubmission ? String(selectedSubmission.id) : '')
  }, [selectedSubmission?.id])
  const publish = async () => {
    if (!detailsAreCurrent || !selectedSubmission
      || details.submission.status !== 'approved_by_principal'
      || !details.complete) return
    if (!window.confirm(t('Archive these Principal-approved results and calculate GPA?'))) return
    setBusy(true)
    try {
      const { data: archiveResult } = await axios.post(`/api/registrar/section-results/${selectedSubmission.id}/publish`, {}, authConfig())
      await loadSubmissions()
      await loadDetails(String(selectedSubmission.id))
      toast.success(archiveResult.promotedCount
        ? t('Results archived; {count} students advanced to the next grade for re-enrollment.', { count: archiveResult.promotedCount })
        : t('Section results archived and GPA calculated.'))
    } catch (requestError) {
      const message = requestError.response?.data?.message
        || (!requestError.response
          ? 'Could not reach the server while archiving results. Check your connection and try again.'
          : 'Unable to publish section results.')
      toast.error(t(message))
    } finally {
      setBusy(false)
    }
  }

  const submitToPrincipal = async () => {
    if (!canReviewSubmission || !selectedSubmission || !details.complete) return
    if (!window.confirm(t('Submit these verified section results to the Principal?'))) return
    setBusy(true)
    try {
      await axios.post(`/api/registrar/section-results/${selectedSubmission.id}/submit-to-principal`, {}, authConfig())
      toast.success(t('Section results submitted to the Principal.'))
      await loadSubmissions()
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to submit section results to the Principal.'))
    } finally {
      setBusy(false)
    }
  }

  const returnForCorrection = async () => {
    if (!canReviewSubmission || !selectedSubmission) return
    const reason = window.prompt(t('Enter the correction note for the Unit Leader (up to 500 characters).'))
    if (reason === null) return
    if (!reason.trim()) {
      toast.error(t('A correction note is required.'))
      return
    }
    setBusy(true)
    try {
      await axios.post(
        `/api/registrar/section-results/${selectedSubmission.id}/return-for-correction`,
        { reason },
        authConfig()
      )
      toast.success(t('Section results returned to the Unit Leader for correction.'))
      await loadSubmissions()
      await loadDetails(String(selectedSubmission.id))
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to return section results for correction.'))
    } finally {
      setBusy(false)
    }
  }

  const openReportPreview = async (target = 'all') => {
    if (!selectedSubmission?.id) return
    const requestId = ++previewRequestId.current
    const studentId = target === 'all' ? '' : target
    setPreviewOpen(true)
    setLoadingPreview(true)
    setPreviewError('')
    setPreviewCards([])
    try {
      const { data } = await axios.get(
        `/api/registrar/section-results/${encodeURIComponent(selectedSubmission.id)}/report-cards`,
        { ...authConfig(), params: studentId ? { studentId } : {} }
      )
      if (!Array.isArray(data?.cards)) throw new Error('Invalid report card preview response.')
      if (requestId === previewRequestId.current) {
        setPreviewCards(data.cards)
      }
    } catch (requestError) {
      if (requestId === previewRequestId.current) {
        const message = requestError.response?.data?.message
          || requestError.message
          || 'Unable to load report card preview.'
        setPreviewError(message)
        toast.error(t(message))
      }
    } finally {
      if (requestId === previewRequestId.current) setLoadingPreview(false)
    }
  }

  const closeReportPreview = () => {
    previewRequestId.current += 1
    setPreviewOpen(false)
    setLoadingPreview(false)
    setPreviewError('')
    setPreviewCards([])
  }

  return (
    <section className="registrar-results-workspace space-y-5" aria-labelledby="registrar-results-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Registrar workspace')}</p>
        <h1 id="registrar-results-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Submitted Section Results')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('Review Unit Leader submissions, submit verified results to the Principal, then archive Principal-approved results to create transcripts and report cards.')}</p>
        <p className="mt-1 text-xs text-slate-500">{t('GPA scale: 90+ = 4.0, 80–89 = 3.0, 70–79 = 2.0, 60–69 = 1.0, below 60 = 0.0; subjects are equally weighted.')}</p>
      </header>
      {loading ? <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading submitted results…')}</p>
        : !submissions.length ? <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('No section results have been submitted.')}</p>
          : <div className="space-y-4">
            <div className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-panel sm:grid-cols-2 lg:grid-cols-5">
              <label className="block text-sm font-medium text-slate-700">{t('Academic Year')}
                <select value={selectedYearId} onChange={(event) => {
                  setSelectedYearId(event.target.value)
                  setSelectedTermId('')
                  setSelectedGrade('')
                  setSelectedSectionId('')
                  setSelectedStudentId('')
                }} className="mt-1 block h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm">
                  <option value="">{t('All academic years')}</option>
                  {academicYearOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label className="block text-sm font-medium text-slate-700">{t('Semester')}
                <select value={selectedTermId} onChange={(event) => {
                  setSelectedTermId(event.target.value)
                  setSelectedGrade('')
                  setSelectedSectionId('')
                  setSelectedStudentId('')
                }} disabled={!semesterOptions.length} className="mt-1 block h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm disabled:bg-slate-100">
                  <option value="">{t('All semesters')}</option>
                  {semesterOptions.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
                </select>
              </label>
              <label className="block text-sm font-medium text-slate-700">{t('Grade')}
                <select value={selectedGrade} onChange={(event) => {
                  setSelectedGrade(event.target.value)
                  setSelectedSectionId('')
                  setSelectedStudentId('')
                }} disabled={!gradeOptions.length} className="mt-1 block h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm disabled:bg-slate-100">
                  <option value="">{t('All grades')}</option>
                  {gradeOptions.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
                </select>
              </label>
              <label className="block text-sm font-medium text-slate-700">{t('Section')}
                <select value={selectedSectionId} onChange={(event) => {
                  setSelectedSectionId(event.target.value)
                  setSelectedStudentId('')
                }} disabled={!sectionOptions.length} className="mt-1 block h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm disabled:bg-slate-100">
                  <option value="">{t('All sections')}</option>
                  {sectionOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label className="block text-sm font-medium text-slate-700">{t('Student')}
                <select value={selectedStudentId} onChange={(event) => setSelectedStudentId(event.target.value)} disabled={!detailsAreCurrent || !details?.students.length} className="mt-1 block h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm disabled:bg-slate-100">
                  <option value="">{t('All students')}</option>
                  {detailsAreCurrent && details.students.map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}
                </select>
              </label>
            </div>
            {filteredSubmissions.length === 0
              ? <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('No submissions match these filters.')}</p>
              : <div className="grid gap-5 xl:grid-cols-[minmax(240px,0.8fr)_minmax(0,2fr)]">
                <div className="space-y-2">
                  {filteredSubmissions.map((submission) => <button key={submission.id} type="button" onClick={() => setSelectedId(String(submission.id))} className={`w-full rounded-lg border p-4 text-left shadow-panel ${selectedSubmission?.id === submission.id ? 'border-primary-400 bg-primary-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                    <span className="flex items-start justify-between gap-2"><span className="font-bold text-slate-900">{getSectionDisplayName(submission.gradeLevel, submission.sectionName, t)}</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${['approved_by_principal', 'published'].includes(submission.status) ? 'bg-success-50 text-success-700' : 'bg-warning-50 text-warning-800'}`}>{t(statusLabel(submission.status))}</span></span>
                    <span className="mt-2 block text-xs text-slate-600">{t(submission.semester)} · {submission.academicYear}</span>
                    <span className="mt-1 block text-xs text-slate-500">{t('Submitted by {name}', { name: submission.submittedBy })}</span>
                  </button>)}
                </div>
                {loadingDetails && <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading submitted marksheet…')}</p>}
                {details && detailsAreCurrent && <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4">
                    <div><h2 className="font-bold text-slate-900">{getSectionDisplayName(selectedSubmission.gradeLevel, selectedSubmission.sectionName, t)}</h2><p className="mt-1 text-xs text-slate-500">{t(details.submission.semester)} · {details.submission.academicYear} · {visibleStudents.length} {t('students')}</p></div>
                    {['submitted_to_registrar', 'approved_by_principal', 'returned_to_unit_leader'].includes(details.submission.status)
                      ? <div className="flex flex-wrap items-center gap-2">
                        {canReviewSubmission && <button type="button" disabled={busy || !details.complete} onClick={submitToPrincipal} className="inline-flex items-center gap-2 rounded-md bg-primary-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"><Send className="h-4 w-4" />{busy ? t('Submitting…') : t('Submit to Principal')}</button>}
                        {canReviewSubmission && <button type="button" disabled={busy} onClick={returnForCorrection} className="inline-flex items-center gap-2 rounded-md border border-warning-300 px-3 py-2 text-sm font-semibold text-warning-800 disabled:opacity-50"><RotateCcw className="h-4 w-4" />{t('Return for Correction')}</button>}
                        {canArchiveResults && details.complete
                          ? <button type="button" disabled={busy} onClick={publish} className="inline-flex items-center gap-2 rounded-md bg-primary-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"><CheckCircle2 className="h-4 w-4" />{busy ? t('Archiving…') : t('Archive Approved Results')}</button>
                          : details.submission.status === 'returned_to_unit_leader'
                            ? <span className="rounded-full bg-warning-50 px-3 py-1 text-xs font-semibold text-warning-800">{t('Returned to the Unit Leader for correction.')}</span>
                            : details.submission.status === 'approved_by_principal'
                              ? !details.submission.hasApprovalHistory
                                ? <span className="rounded-full bg-warning-50 px-3 py-1 text-xs font-semibold text-warning-800">{t('Approval audit record is unavailable; ask the Principal to review this submission.')}</span>
                                : <span className="rounded-full bg-warning-50 px-3 py-1 text-xs font-semibold text-warning-800">{t('Incomplete results cannot be archived until all subject grades are present.')}</span>
                              : null}
                        {canReviewSubmission && !details.complete
                          ? <span className="rounded-full bg-warning-50 px-3 py-1 text-xs font-semibold text-warning-800">{t('Incomplete results cannot be submitted to the Principal.')}</span>
                          : null}
                        {canPreviewReports && <button type="button" onClick={() => openReportPreview('all')} className="inline-flex items-center gap-2 rounded-md border border-primary-200 px-3 py-2 text-sm font-semibold text-primary-800 hover:bg-primary-50"><Printer className="h-4 w-4" />{t('Print All Report Cards')}</button>}
                      </div>
                      : details.submission.status === 'published'
                        ? <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-success-50 px-3 py-1 text-xs font-semibold text-success-700">{t('Archived')}</span><button type="button" onClick={() => openReportPreview('all')} className="inline-flex items-center gap-2 rounded-md bg-primary-800 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-900"><Printer className="h-4 w-4" />{t('Print All Report Cards')}</button></div>
                        : <span className="rounded-full bg-warning-50 px-3 py-1 text-xs font-semibold text-warning-800">{t(statusLabel(details.submission.status))}</span>}
                  </div>
                  {details.submission.approvalContext && <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-600">{details.submission.approvalContext}{details.submission.delegatedByName ? ` · ${t('Delegated by {name}', { name: details.submission.delegatedByName })}` : ''}</p>}
                  {details.submission.returnNote && <p className="border-b border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-900">{t('Registrar correction note:')} {details.submission.returnNote}</p>}
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[900px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">{t('Student')}</th>{details.subjects.map((subject) => <th key={subject.assignmentId} className="px-4 py-3">{t(subject.subject)}</th>)}<th className="px-4 py-3">{t('Failed subjects')}</th><th className="px-4 py-3">{t('Average (%)')}</th><th className="px-4 py-3">{t('Promotion status')}</th>{canPreviewReports && <th className="px-4 py-3 text-right">{t('Actions')}</th>}</tr></thead>
                      <tbody className="divide-y divide-slate-100">{visibleStudents.map((student) => {
                        const decision = {
                          average: student.averageScore,
                          failedSubjectCount: student.failedCount,
                          promotionStatus: student.promotionStatus,
                        }
                        return <tr key={student.id}>
                          <td className="px-4 py-3 font-semibold text-slate-900">{student.name}</td>
                          {student.results.map((result) => <td key={result.assignmentId} className={`px-4 py-3 tabular-nums ${isFailingMark(result.total100) ? 'font-bold text-red-700' : 'text-slate-700'}`}>
                            {result.total100 === null ? '—' : `${Number(result.total100).toFixed(2)} (${Number(result.assessment40).toFixed(2)} + ${Number(result.final60).toFixed(2)})`}
                          </td>)}
                          <td className="px-4 py-3">{decision.failedSubjectCount}</td>
                          <td className="px-4 py-3 tabular-nums">{decision.average === null ? '—' : `${decision.average.toFixed(2)}%`}</td>
                          <td className={`px-4 py-3 font-semibold ${decision.promotionStatus === 'Retained' ? 'text-red-700' : decision.promotionStatus === 'Promoted' ? 'text-success-700' : 'text-slate-500'}`}>{t(decision.promotionStatus || '—')}</td>
                          {canPreviewReports && <td className="px-4 py-3 text-right"><button type="button" onClick={() => openReportPreview(String(student.id))} className="inline-flex items-center gap-1 rounded-md border border-primary-200 px-2 py-1.5 text-xs font-semibold text-primary-800 hover:bg-primary-50"><Printer className="h-3.5 w-3.5" />{t('Print Card')}</button></td>}
                        </tr>
                      })}
                        {!visibleStudents.length && <tr><td colSpan={Math.max(1, details.subjects.length + 4 + (canPreviewReports ? 1 : 0))} className="px-4 py-8 text-center text-slate-500">{t(selectedStudentId ? 'No students match this filter.' : 'No active students are enrolled in this section.')}</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div className="border-t border-slate-200 p-3"><button type="button" onClick={() => loadDetails(String(selectedSubmission.id))} className="inline-flex items-center gap-2 text-sm font-semibold text-primary-700"><ArrowLeft className="h-4 w-4" />{t('Refresh results')}</button></div>
                </div>}
              </div>}
          </div>}
      {previewOpen && <div className="registrar-report-card-modal fixed inset-0 z-[100] bg-slate-950/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="report-card-preview-title">
        <div className="mx-auto flex h-full max-w-7xl flex-col overflow-hidden rounded-xl bg-slate-100 shadow-2xl">
          <div className="registrar-report-card-modal-chrome flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
            <div>
              <h2 id="report-card-preview-title" className="text-lg font-bold text-slate-900">{t('Report Card Preview')}</h2>
              <p className="mt-1 text-sm text-slate-500">{t('Each report card includes all submitted subjects and one student per printed page.')}</p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => window.print()} disabled={loadingPreview || !previewCards.length} className="print:hidden inline-flex items-center gap-2 rounded-md bg-primary-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Printer className="h-4 w-4" />{t('Print / Save as PDF')}</button>
              <button type="button" onClick={closeReportPreview} className="print:hidden rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">{t('Close')}</button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-3 sm:p-6">
            {loadingPreview
              ? <p role="status" className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">{t('Loading report card preview…')}</p>
              : previewError
                ? <p role="alert" className="rounded-lg border border-red-200 bg-white p-6 text-sm text-red-700">{t(previewError)}</p>
                : !previewCards.length
                  ? <p className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">{t('No report card results are available for this submission yet.')}</p>
                  : <div className="space-y-5">
                    {previewCards.map((card, cardIndex) => {
                      const subjects = [...new Set(card.currentTerm
                        ? (card.subjects || []).map((subject) => subject.name)
                        : [
                          ...(card.semester1?.subjects || []).map((subject) => subject.name),
                          ...(card.semester2?.subjects || []).map((subject) => subject.name),
                          ...(card.annual?.subjects || []).map((subject) => subject.name),
                        ])]
                      const activeSemester = Number(String(card.semester || '').match(/\d+/)?.[0]) || 1
                      const getTermMark = (semesterNumber, subjectName) => {
                        if (card.currentTerm) {
                          return activeSemester === semesterNumber
                            ? card.subjects.find((subject) => subject.name === subjectName)?.total100 ?? null
                            : null
                        }
                        const semester = semesterNumber === 1 ? card.semester1 : card.semester2
                        return semester?.subjects.find((subject) => subject.name === subjectName)?.total ?? null
                      }
                      const getAnnualMark = (subjectName) => (
                        card.annual?.subjects.find((subject) => subject.name === subjectName)?.average ?? null
                      )
                      const getSummaryMark = (semesterNumber, field) => {
                        if (card.currentTerm) {
                          if (activeSemester !== semesterNumber) return null
                          return field === 'total'
                            ? card.overallTotal
                            : field === 'average' ? card.average : card.sectionRank
                        }
                        return (semesterNumber === 1 ? card.semester1 : card.semester2)?.[field] ?? null
                      }
                      const getAnnualSummary = (field) => (
                        card.currentTerm ? null : card.annual?.[field] ?? null
                      )
                      const termDecision = evaluatePromotion((card.subjects || []).map((subject) => subject.total100))
                      const annualDecision = evaluatePromotion((card.annual?.subjects || []).map((subject) => subject.average))
                      const remark = card.annual?.promotionStatus || card.annual?.remark
                        || card.promotionStatus
                        || (card.currentTerm ? termDecision.promotionStatus : annualDecision.promotionStatus)
                        || ''
                      const schoolName = card.schoolName || selectedSubmission?.schoolName || t('School')
                      const gradeLevel = card.gradeLevel || selectedSubmission?.gradeLevel || ''
                      const gradeTitle = /^Grade\s/i.test(String(gradeLevel))
                        ? t(gradeLevel)
                        : `${t('Grade')} ${t(gradeLevel)}`
                      const sectionName = card.sectionName || selectedSubmission?.sectionName || ''
                      const studentId = card.student.studentNumber || card.student.id
                      const submittedBy = card.submittedBy
                        || card.unitLeaderName
                        || details?.submission?.submittedBy
                        || selectedSubmission?.submittedBy
                        || '—'
                      const semesterDisplay = card.currentTerm
                        ? t(card.semester)
                        : card.semester1 && card.semester2 ? `${t('1')} / ${t('2')}`
                          : card.semester1 ? t('1') : card.semester2 ? t('2') : '—'
                      const approverName = card.approvedByName || card.principalName || details?.submission?.principalName
                      const approverRole = card.approvedByRole || 'Principal'
                      const signaturePath = card.signaturePath || details?.submission?.signaturePath
                      const registrarSignaturePath = card.registrarSignaturePath || details?.submission?.registrarSignaturePath
                      const stampPath = card.stampPath || details?.submission?.stampPath
                      const homeroomTeacherName = card.homeroomTeacherName
                        || details?.submission?.homeroomTeacherName
                      const approvalStatus = card.approvalStatus || details?.submission?.status
                      const approvedAt = card.approvedAt || details?.submission?.approvedAt
                      const schoolCode = card.schoolCode || details?.submission?.schoolCode
                      const schoolAddress = card.schoolAddress || details?.submission?.schoolAddress
                      const schoolRegion = card.schoolRegion || details?.submission?.schoolRegion
                      const schoolZone = card.schoolZone || details?.submission?.schoolZone
                      const schoolWereda = card.schoolWereda || details?.submission?.schoolWereda
                      const schoolContact = card.schoolContact || details?.submission?.schoolContact
                      const blankField = <span className="report-card-blank-box" aria-hidden="true" />
                      return <article key={card.student.id} className="registrar-report-card-page mx-auto w-full min-w-[1100px] border border-slate-300 bg-white p-4 text-slate-900 shadow-panel sm:p-6">
                        <header className="relative border-b-2 border-black pb-2 text-center">
                          {card.logoPath && <img src={card.logoPath} alt={t('School logo')} className="absolute left-0 top-0 h-12 w-12 object-contain" />}
                          {card.student.photoUrl && <img src={card.student.photoUrl} alt={t('Student photo')} className="absolute right-0 top-0 h-14 w-12 object-cover" />}
                          <h3 className="text-lg font-bold">{schoolName} — {gradeTitle} {t('Student Report Card')}</h3>
                          <p className="text-[9px]">{[schoolCode && `${t('School code')}: ${schoolCode}`, schoolAddress, schoolRegion, schoolZone, schoolWereda, schoolContact].filter(Boolean).join(' · ')}</p>
                          <p className={`mt-1 text-[9px] font-bold ${['approved_by_principal', 'published'].includes(approvalStatus) ? 'text-emerald-800' : 'text-amber-800'}`}>
                            {t(['approved_by_principal', 'published'].includes(approvalStatus) ? 'Officially Approved' : 'Pending approval — not an official document')}
                            {approverName ? ` · ${t('Approved by {name} ({role})', { name: approverName, role: t(approverRole) })}` : ''}
                            {approvedAt ? ` · ${new Date(approvedAt).toLocaleDateString()}` : ''}
                          </p>
                          <div className="mt-2 grid grid-cols-5 gap-x-3 gap-y-1 text-left text-[10px]">
                            <p><strong>{t('Academic Yr.')}:</strong> {card.academicYear || details?.submission?.academicYear || selectedSubmission?.academicYear || '—'}</p>
                            <p><strong>{t('Semester')}:</strong> {semesterDisplay || '—'}</p>
                            <p><strong>{t('Grade & Section')}:</strong> {t(gradeLevel)} - {t(getSectionClassName(gradeLevel, sectionName) || sectionName)}{card.stream ? ` (${t(card.stream)})` : ''}</p>
                            <p><strong>{t('Student ID')}:</strong> {studentId}</p>
                            <p><strong>{t('Submitted by Unit Leader / Homeroom Teacher')}:</strong> {submittedBy}</p>
                            <p><strong>{t('Sex / Age')}:</strong> {card.student.sex ? t(card.student.sex) : '—'} / {card.student.age ?? '—'}</p>
                            <p><strong>{t('Admission date')}:</strong> {card.student.admissionDate ? new Date(card.student.admissionDate).toLocaleDateString() : '—'}</p>
                            <p><strong>{t('Parent / Guardian')}:</strong> {card.student.guardianName || '—'}{card.student.guardianPhone ? ` · ${card.student.guardianPhone}` : ''}</p>
                            <p className="col-span-2"><strong>{t('Address')}:</strong> {card.student.address || '—'}</p>
                          </div>
                        </header>
                        <div className="mt-3 overflow-x-auto">
                          <table
                            className="report-card-main-table w-full min-w-[1100px] table-auto border-collapse text-center text-[8px] leading-tight"
                            style={{ minWidth: `${Math.max(1100, 460 + subjects.length * 86)}px` }}
                          >
                            <thead>
                              <tr className="bg-slate-100">
                                <th rowSpan={3} className="px-1 py-1">{t('No.')}</th>
                                <th rowSpan={3} className="px-1 py-1">{t('Name')}</th>
                                <th rowSpan={3} className="px-1 py-1">{t('Sex')}</th>
                                <th rowSpan={3} className="px-1 py-1">{t('Age')}</th>
                                <th colSpan={subjects.length * 3} className="px-1 py-1">{t('Subjects')}</th>
                                <th colSpan={3} className="px-1 py-1">{t('Total')} / {t('Overall Total')}</th>
                                <th colSpan={3} className="px-1 py-1">{t('Average (%)')}</th>
                                <th rowSpan={3} className="px-1 py-1">{t('GPA')}</th>
                                <th colSpan={3} className="px-1 py-1">{t('Section Rank')}</th>
                                <th rowSpan={3} className="px-1 py-1">{t('Conduct')}</th>
                                <th rowSpan={3} className="px-1 py-1">{t('Remark')}</th>
                              </tr>
                              <tr className="bg-slate-50">
                                {subjects.map((subject) => <th key={subject} colSpan={3} className="px-1 py-1">
                                  {t(subject)}<span className="block font-normal">{t('Total (100%)')} · {t('Semester')}</span>
                                </th>)}
                                {[0, 1, 2].map((group) => <th key={`summary-sem-${group}`} colSpan={3} className="px-1 py-1">{t('Semester')}</th>)}
                              </tr>
                              <tr className="bg-slate-50">
                                {subjects.flatMap((subject) => [
                                  <th key={`${subject}-1`} className="px-1 py-1">{t('1')}</th>,
                                  <th key={`${subject}-2`} className="px-1 py-1">{t('2')}</th>,
                                  <th key={`${subject}-av`} className="px-1 py-1">{t('Av.')}</th>,
                                ])}
                                {[0, 1, 2].flatMap((group) => [
                                  <th key={`summary-${group}-1`} className="px-1 py-1">{t('1')}</th>,
                                  <th key={`summary-${group}-2`} className="px-1 py-1">{t('2')}</th>,
                                  <th key={`summary-${group}-av`} className="px-1 py-1">{t('Av.')}</th>,
                                ])}
                              </tr>
                            </thead>
                            <tbody>
                              <tr>
                                <td className="px-1 py-2">{cardIndex + 1}</td>
                                <td className="px-1 py-2 text-left font-semibold">{card.student.name}</td>
                                <td className="px-1 py-2">{card.student.sex ? t(card.student.sex) : blankField}</td>
                                <td className="px-1 py-2">{card.student.age ?? blankField}</td>
                                {subjects.flatMap((subject) => [
                                  <td key={`${subject}-sem1`} className={`px-1 py-2 ${isFailingMark(getTermMark(1, subject)) ? 'font-bold text-red-700' : ''}`}>{displayMark(getTermMark(1, subject))}</td>,
                                  <td key={`${subject}-sem2`} className={`px-1 py-2 ${isFailingMark(getTermMark(2, subject)) ? 'font-bold text-red-700' : ''}`}>{displayMark(getTermMark(2, subject))}</td>,
                                  <td key={`${subject}-annual`} className={`px-1 py-2 ${isFailingMark(getAnnualMark(subject)) ? 'font-bold text-red-700' : ''}`}>{displayMark(getAnnualMark(subject))}</td>,
                                ])}
                                <td className="px-1 py-2">{displayMark(getSummaryMark(1, 'total'))}</td>
                                <td className="px-1 py-2">{displayMark(getSummaryMark(2, 'total'))}</td>
                                <td className="px-1 py-2">{displayMark(getAnnualSummary('total'))}</td>
                                <td className="px-1 py-2">{displayMark(getSummaryMark(1, 'average'))}</td>
                                <td className="px-1 py-2">{displayMark(getSummaryMark(2, 'average'))}</td>
                                <td className="px-1 py-2">{displayMark(getAnnualSummary('average'))}</td>
                                <td className="px-1 py-2">{displayMark(card.gpa)}</td>
                                <td className="px-1 py-2">{displayMark(getSummaryMark(1, 'rank'))}</td>
                                <td className="px-1 py-2">{displayMark(getSummaryMark(2, 'rank'))}</td>
                                <td className="px-1 py-2">{displayMark(getAnnualSummary('rank'))}</td>
                                <td className="px-1 py-2">{card.conduct || blankField}</td>
                                <td className="px-1 py-2">{remark ? t(remark) : blankField}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                        <footer className="report-card-footer mt-4 space-y-2 text-[10px]">
                          <p><strong>የት/ቤቱ አስተያየት / School&apos;s Remark:</strong> {card.schoolRemark || '________________________________________'}</p>
                          <p><strong>የክፍል ኃላፊ መምህር ስም / Name of Home Room Teacher:</strong> {homeroomTeacherName || '________________'} &nbsp; Sign: ________ &nbsp; Date: ________</p>
                          <p><strong>የወላጅ ወይም የአሳዳጊ ስምና ፊርማ / Name &amp; Sign of Parent or Guardian:</strong> __________________</p>
                          <div className="grid grid-cols-4 gap-3 pt-2">
                            <div className="border-t border-black pt-1">
                              <p>{t('Unit Leader Signature')}</p>
                              <p className="mt-1">{homeroomTeacherName || '________________'}</p>
                            </div>
                            <div className="border-t border-black pt-1">
                              {registrarSignaturePath && <img src={registrarSignaturePath} alt={t('Registrar digital signature')} className="h-7 max-w-28 object-contain" />}
                              <p>{t('Registrar Signature')}</p>
                            </div>
                            <div className="border-t border-black pt-1">
                              <p><strong>{t(approverRole)}:</strong></p>
                              <p className="mt-1">{approverName || '________________'}</p>
                              {signaturePath && <img src={signaturePath} alt={t('{role} digital signature', { role: t(approverRole) })} className="mt-1 h-7 max-w-28 object-contain" />}
                            </div>
                            <div className="flex items-start justify-between gap-2 border-t border-black pt-1">
                              <strong>የት/ቤቱ ማህተም / School Seal</strong>
                              {stampPath
                                ? <img src={stampPath} alt={t('Official school stamp')} className="h-10 w-10 object-contain" />
                                : <span className="report-card-blank-box mt-1" />}
                            </div>
                          </div>
                          <p className="pt-1 text-right">{t('Approved: {date}', { date: approvedAt ? new Date(approvedAt).toLocaleDateString() : '—' })} · {t('Printed: {date}', { date: new Date().toLocaleDateString() })}</p>
                        </footer>
                      </article>
                    })}
                  </div>}
          </div>
        </div>
      </div>}
    </section>
  )
}
