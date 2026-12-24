import React, { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { Download, Printer, RefreshCw } from 'lucide-react'
import { toast } from 'react-hot-toast'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicYearEc } from '../utils/academicYearFormat.js'

const statuses = ['Present', 'Absent', 'Late', 'Excused/Permission']
const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const today = () => new Date().toISOString().slice(0, 10)
const dateWithinTerm = (value, term, fallback) => {
  const startDate = String(term?.startDate || '').slice(0, 10)
  const endDate = String(term?.endDate || '').slice(0, 10)
  return startDate && endDate && value >= startDate && value <= endDate
    ? value
    : startDate || fallback || today()
}
const fieldClass = 'mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900'

function csvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`
}

function downloadCsv(rows) {
  const csv = [
    ['Date', 'Academic year', 'Semester', 'Grade', 'Section', 'Teacher', 'Employee ID', 'Status', 'Remarks'],
    ...rows.flatMap((report) => report.teachers.map((teacher) => [
      report.date,
      report.academicYear,
      report.semester,
      report.section.gradeLevel,
      report.section.sectionName,
      teacher.fullName,
      teacher.employeeId,
      teacher.status,
      teacher.remarks,
    ])),
  ].map((row) => row.map(csvCell).join(',')).join('\r\n')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  link.download = `teacher-attendance-${today()}.csv`
  link.click()
  URL.revokeObjectURL(link.href)
}

export function TeacherAttendanceReportsView({ audience = 'principal' }) {
  const { t } = useTranslation()
  const [date, setDate] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [reports, setReports] = useState([])
  const [sections, setSections] = useState([])
  const [loading, setLoading] = useState(false)
  const endpoint = audience === 'school-admin'
    ? '/api/school-admin/teacher-attendance-reports'
    : '/api/principal/teacher-attendance-reports'

  const loadReports = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (date) params.set('date', date)
      if (sectionId) params.set('sectionId', sectionId)
      const { data } = await axios.get(`${endpoint}?${params.toString()}`, authConfig())
      setReports(Array.isArray(data.reports) ? data.reports : [])
      setSections(Array.isArray(data.sections) ? data.sections : [])
    } catch (error) {
      setReports([])
      toast.error(t(error.response?.data?.message || 'Unable to load submitted teacher attendance reports.'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadReports() }, [endpoint, date, sectionId])

  const teacherRows = useMemo(() => reports.flatMap((report) => (
    report.teachers.map((teacher) => ({ ...teacher, report }))
  )), [reports])
  const totals = useMemo(() => teacherRows.reduce((result, row) => {
    const key = row.status === 'Excused/Permission' ? 'excused' : row.status.toLowerCase()
    result[key] = (result[key] || 0) + 1
    return result
  }, { present: 0, absent: 0, late: 0, excused: 0 }), [teacherRows])

  return (
    <section className="space-y-5" aria-labelledby="teacher-attendance-reports-heading">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-primary-700">{t(audience === 'school-admin' ? 'School Admin workspace' : 'Principal workspace')}</p>
          <h1 id="teacher-attendance-reports-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Teacher Attendance Reports')}</h1>
          <p className="mt-1 text-sm text-slate-500">{t('Review daily teacher attendance submitted by Unit Leaders for your school.')}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => downloadCsv(reports)} disabled={!reports.length} className="inline-flex h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50">
            <Download className="h-4 w-4" />{t('Export CSV')}
          </button>
          <button type="button" onClick={() => window.print()} disabled={!reports.length} className="inline-flex h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50">
            <Printer className="h-4 w-4" />{t('Print')}
          </button>
        </div>
      </header>

      <div className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-panel sm:grid-cols-3">
        <label className="text-sm font-medium text-slate-700">{t('Attendance date')}
          <input type="date" className={fieldClass} value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Section')}
          <select className={fieldClass} value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
            <option value="">{t('All sections')}</option>
            {sections.map((section) => <option key={section.id} value={section.id}>
              {section.gradeLevel} · {section.sectionName}{section.stream ? ` · ${section.stream}` : ''}
            </option>)}
          </select>
        </label>
        <button type="button" onClick={loadReports} disabled={loading} className="inline-flex h-10 items-center justify-center gap-2 self-end rounded-md bg-primary-800 px-4 text-sm font-bold text-white disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />{t('Refresh reports')}
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Present', totals.present],
          ['Absent', totals.absent],
          ['Late', totals.late],
          ['Excused / Permission', totals.excused],
        ].map(([label, count]) => <article key={label} className="rounded-lg border border-slate-200 bg-white p-4 shadow-panel">
          <p className="text-sm text-slate-500">{t(label)}</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{count}</p>
        </article>)}
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-slate-900">{t('Daily section summaries')}</h2>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-panel">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>
              <th className="px-3 py-2">{t('Date')}</th><th className="px-3 py-2">{t('Section')}</th>
              <th className="px-3 py-2">{t('Present')}</th><th className="px-3 py-2">{t('Absent')}</th>
              <th className="px-3 py-2">{t('Late')}</th><th className="px-3 py-2">{t('Excused / Permission')}</th>
              <th className="px-3 py-2">{t('Submitted by')}</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {reports.map((report) => <tr key={report.id}>
                <td className="px-3 py-2">{report.date}</td>
                <td className="px-3 py-2 font-semibold">{report.section.gradeLevel} · {report.section.sectionName}</td>
                <td className="px-3 py-2">{report.summary.present || 0}</td>
                <td className="px-3 py-2">{report.summary.absent || 0}</td>
                <td className="px-3 py-2">{report.summary.late || 0}</td>
                <td className="px-3 py-2">{report.summary.excused || 0}</td>
                <td className="px-3 py-2">{report.submittedBy || '—'}</td>
              </tr>)}
              {!loading && !reports.length && <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">{t('No submitted teacher attendance reports match these filters.')}</td></tr>}
              {loading && <tr><td colSpan={7} role="status" className="px-4 py-8 text-center text-slate-500">{t('Loading reports…')}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-slate-900">{t('Daily teacher attendance details')}</h2>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-panel">
          <table className="w-full min-w-[800px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>
              <th className="px-3 py-2">{t('Date')}</th><th className="px-3 py-2">{t('Section')}</th>
              <th className="px-3 py-2">{t('Teacher')}</th><th className="px-3 py-2">{t('Employee ID')}</th>
              <th className="px-3 py-2">{t('Status')}</th><th className="px-3 py-2">{t('Remarks')}</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {teacherRows.map(({ report, ...teacher }) => <tr key={`${report.id}-${teacher.teacherId}`}>
                <td className="px-3 py-2">{report.date}</td>
                <td className="px-3 py-2">{report.section.gradeLevel} · {report.section.sectionName}</td>
                <td className="px-3 py-2 font-semibold">{teacher.fullName}</td>
                <td className="px-3 py-2">{teacher.employeeId || '—'}</td>
                <td className="px-3 py-2">{t(teacher.status)}</td>
                <td className="px-3 py-2">{teacher.remarks || '—'}</td>
              </tr>)}
              {!loading && !teacherRows.length && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">{t('No teacher details to display.')}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  )
}

export default function TeacherAttendanceView() {
  const { t } = useTranslation()
  const [options, setOptions] = useState({ academicYears: [], terms: [], sections: [] })
  const [academicYearId, setAcademicYearId] = useState('')
  const [termId, setTermId] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [date, setDate] = useState('')
  const [teachers, setTeachers] = useState([])
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [correctionEnabled, setCorrectionEnabled] = useState(false)
  const [draftSaved, setDraftSaved] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingRoster, setLoadingRoster] = useState(false)
  const [saving, setSaving] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const rosterRequestId = useRef(0)

  const loadOptions = async (year = '', term = '') => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (year) params.set('academicYearId', year)
      if (term) params.set('termId', term)
      const { data } = await axios.get(`/api/teacher-attendance/options?${params.toString()}`, authConfig())
      setOptions({
        academicYears: Array.isArray(data.academicYears) ? data.academicYears : [],
        terms: Array.isArray(data.terms) ? data.terms : [],
        sections: Array.isArray(data.sections) ? data.sections : [],
      })
      setAcademicYearId(String(data.selectedAcademicYearId || ''))
      setTermId(String(data.selectedTermId || ''))
      const selectedTerm = data.terms?.find((item) => String(item.id) === String(data.selectedTermId))
      setDate((current) => dateWithinTerm(current, selectedTerm, data.todayDate))
      setSectionId((current) => data.sections?.some((section) => String(section.id) === current)
        ? current : String(data.sections?.[0]?.id || ''))
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to load assigned sections and academic period.'))
    } finally {
      setLoading(false)
    }
  }

  const loadRoster = async () => {
    const requestId = ++rosterRequestId.current
    if (!academicYearId || !termId || !sectionId || !date) {
      setTeachers([])
      setLoadingRoster(false)
      return
    }
    setLoadingRoster(true)
    try {
      const params = new URLSearchParams({ academicYearId, termId, sectionId, date })
      const { data } = await axios.get(`/api/teacher-attendance/roster?${params.toString()}`, authConfig())
      if (requestId !== rosterRequestId.current) return
      setTeachers((Array.isArray(data.teachers) ? data.teachers : []).map((teacher) => ({
        ...teacher,
        hasSavedDraft: Boolean(teacher.status),
        status: teacher.status || 'Present',
        remarks: teacher.remarks || '',
      })))
      setIsSubmitted(Boolean(data.isSubmitted))
      setDraftSaved(Boolean(data.teachers?.length && data.teachers.every((teacher) => teacher.status)))
      setCorrectionEnabled(false)
    } catch (error) {
      if (requestId !== rosterRequestId.current) return
      setTeachers([])
      setIsSubmitted(false)
      setDraftSaved(false)
      toast.error(t(error.response?.data?.message || 'Unable to load teachers assigned to this section.'))
    } finally {
      if (requestId === rosterRequestId.current) setLoadingRoster(false)
    }
  }

  useEffect(() => { loadOptions() }, [])
  useEffect(() => { loadRoster() }, [academicYearId, termId, sectionId, date])

  const updateTeacher = (teacherId, values) => {
    setTeachers((current) => current.map((teacher) => (
      teacher.teacherId === teacherId ? { ...teacher, ...values } : teacher
    )))
    setDraftSaved(false)
  }

  const payload = () => ({
    academicYearId,
    termId,
    sectionId,
    date,
    entries: teachers.map(({ teacherId, status, remarks }) => ({ teacherId, status, remarks })),
  })

  const saveDraft = async () => {
    if (!teachers.length || isSubmitted) return
    setSaving(true)
    try {
      await axios.put('/api/teacher-attendance/daily', payload(), authConfig())
      setDraftSaved(true)
      setTeachers((current) => current.map((teacher) => ({ ...teacher, hasSavedDraft: true })))
      toast.success(t('Teacher attendance draft saved.'))
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to save the teacher attendance draft.'))
    } finally {
      setSaving(false)
    }
  }

  const submitReport = async () => {
    if (!draftSaved || isSubmitted || !teachers.length) return
    setSubmitting(true)
    try {
      const { data } = await axios.post('/api/teacher-attendance/submit', payload(), authConfig())
      setIsSubmitted(true)
      setTeachers((current) => current.map((teacher) => ({ ...teacher, submissionStatus: 'Submitted' })))
      toast.success(t(data.message || 'Teacher attendance report submitted.'))
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to submit the teacher attendance report.'))
    } finally {
      setSubmitting(false)
    }
  }

  const currentTerm = options.terms.find((term) => String(term.id) === termId)
  const currentYear = options.academicYears.find((year) => String(year.id) === academicYearId)?.name
  const disabledRecord = (teacher) => isSubmitted || (teacher.hasSavedDraft && !correctionEnabled)

  return (
    <section className="space-y-5" aria-labelledby="teacher-attendance-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Unit Leader Workspace')}</p>
        <h1 id="teacher-attendance-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Teacher Attendance')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">{t('Record attendance for teachers assigned to teach subjects in your sections, then submit the daily report to school leadership.')}</p>
      </header>

      <div className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-panel sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-medium text-slate-700">{t('Academic year')}
          <select className={fieldClass} value={academicYearId} disabled={loading} onChange={(event) => loadOptions(event.target.value)}>
            <option value="">{t('Select academic year')}</option>
            {options.academicYears.map((year) => <option key={year.id} value={year.id}>{formatAcademicYearEc(year.name)}{year.isActive ? ` · ${t('Active')}` : ''}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Semester')}
          <select className={fieldClass} value={termId} disabled={!academicYearId || loading} onChange={(event) => loadOptions(academicYearId, event.target.value)}>
            <option value="">{t('Select semester')}</option>
            {options.terms.map((term) => <option key={term.id} value={term.id}>{t(term.name)}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Section')}
          <select className={fieldClass} value={sectionId} disabled={!options.sections.length || loading} onChange={(event) => setSectionId(event.target.value)}>
            <option value="">{t('Select section')}</option>
            {options.sections.map((section) => <option key={section.id} value={section.id}>
              {section.gradeLevel} · {section.sectionName}{section.stream ? ` · ${section.stream}` : ''}
            </option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Attendance date')}
          <input type="date" className={fieldClass} value={date}
            min={String(currentTerm?.startDate || '').slice(0, 10)}
            max={String(currentTerm?.endDate || '').slice(0, 10)}
            onChange={(event) => setDate(event.target.value)} />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">{t('Daily teacher roll-call')}</h2>
          <p className="text-sm text-slate-500">{formatAcademicYearEc(currentYear)} · {t(currentTerm?.name || '')} · {date}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700">
            <input type="checkbox" checked={correctionEnabled} disabled={isSubmitted} onChange={(event) => setCorrectionEnabled(event.target.checked)} />
            {t('Enable corrections')}
          </label>
          <button type="button" onClick={loadRoster} disabled={loadingRoster || !sectionId} className="inline-flex h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${loadingRoster ? 'animate-spin' : ''}`} />{t('Refresh roster')}
          </button>
          <button type="button" onClick={() => window.print()} disabled={!teachers.length} className="inline-flex h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50">
            <Printer className="h-4 w-4" />{t('Print')}
          </button>
          <button type="button" onClick={saveDraft} disabled={saving || isSubmitted || loadingRoster || !teachers.length} className="h-10 rounded-md border border-primary-800 px-4 text-sm font-bold text-primary-800 disabled:opacity-50">
            {saving ? t('Saving…') : t('Save draft')}
          </button>
          <button type="button" onClick={submitReport} disabled={submitting || loadingRoster || !draftSaved || isSubmitted || !teachers.length} className="h-10 rounded-md bg-primary-800 px-4 text-sm font-bold text-white disabled:opacity-50">
            {isSubmitted ? t('Submitted and locked') : submitting ? t('Submitting…') : t('Submit report')}
          </button>
        </div>
      </div>

      {isSubmitted && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{t('This report has been submitted and locked for corrections.')}</p>}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-panel">
        {loadingRoster ? <p role="status" className="p-5 text-sm text-slate-500">{t('Loading assigned teachers…')}</p> : !teachers.length ? <p className="p-5 text-sm text-slate-500">{t('No teachers are assigned to teach subjects in this section and period.')}</p> : <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>
            <th className="px-3 py-2">{t('Teacher')}</th><th className="px-3 py-2">{t('Employee ID')}</th>
            <th className="px-3 py-2">{t('Status')}</th><th className="px-3 py-2">{t('Remarks')}</th>
            <th className="px-3 py-2">{t('Submission status')}</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {teachers.map((teacher) => <tr key={teacher.teacherId}>
              <td className="px-3 py-2 font-semibold text-slate-900">{teacher.fullName}</td>
              <td className="px-3 py-2">{teacher.employeeId || teacher.phone || '—'}</td>
              <td className="px-3 py-2"><select aria-label={t('Attendance status for {name}', { name: teacher.fullName })} value={teacher.status} disabled={disabledRecord(teacher)} onChange={(event) => updateTeacher(teacher.teacherId, { status: event.target.value })} className="h-9 rounded-md border border-slate-300 bg-white px-2 disabled:bg-slate-100">
                {statuses.map((status) => <option key={status} value={status}>{t(status)}</option>)}
              </select></td>
              <td className="px-3 py-2"><input maxLength={500} value={teacher.remarks} disabled={disabledRecord(teacher)} aria-label={t('Remarks for {name}', { name: teacher.fullName })} onChange={(event) => updateTeacher(teacher.teacherId, { remarks: event.target.value })} className="w-full rounded border border-slate-300 px-2 py-1.5 disabled:bg-slate-100" /></td>
              <td className="px-3 py-2">{t(isSubmitted ? 'Submitted' : teacher.hasSavedDraft ? 'Draft' : 'Not saved')}</td>
            </tr>)}
          </tbody>
        </table>}
      </div>
    </section>
  )
}
