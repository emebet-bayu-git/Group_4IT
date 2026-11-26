import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import { Send } from 'lucide-react'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { evaluatePromotion, isFailingMark } from '../../../shared/promotionRules.js'

const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const mark = (value) => value === null || value === undefined ? '—' : Number(value).toFixed(2)

export default function UnitLeaderResultsView() {
  const { t } = useTranslation()
  const [sections, setSections] = useState([])
  const [period, setPeriod] = useState(null)
  const [selectedId, setSelectedId] = useState('')
  const [results, setResults] = useState(null)
  const [selectedStudentId, setSelectedStudentId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const requestId = useRef(0)

  const loadSections = async () => {
    setLoading(true)
    try {
      const { data } = await axios.get('/api/unit-leader/sections', authConfig())
      setSections(data.sections || [])
      setPeriod(data.period)
      setSelectedId((current) => data.sections.some((item) => String(item.id) === current)
        ? current
        : String(data.sections[0]?.id || ''))
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to load assigned sections.'))
    } finally {
      setLoading(false)
    }
  }

  const loadResults = async (sectionId) => {
    const id = ++requestId.current
    if (!sectionId) {
      setResults(null)
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const { data } = await axios.get(`/api/unit-leader/sections/${sectionId}/results`, authConfig())
      if (requestId.current === id) {
        setResults(data)
        setSelectedStudentId((current) => data.students.some((student) => String(student.id) === current)
          ? current
          : String(data.students[0]?.id || ''))
      }
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to load received marks.'))
    } finally {
      if (requestId.current === id) setLoading(false)
    }
  }

  useEffect(() => { loadSections() }, [])
  useEffect(() => { loadResults(selectedId) }, [selectedId])

  const returnSubject = async (assignmentId) => {
    setBusy(true)
    try {
      await axios.post(`/api/unit-leader/sections/${selectedId}/subjects/${assignmentId}/return`, {}, authConfig())
      toast.success(t('Subject marks returned to the teacher.'))
      await loadResults(selectedId)
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to return subject marks.'))
    } finally {
      setBusy(false)
    }
  }

  const submitForApproval = async () => {
    if (!results?.readyToForward || sectionResultsLocked) return
    if (!window.confirm(t('Submit all consolidated results for Principal approval?'))) return
    setBusy(true)
    try {
      await axios.post(`/api/unit-leader/sections/${selectedId}/submit`, {}, authConfig())
      toast.success(t('Section results submitted for Principal approval.'))
      await loadResults(selectedId)
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to submit section results for approval.'))
    } finally {
      setBusy(false)
    }
  }

  const selectedStudent = results?.students.find((student) => String(student.id) === selectedStudentId)
  const selectedDecision = selectedStudent
    ? evaluatePromotion(selectedStudent.results.map((result) => result.total100))
    : null
  const missingSubjects = results?.subjects.filter((subject) => (
    !subject.complete || !subject.submittedToUnitLeader
  )) || []
  const sectionResultsLocked = ['SUBMITTED_TO_REGISTRAR', 'awaiting_principal_approval', 'approved', 'published']
    .includes(results?.submission?.status)

  return (
    <section className="space-y-5" aria-labelledby="unit-results-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Unit Leader workspace')}</p>
        <h1 id="unit-results-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Received Marks & Results')}</h1>
        <p className="mt-1 text-sm text-slate-500">{period ? `${t(period.semester)} · ${period.academicYear}` : t('No active academic semester')}</p>
      </header>
      {loading && <p className="rounded-md border border-slate-200 p-4 text-sm text-slate-500">{t('Loading received marks…')}</p>}
      {!loading && !sections.length && (
        <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('No classes or grades are assigned to you.')}</p>
      )}
      {!loading && sections.length > 0 && (
        <div className="space-y-5">
          <label className="block max-w-sm text-sm font-medium text-slate-700">
            {t('Grade / Section')}
            <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
              {sections.map((section) => <option key={section.id} value={section.id}>
                {t(section.gradeLevel)} · {t(section.sectionName)}{section.stream && section.stream !== 'General' ? ` · ${t(section.stream)}` : ''}
              </option>)}
            </select>
          </label>

          {results && (
            <>
              <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-panel">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-bold text-slate-900">{t('Subject Submission Checklist')}</h2>
                    {missingSubjects.length > 0
                      ? <p role="alert" className="mt-1 text-sm text-warning-700">{t('Missing submitted marks:')} {missingSubjects.map((subject) => t(subject.subject)).join(', ')}</p>
                      : <p className="mt-1 text-sm text-success-700">{t('All required subject marks have been submitted.')}</p>}
                  </div>
                  <button type="button" disabled={busy || !results.readyToForward || sectionResultsLocked} onClick={submitForApproval} className="inline-flex items-center gap-2 rounded-md bg-primary-800 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
                    <Send className="h-4 w-4" />{busy ? t('Submitting…') : t('Submit for Principal approval')}
                  </button>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {results.subjects.map((subject) => (
                    <article key={subject.assignmentId} className="rounded-md border border-slate-200 p-3">
                      <p className="font-semibold text-slate-900">{t(subject.subject)}</p>
                      <p className="mt-1 text-xs text-slate-600">{t('Teacher')}: {subject.teacherName}</p>
                      <p className={`mt-2 text-xs font-semibold ${subject.submittedToUnitLeader ? 'text-success-700' : 'text-warning-700'}`}>
                        {t(subject.submittedToUnitLeader ? 'Submitted to Unit Leader' : 'Pending')}
                      </p>
                      {subject.submittedToUnitLeader && !sectionResultsLocked && (
                        <button type="button" disabled={busy} onClick={() => returnSubject(subject.assignmentId)} className="mt-3 rounded-md border border-warning-300 px-2 py-1 text-xs font-semibold text-warning-800">
                          {t('Return to Teacher')}
                        </button>
                      )}
                    </article>
                  ))}
                </div>
              </div>

              <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
                <h2 className="border-b border-slate-200 px-4 py-3 font-bold text-slate-900">{t('All Students Individual Mark Table')}</h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr><th className="px-4 py-3">{t('Student')}</th>{results.subjects.map((subject) => <th key={subject.assignmentId} className="px-4 py-3">{t(subject.subject)}<br />40% / 60% / 100%</th>)}<th className="px-4 py-3">{t('Failed subjects')}</th><th className="px-4 py-3">{t('Promotion status')}</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {results.students.map((student) => {
                        const decision = evaluatePromotion(student.results.map((result) => result.total100))
                        return (
                        <tr key={student.id} className={String(student.id) === selectedStudentId ? 'bg-primary-50' : 'hover:bg-slate-50'} onClick={() => setSelectedStudentId(String(student.id))}>
                          <td className="cursor-pointer px-4 py-3 font-semibold text-slate-900">{student.name}</td>
                          {student.results.map((result) => (
                            <td key={result.assignmentId} className={`px-4 py-3 tabular-nums ${isFailingMark(result.total100) ? 'font-bold text-red-700' : ''}`}>{mark(result.assessment40)} / {mark(result.final60)} / {mark(result.total100)}</td>
                          ))}
                          <td className="px-4 py-3">{decision.promotionStatus ? decision.failedSubjectCount : '—'}</td>
                          <td className={`px-4 py-3 font-semibold ${decision.promotionStatus === 'Detained' ? 'text-red-700' : decision.promotionStatus === 'Promoted' ? 'text-success-700' : 'text-slate-500'}`}>{t(decision.promotionStatus || '—')}</td>
                        </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {selectedStudent && (
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
                  <div className="border-b border-slate-200 px-4 py-3">
                    <h2 className="font-bold text-slate-900">{t('Consolidated Student Sheet')}</h2>
                    <p className="mt-1 text-sm text-slate-600">{selectedStudent.name}</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">{t('Subject')}</th><th className="px-4 py-3">40%</th><th className="px-4 py-3">60%</th><th className="px-4 py-3">100%</th></tr></thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedStudent.results.map((result) => <tr key={result.assignmentId}><td className="px-4 py-3 font-medium">{t(result.subject)}</td><td className="px-4 py-3">{mark(result.assessment40)}</td><td className="px-4 py-3">{mark(result.final60)}</td><td className={`px-4 py-3 font-bold ${isFailingMark(result.total100) ? 'text-red-700' : ''}`}>{mark(result.total100)}</td></tr>)}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex gap-6 border-t border-slate-200 px-4 py-3 text-sm">
                    <strong>{t('Overall Total')}: {mark(selectedStudent.results.reduce((total, result) => total + (Number(result.total100) || 0), 0))}</strong>
                    <strong>{t('Average')}: {selectedDecision.average === null ? '—' : mark(selectedDecision.average)}</strong>
                    <strong>{t('Failed subjects')}: {selectedDecision.promotionStatus ? selectedDecision.failedSubjectCount : '—'}</strong>
                    <strong>{t('Promotion status')}: {t(selectedDecision.promotionStatus || '—')}</strong>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
