import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { Printer, RefreshCw } from 'lucide-react'
import { toast } from 'react-hot-toast'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicYearEc } from '../utils/academicYearFormat.js'

const writerRoles = new Set(['Unit Leader'])
const reportReaderRoles = new Set(['Unit Leader'])
const statuses = ['Present', 'Absent', 'Late', 'Excused/Permission']
const emptyOptions = { academicYears: [], terms: [] }
const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const today = () => new Date().toISOString().slice(0, 10)
const dateWithinTerm = (value, term, fallback) => {
  const startDate = String(term?.startDate || '').slice(0, 10)
  const endDate = String(term?.endDate || '').slice(0, 10)
  return startDate && endDate && value >= startDate && value <= endDate
    ? value
    : startDate || fallback || today()
}

function staffLabel(staff) {
  return [staff.role, staff.employeeId || staff.phone].filter(Boolean).join(' · ')
}

function PrintableTable({ title, subtitle, staff, reportMode = false, t }) {
  return (
    <div className="staff-attendance-print">
      <header className="mb-4 text-center">
        <h1 className="text-xl font-bold">{t(title)}</h1>
        <p className="mt-1 text-sm">{subtitle}</p>
        <p className="mt-1 text-xs">{t('Printed on {date}', { date: new Date().toLocaleDateString() })}</p>
      </header>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            <th>{t('No.')}</th>
            <th>{t('Staff name')}</th>
            <th>{t('Role')}</th>
            {reportMode ? <>
              <th>{t('Present')}</th><th>{t('Absent')}</th><th>{t('Late')}</th><th>{t('Excused / Permission')}</th>
            </> : <>
              <th>{t('Status')}</th><th>{t('Check-in time')}</th><th>{t('Staff signature')}</th>
            </>}
          </tr>
        </thead>
        <tbody>
          {staff.map((person, index) => <tr key={person.id || person.staffId}>
            <td>{index + 1}</td>
            <td>{person.fullName}</td>
            <td>{t(person.role)}</td>
            {reportMode ? <>
              <td>{person.presentDays}</td><td>{person.absentDays}</td><td>{person.lateDays}</td><td>{person.excusedDays}</td>
            </> : <>
              <td>{person.status ? t(person.status) : ''}</td><td>{person.checkInTime || ''}</td><td className="signature-cell" />
            </>}
          </tr>)}
        </tbody>
      </table>
      <footer className="mt-8 flex justify-between gap-8 text-sm">
        <p>{t('Attendance Officer signature')}: ____________________</p>
        <p>{t('Principal / Vice Principal signature')}: ____________________</p>
      </footer>
    </div>
  )
}

function PrintableMonthlySignInSheet({ report, staff, t }) {
  const dates = []
  for (let cursor = new Date(`${report.from}T00:00:00Z`); cursor <= new Date(`${report.to}T00:00:00Z`); cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    if (![0, 6].includes(cursor.getUTCDay())) dates.push(cursor.toISOString().slice(0, 10))
  }
  const dateGroups = []
  for (let index = 0; index < dates.length; index += 15) dateGroups.push(dates.slice(index, index + 15))

  return <div className="staff-attendance-print staff-attendance-monthly">
    {dateGroups.map((group, groupIndex) => <section key={groupIndex} className="staff-monthly-sheet">
      <header className="mb-3 text-center">
        <h1 className="text-xl font-bold">{t('Monthly Staff Sign-in Sheet')}</h1>
        <p className="mt-1 text-sm">{formatAcademicYearEc(report.academicYear)} · {t(report.semester)} · {report.from} – {report.to}</p>
        <p className="mt-1 text-xs">{t('Dates are divided into manageable weekday sections for paper attendance recording.')}</p>
      </header>
      <table className="w-full border-collapse text-xs">
        <thead><tr><th>{t('No.')}</th><th>{t('Staff name')}</th><th>{t('Role')}</th>
          {group.map((day) => <th key={day}>{Number(day.slice(-2))}</th>)}
        </tr></thead>
        <tbody>{staff.map((person, index) => <tr key={person.staffId}>
          <td>{index + 1}</td><td>{person.fullName}</td><td>{t(person.role)}</td>
          {group.map((day) => <td key={`${person.staffId}-${day}`} className="monthly-sign-cell" />)}
        </tr>)}</tbody>
      </table>
    </section>)}
  </div>
}

