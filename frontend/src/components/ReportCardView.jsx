import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { ArrowLeft, Printer } from 'lucide-react'
import { toast } from 'react-hot-toast'
import Button from './ui/Button.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { SchoolAddress, SchoolMark, useSchoolProfile } from './SchoolIdentity.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { isFailingMark } from '../../../shared/promotionRules.js'
import { formatAbsentDays } from '../utils/academicCardAttendance.js'
import { formatAcademicPeriodEc, formatAcademicYearEc } from '../utils/academicYearFormat.js'

const authConfig = () => ({ headers: { Authorization: 'Bearer ' + readSessionToken() } })
const displayReportMark = (value) => value === null || value === undefined || !Number.isFinite(Number(value))
  ? '—'
  : Number(value).toFixed(2)
const isSemester = (semester, number) => {
  const normalized = String(semester || '').toLowerCase().replace(/[\s_-]/g, '')
  return [`semester${number}`, `sem${number}`, `term${number}`, `semister${number}`].includes(normalized)
}

function OfficialSchoolHeader({ school, name, stampPath, t }) {
  const officialSchool = { ...school, school_name: name || school.school_name }
  return (
    <header className="flex items-center gap-4 border-b-2 border-primary-900 pb-5">
      <SchoolMark school={officialSchool} />
      <div className="flex-1 text-center">
        <h1 className="text-xl font-bold uppercase tracking-wide sm:text-2xl">{officialSchool.school_name || t('School')}</h1>
        <p className="mt-1 text-xs text-slate-600"><SchoolAddress school={school} /></p>
        {(officialSchool.school_code || officialSchool.contact) && <p className="mt-1 text-xs text-slate-600">{[officialSchool.school_code && `${t('School code')}: ${officialSchool.school_code}`, officialSchool.contact].filter(Boolean).join(' · ')}</p>}
        <p className="mt-1 text-xs text-slate-600">{t('Annual Report Card')}</p>
      </div>
      {(stampPath || school.stamp_path) && <img src={stampPath || school.stamp_path} alt={t('Official school stamp')} className="h-16 w-16 shrink-0 object-contain" />}
    </header>
  )
}

function SignatureLines({
  approverName,
  approverRole,
  approverSignaturePath,
  registrarName,
  registrarSignaturePath,
  homeroomTeacherName,
  homeroomSignaturePath,
  approvedAt,
  schoolStampPath,
  t,
}) {
  const approverTitle = approverRole === 'Vice Principal' ? 'Vice Principal' : 'School Principal'
  const approvalDate = approvedAt ? new Date(approvedAt).toLocaleDateString() : ''
  return (
    <div className="mt-8 space-y-6 text-xs">
      <p className="border-t border-slate-400 pt-2">{t('Parent / Guardian name and signature')}: ___________________________________________</p>
      <div className="grid grid-cols-2 gap-4 text-center sm:grid-cols-4">
      {[
        ['Homeroom Teacher', homeroomTeacherName, homeroomSignaturePath],
        ['Registrar', registrarName, registrarSignaturePath],
        [approverTitle, approverName, approverSignaturePath],
        ['School Seal', '', schoolStampPath],
      ].map(([label, name, signaturePath]) => (
        <div key={label} className="pt-8">
          {signaturePath && <img src={signaturePath} alt={t('{role} digital signature', { role: t(label) })} className="mx-auto mb-1 h-10 max-w-32 object-contain" />}
          {!signaturePath && label !== 'School Seal' && <p className="mb-1 text-[10px] italic text-slate-500">{t('Signature not uploaded')}</p>}
          <p className="border-b border-slate-500 pb-1 font-semibold">{name || '\u00a0'}</p>
          <p className="mt-2 font-semibold uppercase">{t(label)}</p>
          <p className="mt-4 border-b border-slate-500 pb-1">&nbsp;</p>
          <p className="mt-1 uppercase">{t('Date')}</p>
        </div>
      ))}
      </div>
      <p className="text-right text-[10px] text-slate-600">{t('Approved: {date}', { date: approvalDate || '—' })} · {t('Printed: {date}', { date: new Date().toLocaleDateString() })}</p>
    </div>
  )
}

