import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import { Send } from 'lucide-react'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { isFailingMark } from '../../../shared/promotionRules.js'
import { rankSectionStudents } from '../../../shared/sectionRanking.js'
import { formatAcademicPeriodEc } from '../utils/academicYearFormat.js'

const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const mark = (value) => value === null || value === undefined ? '—' : Number(value).toFixed(2)
const ordinal = (rank) => {
  const lastTwoDigits = rank % 100
  const suffix = lastTwoDigits >= 11 && lastTwoDigits <= 13
    ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[rank % 10] || 'th')
  return `${rank}${suffix}`
}
const getSubjectStatus = (subject, sectionResultsLocked) => (
  sectionResultsLocked
    ? 'Submitted to Registrar'
    : subject.submittedToUnitLeader
      ? 'Submitted to Unit Leader'
      : 'Draft'
)

export default function UnitLeaderResultsView() {
  const { t } = useTranslation()
  const [sections, setSections] = useState([])
  const [period, setPeriod] = useState(null)
  const [selectedId, setSelectedId] = useState('')
  const [results, setResults] = useState(null)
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
    const isReturned = results.submission?.status === 'returned_to_unit_leader'
    if (!window.confirm(t(isReturned ? 'Resubmit corrected section results to the Registrar?' : 'Submit this section marksheet to the Registrar? Results will be locked for subject teachers.'))) return
    setBusy(true)
    try {
      await axios.post(`/api/unit-leader/sections/${selectedId}/submit`, {}, authConfig())
      toast.success(t('Section results submitted to the Registrar.'))
      await loadResults(selectedId)
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to submit section results.'))
    } finally {
      setBusy(false)
    }
  }

  const rankedStudents = rankSectionStudents(results?.students)
  const missingSubjects = results?.subjects.filter((subject) => (
    !subject.complete || !subject.submittedToUnitLeader
  )) || []
  const sectionResultsLocked = ['submitted_to_registrar', 'submitted_to_principal', 'approved_by_principal', 'published']
    .includes(results?.submission?.status)

  return (
    <section className="space-y-5" aria-labelledby="unit-results-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Unit Leader / Homeroom Teacher workspace')}</p>
        <h1 id="unit-results-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Section Results Review & Submission')}</h1>
        <p className="mt-1 text-sm text-slate-500">{period ? formatAcademicPeriodEc(period.academicYear, t(period.semester)) : t('No active academic semester')}</p>
      </header>
      {loading && <p className="rounded-md border border-slate-200 p-4 text-sm text-slate-500">{t('Loading section results…')}</p>}
      {!loading && !sections.length && (
        <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('No sections are assigned to you as Unit Leader or Homeroom Teacher.')}</p>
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
                      ? <p role="alert" className="mt-1 text-sm text-warning-700">{t('Pending subjects:')} {missingSubjects.map((subject) => t(subject.subject)).join(', ')}</p>
                      : <p className="mt-1 text-sm text-success-700">{t('All required subject marks have been submitted.')}</p>}
                  </div>
                  <button type="button" disabled={busy || !results.readyToForward || sectionResultsLocked} onClick={submitForApproval} className="inline-flex items-center gap-2 rounded-md bg-primary-800 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
                    <Send className="h-4 w-4" />{busy ? t('Submitting…') : t(results.submission?.status === 'returned_to_unit_leader' ? 'Resubmit to Registrar' : 'Submit to Registrar')}
                  </button>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {results.subjects.map((subject) => (
                    <article key={subject.assignmentId} className="rounded-md border border-slate-200 p-3">
                      <p className="font-semibold text-slate-900">{t(subject.subject)}</p>
                      <p className="mt-1 text-xs text-slate-600">{t('Teacher')}: {subject.teacherName}</p>
                      <p className={`mt-2 text-xs font-semibold ${subject.submittedToUnitLeader || sectionResultsLocked ? 'text-success-700' : 'text-warning-700'}`}>
                        {t(getSubjectStatus(subject, sectionResultsLocked))} · {subject.gradedCount}/{subject.studentCount} {t('students')}
                      </p>
                      {subject.submittedToUnitLeader && !sectionResultsLocked && (
                        <button type="button" disabled={busy} onClick={() => returnSubject(subject.assignmentId)} className="mt-3 rounded-md border border-warning-300 px-2 py-1 text-xs font-semibold text-warning-800">
                          {t('Return to Teacher')}
                        </button>
                      )}
                    </article>
                  ))}
                </div>
                {results.submission?.status === 'returned_to_unit_leader' && results.submission.returnNote && (
                  <p className="mt-4 rounded-md border border-warning-200 bg-warning-50 px-3 py-2 text-sm text-warning-900">
                    {t('Registrar correction note:')} {results.submission.returnNote}
                  </p>
                )}
              </div>

              <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
                <h2 className="border-b border-slate-200 px-4 py-3 font-bold text-slate-900">{t('All Students Individual Mark Table')}</h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1100px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        <th rowSpan={2} className="px-4 py-3">{t('Student')}</th>
                        {results.subjects.map((subject) => <th key={subject.assignmentId} colSpan={3} className="px-4 py-3 text-center">
                          {t(subject.subject)}
                          <span className="mt-1 block normal-case font-medium text-slate-500">{t(getSubjectStatus(subject, sectionResultsLocked))}</span>
                        </th>)}
                        <th rowSpan={2} className="px-4 py-3">{t('Failed subjects')}</th>
                        <th rowSpan={2} className="px-4 py-3">{t('Average (%)')}</th>
                        <th rowSpan={2} className="px-4 py-3">{t('Promotion status')}</th>
                      </tr>
                      <tr>{results.subjects.map((subject) => <React.Fragment key={subject.assignmentId}>
                        <th className="px-3 py-2 text-center">{t('Assessment / 40')}</th>
                        <th className="px-3 py-2 text-center">{t('Final / 60')}</th>
                        <th className="px-3 py-2 text-center">{t('Total / 100')}</th>
                      </React.Fragment>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {results.students.map((student) => {
                        const decision = {
                          failedSubjectCount: student.failedCount,
                          average: student.averageScore,
                          promotionStatus: student.promotionStatus,
                        }
                        return (
                        <tr key={student.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-semibold text-slate-900">{student.name}</td>
                          {student.results.map((result) => (
                            <React.Fragment key={result.assignmentId}>
                              <td className="px-3 py-3 text-center tabular-nums">{mark(result.assessment40)}</td>
                              <td className="px-3 py-3 text-center tabular-nums">{mark(result.final60)}</td>
                              <td className={`px-3 py-3 text-center tabular-nums ${isFailingMark(result.total100) ? 'font-bold text-red-700' : ''}`}>{mark(result.total100)}</td>
                            </React.Fragment>
                          ))}
                          <td className="px-4 py-3">{decision.failedSubjectCount}</td>
                          <td className="px-4 py-3 tabular-nums">{decision.average === null ? '—' : `${decision.average.toFixed(2)}%`}</td>
                          <td className={`px-4 py-3 font-semibold ${decision.promotionStatus === 'Retained' ? 'text-red-700' : decision.promotionStatus === 'Promoted' ? 'text-success-700' : 'text-slate-500'}`}>{t(decision.promotionStatus || '—')}</td>
                        </tr>
                        )
                      })}
                      {!results.students.length && <tr><td colSpan={results.subjects.length * 3 + 4} className="px-4 py-8 text-center text-slate-500">{t('No active students are enrolled in this section.')}</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
                <h2 className="border-b border-slate-200 px-4 py-3 font-bold text-slate-900">{t('Section Student Ranking Table')}</h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-3">{t('Rank')}</th>
                        <th className="px-4 py-3">{t('Student')}</th>
                        <th className="px-4 py-3">{t('Overall Total')}</th>
                        <th className="px-4 py-3">{t('Average (%)')}</th>
                        <th className="px-4 py-3">{t('Failed subjects')}</th>
                        <th className="px-4 py-3">{t('Promotion status')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rankedStudents.map((student) => (
                        <tr key={student.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-bold tabular-nums">{student.sectionRank === null ? '—' : ordinal(student.sectionRank)}</td>
                          <td className="px-4 py-3 font-semibold text-slate-900">{student.name}</td>
                          <td className="px-4 py-3 tabular-nums">{mark(student.overallTotal)}</td>
                          <td className="px-4 py-3 tabular-nums">{student.averagePercent === null ? '—' : `${student.averagePercent.toFixed(2)}%`}</td>
                          <td className="px-4 py-3">{student.failedCount}</td>
                          <td className={`px-4 py-3 font-semibold ${student.promotionStatus === 'Retained' ? 'text-red-700' : student.promotionStatus === 'Promoted' ? 'text-success-700' : 'text-slate-500'}`}>{t(student.promotionStatus || '—')}</td>
                        </tr>
                      ))}
                      {!rankedStudents.length && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">{t('No active students are enrolled in this section.')}</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
