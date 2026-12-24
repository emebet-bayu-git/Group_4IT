import React, { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { CalendarDays, Check, Printer, Save } from 'lucide-react'
import { toast } from 'react-hot-toast'
import Button from './ui/Button.jsx'
import AttendanceRecordsTable from './AttendanceRecordsTable.jsx'
import ResilientImage from './ResilientImage.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicYearEc } from '../utils/academicYearFormat.js'

const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const attendanceStatuses = ['Present', 'Absent', 'Late', 'Excused']

function dateOnly(value) {
  return typeof value === 'string' ? value.slice(0, 10) : ''
}

function getMonthRange(month, term) {
  if (!month || !term) return null
  const [year, monthNumber] = month.split('-').map(Number)
  if (!year || !monthNumber) return null
  const firstDay = `${month}-01`
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10)
  const termStart = dateOnly(term.startDate)
  const termEnd = dateOnly(term.endDate)
  const from = firstDay < termStart ? termStart : firstDay
  const to = lastDay > termEnd ? termEnd : lastDay
  if (!termStart || !termEnd || from > to) return null
  const days = []
  for (let current = from; current <= to;) {
    days.push(current)
    current = new Date(Date.parse(`${current}T00:00:00Z`) + 86400000)
      .toISOString().slice(0, 10)
  }
  return { from, to, days }
}