export default function ReportCardView({ onBack }) {
  const { t } = useTranslation()
  const school = useSchoolProfile()
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    axios.get('/api/student/report-card', authConfig())
      .then(({ data }) => { if (active) setReport(data) })
      .catch((error) => {
        if (active && error.response?.status !== 404) {
          toast.error(t(error.response?.data?.message || 'Unable to load your approved semester results.'))
        }
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [t])

  if (loading) return <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('Loading published semester results…')}</p>
  if (!report) return <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-panel">
    <Button variant="secondary" onClick={onBack}><ArrowLeft className="h-4 w-4" />{t('Back to portal')}</Button>
    <p className="text-sm text-slate-600">{t('No published semester results are available yet.')}</p>
  </section>

  const { student, academicYear, annualReport, signatories = {} } = report
  const semesters = Array.isArray(report.semesters) ? report.semesters : []
  const annualSubjects = Array.isArray(annualReport?.subjects) ? annualReport.subjects : []
  const annualApproval = annualReport?.approval || {}
  const semester1 = semesters.find((semester) => isSemester(semester.semester, 1))
  const semester2 = semesters.find((semester) => isSemester(semester.semester, 2))
  const reportSummaries = [
    { label: 'Semester 1', data: semester1, average: semester1?.average, rank: semester1?.sectionRank, absentDays: semester1?.absentDays },
    { label: 'Semester 2', data: semester2, average: semester2?.average, rank: semester2?.sectionRank, absentDays: semester2?.absentDays },
    { label: 'Full Year / Annual Average', data: annualReport, average: annualReport?.annualAverage, rank: annualReport?.sectionRank, absentDays: annualReport?.absentDays },
  ]
  const reportOfficial = annualReport?.annualAverage !== null
    && annualReport?.annualAverage !== undefined
    && ['approved_by_principal', 'published'].includes(annualApproval.status)
  const printAnnualReport = () => window.print()

  return (
    <div>
      <div className="report-actions mb-5 flex items-center justify-between">
        <Button variant="secondary" onClick={onBack}><ArrowLeft className="h-4 w-4" />{t('Back to portal')}</Button>
        {annualReport && <Button onClick={printAnnualReport}><Printer className="h-4 w-4" />{t('Print / Save Annual Report Card as PDF')}</Button>}
      </div>

      {annualReport && <article className="report-document mx-auto max-w-4xl bg-white px-5 py-8 text-slate-900 shadow-panel sm:px-10 sm:py-10">
        <OfficialSchoolHeader
          school={{
            ...school,
            school_name: annualApproval.schoolName || school.school_name,
            school_code: annualApproval.schoolCode || school.school_code,
            address: annualApproval.schoolAddress || school.address,
            region: annualApproval.schoolRegion || school.region,
            zone: annualApproval.schoolZone || school.zone,
            wereda: annualApproval.schoolWereda || school.wereda,
            contact: annualApproval.schoolContact || school.contact,
            logo_path: school.logo_path,
          }}
          name={annualApproval.schoolName}
          stampPath={school.school_stamp_url || school.stamp_path}
          t={t}
        />
        <div className="mt-5 text-center">
          <h2 className="text-lg font-bold uppercase">{t('Annual Report Card')}</h2>
          <p className="mt-1 text-sm font-semibold text-primary-800">{formatAcademicYearEc(academicYear)}</p>
          <p className={`mt-2 inline-flex rounded-full px-3 py-1 text-xs font-bold ${reportOfficial ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
            {t(reportOfficial ? 'Officially Approved' : 'Pending approval — not an official document')}
          </p>
        </div>
        <dl className="mt-5 grid grid-cols-2 border border-slate-400 text-sm sm:grid-cols-4">
          <div className="border-b border-r border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Student name')}</dt><dd className="mt-1 font-bold">{student.name}</dd></div>
          <div className="border-b border-r border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Student ID')}</dt><dd className="mt-1 font-bold">{student.studentNumber || student.id}</dd></div>
          <div className="border-b border-r border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Grade')}</dt><dd className="mt-1 font-bold">{t(annualReport.gradeLevel || semester2?.gradeLevel || semester1?.gradeLevel || student.gradeLevel)}</dd></div>
          <div className="border-b border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Yearly Average')}</dt><dd className="mt-1 font-bold">{annualReport.annualAverage == null ? '—' : `${displayReportMark(annualReport.annualAverage)}%`}</dd></div>
          <div className="border-b border-r border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Sex')}</dt><dd className="mt-1 font-bold">{t(student.sex || '—')}</dd></div>
          <div className="border-b border-r border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Age')}</dt><dd className="mt-1 font-bold">{student.age ?? '—'}</dd></div>
          <div className="border-b border-r border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Admission date')}</dt><dd className="mt-1 font-bold">{student.admissionDate ? new Date(student.admissionDate).toLocaleDateString() : '—'}</dd></div>
          <div className="border-b border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Date of birth')}</dt><dd className="mt-1 font-bold">{student.dateOfBirth ? new Date(student.dateOfBirth).toLocaleDateString() : '—'}</dd></div>
          <div className="border-b border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Parent / Guardian')}</dt><dd className="mt-1 font-bold">{student.guardianName || '—'}{student.guardianPhone ? ` · ${student.guardianPhone}` : ''}</dd></div>
          <div className="border-r border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Final yearly rank')}</dt><dd className="mt-1 font-bold">{annualReport.sectionRank ?? '—'}</dd></div>
          <div className="border-r border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Promotion status')}</dt><dd className="mt-1 font-bold">{t(annualReport.promotionStatus || '—')}</dd></div>
          <div className="border-r border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Failed subjects')}</dt><dd className="mt-1 font-bold">{annualReport.promotionStatus ? annualReport.failedSubjectCount : '—'}</dd></div>
          <div className="col-span-2 border-t border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Class / Section')}</dt><dd className="mt-1 font-bold">{t(annualReport.sectionName || semester2?.sectionName || semester1?.sectionName || '—')}{annualReport.stream ? ` · ${t(annualReport.stream)}` : ''}</dd></div>
          <div className="col-span-2 border-t border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Address')}</dt><dd className="mt-1 font-bold">{student.address || '—'}</dd></div>
          {student.photoUrl && <div className="border-t border-slate-300 p-3"><dt className="text-xs font-semibold uppercase text-slate-500">{t('Student photo')}</dt><dd className="mt-1"><img src={student.photoUrl} alt={t('Student photo')} className="h-20 w-16 object-cover" /></dd></div>}
        </dl>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse border border-slate-400 text-sm">
            <thead className="bg-primary-900 text-white"><tr>
              <th className="border border-slate-400 px-3 py-2 text-left">{t('Reporting period')}</th>
              <th className="border border-slate-400 px-3 py-2 text-center">{t('Total')}</th>
              <th className="border border-slate-400 px-3 py-2 text-center">{t('Average (%)')}</th>
              <th className="border border-slate-400 px-3 py-2 text-center">{t('Absent days')}</th>
              <th className="border border-slate-400 px-3 py-2 text-center">{t('Failed subjects')}</th>
              <th className="border border-slate-400 px-3 py-2 text-center">{t('Section rank')}</th>
              <th className="border border-slate-400 px-3 py-2 text-center">{t('Promotion status')}</th>
            </tr></thead>
            <tbody>{reportSummaries.map(({ label, data, average, rank, absentDays }) => (
              <tr key={label}>
                <th className="border border-slate-300 px-3 py-2 text-left">{t(label)}</th>
                <td className="border border-slate-300 px-3 py-2 text-center">{displayReportMark(data?.total)}</td>
                <td className="border border-slate-300 px-3 py-2 text-center">{average == null ? '—' : `${displayReportMark(average)}%`}</td>
                <td className="border border-slate-300 px-3 py-2 text-center">{formatAbsentDays(absentDays)}</td>
                <td className="border border-slate-300 px-3 py-2 text-center">{data?.failedSubjectCount ?? '—'}</td>
                <td className="border border-slate-300 px-3 py-2 text-center">{rank ?? '—'}</td>
                <td className="border border-slate-300 px-3 py-2 text-center">{data?.promotionStatus ? t(data.promotionStatus) : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse border border-slate-400 text-sm">
            <thead className="bg-primary-900 text-white"><tr>
              <th className="border border-slate-400 px-3 py-2 text-left">{t('Subject')}</th>
              <th className="border border-slate-400 px-3 py-2 text-center">{t('Sem 1')}</th>
              <th className="border border-slate-400 px-3 py-2 text-center">{t('Sem 2')}</th>
              <th className="border border-slate-400 px-3 py-2 text-center">{t('Avg')}</th>
            </tr></thead>
            <tbody>{annualSubjects.map((subject) => <tr key={subject.subjectId ?? subject.name}>
              <td className="border border-slate-300 px-3 py-2.5 font-semibold">{t(subject.name)}</td>
              <td className={`border border-slate-300 px-3 py-2.5 text-center ${isFailingMark(subject.semester1Total) ? 'font-bold text-red-700' : ''}`}>{displayReportMark(subject.semester1Total)}</td>
              <td className={`border border-slate-300 px-3 py-2.5 text-center ${isFailingMark(subject.semester2Total) ? 'font-bold text-red-700' : ''}`}>{displayReportMark(subject.semester2Total)}</td>
              <td className={`border border-slate-300 px-3 py-2.5 text-center font-bold ${isFailingMark(subject.yearlyAverage) ? 'text-red-700' : ''}`}>{displayReportMark(subject.yearlyAverage)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <SignatureLines
          approverName={(annualApproval.approvedByRole === 'Vice Principal'
            ? signatories.vicePrincipal
            : signatories.principal)?.name || ''}
          approverRole={annualApproval.approvedByRole}
          approverSignaturePath={(annualApproval.approvedByRole === 'Vice Principal'
            ? signatories.vicePrincipal
            : signatories.principal)?.signatureUrl}
          registrarName={signatories.registrar?.name || ''}
          registrarSignaturePath={signatories.registrar?.signatureUrl}
          homeroomTeacherName={annualReport.homeroomTeacherName}
          homeroomSignaturePath={annualApproval.homeroomSignaturePath}
          approvedAt={annualApproval.approvedAt}
          schoolStampPath={annualApproval.stampPath}
          t={t}
        />
        {(annualApproval.approvalContext || annualApproval.delegatedByName) && <div className="mt-5 border-t border-slate-300 pt-3 text-right text-xs text-slate-600">
          {annualApproval.approvalContext && <p>{annualApproval.approvalContext}</p>}
          {annualApproval.approvedByName && annualApproval.approvedByRole && <p>{t('Recorded approver: {name} ({role})', {
            name: annualApproval.approvedByName,
            role: t(annualApproval.approvedByRole),
          })}</p>}
          {annualApproval.delegatedByName && <p>{t('Delegated by {name}', { name: annualApproval.delegatedByName })}</p>}
        </div>}
      </article>}

      <section className="report-online-only mt-6 space-y-4" aria-label={t('Approved semester result summaries')}>
        {!annualReport && <p className="rounded-lg border border-primary-200 bg-primary-50 p-4 text-sm text-primary-900">{t('Semester results are for online viewing. The printable Annual Report Card is available after both semesters are archived.')}</p>}
        <h2 className="font-bold text-slate-900">{t('Approved semester result summaries')}</h2>
        {semesters.map((semester) => (
          <article key={semester.semester} className="rounded-lg border border-slate-200 bg-white p-5 shadow-panel">
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div><h3 className="font-bold text-slate-900">{formatAcademicPeriodEc(academicYear, t(semester.semester))}</h3><p className="mt-1 text-sm text-slate-500">{t(semester.gradeLevel)} · {t(semester.sectionName)}{semester.stream ? ` · ${t(semester.stream)}` : ''}</p></div>
              <div className="text-right text-sm"><p>{t('Average')}: <strong>{Number(semester.average).toFixed(2)}%</strong></p><p>{t('Section rank')}: <strong>{semester.sectionRank}</strong></p><p>{t('Failed subjects')}: <strong>{semester.promotionStatus ? semester.failedSubjectCount : '—'}</strong></p><p>{t('Promotion status')}: <strong>{t(semester.promotionStatus || '—')}</strong></p></div>
            </header>
            {(semester.approval?.approvalContext || semester.approval?.delegatedByName) && <p className="mt-2 text-xs text-slate-500">
              {semester.approval.approvalContext}
              {semester.approval.approvedByName && semester.approval.approvedByRole ? ` · ${t('Recorded approver: {name} ({role})', {
                name: semester.approval.approvedByName,
                role: t(semester.approval.approvedByRole),
              })}` : ''}
              {semester.approval.delegatedByName ? ` · ${t('Delegated by {name}', { name: semester.approval.delegatedByName })}` : ''}
            </p>}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[400px] text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2 text-left">{t('Subject')}</th><th className="px-3 py-2 text-right">{t('Total / 100')}</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{semester.results.map((result) => <tr key={result.assignmentId}><td className="px-3 py-2 font-medium">{t(result.subject)}</td><td className={`px-3 py-2 text-right font-semibold ${isFailingMark(result.total100) ? 'text-red-700' : ''}`}>{Number(result.total100).toFixed(2)}</td></tr>)}</tbody>
              </table>
            </div>
          </article>
        ))}
      </section>
    </div>
  )
}
