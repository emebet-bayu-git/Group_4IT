import React, { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { BarChart3, Download, Mail, Send } from 'lucide-react'
import { toast } from 'react-hot-toast'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const emptyDispatch = { recipientName: '', recipientOrganization: '', recipientEmail: '' }

function percentage(value) {
  return value == null ? '—' : `${Number(value).toFixed(1)}%`
}

function totalRate(numerator, denominator) {
  return denominator ? Math.round(numerator / denominator * 1000) / 10 : null
}

function reportScopeLabel(scope, t) {
  if (!scope) return ''
  const place = scope.level === 'School'
    ? scope.schoolName || ''
    : scope.level === 'Woreda'
      ? scope.woreda
      : scope.level === 'Zone'
        ? scope.zone
        : scope.region
  return [t(scope.level), place, scope.academicYear, t(scope.semester)].filter(Boolean).join(' · ')
}

export default function SupervisorTotalReportsView({ activeTask = 'overview' }) {
  const { t } = useTranslation()
  const [options, setOptions] = useState({ schools: [], periods: [], supervisor: null, dispatchCount: 0, recentDispatches: [] })
  const [loadingOptions, setLoadingOptions] = useState(true)
  const [reportingLevel, setReportingLevel] = useState('Regional')
  const [region, setRegion] = useState('')
  const [zone, setZone] = useState('')
  const [woreda, setWoreda] = useState('')
  const [schoolId, setSchoolId] = useState('')
  const [academicYear, setAcademicYear] = useState('')
  const [semester, setSemester] = useState('')
  const [report, setReport] = useState(null)
  const [generating, setGenerating] = useState(false)
  const [dispatching, setDispatching] = useState(false)
  const [targetLevel, setTargetLevel] = useState('Regional')
  const [targetZone, setTargetZone] = useState('')
  const [targetWoreda, setTargetWoreda] = useState('')
  const [recipient, setRecipient] = useState(emptyDispatch)
  const [expandedSchoolId, setExpandedSchoolId] = useState(null)
  const generateRef = useRef(null)
  const printRef = useRef(null)
  const dispatchRef = useRef(null)

  useEffect(() => {
    let active = true
    axios.get('/api/supervisor/reports/options', authConfig())
      .then(({ data }) => {
        if (!active) return
        setOptions(data)
        const regions = [...new Set(data.schools.map((school) => school.region).filter(Boolean))]
        setRegion(regions[0] || '')
        setAcademicYear(data.periods[0]?.academicYear || '')
        setSemester(data.periods[0]?.semester || '')
      })
      .catch((error) => {
        if (active) toast.error(t(error.response?.data?.message || 'Unable to load regional report options.'))
      })
      .finally(() => { if (active) setLoadingOptions(false) })
    return () => { active = false }
  }, [t])

  useEffect(() => {
    const target = activeTask === 'generate-total-report'
      ? generateRef.current
      : activeTask === 'report-pdf'
        ? printRef.current
        : activeTask === 'dispatch-reports'
          ? dispatchRef.current
          : null
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [activeTask])

  const regions = useMemo(() => [...new Set(
    options.schools.map((school) => school.region).filter(Boolean)
  )].sort(), [options.schools])
  const zones = useMemo(() => [...new Set(
    options.schools
      .filter((school) => !region || school.region === region)
      .map((school) => school.zone).filter(Boolean)
  )].sort(), [options.schools, region])
  const woredas = useMemo(() => [...new Set(
    options.schools
      .filter((school) => (!region || school.region === region) && (!zone || school.zone === zone))
      .map((school) => school.wereda).filter(Boolean)
  )].sort(), [options.schools, region, zone])
  const filteredSchools = useMemo(() => options.schools.filter((school) => (
    (!region || school.region === region)
    && (!zone || school.zone === zone)
    && (!woreda || school.wereda === woreda)
  )), [options.schools, region, zone, woreda])
  const selectedSchool = options.schools.find((school) => String(school.id) === String(schoolId))
  const summary = report?.totals
  const combinedAttendanceRate = summary
    ? totalRate(summary.presentRecords, summary.attendanceRecords)
    : null
  const combinedPassRate = summary
    ? totalRate(summary.passingStudents, summary.gradedStudents)
    : null
  const dispatchZones = useMemo(() => [...new Set(
    options.schools.filter((school) => school.region === report?.scope.region)
      .map((school) => school.zone).filter(Boolean)
  )].sort(), [options.schools, report?.scope.region])
  const selectedDispatchZone = targetZone || report?.scope.zone || dispatchZones[0] || ''
  const dispatchWoredas = useMemo(() => [...new Set(
    options.schools.filter((school) => school.region === report?.scope.region
      && school.zone === selectedDispatchZone)
      .map((school) => school.wereda).filter(Boolean)
  )].sort(), [options.schools, report?.scope.region, selectedDispatchZone])
  const selectedDispatchWoreda = targetWoreda || report?.scope.woreda || dispatchWoredas[0] || ''

  const generateReport = async (event) => {
    event.preventDefault()
    const requestedSchool = selectedSchool && reportingLevel === 'School'
      ? selectedSchool
      : null
    setGenerating(true)
    setReport(null)
    try {
      const { data } = await axios.post('/api/supervisor/reports/total', {
        level: reportingLevel,
        region,
        zone: ['Zone', 'Woreda', 'School'].includes(reportingLevel) ? zone : '',
        woreda: ['Woreda', 'School'].includes(reportingLevel) ? woreda : '',
        schoolId: reportingLevel === 'School' ? schoolId : '',
        academicYear,
        semester,
      }, authConfig())
      const exactSchool = data.schools.find((school) => String(school.schoolId) === String(schoolId))
      setReport({
        ...data,
        scope: { ...data.scope, schoolName: requestedSchool?.name || exactSchool?.schoolName || '' },
      })
      setTargetLevel(['Regional', 'Zone', 'Woreda'].includes(reportingLevel) ? reportingLevel : 'Regional')
      setTargetZone(data.scope.zone || '')
      setTargetWoreda(data.scope.woreda || '')
      setExpandedSchoolId(null)
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to generate the total report.'))
    } finally {
      setGenerating(false)
    }
  }

  const downloadReport = () => {
    if (!report) return
    window.print()
  }

  const dispatchReport = async (event) => {
    event.preventDefault()
    if (!report) return
    setDispatching(true)
    try {
      const { data } = await axios.post('/api/supervisor/reports/dispatches', {
        targetLevel,
        ...recipient,
        region: report.scope.region,
        zone: targetLevel === 'Regional' ? '' : selectedDispatchZone,
        woreda: targetLevel === 'Woreda' ? selectedDispatchWoreda : '',
        academicYear: report.scope.academicYear,
        semester: report.scope.semester,
      }, authConfig())
      setOptions((current) => ({
        ...current,
        dispatchCount: Number(current.dispatchCount) + 1,
        recentDispatches: [data.dispatch, ...current.recentDispatches].slice(0, 10),
      }))
      setRecipient(emptyDispatch)
      toast.success(t(data.message))
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to record the report dispatch.'))
    } finally {
      setDispatching(false)
    }
  }

  const scopeChanged = (setter) => (event) => {
    setter(event.target.value)
    setReport(null)
  }

  const summaryCards = [
    { label: 'Total Managed Schools', value: summary?.schoolCount ?? '—' },
    { label: 'Total Students (Regional)', value: summary?.enrollment?.toLocaleString() ?? '—' },
    { label: 'Overall Pass Rate', value: percentage(combinedPassRate) },
    { label: 'Dispatched Reports', value: `${options.dispatchCount} (${t('Recorded')})` },
  ]

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t('Supervisor Oversight & Total Report Center')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('Dashboard')} <span className="px-1">›</span> {t('Total Reports')}</p>
      </header>

      {loadingOptions
        ? <p role="status" className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('Loading regional report options…')}</p>
        : <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {summaryCards.map((card) => (
            <section key={card.label} className="rounded-lg border border-slate-200 bg-white p-4 shadow-panel">
              <p className="text-sm text-slate-600">{t(card.label)}</p>
              <p className="mt-1 text-xl font-bold text-slate-900">{card.value}</p>
            </section>
          ))}
        </div>}

      <section ref={generateRef} className="scroll-mt-20 rounded-lg border border-slate-200 bg-white p-5 shadow-panel">
        <h2 className="font-bold text-slate-900">{t('Generate Total Performance & Enrollment Report')}</h2>
        <form className="mt-4 space-y-4" onSubmit={generateReport}>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className="block text-xs font-semibold text-slate-700">
              {t('Reporting Level')}
              <select value={reportingLevel} onChange={(event) => {
                setReportingLevel(event.target.value)
                setReport(null)
              }} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 focus:border-cyan-600 focus:outline-none focus:ring-2 focus:ring-cyan-100">
                {['Regional', 'Zone', 'Woreda', 'School'].map((level) => <option key={level} value={level}>{t(`${level} Level`)}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('Region')}
              <select required value={region} onChange={(event) => {
                setRegion(event.target.value)
                setZone('')
                setWoreda('')
                setSchoolId('')
                setReport(null)
              }} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900">
                <option value="">{t('Choose a region')}</option>
                {regions.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('Zone')}
              <select value={zone} disabled={reportingLevel === 'Regional'} onChange={(event) => {
                setZone(event.target.value)
                setWoreda('')
                setSchoolId('')
                setReport(null)
              }} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 disabled:bg-slate-100">
                <option value="">{t('All Zones')}</option>
                {zones.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('Woreda')}
              <select value={woreda} disabled={!['Woreda', 'School'].includes(reportingLevel)} onChange={(event) => {
                setWoreda(event.target.value)
                setSchoolId('')
                setReport(null)
              }} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 disabled:bg-slate-100">
                <option value="">{t('All Woredas')}</option>
                {woredas.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            {reportingLevel === 'School' && <label className="block text-xs font-semibold text-slate-700">
              {t('School')}
              <select required value={schoolId} onChange={scopeChanged(setSchoolId)} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900">
                <option value="">{t('Choose a school')}</option>
                {filteredSchools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
              </select>
            </label>}
            <label className="block text-xs font-semibold text-slate-700">
              {t('Academic Period')}
              <select required value={JSON.stringify([academicYear, semester])} onChange={(event) => {
                const [yearName, semesterName] = JSON.parse(event.target.value)
                setAcademicYear(yearName)
                setSemester(semesterName)
                setReport(null)
              }} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900">
                {options.periods.map((period) => {
                  const key = JSON.stringify([period.academicYear, period.semester])
                  return <option key={key} value={key}>{period.academicYear} · {t(period.semester)}</option>
                })}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={generating || loadingOptions || !region || !academicYear || !semester} className="inline-flex items-center gap-2 rounded-md bg-[#00AEEF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#008CC2] disabled:cursor-not-allowed disabled:opacity-60">
              <BarChart3 className="h-4 w-4" />{generating ? t('Generating…') : t('Generate Total Report')}
            </button>
            <button type="button" ref={printRef} onClick={downloadReport} disabled={!report} className="inline-flex items-center gap-2 rounded-md bg-[#0F2A5E] px-4 py-2 text-sm font-semibold text-white hover:bg-primary-800 disabled:cursor-not-allowed disabled:opacity-50">
              <Download className="h-4 w-4" />{t('Download PDF Report')}
            </button>
            <button type="button" onClick={() => dispatchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} disabled={!report} className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">
              <Send className="h-4 w-4" />{t('Send Report')}
            </button>
          </div>
        </form>
      </section>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,0.8fr)]">
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
          <div className="border-b border-slate-200 p-5">
            <h2 className="font-bold text-slate-900">{t('Consolidated Regional Schools & Woreda Summary')}</h2>
            {report && <p className="mt-1 text-sm text-slate-500">{reportScopeLabel(report.scope, t)}</p>}
          </div>
          {!report
            ? <p className="p-5 text-sm text-slate-500">{t('Generate a report to view enrollment, attendance, and pass/fail totals.')}</p>
            : <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead className="bg-slate-50 text-slate-700">
                  <tr>{['Zone', 'Woreda', 'School Name', 'Total Students', 'Active Teachers', 'Attendance Rate', 'Pass Rate', 'Status', 'Actions'].map((heading) => <th key={heading} className="px-3 py-3 font-semibold">{t(heading)}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.schools.map((school) => {
                    const passRate = totalRate(Number(school.passingStudents), Number(school.gradedStudents))
                    const attendanceRate = totalRate(Number(school.presentRecords), Number(school.attendanceRecords))
                    const expanded = String(expandedSchoolId) === String(school.schoolId)
                    return <React.Fragment key={school.schoolId}>
                      <tr>
                        <td className="px-3 py-3">{school.zone || '—'}</td>
                        <td className="px-3 py-3">{school.wereda || '—'}</td>
                        <td className="px-3 py-3 font-medium text-slate-900">
                          <span className="flex items-center gap-2">
                            {school.logoPath && <img src={school.logoPath} alt="" className="h-7 w-7 rounded object-contain" />}
                            <span>{school.schoolName}</span>
                            {school.stampPath && <img src={school.stampPath} alt={t('Official school stamp')} title={t('Official school stamp')} className="h-7 w-7 object-contain" />}
                          </span>
                        </td>
                        <td className="px-3 py-3">{Number(school.enrollment).toLocaleString()}</td>
                        <td className="px-3 py-3">{Number(school.activeTeachers).toLocaleString()}</td>
                        <td className="px-3 py-3">{percentage(attendanceRate)}</td>
                        <td className="px-3 py-3">{percentage(passRate)}</td>
                        <td className="px-3 py-3"><span className={`rounded-full px-2 py-1 font-semibold ${Number(school.gradedStudents) ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{t(Number(school.gradedStudents) ? 'Verified' : 'No approved results')}</span></td>
                        <td className="px-3 py-3"><button type="button" aria-expanded={expanded} onClick={() => setExpandedSchoolId(expanded ? null : school.schoolId)} className="rounded border border-slate-300 px-2 py-1 font-semibold text-slate-700 hover:bg-slate-50">{t(expanded ? 'Hide Details' : 'View Details')}</button></td>
                      </tr>
                      {expanded && <tr><td colSpan="9" className="bg-slate-50 px-4 py-3 text-slate-700">
                        {t('Enrollment')}: {Number(school.enrollment).toLocaleString()} · {t('Attendance records')}: {Number(school.attendanceRecords).toLocaleString()} · {t('Present')}: {Number(school.presentRecords).toLocaleString()} · {t('Passing students')}: {Number(school.passingStudents).toLocaleString()} · {t('Failing students')}: {Number(school.gradedStudents - school.passingStudents).toLocaleString()}
                      </td></tr>}
                    </React.Fragment>
                  })}
                  {!report.schools.length && <tr><td colSpan="9" className="px-4 py-8 text-center text-sm text-slate-500">{t('No active schools match these filters.')}</td></tr>}
                </tbody>
              </table>
            </div>}
          {summary && <div className="grid gap-3 border-t border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-3">
            <p><span className="text-slate-500">{t('Enrollment')}:</span> <strong>{summary.enrollment.toLocaleString()}</strong></p>
            <p><span className="text-slate-500">{t('Pass / Fail')}:</span> <strong>{summary.passingStudents.toLocaleString()} / {summary.failingStudents.toLocaleString()}</strong></p>
            <p><span className="text-slate-500">{t('Attendance')}:</span> <strong>{percentage(combinedAttendanceRate)}</strong></p>
          </div>}
        </section>

        <section ref={dispatchRef} className="scroll-mt-20 rounded-lg border border-slate-200 bg-white p-5 shadow-panel">
          <h2 className="font-bold text-slate-900">{t('Official Dispatch & PDF Export Status')}</h2>
          <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-900">{t('Export Preview & Signatory')}</p>
            {report
              ? <div className="mt-2 flex items-center justify-between gap-3">
                <div className="text-xs text-slate-600">
                  <p>{t('Active Supervisor Signature')}: {report.supervisor?.name || options.supervisor?.name || '—'}</p>
                  <p className="mt-1">{report.supervisor?.signatureUrl ? t('Verified via My Profile') : t('Signature not uploaded')}</p>
                </div>
                {report.supervisor?.signatureUrl && <img src={report.supervisor.signatureUrl} alt={t('{name} digital signature', { name: report.supervisor.name })} className="h-10 max-w-24 object-contain" />}
              </div>
              : <p className="mt-2 text-xs text-slate-500">{t('Generate a report to preview its current signatory.')}</p>}
            <p className="mt-2 text-xs text-slate-600">{t('Official school logos and stamps are loaded from School Admin settings.')}</p>
          </div>

          <form onSubmit={dispatchReport} className="mt-4 space-y-3">
            <label className="block text-xs font-semibold text-slate-700">
              {t('Dispatch recipient level')}
              <select value={targetLevel} onChange={(event) => setTargetLevel(event.target.value)} disabled={!report} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 disabled:bg-slate-100">
                {['Regional', 'Zone', 'Woreda'].map((level) => <option key={level} value={level}>{t(`${level} Education Office`)}</option>)}
              </select>
            </label>
            {targetLevel !== 'Regional' && <label className="block text-xs font-semibold text-slate-700">
              {t('Recipient zone')}
              <select value={selectedDispatchZone} onChange={(event) => {
                setTargetZone(event.target.value)
                setTargetWoreda('')
              }} required disabled={!dispatchZones.length} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 disabled:bg-slate-100">
                {dispatchZones.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>}
            {targetLevel === 'Woreda' && <label className="block text-xs font-semibold text-slate-700">
              {t('Recipient woreda')}
              <select value={selectedDispatchWoreda} onChange={(event) => {
                setTargetWoreda(event.target.value)
              }} required disabled={!dispatchWoredas.length} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 disabled:bg-slate-100">
                {dispatchWoredas.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>}
            <label className="block text-xs font-semibold text-slate-700">
              {t('Recipient name')}
              <input required maxLength="150" value={recipient.recipientName} onChange={(event) => setRecipient({ ...recipient, recipientName: event.target.value })} disabled={!report} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 px-3 text-sm font-normal text-slate-900 disabled:bg-slate-100" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('Recipient organization')}
              <input required maxLength="200" value={recipient.recipientOrganization} onChange={(event) => setRecipient({ ...recipient, recipientOrganization: event.target.value })} disabled={!report} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 px-3 text-sm font-normal text-slate-900 disabled:bg-slate-100" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('Recipient email (optional)')}
              <input type="email" maxLength="254" value={recipient.recipientEmail} onChange={(event) => setRecipient({ ...recipient, recipientEmail: event.target.value })} disabled={!report} className="mt-1.5 block h-10 w-full rounded-md border border-slate-300 px-3 text-sm font-normal text-slate-900 disabled:bg-slate-100" />
            </label>
            <p className="text-xs leading-5 text-slate-500">{t('Dispatches are recorded for audit. External email delivery is not configured.')}</p>
            <button type="submit" disabled={!report || dispatching || (targetLevel !== 'Regional' && !selectedDispatchZone) || (targetLevel === 'Woreda' && !selectedDispatchWoreda)} className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
              <Mail className="h-4 w-4" />{dispatching ? t('Recording…') : t('Record Official Dispatch')}
            </button>
          </form>

          <div className="mt-5 border-t border-slate-200 pt-4">
            <h3 className="text-sm font-semibold text-slate-900">{t('Recent Dispatches')}</h3>
            {options.recentDispatches.length
              ? <ul className="mt-2 space-y-2">
                {options.recentDispatches.map((item) => <li key={item.id} className="rounded-md border border-slate-200 p-2 text-xs">
                  <p className="font-semibold text-slate-800">{t(`${item.targetLevel} Education Office`)} · {item.recipientOrganization}</p>
                  <p className="mt-1 text-slate-500">{item.recipientName}{item.recipientEmail ? ` · ${item.recipientEmail}` : ''}</p>
                  <p className="mt-1 text-slate-500">{t(item.deliveryStatus)} · {new Date(item.createdAt).toLocaleString()}</p>
                </li>)}
              </ul>
              : <p className="mt-2 text-xs text-slate-500">{t('No reports have been dispatched yet.')}</p>}
          </div>
        </section>
      </div>

      {report && <article className="supervisor-report-print">
        <header className="border-b-2 border-slate-800 pb-4">
          <div className="flex items-center justify-between gap-6">
            {report.schools[0]?.logoPath && <img src={report.schools[0].logoPath} alt="" className="h-16 w-16 object-contain" />}
            <div className="flex-1 text-center">
              <h1 className="text-xl font-bold uppercase">{report.scope.level === 'School' ? report.scope.schoolName : t('Amhara Region Secondary Schools')}</h1>
              <p className="mt-1 text-sm font-semibold">{t('Total Performance & Enrollment Report')}</p>
              <p className="mt-1 text-xs">{reportScopeLabel(report.scope, t)}</p>
              <p className="mt-1 text-xs">{t('Generated')}: {new Date(report.generatedAt).toLocaleString()}</p>
            </div>
            {report.schools[0]?.stampPath && <img src={report.schools[0].stampPath} alt={t('Official school stamp')} className="h-16 w-16 object-contain" />}
          </div>
        </header>
        <div className="mt-4 grid grid-cols-4 gap-3 text-sm">
          <p>{t('Managed schools')}: <strong>{summary.schoolCount}</strong></p>
          <p>{t('Enrollment')}: <strong>{summary.enrollment.toLocaleString()}</strong></p>
          <p>{t('Pass rate')}: <strong>{percentage(combinedPassRate)}</strong></p>
          <p>{t('Attendance rate')}: <strong>{percentage(combinedAttendanceRate)}</strong></p>
        </div>
        <table className="mt-5 w-full border-collapse text-xs">
          <thead><tr>{['Zone', 'Woreda', 'School Name', 'Students', 'Teachers', 'Attendance', 'Pass', 'Fail', 'Official Stamp'].map((heading) => <th key={heading} className="border border-slate-400 px-2 py-2 text-left">{t(heading)}</th>)}</tr></thead>
          <tbody>{report.schools.map((school) => (
            <tr key={school.schoolId}>
              <td className="border border-slate-300 px-2 py-2">{school.zone || '—'}</td>
              <td className="border border-slate-300 px-2 py-2">{school.wereda || '—'}</td>
              <td className="border border-slate-300 px-2 py-2"><span className="flex items-center gap-2">{school.logoPath && <img src={school.logoPath} alt="" className="h-6 w-6 object-contain" />}{school.schoolName}</span></td>
              <td className="border border-slate-300 px-2 py-2">{Number(school.enrollment).toLocaleString()}</td>
              <td className="border border-slate-300 px-2 py-2">{Number(school.activeTeachers).toLocaleString()}</td>
              <td className="border border-slate-300 px-2 py-2">{percentage(totalRate(Number(school.presentRecords), Number(school.attendanceRecords)))}</td>
              <td className="border border-slate-300 px-2 py-2">{Number(school.passingStudents).toLocaleString()}</td>
              <td className="border border-slate-300 px-2 py-2">{Number(school.gradedStudents - school.passingStudents).toLocaleString()}</td>
              <td className="border border-slate-300 px-2 py-2 text-center">{school.stampPath ? <img src={school.stampPath} alt={t('Official school stamp')} className="mx-auto h-8 w-8 object-contain" /> : '—'}</td>
            </tr>
          ))}</tbody>
        </table>
        <footer className="mt-8 flex items-end justify-between gap-8 border-t border-slate-400 pt-4 text-xs">
          <div>
            <p>{t('Active Supervisor')}: {report.supervisor?.name || '—'}</p>
            <p className="mt-2">{report.supervisor?.signatureUrl ? <img src={report.supervisor.signatureUrl} alt={t('{name} digital signature', { name: report.supervisor.name })} className="h-12 max-w-40 object-contain" /> : t('Signature not uploaded')}</p>
            <p className="mt-1 border-t border-slate-500 pt-1">{t('Supervisor Signature')}</p>
          </div>
          <p>{t('Official school logos and stamps are sourced from School Admin settings.')}</p>
        </footer>
      </article>}
    </div>
  )
}