export default function AttendanceView({ homeroomOnly = false }) {
  const { t } = useTranslation()
  const [options, setOptions] = useState({
    academicYears: [],
    terms: [],
    sections: [],
  })
  const [academicYearId, setAcademicYearId] = useState('')
  const [termId, setTermId] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [date, setDate] = useState('')
  const [month, setMonth] = useState('')
  const [mode, setMode] = useState('daily')
  const [tableReportType, setTableReportType] = useState('Monthly')
  const [students, setStudents] = useState([])
  const [administrativeAlerts, setAdministrativeAlerts] = useState([])
  const [dailyEntries, setDailyEntries] = useState({})
  const [reportSummaries, setReportSummaries] = useState({ Monthly: null, Semester: null })
  const [attendanceRecords, setAttendanceRecords] = useState([])
  const [attendanceRecordSummary, setAttendanceRecordSummary] = useState(null)
  const [attendanceRecordRange, setAttendanceRecordRange] = useState(null)
  const [attendanceSchoolName, setAttendanceSchoolName] = useState('')
  const [loadingOptions, setLoadingOptions] = useState(true)
  const [loadingRoster, setLoadingRoster] = useState(false)
  const [loadingReportSummaries, setLoadingReportSummaries] = useState(false)
  const [loadingAttendanceRecords, setLoadingAttendanceRecords] = useState(false)
  const [saving, setSaving] = useState(false)
  const optionsRequestId = useRef(0)
  const rosterRequestId = useRef(0)
  const reportSummaryRequestId = useRef(0)
  const attendanceRecordsRequestId = useRef(0)

  const selectedTerm = options.terms.find((term) => String(term.id) === termId)
  const selectedYear = options.academicYears.find((year) => String(year.id) === academicYearId)
  const selectedSection = options.sections.find((section) => String(section.id) === sectionId)
  const activeMode = homeroomOnly ? 'daily' : mode
  const printableRange = useMemo(() => getMonthRange(month, selectedTerm), [month, selectedTerm])

  const loadReportSummaries = async () => {
    const requestId = ++reportSummaryRequestId.current
    if (activeMode !== 'reports' || !academicYearId || !termId || !sectionId || !printableRange) {
      setReportSummaries({ Monthly: null, Semester: null })
      setLoadingReportSummaries(false)
      return
    }

    const requestSummary = (reportType) => {
      const params = new URLSearchParams({ academicYearId, termId, sectionId, reportType })
      if (reportType === 'Monthly') params.set('month', month)
      return axios.get(`/api/attendance/reports/summary?${params.toString()}`, authConfig())
    }

    setReportSummaries({ Monthly: null, Semester: null })
    setLoadingReportSummaries(true)
    try {
      const [monthlyResponse, semesterResponse] = await Promise.all([
        requestSummary('Monthly'),
        requestSummary('Semester'),
      ])
      if (requestId !== reportSummaryRequestId.current) return
      setReportSummaries({
        Monthly: monthlyResponse.data.summary,
        Semester: semesterResponse.data.summary,
      })
      setAdministrativeAlerts(Array.isArray(monthlyResponse.data.administrativeAlerts)
        ? monthlyResponse.data.administrativeAlerts
        : [])
    } catch (requestError) {
      if (requestId === reportSummaryRequestId.current) {
        setReportSummaries({ Monthly: null, Semester: null })
        setAdministrativeAlerts([])
        toast.error(t(requestError.response?.data?.message || 'Unable to calculate attendance report summaries.'))
      }
    } finally {
      if (requestId === reportSummaryRequestId.current) setLoadingReportSummaries(false)
    }
  }

  const loadAttendanceRecords = async () => {
    const requestId = ++attendanceRecordsRequestId.current
    if (!['reports', 'print'].includes(activeMode) || !academicYearId || !termId || !sectionId
      || (tableReportType === 'Monthly' && !month)) {
      setAttendanceRecords([])
      setAttendanceRecordSummary(null)
      setAttendanceRecordRange(null)
      setAttendanceSchoolName('')
      setAdministrativeAlerts([])
      setLoadingAttendanceRecords(false)
      return
    }
    const params = new URLSearchParams({
      academicYearId,
      termId,
      sectionId,
      reportType: tableReportType,
    })
    if (tableReportType === 'Monthly') params.set('month', month)
    setLoadingAttendanceRecords(true)
    try {
      const { data } = await axios.get(`/api/attendance/records?${params.toString()}`, authConfig())
      if (requestId !== attendanceRecordsRequestId.current) return
      setAttendanceRecords(Array.isArray(data.records) ? data.records : [])
      setAttendanceRecordSummary(data.summary || null)
      setAttendanceRecordRange(data.range || null)
      setAttendanceSchoolName(data.schoolName || '')
      setAdministrativeAlerts(Array.isArray(data.administrativeAlerts) ? data.administrativeAlerts : [])
    } catch (requestError) {
      if (requestId === attendanceRecordsRequestId.current) {
        setAttendanceRecords([])
        setAttendanceRecordSummary(null)
        setAttendanceRecordRange(null)
        setAttendanceSchoolName('')
        setAdministrativeAlerts([])
        toast.error(t(requestError.response?.data?.message || 'Unable to load attendance records.'))
      }
    } finally {
      if (requestId === attendanceRecordsRequestId.current) setLoadingAttendanceRecords(false)
    }
  }

  const loadOptions = async (requestedYearId = '', requestedTermId = '') => {
    const requestId = ++optionsRequestId.current
    setLoadingOptions(true)
    try {
      const params = new URLSearchParams()
      if (requestedYearId) params.set('academicYearId', requestedYearId)
      if (requestedTermId) params.set('termId', requestedTermId)
      const { data } = await axios.get(`/api/attendance/options?${params.toString()}`, authConfig())
      if (requestId !== optionsRequestId.current) return
      const academicYears = Array.isArray(data.academicYears) ? data.academicYears : []
      const terms = Array.isArray(data.terms) ? data.terms : []
      const sections = Array.isArray(data.sections) ? data.sections : []
      const nextYearId = String(data.selectedAcademicYearId || '')
      const nextTermId = String(data.selectedTermId || '')
      setOptions({ academicYears, terms, sections })
      setAcademicYearId(nextYearId)
      setTermId(nextTermId)
      setSectionId((current) => sections.some((section) => String(section.id) === current)
        ? current
        : String(sections[0]?.id || ''))
    } catch (requestError) {
      if (requestId === optionsRequestId.current) {
        toast.error(t(requestError.response?.data?.message || 'Unable to load attendance periods and sections.'))
      }
    } finally {
      if (requestId === optionsRequestId.current) setLoadingOptions(false)
    }
  }

  const loadRoster = async () => {
    const requestId = ++rosterRequestId.current
    if (activeMode !== 'daily') {
      setLoadingRoster(false)
      return
    }
    if (!academicYearId || !termId || !sectionId) {
      setStudents([])
      setAdministrativeAlerts([])
      setLoadingRoster(false)
      return
    }
    const params = new URLSearchParams({
      academicYearId,
      termId,
      sectionId,
    })
    if (activeMode === 'daily' && date) params.set('date', date)
    setLoadingRoster(true)
    try {
      const { data } = await axios.get(`/api/attendance/roster?${params.toString()}`, authConfig())
      if (requestId !== rosterRequestId.current) return
      const nextStudents = Array.isArray(data.students) ? data.students : []
      setStudents(nextStudents)
      setAdministrativeAlerts(Array.isArray(data.administrativeAlerts) ? data.administrativeAlerts : [])
      setDailyEntries(Object.fromEntries(nextStudents.map((student) => {
        const stored = student.attendanceByDate?.[date]
        return [String(student.id), {
          status: stored?.status || 'Present',
          remarks: stored?.remarks || '',
        }]
      })))
    } catch (requestError) {
      if (requestId === rosterRequestId.current) {
        setStudents([])
        setAdministrativeAlerts([])
        toast.error(t(requestError.response?.data?.message || 'Unable to load this attendance roster.'))
      }
    } finally {
      if (requestId === rosterRequestId.current) setLoadingRoster(false)
    }
  }

  useEffect(() => { loadOptions() }, [])
  useEffect(() => { loadRoster() }, [academicYearId, termId, sectionId, activeMode, date, printableRange?.from, printableRange?.to])
  useEffect(() => { loadReportSummaries() }, [academicYearId, termId, sectionId, month, printableRange?.from, printableRange?.to, activeMode])
  useEffect(() => { loadAttendanceRecords() }, [academicYearId, termId, sectionId, month, tableReportType, activeMode])
  useEffect(() => {
    document.body.classList.toggle('attendance-print-mode', activeMode === 'print')
    return () => document.body.classList.remove('attendance-print-mode')
  }, [activeMode])
  useEffect(() => {
    if (!selectedTerm) return
    const termStart = dateOnly(selectedTerm.startDate)
    const termEnd = dateOnly(selectedTerm.endDate)
    if (!date || date < termStart || date > termEnd) {
      const today = new Date().toISOString().slice(0, 10)
      setDate(today >= termStart && today <= termEnd ? today : termStart)
    }
    const currentMonth = month.slice(0, 7)
    if (!currentMonth || !getMonthRange(currentMonth, selectedTerm)) {
      setMonth(termStart.slice(0, 7))
    }
  }, [termId, selectedTerm?.startDate, selectedTerm?.endDate, month])

  const handleYearChange = (nextYearId) => {
    setAcademicYearId(nextYearId)
    setTermId('')
    setSectionId('')
    loadOptions(nextYearId)
  }

  const handleTermChange = (nextTermId) => {
    setTermId(nextTermId)
    setSectionId('')
    loadOptions(academicYearId, nextTermId)
  }

  const updateDailyEntry = (studentId, changes) => {
    setDailyEntries((current) => ({
      ...current,
      [studentId]: { status: 'Present', remarks: '', ...current[studentId], ...changes },
    }))
  }

  const markAllPresent = () => {
    setDailyEntries(Object.fromEntries(students.map((student) => [
      String(student.id),
      { status: 'Present', remarks: dailyEntries[String(student.id)]?.remarks || '' },
    ])))
  }

  const saveDaily = async () => {
    setSaving(true)
    try {
      const { data } = await axios.put('/api/attendance/daily', {
        academicYearId,
        termId,
        sectionId,
        date,
        entries: students.map((student) => ({
          studentId: student.id,
          status: dailyEntries[String(student.id)]?.status || 'Present',
          remarks: dailyEntries[String(student.id)]?.remarks || '',
        })),
      }, authConfig())
      setAdministrativeAlerts(Array.isArray(data.administrativeAlerts) ? data.administrativeAlerts : [])
      toast.success(t('Daily attendance saved.'))
      await loadRoster()
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to save daily attendance.'))
    } finally {
      setSaving(false)
    }
  }

  const saveAttendanceRecord = async (record, changes) => {
    try {
      await axios.put('/api/attendance/records', {
        academicYearId,
        termId,
        sectionId,
        studentId: record.studentId,
        date: record.attendanceDate,
        status: changes.status,
        remarks: changes.remarks,
      }, authConfig())
      toast.success(t('Attendance record updated.'))
      await Promise.all([loadAttendanceRecords(), loadReportSummaries()])
      return true
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to update attendance record.'))
      return false
    }
  }

  const submitReport = async (reportType) => {
    if (!reportSummaries[reportType]?.recordedDays) return
    setSaving(true)
    try {
      const { data } = await axios.post('/api/attendance/reports', {
        academicYearId,
        termId,
        sectionId,
        reportType,
        ...(reportType === 'Monthly' ? { month } : {}),
      }, authConfig())
      if (data.summary) {
        setReportSummaries((current) => ({ ...current, [reportType]: data.summary }))
      }
      toast.success(t('Attendance report submitted.'))
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to submit attendance report.'))
    } finally {
      setSaving(false)
    }
  }

  const fieldClass = 'mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900'

  return (
    <section className="space-y-5" aria-labelledby="attendance-heading">
      <header className="print:hidden flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-primary-700">{t(homeroomOnly ? 'Teacher workspace' : 'Unit Leader Workspace')}</p>
          <h1 id="attendance-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Student Attendance')}</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">{t(homeroomOnly
            ? 'Record daily attendance for your homeroom section.'
            : 'Record daily attendance for your assigned sections. Monthly and semester summaries are calculated from attendance saved here.')}</p>
        </div>
        <div className="flex items-center gap-2 rounded-md bg-primary-50 px-3 py-2 text-sm font-medium text-primary-800">
          <CalendarDays className="h-4 w-4" />
          {selectedYear && selectedTerm
            ? `${formatAcademicYearEc(selectedYear.name)} · ${t(selectedTerm.name)}`
            : t('Choose an academic period')}
        </div>
      </header>

      {administrativeAlerts.length > 0 && <section role="alert" className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <h2 className="font-bold">{t('Administrative attendance alerts')}</h2>
        {administrativeAlerts.map((alert) => <p key={alert.studentId}>
          {t('Student {name} has {days} unauthorized absences, exceeding the annual threshold of {threshold}.', {
            name: alert.name,
            days: alert.unauthorizedAbsenceDays,
            threshold: alert.threshold,
          })}
        </p>)}
      </section>}

      <div className="print:hidden grid gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-panel sm:grid-cols-2 xl:grid-cols-4">
        <label className="text-sm font-medium text-slate-700">{t('Academic year')}
          <select className={fieldClass} value={academicYearId} onChange={(event) => handleYearChange(event.target.value)} disabled={loadingOptions}>
            <option value="">{t('Select academic year')}</option>
            {options.academicYears.map((year) => <option key={year.id} value={year.id}>{formatAcademicYearEc(year.name)}{year.isActive ? ` · ${t('Active')}` : ''}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Semester')}
          <select className={fieldClass} value={termId} onChange={(event) => handleTermChange(event.target.value)} disabled={!academicYearId || loadingOptions}>
            <option value="">{t('Select semester')}</option>
            {options.terms.map((term) => <option key={term.id} value={term.id}>{t(term.name)}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Class / Section')}
          <select className={fieldClass} value={sectionId} onChange={(event) => setSectionId(event.target.value)} disabled={!termId || loadingOptions}>
            <option value="">{t('Select class / section')}</option>
            {options.sections.map((section) => <option key={section.id} value={section.id}>
              {t(section.gradeLevel)} · {t(section.sectionName)}{section.stream ? ` · ${t(section.stream)}` : ''}
            </option>)}
          </select>
        </label>
        {activeMode === 'daily' && <label className="text-sm font-medium text-slate-700">{t('Attendance date')}
          <input type="date" className={fieldClass} value={date} min={dateOnly(selectedTerm?.startDate)} max={dateOnly(selectedTerm?.endDate)} onChange={(event) => setDate(event.target.value)} />
        </label>}
        {(activeMode === 'reports' || (activeMode === 'print' && tableReportType === 'Monthly')) && <label className="text-sm font-medium text-slate-700">{t(activeMode === 'print' ? 'Month' : 'Monthly report month')}
          <input type="month" className={fieldClass} value={month} min={dateOnly(selectedTerm?.startDate).slice(0, 7)} max={dateOnly(selectedTerm?.endDate).slice(0, 7)} onChange={(event) => setMonth(event.target.value)} />
        </label>}
      </div>

      {!homeroomOnly && <nav className="print:hidden flex flex-wrap gap-2" aria-label={t('Attendance views')}>
        {[
          ['daily', 'Daily attendance'],
          ['reports', 'Attendance reports'],
          ['print', 'Optional printable backup sheet'],
        ].map(([value, label]) => <button
          key={value}
          type="button"
          onClick={() => setMode(value)}
          aria-pressed={activeMode === value}
          className={`rounded-md px-4 py-2 text-sm font-semibold ${activeMode === value ? 'bg-primary-800 text-white' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
        >{t(label)}</button>)}
      </nav>}

      {activeMode === 'reports' && <div className="grid gap-4 xl:grid-cols-2" aria-label={t('Attendance report summaries')}>
        {[
          { type: 'Monthly', title: 'Monthly report summary', button: 'Submit Monthly Report' },
          { type: 'Semester', title: 'Semester report summary', button: 'Submit Semester Report' },
        ].map(({ type, title, button }) => {
          const summary = reportSummaries[type]
          const countItems = [
            ['Recorded days', 'recordedDays'],
            ['Student-day records', 'studentDayRecords'],
            ['Present', 'presentDays'],
            ['Absent', 'absentDays'],
            ['Late', 'lateDays'],
            ['Excused', 'excusedDays'],
            ['Students with saved records', 'studentsWithRecords'],
          ]
          return <article key={type} className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
            <header className="border-b border-slate-200 p-4">
              <h2 className="font-bold text-slate-900">{t(title)}</h2>
              <p className="mt-1 text-sm text-slate-500">
                {type === 'Monthly'
                  ? t('Month: {month}', { month: month || '—' })
                  : t('Semester: {semester}', { semester: selectedTerm ? t(selectedTerm.name) : '—' })}
              </p>
            </header>
            {loadingReportSummaries ? <p role="status" className="p-4 text-sm text-slate-500">{t('Calculating from saved attendance…')}</p>
              : !summary ? <p className="p-4 text-sm text-slate-500">{t('Select an assigned homeroom section and reporting period to calculate totals.')}</p>
                : <>
                  <dl className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3">
                    {countItems.map(([label, key]) => <div key={key} className="rounded-md bg-slate-50 p-3">
                      <dt className="text-xs font-medium text-slate-500">{t(label)}</dt>
                      <dd className="mt-1 text-xl font-bold text-slate-900">{Number(summary[key]) || 0}</dd>
                    </div>)}
                  </dl>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-4">
                    <p className="max-w-xl text-xs text-slate-600">
                      {summary.recordedDays
                        ? t('Counts use saved on-system attendance only.')
                        : t('Save daily attendance for this section before submitting the report.')}
                    </p>
                    <Button
                      type="button"
                      variant={type === 'Monthly' ? 'secondary' : 'primary'}
                      disabled={!summary.recordedDays || loadingRoster || saving}
                      loading={saving}
                      onClick={() => submitReport(type)}
                    >{t(button)}</Button>
                  </div>
                </>}
          </article>
        })}
      </div>}

      {activeMode === 'reports' && <section className="space-y-3" aria-label={t('Attendance record view')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">{t('Review and correct saved records for the selected section and period.')}</p>
          <nav className="flex flex-wrap gap-2" aria-label={t('Attendance table period')}>
            {[
              ['Monthly', 'Month view'],
              ['Semester', 'Full semester view'],
            ].map(([value, label]) => <button
              key={value}
              type="button"
              onClick={() => setTableReportType(value)}
              aria-pressed={tableReportType === value}
              className={`rounded-md px-3 py-2 text-sm font-semibold ${tableReportType === value ? 'bg-primary-800 text-white' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
            >{t(label)}</button>)}
          </nav>
        </div>
        <AttendanceRecordsTable
          records={attendanceRecords}
          summary={attendanceRecordSummary}
          loading={loadingAttendanceRecords}
          canEdit
          onSave={saveAttendanceRecord}
        />
      </section>}

      {activeMode === 'daily' && <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
          <div>
            <h2 className="font-bold text-slate-900">{t('Daily attendance')}</h2>
            <p className="mt-1 text-sm text-slate-500">{t('Students not marked Absent, Late, or Excused will be saved as Present.')}</p>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={!students.length || loadingRoster} onClick={markAllPresent}>{t('Mark all present')}</Button>
            <Button type="button" disabled={!students.length || loadingRoster || saving} loading={saving} onClick={saveDaily}><Save className="h-4 w-4" />{t('Save attendance')}</Button>
          </div>
        </div>
        {loadingRoster ? <p role="status" className="p-5 text-sm text-slate-500">{t('Loading attendance roster…')}</p>
          : !sectionId ? <p className="p-5 text-sm text-slate-500">{t('Select a class / section to begin.')}</p>
            : !students.length ? <p className="p-5 text-sm text-slate-500">{t('No students are assigned to this section for the selected period.')}</p>
              : <ul className="divide-y divide-slate-100">
                {students.map((student) => {
                  const entry = dailyEntries[String(student.id)] || { status: 'Present', remarks: '' }
                  return <li key={student.id} className="flex flex-wrap items-center gap-3 p-3 sm:p-4">
                    <div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-primary-50 text-sm font-bold text-primary-800">
                      {student.photoUrl
                        ? <ResilientImage src={student.photoUrl} alt="" className="h-full w-full object-cover" />
                        : String(student.fullName || '?').split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase()}
                    </div>
                    <div className="min-w-[9rem] flex-1">
                      <p className="font-semibold text-slate-900">{student.fullName}</p>
                      <p className="text-xs text-slate-500">{student.studentCode || `${t('ID')} ${student.id}`}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateDailyEntry(String(student.id), { status: entry.status === 'Absent' ? 'Present' : 'Absent' })}
                      aria-pressed={entry.status === 'Absent'}
                      className={`min-w-28 rounded-md px-3 py-2 text-sm font-semibold ${entry.status === 'Absent' ? 'bg-red-100 text-red-800' : 'border border-slate-300 bg-white text-slate-700'}`}
                    >{t(entry.status === 'Absent' ? 'Absent · tap to present' : 'Mark absent')}</button>
                    <select
                      aria-label={t('Attendance status for {name}', { name: student.fullName })}
                      className="h-10 rounded-md border border-slate-300 bg-white px-2 text-sm"
                      value={entry.status}
                      onChange={(event) => updateDailyEntry(String(student.id), { status: event.target.value })}
                    >
                      {attendanceStatuses.map((status) => <option key={status} value={status}>{t(status)}</option>)}
                    </select>
                    <input
                      aria-label={t('Attendance note for {name}', { name: student.fullName })}
                      className="h-10 min-w-36 flex-1 rounded-md border border-slate-300 px-3 text-sm"
                      maxLength={500}
                      placeholder={t('Optional note')}
                      value={entry.remarks}
                      onChange={(event) => updateDailyEntry(String(student.id), { remarks: event.target.value })}
                    />
                  </li>
                })}
              </ul>}
      </div>}

      {activeMode === 'print' && <div className="space-y-3">
        <div className="print:hidden flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-slate-600">{t('Print saved on-system attendance with the same student-by-date grid used in the report.')}</p>
            <nav className="mt-2 flex flex-wrap gap-2" aria-label={t('Attendance table period')}>
              {[
                ['Monthly', 'Month view'],
                ['Semester', 'Full semester view'],
              ].map(([value, label]) => <button
                key={value}
                type="button"
                onClick={() => setTableReportType(value)}
                aria-pressed={tableReportType === value}
                className={`rounded-md px-3 py-2 text-sm font-semibold ${tableReportType === value ? 'bg-primary-800 text-white' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
              >{t(label)}</button>)}
            </nav>
          </div>
          <Button
            type="button"
            disabled={loadingAttendanceRecords || !attendanceRecordSummary?.recordedDays}
            onClick={() => window.print()}
          ><Printer className="h-4 w-4" />{t('Print / Save PDF')}</Button>
        </div>
        {loadingAttendanceRecords ? <p role="status" className="print:hidden rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading attendance records…')}</p>
          : !attendanceRecordRange ? <p role="status" className="print:hidden rounded-md border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">{t('The selected month does not overlap this semester.')}</p>
            : !attendanceRecordSummary?.recordedDays ? <p role="status" className="print:hidden rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Save daily attendance for this section before printing a report.')}</p>
              : <article className="attendance-print-sheet overflow-x-auto rounded-lg border border-slate-200 bg-white p-4 shadow-panel">
                <header className="mb-3 text-center">
                  <p className="text-sm font-semibold uppercase">{attendanceSchoolName}</p>
                  <h2 className="text-lg font-bold">{t('Attendance Report')}</h2>
                  <p className="text-sm">
                    {t(tableReportType)} · {attendanceSchoolName} · {formatAcademicYearEc(selectedYear?.name)} · {selectedTerm ? t(selectedTerm.name) : ''} · {selectedSection ? `${t(selectedSection.gradeLevel)} ${t(selectedSection.sectionName)}${selectedSection.stream ? ` · ${t(selectedSection.stream)}` : ''}` : ''}
                  </p>
                  <p className="text-xs">{attendanceRecordRange.from} — {attendanceRecordRange.to}</p>
                </header>
                <AttendanceRecordsTable
                  records={attendanceRecords}
                  summary={attendanceRecordSummary}
                  printMode
                />
              </article>}
      </div>}

      {selectedSection && activeMode === 'daily' && !loadingRoster && students.length > 0 && (
        <p className="flex items-center gap-2 text-xs text-slate-500">
          <Check className="h-4 w-4" />{students.length} {t('students')} · {t('Attendance is scoped to the selected academic year and semester.')}
        </p>
      )}
    </section>
  )
}