export default function StaffAttendanceView({ role }) {
  const { t } = useTranslation()
  const canRecord = writerRoles.has(role)
  const canViewReports = reportReaderRoles.has(role)
  const [options, setOptions] = useState(emptyOptions)
  const [academicYearId, setAcademicYearId] = useState('')
  const [termId, setTermId] = useState('')
  const [date, setDate] = useState(today())
  const [staff, setStaff] = useState([])
  const [administrativeAlerts, setAdministrativeAlerts] = useState([])
  const [report, setReport] = useState(null)
  const [reportType, setReportType] = useState('Monthly')
  const [month, setMonth] = useState(today().slice(0, 7))
  const [mode, setMode] = useState(role === 'Principal' ? 'reports' : 'roll-call')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadingRoster, setLoadingRoster] = useState(false)
  const [reportLoading, setReportLoading] = useState(false)
  const optionsRequestId = useRef(0)
  const rosterRequestId = useRef(0)

  const loadOptions = async (year = '', term = '') => {
    const requestId = ++optionsRequestId.current
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (year) params.set('academicYearId', year)
      if (term) params.set('termId', term)
      const { data } = await axios.get(`/api/staff-attendance/options?${params.toString()}`, authConfig())
      if (requestId !== optionsRequestId.current) return
      const terms = Array.isArray(data.terms) ? data.terms : []
      setOptions({
        academicYears: Array.isArray(data.academicYears) ? data.academicYears : [],
        terms,
        todayDate: data.todayDate || '',
      })
      setAcademicYearId(String(data.selectedAcademicYearId || ''))
      setTermId(String(data.selectedTermId || ''))
      const selectedTerm = terms.find((item) => String(item.id) === String(data.selectedTermId))
      setDate((current) => dateWithinTerm(current, selectedTerm, data.todayDate))
    } catch (error) {
      if (requestId === optionsRequestId.current) {
        toast.error(t(error.response?.data?.message || 'Unable to load staff attendance settings.'))
      }
    } finally {
      if (requestId === optionsRequestId.current) setLoading(false)
    }
  }

  const loadRoster = async () => {
    const requestId = ++rosterRequestId.current
    if (!canRecord || !academicYearId || !termId || !date) {
      setStaff([])
      return
    }
    setLoadingRoster(true)
    try {
      const params = new URLSearchParams({ academicYearId, termId, date })
      const { data } = await axios.get(`/api/staff-attendance/roster?${params.toString()}`, authConfig())
      if (requestId !== rosterRequestId.current) return
      setStaff((Array.isArray(data.staff) ? data.staff : []).map((person) => ({
        ...person,
        status: person.status || 'Present',
        remarks: person.remarks || '',
      })))
      setAdministrativeAlerts(Array.isArray(data.administrativeAlerts) ? data.administrativeAlerts : [])
    } catch (error) {
      if (requestId === rosterRequestId.current) {
        setStaff([])
        setAdministrativeAlerts([])
        toast.error(t(error.response?.data?.message || 'Unable to load the staff attendance roster.'))
      }
    } finally {
      if (requestId === rosterRequestId.current) setLoadingRoster(false)
    }
  }

  useEffect(() => { loadOptions() }, [])
  useEffect(() => {
    if (canRecord) loadRoster()
  }, [canRecord, academicYearId, termId, date])

  const changeAcademicYear = async (nextYearId) => {
    setAcademicYearId(nextYearId)
    setTermId('')
    setStaff([])
    await loadOptions(nextYearId)
  }

  const changeTerm = async (nextTermId) => {
    setTermId(nextTermId)
    await loadOptions(academicYearId, nextTermId)
  }

  const setStaffStatus = (staffId, status) => {
    setStaff((current) => current.map((person) => (
      Number(person.id) === Number(staffId) ? { ...person, status } : person
    )))
  }

  const saveRollCall = async () => {
    if (!academicYearId || !termId || !date || !staff.length) {
      toast.error(t('Choose an academic year, semester, date, and staff roster before saving.'))
      return
    }
    setSaving(true)
    try {
      const { data } = await axios.put('/api/staff-attendance/daily', {
        academicYearId,
        termId,
        date,
        entries: staff.map(({ id, status, remarks }) => ({ staffId: id, status, remarks })),
      }, authConfig())
      setAdministrativeAlerts(Array.isArray(data.administrativeAlerts) ? data.administrativeAlerts : [])
      toast.success(t('Staff attendance saved.'))
      await loadRoster()
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to save staff attendance.'))
    } finally {
      setSaving(false)
    }
  }

  const runReport = async () => {
    if (!academicYearId || !termId) {
      toast.error(t('Choose an academic year and semester.'))
      return
    }
    setReportLoading(true)
    try {
      const params = new URLSearchParams({ academicYearId, termId, reportType })
      if (reportType === 'Daily') params.set('date', date)
      if (reportType === 'Monthly') params.set('month', month)
      const { data } = await axios.get(`/api/staff-attendance/reports?${params.toString()}`, authConfig())
      setReport(data)
      setAdministrativeAlerts(Array.isArray(data.administrativeAlerts) ? data.administrativeAlerts : [])
    } catch (error) {
      setReport(null)
      setAdministrativeAlerts([])
      toast.error(t(error.response?.data?.message || 'Unable to load the staff attendance report.'))
    } finally {
      setReportLoading(false)
    }
  }

  const printSheet = () => window.print()
  const fieldClass = 'mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900'
  const currentTerm = options.terms.find((item) => String(item.id) === termId)
  const yearLabel = options.academicYears.find((item) => String(item.id) === academicYearId)?.name
  const dateLabel = `${formatAcademicYearEc(yearLabel)} · ${currentTerm?.name || ''} · ${date}`
  const reportSubtitle = report
    ? `${formatAcademicYearEc(report.academicYear)} · ${t(report.semester)} · ${report.from}${report.from !== report.to ? ` – ${report.to}` : ''}`
    : dateLabel

  return (
    <section className="space-y-5" aria-labelledby="staff-attendance-heading">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-primary-700">{t('Unit Leader Workspace')}</p>
          <h1 id="staff-attendance-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Teacher Attendance')}</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">{t('Unit Leaders record teacher roll-call and review daily, monthly, or semester reports.')}</p>
        </div>
      </header>

      {administrativeAlerts.length > 0 && <section role="alert" className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <h2 className="font-bold">{t('Administrative attendance alerts')}</h2>
        {administrativeAlerts.map((alert) => <p key={alert.staffId}>
          {t('Teacher {name} has {days} consecutive unauthorized absences, exceeding the threshold of {threshold}.', {
            name: alert.name,
            days: alert.consecutiveUnauthorizedAbsenceDays,
            threshold: alert.threshold,
          })}
        </p>)}
      </section>}

      {(canRecord || canViewReports) && <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('Staff attendance views')}>
        {canRecord && <button type="button" role="tab" aria-selected={mode === 'roll-call'} onClick={() => setMode('roll-call')} className={`rounded-md px-4 py-2 text-sm font-semibold ${mode === 'roll-call' ? 'bg-primary-800 text-white' : 'border border-slate-300 bg-white text-slate-700'}`}>{t('Daily staff roll-call')}</button>}
        {canViewReports && <button type="button" role="tab" aria-selected={mode === 'reports'} onClick={() => setMode('reports')} className={`rounded-md px-4 py-2 text-sm font-semibold ${mode === 'reports' ? 'bg-primary-800 text-white' : 'border border-slate-300 bg-white text-slate-700'}`}>{t('Attendance reports')}</button>}
      </div>}

      {canRecord && mode === 'roll-call' && <>
        <div className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-panel sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm font-medium text-slate-700">{t('Academic year')}
            <select className={fieldClass} value={academicYearId} disabled={loading} onChange={(event) => changeAcademicYear(event.target.value)}>
              <option value="">{t('Select academic year')}</option>
              {options.academicYears.map((year) => <option key={year.id} value={year.id}>{formatAcademicYearEc(year.name)}{year.isActive ? ` · ${t('Active')}` : ''}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Semester')}
            <select className={fieldClass} value={termId} disabled={!academicYearId || loading} onChange={(event) => changeTerm(event.target.value)}>
              <option value="">{t('Select semester')}</option>
              {options.terms.map((term) => <option key={term.id} value={term.id}>{t(term.name)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Attendance date')}
            <input type="date" className={fieldClass} value={date}
              min={String(currentTerm?.startDate || '').slice(0, 10)}
              max={String(currentTerm?.endDate || '').slice(0, 10)}
              onChange={(event) => setDate(event.target.value)} />
          </label>
          <div className="flex items-end gap-2">
            <button type="button" onClick={loadRoster} disabled={loadingRoster || !termId} className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50">
              <RefreshCw className={`h-4 w-4 ${loadingRoster ? 'animate-spin' : ''}`} />{t('Refresh roster')}
            </button>
            <button type="button" onClick={printSheet} disabled={!staff.length} className="inline-flex h-10 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"><Printer className="h-4 w-4" />{t('Print')}</button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-bold text-slate-900">{t('Daily staff roll-call')}</h2><p className="text-sm text-slate-500">{dateLabel}</p></div>
          <button type="button" onClick={saveRollCall} disabled={saving || loadingRoster || !staff.length} className="rounded-md bg-primary-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? t('Saving…') : t('Save staff attendance')}</button>
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-panel">
          {loadingRoster ? <p role="status" className="p-5 text-sm text-slate-500">{t('Loading staff roster…')}</p> : !staff.length ? <p className="p-5 text-sm text-slate-500">{t('No active staff were found for this school and period.')}</p> : <table className="w-full min-w-[720px] border-collapse text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-600"><tr>
              <th className="border-b border-slate-200 px-3 py-2">{t('Staff name')}</th><th className="border-b border-slate-200 px-3 py-2">{t('Role / ID')}</th><th className="border-b border-slate-200 px-3 py-2">{t('Status')}</th><th className="border-b border-slate-200 px-3 py-2">{t('Check-in time')}</th><th className="border-b border-slate-200 px-3 py-2">{t('Remarks')}</th>
            </tr></thead>
            <tbody>{staff.map((person) => <tr key={person.id} className="odd:bg-white even:bg-slate-50/60">
              <td className="border-b border-slate-100 px-3 py-2 font-semibold text-slate-900">{person.fullName}</td>
              <td className="border-b border-slate-100 px-3 py-2">{staffLabel(person)}</td>
              <td className="border-b border-slate-100 px-3 py-2"><select aria-label={t('Attendance status for {name}', { name: person.fullName })} value={person.status} onChange={(event) => setStaffStatus(person.id, event.target.value)} className="h-9 rounded-md border border-slate-300 bg-white px-2">
                {statuses.map((status) => <option key={status} value={status}>{t(status)}</option>)}
              </select></td>
              <td className="border-b border-slate-100 px-3 py-2">{person.checkInTime || (['Present', 'Late'].includes(person.status) ? t('On save') : '—')}</td>
              <td className="border-b border-slate-100 px-3 py-2"><input maxLength={500} value={person.remarks} onChange={(event) => setStaff((current) => current.map((item) => item.id === person.id ? { ...item, remarks: event.target.value } : item))} aria-label={t('Remarks for {name}', { name: person.fullName })} className="w-full rounded border border-slate-300 px-2 py-1.5" /></td>
            </tr>)}</tbody>
          </table>}
        </div>
        {staff.length > 0 && <PrintableTable title="Staff Attendance Sign-in Sheet" subtitle={dateLabel} staff={staff} t={t} />}
      </>}

      {canViewReports && mode === 'reports' && <>
        <div className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-panel sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm font-medium text-slate-700">{t('Academic year')}
            <select className={fieldClass} value={academicYearId} disabled={loading} onChange={(event) => changeAcademicYear(event.target.value)}>
              <option value="">{t('Select academic year')}</option>
              {options.academicYears.map((year) => <option key={year.id} value={year.id}>{formatAcademicYearEc(year.name)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Semester')}
            <select className={fieldClass} value={termId} disabled={!academicYearId || loading} onChange={(event) => changeTerm(event.target.value)}>
              <option value="">{t('Select semester')}</option>
              {options.terms.map((term) => <option key={term.id} value={term.id}>{t(term.name)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Report period')}
            <select className={fieldClass} value={reportType} onChange={(event) => { setReportType(event.target.value); setReport(null) }}>
              <option value="Daily">{t('Daily')}</option><option value="Monthly">{t('Monthly')}</option><option value="Semester">{t('Semester')}</option>
            </select>
          </label>
          {reportType === 'Daily' ? <label className="text-sm font-medium text-slate-700">{t('Attendance date')}<input type="date" className={fieldClass} value={date} onChange={(event) => setDate(event.target.value)} /></label>
            : reportType === 'Monthly' ? <label className="text-sm font-medium text-slate-700">{t('Report month')}<input type="month" className={fieldClass} value={month} onChange={(event) => setMonth(event.target.value)} /></label>
              : <div className="flex items-end text-sm text-slate-500">{t('The full selected semester date range will be reported.')}</div>}
          <button type="button" onClick={runReport} disabled={reportLoading || !termId} className="h-10 self-end rounded-md bg-primary-800 px-4 text-sm font-bold text-white disabled:opacity-50">{reportLoading ? t('Loading…') : t('Generate report')}</button>
          <button type="button" onClick={printSheet} disabled={!report?.staff?.length} className="inline-flex h-10 items-center justify-center gap-2 self-end rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"><Printer className="h-4 w-4" />{t(reportType === 'Monthly' ? 'Print monthly sign-in sheet' : 'Print report')}</button>
        </div>
        {report && <>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-panel">
            <table className="w-full min-w-[700px] border-collapse text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-600"><tr>
                <th className="border-b border-slate-200 px-3 py-2">{t('Staff name')}</th><th className="border-b border-slate-200 px-3 py-2">{t('Role / ID')}</th><th className="border-b border-slate-200 px-3 py-2">{t('Present')}</th><th className="border-b border-slate-200 px-3 py-2">{t('Absent')}</th><th className="border-b border-slate-200 px-3 py-2">{t('Late')}</th><th className="border-b border-slate-200 px-3 py-2">{t('Excused / Permission')}</th>
              </tr></thead>
              <tbody>{report.staff.map((person) => <tr key={person.staffId} className="odd:bg-white even:bg-slate-50/60">
                <td className="border-b border-slate-100 px-3 py-2 font-semibold">{person.fullName}</td><td className="border-b border-slate-100 px-3 py-2">{staffLabel(person)}</td><td className="border-b border-slate-100 px-3 py-2">{person.presentDays}</td><td className="border-b border-slate-100 px-3 py-2">{person.absentDays}</td><td className="border-b border-slate-100 px-3 py-2">{person.lateDays}</td><td className="border-b border-slate-100 px-3 py-2">{person.excusedDays}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {reportType === 'Monthly'
            ? <PrintableMonthlySignInSheet report={report} staff={report.staff} t={t} />
            : <PrintableTable title={`${report.reportType} Staff Attendance Report`} subtitle={reportSubtitle} staff={report.staff} reportMode t={t} />}
        </>}
      </>}

    </section>
  )
}
