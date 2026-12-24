import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import { Send } from 'lucide-react'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { isFailingMark } from '../../../shared/promotionRules.js'
import { formatAcademicPeriodEc, formatAcademicYearEc } from '../utils/academicYearFormat.js'

const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const ERROR_TOAST_ID = 'unit-leader-section-results-error'
const mark = (value) => value === null || value === undefined ? '—' : Number(value).toFixed(2)
const percent = (value) => value === null || value === undefined || !Number.isFinite(Number(value))
  ? '—'
  : `${Number(value).toFixed(2)}%`
const defaultMarksView = (semester) => (
  ['2', 'semester2', 'term2', 'semister2'].includes(
    String(semester || '').trim().toLowerCase().replace(/[\s._-]/g, '')
  ) ? 'combined' : 'sem1'
)
const forwardedSubjectStatuses = new Set([
  'SUBMITTED_TO_REGISTRAR',
  'FORWARDED_TO_REGISTRAR',
  'APPROVED',
  'APPROVED_BY_PRINCIPAL',
  'LOCKED',
  'PUBLISHED',
])
const ordinal = (rank) => {
  const lastTwoDigits = rank % 100
  const suffix = lastTwoDigits >= 11 && lastTwoDigits <= 13
    ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[rank % 10] || 'th')
  return `${rank}${suffix}`
}
const isSubjectForwardedToRegistrar = (subject) => forwardedSubjectStatuses.has(
  String(subject?.submissionStatus || '').trim().toUpperCase()
)
function getSectionWorkflowStage(result) {
  const apiStage = Number(result?.workflowStage)
  if (Number.isInteger(apiStage) && apiStage >= 0 && apiStage <= 4) return apiStage
  const submissionStatus = String(result?.submission?.status || '').trim().toLowerCase()
  const hasForwardTimestamp = Boolean(
    result?.submission?.submittedAt
    && String(result.submission.submittedAt).trim()
  )
  const hasRegistrarActor = Boolean(result?.submission?.registrarUserId)
  const hasApproval = Boolean(result?.submission?.approvedAt)
  const hasPublication = Boolean(result?.submission?.publishedAt)
  const subjectsWereForwarded = Array.isArray(result?.subjects)
    && result.subjects.length > 0
    && result.subjects.every((subject) => forwardedSubjectStatuses.has(
      String(subject.submissionStatus || '').trim().toUpperCase()
    ))
  if (submissionStatus === 'published' && hasForwardTimestamp && hasApproval && hasPublication) return 4
  if (submissionStatus === 'approved_by_principal' && hasForwardTimestamp && hasApproval) return 4
  if (submissionStatus === 'submitted_to_principal' && hasForwardTimestamp && hasRegistrarActor) return 3
  if (submissionStatus === 'submitted_to_registrar'
    && hasForwardTimestamp && subjectsWereForwarded) return 2
  return 0
}

function getSectionStatusLabel(result, stage) {
  if (stage === 2) return 'Submitted to Registrar'
  if (stage === 3) return 'Pending Principal Approval'
  if (stage === 4 && String(result?.submission?.status || '').toLowerCase() === 'published') return 'Finalized'
  if (stage === 4) return 'Approved by Principal'
  return ''
}

function getSubjectStatus(subject, result, stage) {
  if (stage === 2) return 'Submitted to Registrar'
  if (stage === 3) return 'Pending Principal Approval'
  if (stage === 4) return getSectionStatusLabel(result, stage)
  return subject.submittedToUnitLeader
    ? subject.complete
      ? 'Submitted to Unit Leader (Ready to Forward)'
      : 'Pending Unit Leader Review'
    : 'Draft'
}

