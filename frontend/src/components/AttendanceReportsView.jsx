import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { CalendarDays } from 'lucide-react'
import { toast } from 'react-hot-toast'
import AttendanceRecordsTable from './AttendanceRecordsTable.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicYearEc } from '../utils/academicYearFormat.js'

const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const emptyOptions = { academicYears: [], terms: [], sections: [] }

function displayCount(value) {
  return value === null || value === undefined ? '—' : value
}

function displayDate(value) {
  return value ? new Date(value).toLocaleString() : '—'
}

export default function AttendanceReportsView() {
  const { t } = useTranslation()
  const [options, setOptions] = useState(emptyOptions)
  const [academicYearId, setAcademicYearId] = useState('')
  const [termId, setTermId] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [reportType, setReportType] = useState('')
  const [month, setMonth] = useState('')
  const [detailReportType, setDetailReportType] = useState('Monthly')
  const [reports, setReports] = useState([])
  const [attendanceRecords, setAttendanceRecords] = useState([])
  const [attendanceRecordSummary, setAttendanceRecordSummary] = useState(null)
  const [loadingOptions, setLoadingOptions] = useState(true)
  const [loadingReports, setLoadingReports] = useState(false)
  const [loadingAttendanceRecords, setLoadingAttendanceRecords] = useState(false)
  const optionsRequestId = useRef(0)
  const reportRequestId = useRef(0)
  const attendanceRecordsRequestId = useRef(0)

  const selectedTerm = options.terms.find((term) => String(term.id) === termId)
  const selectedSection = options.sections.find((section) => String(section.id) === sectionId)
  const canEditAttendance = Boolean(selectedSection?.canEditAttendance)

  const loadOptions = async (requestedYearId = '', requestedTermId = '') => {
    const requestId = ++optionsRequestId.current
    setLoadingOptions(true)
    try {
      const params = new URLSearchParams()
      if (requestedYearId) params.set('academicYearId', requestedYearId)
      if (requestedTermId) params.set('termId', requestedTermId)
      const { data } = await axios.get(`/api/attendance/reports/options?${params.toString()}`, authConfig())
      if (requestId !== optionsRequestId.current) return
      const nextOptions = {
        academicYears: Array.isArray(data.academicYears) ? data.academicYears : [],
        terms: Array.isArray(data.terms) ? data.terms : [],
        sections: Array.isArray(data.sections) ? data.sections : [],
      }
      setOptions(nextOptions)
      setAcademicYearId(String(data.selectedAcademicYearId || ''))
      setTermId(String(data.selectedTermId || ''))
      setSectionId((current) => nextOptions.sections.some((section) => String(section.id) === current)
        ? current
        : String(nextOptions.sections[0]?.id || ''))
    } catch (requestError) {
      if (requestId === optionsRequestId.current) {
        toast.error(t(requestError.response?.data?.message || 'Unable to load attendance report filters.'))
      }
    } finally {
      if (requestId === optionsRequestId.current) setLoadingOptions(false)
    }
  }

  const loadReports = async () => {
    const requestId = ++reportRequestId.current
    if (!academicYearId || !termId || !sectionId) {
      setReports([])
      setLoadingReports(false)
      return
    }
    const params = new URLSearchParams({ academicYearId, termId, sectionId })
    if (reportType) params.set('reportType', reportType)
    if (month && reportType !== 'Semester') params.set('month', month)
    setLoadingReports(true)
    try {
      const { data } = await axios.get(`/api/attendance/reports?${params.toString()}`, authConfig())
      if (requestId === reportRequestId.current) {
        setReports(Array.isArray(data.reports) ? data.reports : [])
      }
    } catch (requestError) {
      if (requestId === reportRequestId.current) {
        setReports([])
        toast.error(t(requestError.response?.data?.message || 'Unable to load submitted attendance reports.'))
      }
    } finally {
      if (requestId === reportRequestId.current) setLoadingReports(false)
    }
  }

  const loadAttendanceRecords = async () => {
    const requestId = ++attendanceRecordsRequestId.current
    if (!canEditAttendance || !academicYearId || !termId || !sectionId
      || (detailReportType === 'Monthly' && !month)) {
      setAttendanceRecords([])
      setAttendanceRecordSummary(null)
      setLoadingAttendanceRecords(false)
      return
    }
    const params = new URLSearchParams({
      academicYearId,
      termId,
      sectionId,
      reportType: detailReportType,
    })
    if (detailReportType === 'Monthly') params.set('month', month)
    setLoadingAttendanceRecords(true)
    try {
      const { data } = await axios.get(`/api/attendance/records?${params.toString()}`, authConfig())
      if (requestId !== attendanceRecordsRequestId.current) return
      setAttendanceRecords(Array.isArray(data.records) ? data.records : [])
      setAttendanceRecordSummary(data.summary || null)
    } catch (requestError) {
      if (requestId === attendanceRecordsRequestId.current) {
        setAttendanceRecords([])
        setAttendanceRecordSummary(null)
        toast.error(t(requestError.response?.data?.message || 'Unable to load attendance records.'))
      }
    } finally {
      if (requestId === attendanceRecordsRequestId.current) setLoadingAttendanceRecords(false)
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
      await Promise.all([loadAttendanceRecords(), loadReports()])
      return true
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to update attendance record.'))
      return false
    }
  }

  useEffect(() => { loadOptions() }, [])
  useEffect(() => { loadReports() }, [academicYearId, termId, sectionId, reportType, month])
  useEffect(() => { loadAttendanceRecords() }, [academicYearId, termId, sectionId, month, detailReportType, canEditAttendance])
  useEffect(() => {
    if (!selectedTerm?.startDate || !selectedTerm?.endDate) return
    const startMonth = String(selectedTerm.startDate).slice(0, 7)
    const endMonth = String(selectedTerm.endDate).slice(0, 7)
    if (!month || month < startMonth || month > endMonth) setMonth(startMonth)
  }, [termId, selectedTerm?.startDate, selectedTerm?.endDate, month])

  const fieldClass = 'mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900'

  return (
    <section className="space-y-5" aria-labelledby="attendance-reports-heading">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-primary-700">{t('Attendance report oversight')}</p>
          <h1 id="attendance-reports-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Submitted Attendance Reports')}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {t('Inspect submitted monthly and semester attendance summaries.')} {t('Unit Leaders can edit detailed attendance only in sections assigned to them.')}
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-md bg-primary-50 px-3 py-2 text-sm font-medium text-primary-800">
          <CalendarDays className="h-4 w-4" />
          {t('Academic year and semester filters')}
        </div>
      </header>

      <div className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-panel sm:grid-cols-2 xl:grid-cols-4">
        <label className="text-sm font-medium text-slate-700">{t('Academic year')}
          <select
            className={fieldClass}
            value={academicYearId}
            disabled={loadingOptions}
            onChange={(event) => {
              const nextYearId = event.target.value
              setAcademicYearId(nextYearId)
              setTermId('')
              setSectionId('')
              loadOptions(nextYearId)
            }}
          >
            <option value="">{t('Select academic year')}</option>
            {options.academicYears.map((year) => <option key={year.id} value={year.id}>
              {formatAcademicYearEc(year.name)}{year.isActive ? ` · ${t('Active')}` : ''}
            </option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Semester')}
          <select
            className={fieldClass}
            value={termId}
            disabled={!academicYearId || loadingOptions}
            onChange={(event) => {
              const nextTermId = event.target.value
              setTermId(nextTermId)
              setSectionId('')
              loadOptions(academicYearId, nextTermId)
            }}
          >
            <option value="">{t('Select semester')}</option>
            {options.terms.map((term) => <option key={term.id} value={term.id}>{t(term.name)}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Report period')}
          <select className={fieldClass} value={reportType} onChange={(event) => {
            setReportType(event.target.value)
            if (event.target.value === 'Semester') setMonth('')
          }}>
            <option value="">{t('All report periods')}</option>
            <option value="Monthly">{t('Monthly')}</option>
            <option value="Semester">{t('Semester')}</option>
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Class / Section')}
          <select className={fieldClass} value={sectionId} disabled={!termId || loadingOptions} onChange={(event) => setSectionId(event.target.value)}>
            <option value="">{t('Select class / section')}</option>
            {options.sections.map((section) => <option key={section.id} value={section.id}>
              {t(section.gradeLevel)} · {t(section.sectionName)}{section.stream ? ` · ${t(section.stream)}` : ''}
            </option>)}
          </select>
        </label>
        {(reportType !== 'Semester' || detailReportType === 'Monthly') && <label className="text-sm font-medium text-slate-700">{t('Monthly report month')}
          <input type="month" className={fieldClass} value={month} onChange={(event) => setMonth(event.target.value)} />
        </label>}
      </div>

      {loadingReports ? <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading submitted attendance reports…')}</p>
        : !sectionId ? <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Select a class / section to view reports.')}</p>
          : !reports.length ? <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('No submitted attendance reports match these filters.')}</p>
            : <div className="space-y-4">
              {reports.map((report) => {
                const hasGridSnapshot = Array.isArray(report.summary?.dates)
                  && Array.isArray(report.summary?.records)
                return <article key={report.id} className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
                  <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 p-4">
                    <div>
                      <h2 className="font-bold text-slate-900">
                        {t(report.reportType)} {report.reportType === 'Monthly' && report.reportMonth ? `· ${report.reportMonth}` : ''}
                      </h2>
                      <p className="mt-1 text-sm text-slate-600">
                        {report.schoolName || report.summary?.schoolName ? `${report.schoolName || report.summary.schoolName} · ` : ''}
                        {formatAcademicYearEc(report.academicYear)} · {t(report.semesterName)} · {t(report.gradeLevel)} · {t(report.sectionName)}
                        {report.stream ? ` · ${t(report.stream)}` : ''}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {t('Submitted by {name}', { name: report.submittedByName })} · {displayDate(report.submittedAt)}
                      </p>
                    </div>
                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${report.status === 'Reviewed' ? 'bg-emerald-100 text-emerald-800' : 'bg-primary-100 text-primary-800'}`}>
                      {t(report.status)}
                    </span>
                  </header>
                  {report.summary && Object.hasOwn(report.summary, 'recordedDays') && <dl className="grid grid-cols-2 gap-3 border-b border-slate-200 p-4 sm:grid-cols-3 lg:grid-cols-6">
                    {[
                      ['Recorded days', 'recordedDays'],
                      ['Student-day records', 'studentDayRecords'],
                      ['Present', 'presentDays'],
                      ['Absent', 'absentDays'],
                      ['Late', 'lateDays'],
                      ['Excused', 'excusedDays'],
                    ].map(([label, key]) => <div key={key} className="rounded-md bg-slate-50 p-3">
                      <dt className="text-xs font-medium text-slate-500">{t(label)}</dt>
                      <dd className="mt-1 text-lg font-bold text-slate-900">{displayCount(report.summary[key])}</dd>
                    </div>)}
                  </dl>}
                  {hasGridSnapshot ? <AttendanceRecordsTable
                    records={report.summary.records}
                    summary={report.summary}
                  /> : <div className="overflow-x-auto">
                    <table className="w-full min-w-[680px] border-collapse text-sm">
                      <thead className="bg-slate-50 text-left text-xs uppercase text-slate-600">
                        <tr>
                          <th className="border-b border-slate-200 px-3 py-2">{t('Student')}</th>
                          <th className="border-b border-slate-200 px-3 py-2">{t('Student ID')}</th>
                          <th className="border-b border-slate-200 px-3 py-2">{t('Present')}</th>
                          <th className="border-b border-slate-200 px-3 py-2">{t('Absent')}</th>
                          <th className="border-b border-slate-200 px-3 py-2">{t('Late')}</th>
                          <th className="border-b border-slate-200 px-3 py-2">{t('Excused')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(Array.isArray(report.summary?.students) ? report.summary.students : []).map((student) => <tr key={student.studentId} className="odd:bg-white even:bg-slate-50/60">
                          <td className="border-b border-slate-100 px-3 py-2 font-medium text-slate-900">{student.fullName}</td>
                          <td className="border-b border-slate-100 px-3 py-2">{student.studentCode || student.studentId}</td>
                          <td className="border-b border-slate-100 px-3 py-2">{displayCount(student.presentDays)}</td>
                          <td className="border-b border-slate-100 px-3 py-2">{displayCount(student.absentDays)}</td>
                          <td className="border-b border-slate-100 px-3 py-2">{displayCount(student.lateDays)}</td>
                          <td className="border-b border-slate-100 px-3 py-2">{displayCount(student.excusedDays)}</td>
                        </tr>)}
                        {!report.summary?.students?.length && <tr><td colSpan={6} className="px-3 py-5 text-center text-slate-500">{t('No students are included in this report.')}</td></tr>}
                      </tbody>
                    </table>
                  </div>}
                </article>
              })}
            </div>}

      {canEditAttendance && <section className="space-y-3" aria-label={t('Attendance record view')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">{t('Review and correct saved records for your assigned section.')}</p>
          <nav className="flex flex-wrap gap-2" aria-label={t('Attendance table period')}>
            {[
              ['Monthly', 'Month view'],
              ['Semester', 'Full semester view'],
            ].map(([value, label]) => <button
              key={value}
              type="button"
              onClick={() => setDetailReportType(value)}
              aria-pressed={detailReportType === value}
              className={`rounded-md px-3 py-2 text-sm font-semibold ${detailReportType === value ? 'bg-primary-800 text-white' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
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
    </section>
  )
}
