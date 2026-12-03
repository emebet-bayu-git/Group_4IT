import React, { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { CalendarDays, Check, Printer, Save } from 'lucide-react'
import { toast } from 'react-hot-toast'
import Button from './ui/Button.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAbsentDays } from '../utils/academicCardAttendance.js'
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

export default function AttendanceView() {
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
  const [students, setStudents] = useState([])
  const [dailyEntries, setDailyEntries] = useState({})
  const [manualEntries, setManualEntries] = useState({})
  const [loadingOptions, setLoadingOptions] = useState(true)
  const [loadingRoster, setLoadingRoster] = useState(false)
  const [saving, setSaving] = useState(false)
  const optionsRequestId = useRef(0)
  const rosterRequestId = useRef(0)

  const selectedTerm = options.terms.find((term) => String(term.id) === termId)
  const selectedYear = options.academicYears.find((year) => String(year.id) === academicYearId)
  const selectedSection = options.sections.find((section) => String(section.id) === sectionId)
  const printableRange = useMemo(() => getMonthRange(month, selectedTerm), [month, selectedTerm])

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
    if (!academicYearId || !termId || !sectionId) {
      setStudents([])
      setLoadingRoster(false)
      return
    }
    const params = new URLSearchParams({
      academicYearId,
      termId,
      sectionId,
    })
    if (mode === 'daily' && date) params.set('date', date)
    if (mode === 'print' && printableRange) {
      params.set('from', printableRange.from)
      params.set('to', printableRange.to)
    }
    setLoadingRoster(true)
    try {
      const { data } = await axios.get(`/api/attendance/roster?${params.toString()}`, authConfig())
      if (requestId !== rosterRequestId.current) return
      const nextStudents = Array.isArray(data.students) ? data.students : []
      setStudents(nextStudents)
      setDailyEntries(Object.fromEntries(nextStudents.map((student) => {
        const stored = student.attendanceByDate?.[date]
        return [String(student.id), {
          status: stored?.status || 'Present',
          remarks: stored?.remarks || '',
        }]
      })))
      setManualEntries(Object.fromEntries(nextStudents.map((student) => [
        String(student.id),
        student.manualAbsentDays == null ? '' : String(student.manualAbsentDays),
      ])))
    } catch (requestError) {
      if (requestId === rosterRequestId.current) {
        setStudents([])
        toast.error(t(requestError.response?.data?.message || 'Unable to load this attendance roster.'))
      }
    } finally {
      if (requestId === rosterRequestId.current) setLoadingRoster(false)
    }
  }

  useEffect(() => { loadOptions() }, [])
  useEffect(() => { loadRoster() }, [academicYearId, termId, sectionId, mode, date, printableRange?.from, printableRange?.to])
  useEffect(() => {
    document.body.classList.toggle('attendance-print-mode', mode === 'print')
    return () => document.body.classList.remove('attendance-print-mode')
  }, [mode])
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
      await axios.put('/api/attendance/daily', {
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
      toast.success(t('Daily attendance saved.'))
      await loadRoster()
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to save daily attendance.'))
    } finally {
      setSaving(false)
    }
  }

  const saveSemesterTotals = async () => {
    setSaving(true)
    try {
      await axios.put('/api/attendance/semester-totals', {
        academicYearId,
        termId,
        sectionId,
        entries: students.map((student) => ({
          studentId: student.id,
          absentDays: manualEntries[String(student.id)] ?? '',
        })),
      }, authConfig())
      toast.success(t('Semester absence totals saved.'))
      await loadRoster()
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to save semester absence totals.'))
    } finally {
      setSaving(false)
    }
  }

  const submitReport = async (reportType) => {
    setSaving(true)
    try {
      await axios.post('/api/attendance/reports', {
        academicYearId,
        termId,
        sectionId,
        reportType,
        ...(reportType === 'Monthly' ? { month } : {}),
      }, authConfig())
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
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-primary-700">{t('Homeroom attendance')}</p>
          <h1 id="attendance-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Attendance Management')}</h1>
          <p className="mt-1 text-sm text-slate-500">{t('Take daily attendance quickly or enter totals from your paper register.')}</p>
        </div>
        <div className="flex items-center gap-2 rounded-md bg-primary-50 px-3 py-2 text-sm font-medium text-primary-800">
          <CalendarDays className="h-4 w-4" />
          {selectedYear && selectedTerm
            ? `${selectedYear.name} · ${t(selectedTerm.name)}`
            : t('Choose an academic period')}
        </div>
      </header>

      <div className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-panel sm:grid-cols-2 xl:grid-cols-4">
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
        {mode === 'daily' && <label className="text-sm font-medium text-slate-700">{t('Attendance date')}
          <input type="date" className={fieldClass} value={date} min={dateOnly(selectedTerm?.startDate)} max={dateOnly(selectedTerm?.endDate)} onChange={(event) => setDate(event.target.value)} />
        </label>}
        <label className="text-sm font-medium text-slate-700">{t(mode === 'print' ? 'Month' : 'Monthly report month')}
          <input type="month" className={fieldClass} value={month} min={dateOnly(selectedTerm?.startDate).slice(0, 7)} max={dateOnly(selectedTerm?.endDate).slice(0, 7)} onChange={(event) => setMonth(event.target.value)} />
        </label>
      </div>

      <nav className="flex flex-wrap gap-2" aria-label={t('Attendance modes')}>
        {[
          ['daily', 'Daily attendance'],
          ['semester', 'Semester absence totals'],
          ['print', 'Printable attendance sheet'],
        ].map(([value, label]) => <button
          key={value}
          type="button"
          onClick={() => setMode(value)}
          aria-pressed={mode === value}
          className={`rounded-md px-4 py-2 text-sm font-semibold ${mode === value ? 'bg-primary-800 text-white' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
        >{t(label)}</button>)}
      </nav>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-panel">
        <p className="text-sm text-slate-600">{t('Reports include saved attendance records for this class and period.')}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={!sectionId || !month || loadingRoster || saving}
            loading={saving}
            onClick={() => submitReport('Monthly')}
          >{t('Submit Monthly Report')}</Button>
          <Button
            type="button"
            disabled={!sectionId || loadingRoster || saving}
            loading={saving}
            onClick={() => submitReport('Semester')}
          >{t('Submit Semester Report')}</Button>
        </div>
      </div>

      {mode === 'daily' && <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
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
                        ? <img src={student.photoUrl} alt="" className="h-full w-full object-cover" />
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

      {mode === 'semester' && <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
          <div>
            <h2 className="font-bold text-slate-900">{t('Semester absence totals')}</h2>
            <p className="mt-1 text-sm text-slate-500">{t('Enter a paper-register total to override daily logs. Leave a value blank to use daily attendance.')}</p>
          </div>
          <Button type="button" disabled={!students.length || loadingRoster || saving} loading={saving} onClick={saveSemesterTotals}><Save className="h-4 w-4" />{t('Save semester totals')}</Button>
        </div>
        {loadingRoster ? <p role="status" className="p-5 text-sm text-slate-500">{t('Loading attendance roster…')}</p>
          : !sectionId ? <p className="p-5 text-sm text-slate-500">{t('Select a class / section to begin.')}</p>
            : !students.length ? <p className="p-5 text-sm text-slate-500">{t('No students are assigned to this section for the selected period.')}</p>
              : <div className="divide-y divide-slate-100">
                {students.map((student) => <div key={student.id} className="grid gap-2 p-3 sm:grid-cols-[minmax(12rem,1fr)_8rem_9rem] sm:items-center sm:p-4">
                  <div><p className="font-semibold text-slate-900">{student.fullName}</p><p className="text-xs text-slate-500">{student.studentCode || `${t('ID')} ${student.id}`}</p></div>
                  <label className="text-xs font-semibold text-slate-600">{t('Manual absent days')}
                    <input
                      type="number"
                      min="0"
                      max="366"
                      step="1"
                      inputMode="numeric"
                      aria-label={t('Manual absent days for {name}', { name: student.fullName })}
                      className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3 text-sm"
                      value={manualEntries[String(student.id)] ?? ''}
                      onChange={(event) => setManualEntries((current) => ({
                        ...current,
                        [String(student.id)]: event.target.value,
                      }))}
                    />
                  </label>
                  <p className="text-sm text-slate-600">{t('Effective total')}: <strong>{formatAbsentDays(student.absentDays)}</strong>
                    <span className="ml-1 block text-xs text-slate-500">{t(student.attendanceSource === 'manual' ? 'Manual override' : student.attendanceSource === 'daily' ? 'Calculated from daily logs' : 'No attendance recorded')}</span>
                  </p>
                </div>)}
              </div>}
      </div>}

      {mode === 'print' && <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <p className="text-sm text-slate-600">{t('Print a blank roll-call grid for the selected section and month.')}</p>
          <Button type="button" disabled={!students.length || !printableRange} onClick={() => window.print()}><Printer className="h-4 w-4" />{t('Print / Save PDF')}</Button>
        </div>
        {loadingRoster ? <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading attendance roster…')}</p>
          : !printableRange ? <p role="status" className="rounded-md border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">{t('The selected month does not overlap this semester.')}</p>
            : <article className="attendance-print-sheet overflow-x-auto rounded-lg border border-slate-200 bg-white p-4 shadow-panel">
              <header className="mb-3 text-center">
                <h2 className="text-lg font-bold">{t('Attendance Sheet')}</h2>
                <p className="text-sm">{formatAcademicYearEc(selectedYear?.name)} · {selectedTerm ? t(selectedTerm.name) : ''} · {selectedSection ? `${t(selectedSection.gradeLevel)} ${t(selectedSection.sectionName)}` : ''}</p>
                <p className="text-xs">{printableRange.from} — {printableRange.to}</p>
              </header>
              <table className="w-full min-w-max border-collapse text-center text-[10px]">
                <thead><tr>
                  <th className="attendance-name-column border border-slate-700 px-1 py-1 text-left">{t('Student name')}</th>
                  <th className="border border-slate-700 px-1 py-1">{t('Student ID')}</th>
                  {printableRange.days.map((day) => <th key={day} className="min-w-5 border border-slate-700 px-0.5 py-1">{Number(day.slice(-2))}</th>)}
                </tr></thead>
                <tbody>{students.map((student) => <tr key={student.id}>
                  <td className="attendance-name-column border border-slate-700 px-1 py-1 text-left">{student.fullName}</td>
                  <td className="border border-slate-700 px-1 py-1">{student.studentCode || student.id}</td>
                  {printableRange.days.map((day) => <td key={day} className="h-6 border border-slate-700 px-0.5 py-1" aria-label={`${student.fullName} ${day}`} />)}
                </tr>)}
                  {!students.length && <tr><td colSpan={printableRange.days.length + 2} className="border border-slate-700 px-3 py-5">{t('No students are assigned to this section for the selected period.')}</td></tr>}
                </tbody>
              </table>
            </article>}
      </div>}

      {selectedSection && mode !== 'print' && !loadingRoster && students.length > 0 && (
        <p className="flex items-center gap-2 text-xs text-slate-500">
          <Check className="h-4 w-4" />{students.length} {t('students')} · {t('Attendance is scoped to the selected academic year and semester.')}
        </p>
      )}
    </section>
  )
}