export default function UnitLeaderResultsView() {
  const { t } = useTranslation()
  const [sections, setSections] = useState([])
  const [period, setPeriod] = useState(null)
  const [selectedId, setSelectedId] = useState('')
  const [results, setResults] = useState(null)
  const [marksView, setMarksView] = useState('combined')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const requestId = useRef(0)
  const actionBusyRef = useRef(false)

  const loadSections = async () => {
    toast.dismiss(ERROR_TOAST_ID)
    setLoading(true)
    try {
      const { data } = await axios.get('/api/unit-leader/sections', authConfig())
      const activeSections = (Array.isArray(data.sections) ? data.sections : []).filter((section) => (
        (Number(section.academicYearId) === Number(data.period?.academicYearId)
          || (!section.academicYearId && (!section.academicYearLabel
            || formatAcademicYearEc(section.academicYearLabel)
              === formatAcademicYearEc(data.period?.academicYear))))
        && Number(section.studentCount) > 0
      ))
      setSections(activeSections)
      setPeriod(data.period)
      setSelectedId((current) => activeSections.some((item) => String(item.id) === current)
        ? current
        : String(activeSections[0]?.id || ''))
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to load assigned sections.'), {
        id: ERROR_TOAST_ID,
      })
    } finally {
      setLoading(false)
    }
  }

  const loadResults = async (sectionId) => {
    const id = ++requestId.current
    toast.dismiss(ERROR_TOAST_ID)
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
        setMarksView(defaultMarksView(data?.period?.semester))
      }
    } catch (error) {
      if (requestId.current === id) {
        toast.error(t(error.response?.data?.message || 'Unable to load received marks.'), {
          id: ERROR_TOAST_ID,
        })
      }
    } finally {
      if (requestId.current === id) setLoading(false)
    }
  }

  useEffect(() => {
    toast.dismiss(ERROR_TOAST_ID)
    loadSections()
  }, [])
  useEffect(() => { loadResults(selectedId) }, [selectedId])

  const returnSubject = async (subject) => {
    if (actionBusyRef.current
      || !selectedId
      || !results?.canManageWorkflow
      || getSectionWorkflowStage(results) >= 2
      || isSubjectForwardedToRegistrar(subject)
      || !subject?.submittedToUnitLeader) return
    actionBusyRef.current = true
    toast.dismiss(ERROR_TOAST_ID)
    setBusy(true)
    try {
      await axios.post(`/api/unit-leader/sections/${selectedId}/subjects/${subject.assignmentId}/return`, {}, authConfig())
      toast.success(t('Subject marks returned to the teacher.'))
      await loadResults(selectedId)
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to return subject marks.'), {
        id: ERROR_TOAST_ID,
      })
    } finally {
      actionBusyRef.current = false
      setBusy(false)
    }
  }

  const submitForApproval = async () => {
    if (actionBusyRef.current
      || !results?.canManageWorkflow
      || results?.canForwardToRegistrar === false
      || !results?.readyToForward
      || sectionResultsLocked) return
    const isReturned = results.submission?.status === 'returned_to_unit_leader'
    if (!window.confirm(t(isReturned ? 'Resubmit corrected section results to the Registrar?' : 'Submit this section marksheet to the Registrar? Results will be locked for subject teachers.'))) return
    actionBusyRef.current = true
    toast.dismiss(ERROR_TOAST_ID)
    setBusy(true)
    try {
      await axios.post(`/api/unit-leader/sections/${selectedId}/submit`, {}, authConfig())
      toast.success(t('Section results submitted to the Registrar.'))
      await loadResults(selectedId)
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to submit section results.'), {
        id: ERROR_TOAST_ID,
      })
    } finally {
      actionBusyRef.current = false
      setBusy(false)
    }
  }

  const rankedStudents = [...(results?.students || [])].sort((left, right) => {
    const leftRank = left.rank === null || left.rank === undefined ? Number.MAX_SAFE_INTEGER : Number(left.rank)
    const rightRank = right.rank === null || right.rank === undefined ? Number.MAX_SAFE_INTEGER : Number(right.rank)
    return leftRank - rightRank || String(left.name || '').localeCompare(String(right.name || ''))
  })
  const missingSubjects = results?.subjects.filter((subject) => (
    !subject.complete || !subject.submittedToUnitLeader
  )) || []
  const workflowStage = getSectionWorkflowStage(results)
  const sectionResultsLocked = workflowStage >= 2

  return (
    <section className="space-y-5" aria-labelledby="unit-results-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Unit Leader / Homeroom Teacher workspace')}</p>
        <h1 id="unit-results-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Section Results Review & Submission')}</h1>
        <p className="mt-1 text-sm text-slate-500">{period ? formatAcademicPeriodEc(period.academicYear, t(period.semester)) : t('No active academic semester')}</p>
      </header>
      {loading && <p className="rounded-md border border-slate-200 p-4 text-sm text-slate-500">{t('Loading section results…')}</p>}
      {!loading && !sections.length && (
        <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('No active sections with enrolled students are assigned to you as Unit Leader or Homeroom Teacher.')}</p>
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
              {!results.submission && (
                <p role="status" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  {t('No section-level results submission is recorded for this semester yet. Subject statuses below show the current semester progress.')}
                </p>
              )}
              <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-panel">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-bold text-slate-900">{t('Subject Submission Checklist')}</h2>
                    {sectionResultsLocked && (
                      <p className="mt-1 text-sm font-semibold text-primary-800">
                        {t(getSectionStatusLabel(results, workflowStage))}
                      </p>
                    )}
                    {!results.subjects.length
                      ? <p role="status" className="mt-1 text-sm text-warning-700">{t('No subject assignments are available for this section in the selected academic year.')}</p>
                      : missingSubjects.length > 0
                        ? <p role="alert" className="mt-1 text-sm text-warning-700">{t('Pending subjects:')} {missingSubjects.map((subject) => t(subject.subject)).join(', ')}</p>
                        : <p className="mt-1 text-sm text-success-700">{t('All required subject marks have been submitted.')}</p>}
                  </div>
                  <button type="button" disabled={busy || !results.canManageWorkflow || results.canForwardToRegistrar === false || !results.readyToForward || sectionResultsLocked} onClick={submitForApproval} className="inline-flex items-center gap-2 rounded-md bg-primary-800 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
                    <Send className="h-4 w-4" />{busy ? t('Submitting…') : t(results.submission?.status === 'returned_to_unit_leader' ? 'Resubmit to Registrar' : 'Submit to Registrar')}
                  </button>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {results.subjects.map((subject) => (
                    <article key={subject.assignmentId} className="rounded-md border border-slate-200 p-3">
                      <p className="font-semibold text-slate-900">{t(subject.subject)}</p>
                      <p className="mt-1 text-xs text-slate-600">{t('Teacher')}: {subject.teacherName}</p>
                      <p className={`mt-2 text-xs font-semibold ${subject.submittedToUnitLeader || sectionResultsLocked ? 'text-success-700' : 'text-warning-700'}`}>
                        {t(getSubjectStatus(subject, results, workflowStage))} · {subject.gradedCount}/{subject.studentCount} {t('students')}
                      </p>
                      {subject.submittedToUnitLeader
                        && results.canManageWorkflow
                        && !sectionResultsLocked
                        && !isSubjectForwardedToRegistrar(subject) && (
                        <button type="button" disabled={busy} onClick={() => returnSubject(subject)} className="mt-3 rounded-md border border-warning-300 px-2 py-1 text-xs font-semibold text-warning-800">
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
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                  <h2 className="font-bold text-slate-900">{t('All Students Individual Mark Table')}</h2>
                  <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                    {t('Marks view')}
                    <select
                      aria-label={t('Marks view')}
                      value={marksView}
                      onChange={(event) => setMarksView(event.target.value)}
                      className="h-9 rounded-md border border-slate-300 bg-white px-2"
                    >
                      <option value="sem1">{t('Sem 1 Only')}</option>
                      <option value="sem2">{t('Sem 2 Only')}</option>
                      <option value="combined">{t('Combined (Sem 1 + Sem 2 + Avg)')}</option>
                    </select>
                  </label>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1100px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      {marksView === 'combined' ? (
                        <>
                          <tr>
                            <th rowSpan={2} className="px-4 py-3">{t('Student')}</th>
                            <th rowSpan={2} className="px-3 py-3">{t('Period')}</th>
                            {results.subjects.map((subject) => <th key={subject.assignmentId} colSpan={3} className="px-4 py-3 text-center">
                              {t(subject.subject)}
                              <span className="mt-1 block normal-case font-medium text-slate-500">{t(getSubjectStatus(subject, results, workflowStage))}</span>
                            </th>)}
                            <th rowSpan={2} className="px-3 py-3">{t('Semester / Yearly Avg (%)')}</th>
                            <th rowSpan={2} className="px-3 py-3">{t('Failed subjects')}</th>
                            <th rowSpan={2} className="px-3 py-3">{t('Promotion status')}</th>
                          </tr>
                          <tr>{results.subjects.map((subject) => <React.Fragment key={subject.assignmentId}>
                            <th className="px-2 py-2 text-center">{t('Assessment / 40')}</th>
                            <th className="px-2 py-2 text-center">{t('Final / 60')}</th>
                            <th className="px-2 py-2 text-center">{t('Total / 100')}</th>
                          </React.Fragment>)}</tr>
                        </>
                      ) : (
                        <tr>
                          <th className="px-4 py-3">{t('Student')}</th>
                          {results.subjects.map((subject) => <th key={subject.assignmentId} className="px-3 py-3 text-center">
                            {t(subject.subject)}
                            <span className="mt-1 block normal-case font-medium text-slate-500">{t(getSubjectStatus(subject, results, workflowStage))}</span>
                            {marksView === 'sem2' && <span className="mt-1 block normal-case font-medium">{t('Assessment / 40 · Final / 60 · Total / 100')}</span>}
                          </th>)}
                          <th className="px-3 py-3">{t(marksView === 'sem1' ? 'Sem 1 Avg (%)' : 'Sem 2 Avg (%)')}</th>
                          <th className="px-3 py-3">{t('Failed subjects')}</th>
                          <th className="px-3 py-3">{t('Promotion status')}</th>
                        </tr>
                      )}
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {results.students.map((student) => {
                        const resultByAssignment = new Map(student.results.map((result) => [
                          Number(result.assignmentId),
                          result,
                        ]))
                        if (marksView !== 'combined') {
                          const isSemester1 = marksView === 'sem1'
                          const average = isSemester1 ? student.sem1Average : student.sem2Average
                          const failedSubjects = isSemester1
                            ? student.sem1FailedSubjects
                            : student.sem2FailedSubjects
                          const promotionStatus = isSemester1
                            ? student.sem1PromotionStatus
                            : student.sem2PromotionStatus
                          return (
                            <tr key={student.id} className="hover:bg-slate-50">
                              <td className="px-4 py-3 font-semibold text-slate-900">{student.name}</td>
                              {results.subjects.map((subject) => {
                                const result = resultByAssignment.get(Number(subject.assignmentId))
                                return <td key={subject.assignmentId} className="px-3 py-3 text-center tabular-nums">
                                  {isSemester1
                                    ? mark(result?.sem1Total)
                                    : <span className="inline-flex min-w-40 justify-center gap-3">
                                      <span>{mark(result?.sem2Assessment)}</span>
                                      <span>{mark(result?.sem2Final)}</span>
                                      <strong>{mark(result?.sem2Total)}</strong>
                                    </span>}
                                </td>
                              })}
                              <td className="px-3 py-3 tabular-nums">{percent(average)}</td>
                              <td className="px-3 py-3">{failedSubjects}</td>
                              <td className="px-3 py-3 font-semibold">{t(promotionStatus || '—')}</td>
                            </tr>
                          )
                        }
                        const subRows = [
                          { key: 'sem1', label: 'Sem 1', average: student.sem1Average },
                          { key: 'sem2', label: 'Sem 2', average: student.sem2Average },
                          { key: 'average', label: 'Avg', average: student.yearlyAverage },
                        ]
                        return (
                          <React.Fragment key={student.id}>
                            {subRows.map((row) => (
                              <tr key={`${student.id}-${row.key}`} className="hover:bg-slate-50">
                                {row.key === 'sem1' && <td rowSpan={3} className="px-4 py-3 align-top font-semibold text-slate-900">{student.name}</td>}
                                <td className="px-3 py-2 text-xs font-semibold uppercase text-slate-600">{t(row.label)}</td>
                                {results.subjects.map((subject) => {
                                  const result = resultByAssignment.get(Number(subject.assignmentId))
                                  const total = row.key === 'sem1'
                                    ? result?.sem1Total
                                    : row.key === 'sem2'
                                      ? result?.sem2Total
                                      : result?.subjectAverage
                                  const assessment = row.key === 'sem2' ? result?.sem2Assessment : null
                                  const final = row.key === 'sem2' ? result?.sem2Final : null
                                  const failing = row.key === 'average'
                                    ? isFailingMark(total)
                                    : row.key === 'sem1'
                                      ? isFailingMark(result?.sem1Total)
                                      : isFailingMark(result?.sem2Total)
                                  return (
                                    <React.Fragment key={subject.assignmentId}>
                                      <td className="px-2 py-2 text-center tabular-nums">{mark(assessment)}</td>
                                      <td className="px-2 py-2 text-center tabular-nums">{mark(final)}</td>
                                      <td className={`px-2 py-2 text-center tabular-nums ${failing ? 'font-bold text-red-700' : ''}`}>{mark(total)}</td>
                                    </React.Fragment>
                                  )
                                })}
                                <td className="px-3 py-2 text-center tabular-nums">{percent(row.average)}</td>
                                <td className="px-3 py-2">{row.key === 'average' ? student.failedSubjects : '—'}</td>
                                <td className="px-3 py-2 font-semibold">{row.key === 'average' ? t(student.promotionStatus || '—') : '—'}</td>
                              </tr>
                            ))}
                          </React.Fragment>
                        )
                      })}
                      {!results.students.length && <tr><td colSpan={(marksView === 'combined' ? 2 : 1) + results.subjects.length * (marksView === 'combined' || marksView === 'sem2' ? 3 : 1) + 3} className="px-4 py-8 text-center text-slate-500">{t('No active students are enrolled in this section.')}</td></tr>}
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
                        <th className="px-4 py-3">{t('Sem 1 Avg (%)')}</th>
                        <th className="px-4 py-3">{t('Sem 2 Avg (%)')}</th>
                        <th className="px-4 py-3">{t('Yearly Avg (%)')}</th>
                        <th className="px-4 py-3">{t('Overall Total')}</th>
                        <th className="px-4 py-3">{t('Failed subjects')}</th>
                        <th className="px-4 py-3">{t('Promotion status')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rankedStudents.map((student) => (
                        <tr key={student.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-bold tabular-nums">{student.rank === null ? '—' : ordinal(student.rank)}</td>
                          <td className="px-4 py-3 font-semibold text-slate-900">{student.name}</td>
                          <td className="px-4 py-3 tabular-nums">{percent(student.sem1Average)}</td>
                          <td className="px-4 py-3 tabular-nums">{percent(student.sem2Average)}</td>
                          <td className="px-4 py-3 tabular-nums">{percent(student.yearlyAverage)}</td>
                          <td className="px-4 py-3 tabular-nums">{mark(student.yearlyTotal)}</td>
                          <td className="px-4 py-3">{student.failedSubjects}</td>
                          <td className={`px-4 py-3 font-semibold ${student.promotionStatus === 'Retained' ? 'text-red-700' : student.promotionStatus === 'Promoted' ? 'text-success-700' : 'text-slate-500'}`}>{t(student.promotionStatus || '—')}</td>
                        </tr>
                      ))}
                      {!rankedStudents.length && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">{t('No active students are enrolled in this section.')}</td></tr>}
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
