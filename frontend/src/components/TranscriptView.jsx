import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { ArrowLeft, ChevronDown, Download, GraduationCap } from 'lucide-react'
import { toastApiError } from '../utils/toast.jsx'
import Button from './ui/Button.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { SchoolAddress, SchoolMark, useSchoolProfile } from './SchoolIdentity.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const TRANSCRIPT_GRADES = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']
const TRANSCRIPT_SUBJECTS = [
  'Amharic',
  'English',
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'Geography',
  'History',
  'Civics & Ethical',
  'Information Technology',
  'H.P.E / Sport',
  'Economics',
  'Agriculture',
]

const normalizeSemester = (semester) => String(semester || '')
  .trim()
  .replace(/^(?:term|semister)\s*/i, 'Semester ')
  .toLowerCase()

const transcriptNumber = (value) => {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}
const formatTranscriptMark = (mark) => {
  const number = transcriptNumber(mark)
  return number === null ? '' : number.toFixed(2)
}
const formatEthiopianDate = (value) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-u-ca-ethiopic-nu-latn', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(date)
  const dateParts = Object.fromEntries(parts.map(({ type, value: partValue }) => [type, partValue]))
  return `${dateParts.day}/${dateParts.month}/${dateParts.year}`
}

function TranscriptImage({ src, alt, className, fallback = null }) {
  const [failed, setFailed] = useState(false)
  const imageUrl = typeof src === 'string' ? src.trim() : ''
  const isAllowedUrl = /^(?:https?:\/\/|\/(?!\/)|\.{1,2}\/)/i.test(imageUrl)
  if (!imageUrl || !isAllowedUrl || failed) return fallback
  return <img src={imageUrl} alt={alt} className={className} onError={() => setFailed(true)} />
}

function getStudentAge(dateOfBirth) {
  if (!dateOfBirth) return ''
  const date = new Date(dateOfBirth)
  if (Number.isNaN(date.getTime())) return ''
  const today = new Date()
  const birthdayPassed = today.getMonth() > date.getMonth()
    || (today.getMonth() === date.getMonth() && today.getDate() >= date.getDate())
  return today.getFullYear() - date.getFullYear() - (birthdayPassed ? 0 : 1)
}

function RegistrarTranscriptDocument({ school: schoolProfile, student, records, subjectRows, grades, t }) {
  const school = schoolProfile || {}
  const latestRecord = records[0] || {}
  const schoolName = latestRecord.schoolName || school.school_name || t('School')
  const director = latestRecord.approvedByName || latestRecord.principalName || ''
  const approverRole = latestRecord.approvedByRole || 'Principal'
  const seal = latestRecord.stampPath || school.school_stamp_url || school.stamp_path
  const signature = latestRecord.signaturePath || school.principal_signature_url || school.signature_path
  const registrarSignature = latestRecord.registrarSignaturePath || school.registrar_signature_url
  const logo = latestRecord.logoPath || school.logo_path
  const schoolAddress = latestRecord.schoolAddress || school.address
  const schoolRegion = latestRecord.schoolRegion || school.region
  const schoolZone = latestRecord.schoolZone || school.zone
  const schoolWereda = latestRecord.schoolWereda || school.wereda
  const schoolContact = latestRecord.schoolContact || school.contact || school.contact_details
  const approvedAt = latestRecord.approvedAt ? new Date(latestRecord.approvedAt).toLocaleDateString() : '—'
  const printedAt = new Date().toLocaleDateString()
  const infoCell = (label, value, className = '') => (
    <div className={`border-b border-r border-slate-500 px-2 py-1 ${className}`}>
      <strong>{label}</strong> {value || '\u00a0'}
    </div>
  )
  const gradeSummaryValue = (grade, row) => {
    if (row === 'total') return [grade.semester1Total, grade.semester2Total, grade.annualTotal]
    if (row === 'average') return [grade.semester1Average, grade.semester2Average, grade.annualAverage]
    if (row === 'rank') return [grade.semester1Rank, grade.semester2Rank, grade.annualRank]
    if (row === 'gpa') return [grade.semester1?.sgpa, grade.semester2?.sgpa, grade.semester2?.cgpa ?? grade.semester1?.cgpa]
    if (row === 'promotion') return ['', '', grade.promotionStatus]
    return ['', '', '']
  }
  const summaryRows = [
    ['TOTAL', 'total'],
    ['AVERAGE', 'average'],
    ['RANK', 'rank'],
    ['GPA (SGPA / CGPA)', 'gpa'],
    ['PROMOTION STATUS', 'promotion'],
    ['CONDUCT', 'conduct'],
  ]

  const photoFallback = <span className="px-1 text-center text-[7px] font-semibold">STUDENT PHOTO</span>
  const sealFallback = <span className="px-1 text-center text-[7px] font-semibold">SCHOOL SEAL</span>

  return <article className="anrs-transcript-document mx-auto w-full max-w-[1100px] bg-white p-3 text-slate-900">
    <header className="relative flex items-center justify-center border-b border-slate-700 pb-2 text-center">
      <TranscriptImage
        key={`logo-${logo || ''}`}
        src={logo}
        alt={t('School logo')}
        className="absolute left-0 top-0 h-10 w-10 object-contain"
      />
      <div>
        <h1 className="text-sm font-bold uppercase tracking-wide">A.N.R.S. EDUCATION BUREAU</h1>
        <h2 className="mt-1 text-base font-bold uppercase">REGULAR STUDENT TRANSCRIPT</h2>
        <p className="mt-1 text-[9px] font-semibold">{schoolName}{latestRecord.schoolCode || school.school_code ? ` · ${latestRecord.schoolCode || school.school_code}` : ''}</p>
        <p className="text-[8px]">{[schoolAddress, schoolRegion, schoolZone, schoolWereda, schoolContact].filter(Boolean).join(' · ')}</p>
        <p className="mt-1 text-[8px] font-bold text-emerald-800">OFFICIALLY APPROVED · {approverRole} · {approvedAt}</p>
      </div>
      <div className="absolute right-0 top-0 text-[8px]">
        <strong>Serial No.</strong> {student.studentNumber || '__________'}
      </div>
    </header>

    <section className="mt-2 grid grid-cols-12 border-l border-t border-slate-500 text-[8px] leading-tight">
      <div className="col-span-10 grid grid-cols-10">
        {infoCell('SCHOOL:', schoolName, 'col-span-4')}
        {infoCell('ADM. ZONE:', schoolZone, 'col-span-2')}
        {infoCell('TOWN:', schoolWereda, 'col-span-2')}
        {infoCell('TEL. NO:', schoolContact, 'col-span-2')}
        {infoCell('FULL NAME OF THE STUDENT:', student.name, 'col-span-5')}
        {infoCell('P.O. BOX:', school.po_box, 'col-span-2')}
        {infoCell('SEX:', student.sex, 'col-span-1')}
        {infoCell('AGE:', getStudentAge(student.dateOfBirth), 'col-span-2')}
        {infoCell('DATE OF ADMISSION (E.C.):', formatEthiopianDate(student.admissionDate), 'col-span-5')}
        {infoCell('DATE OF LEAVING (E.C.):', '', 'col-span-5')}
        {infoCell('PARENT / GUARDIAN:', student.guardianName, 'col-span-5')}
        {infoCell('STUDENT ADDRESS:', student.address, 'col-span-5')}
      </div>
      <div className="col-span-2 row-span-4 grid grid-rows-2">
        <div className="flex min-h-12 items-center justify-center border-b border-r border-slate-500">
          <TranscriptImage
            key={`photo-${student.photoUrl || ''}`}
            src={student.photoUrl}
            alt={t('Student photo')}
            className="h-full max-h-20 w-full object-cover"
            fallback={photoFallback}
          />
        </div>
        <div className="flex min-h-12 items-center justify-center border-b border-r border-slate-500">
          <TranscriptImage
            key={`seal-${seal || ''}`}
            src={seal}
            alt={t('Official school stamp')}
            className="h-full max-h-20 w-full object-contain p-1"
            fallback={sealFallback}
          />
        </div>
      </div>
    </section>

    <table className="anrs-transcript-table mt-2 w-full table-fixed border-collapse text-center text-[7px] leading-tight">
      <colgroup>
        <col className="w-[5%]" />
        <col className="w-[21%]" />
        {TRANSCRIPT_GRADES.flatMap((grade) => [0, 1, 2].map((semester) => <col key={`${grade}-${semester}`} className="w-[5.8%]" />))}
        <col className="w-[4%]" />
      </colgroup>
      <thead>
        <tr>
          <th rowSpan={2} className="border border-slate-700 px-1 py-1">No.</th>
          <th rowSpan={2} className="border border-slate-700 px-1 py-1">SUBJECT</th>
          {grades.map((grade) => <th key={grade.gradeLevel} colSpan={3} className="border border-slate-700 px-1 py-1">
            {grade.gradeLevel} SEC {grade.sectionName || '\u00a0'}{grade.stream ? ` · ${grade.stream}` : ''}<br />
            YEAR {grade.academicYear || '\u00a0'}<br />
            SEMESTER
          </th>)}
          <th rowSpan={2} className="border border-slate-700 px-1 py-1">Remark</th>
        </tr>
        <tr>
          {grades.flatMap((grade) => [
            <th key={`${grade.gradeLevel}-sem1`} className="border border-slate-700 px-1 py-1">I</th>,
            <th key={`${grade.gradeLevel}-sem2`} className="border border-slate-700 px-1 py-1">II</th>,
            <th key={`${grade.gradeLevel}-average`} className="border border-slate-700 px-1 py-1">Average</th>,
          ])}
        </tr>
      </thead>
      <tbody>
        {subjectRows.map((subject, index) => {
          const subjectMarks = grades.map((grade) => {
            const first = subject ? grade.findMark(grade.semester1, subject) : null
            const second = subject ? grade.findMark(grade.semester2, subject) : null
            return first !== null && second !== null ? (Number(first) + Number(second)) / 2 : first ?? second
          }).filter((mark) => mark !== null)
          const subjectRemark = subjectMarks.length
            ? subjectMarks.every((mark) => mark >= 50) ? 'PASS' : 'FAIL'
            : ''
          return <tr key={subject || `blank-${index}`}>
            <td className="border border-slate-600 px-1 py-1">{index + 1}</td>
            <td className="border border-slate-600 px-1 py-1 text-left uppercase">{subject || '\u00a0'}</td>
            {grades.flatMap((grade) => {
              const first = subject ? grade.findMark(grade.semester1, subject) : null
              const second = subject ? grade.findMark(grade.semester2, subject) : null
              const average = first !== null && second !== null ? (Number(first) + Number(second)) / 2 : null
              return [
                <td key={`${grade.gradeLevel}-${index}-1`} className="border border-slate-600 px-1 py-1">{formatTranscriptMark(first) || '\u00a0'}</td>,
                <td key={`${grade.gradeLevel}-${index}-2`} className="border border-slate-600 px-1 py-1">{formatTranscriptMark(second) || '\u00a0'}</td>,
                <td key={`${grade.gradeLevel}-${index}-av`} className="border border-slate-600 px-1 py-1">{formatTranscriptMark(average) || '\u00a0'}</td>,
              ]
            })}
            <td className="border border-slate-600 px-1 py-1">{subjectRemark || '\u00a0'}</td>
          </tr>
        })}
        {summaryRows.map(([label, row]) => <tr key={row}>
          <th colSpan={2} className="border border-slate-700 px-1 py-1 text-left">{label}</th>
          {grades.flatMap((grade) => gradeSummaryValue(grade, row).map((value, index) => {
            const displayValue = row === 'rank' ? transcriptNumber(value)?.toString()
              : row === 'promotion' ? value
                : formatTranscriptMark(value)
            return <td key={`${grade.gradeLevel}-${row}-${index}`} className="border border-slate-600 px-1 py-1">{displayValue || '\u00a0'}</td>
          }))}
          <td className="border border-slate-600 px-1 py-1">&nbsp;</td>
        </tr>)}
      </tbody>
    </table>

    <section className="mt-2 space-y-1 text-[8px] leading-snug">
      <p><strong>IMPORTANT</strong> 1. This transcript prepared by ____________________ sign __________ date __________</p>
      <p>1. The student’s academic record shows he/she has ____________________________________</p>
      <p>2. This transcript is valid only when it has no alteration or erasures and bears the seal of the school on the photograph.</p>
      <p className="font-bold text-emerald-800">APPROVED BY {approverRole.toUpperCase()}: {director || '—'} · APPROVAL DATE: {approvedAt} · PRINT DATE: {printedAt}</p>
    </section>
    <p className="mt-2 text-[8px]">HOMEROOM / UNIT LEADER: {latestRecord.homeroomTeacherName || '________________'} &nbsp; SIGNATURE: __________________ &nbsp; DATE: __________</p>
    <p className="mt-1 text-[8px]">PARENT / GUARDIAN: {student.guardianName || '________________'} &nbsp; SIGNATURE: __________________ &nbsp; DATE: __________</p>
    <footer className="mt-4 grid min-h-12 grid-cols-3 items-end gap-3 text-center text-[9px]">
      <div className="flex h-12 w-12 items-center justify-center">
        <TranscriptImage
          key={`footer-seal-${seal || ''}`}
          src={seal}
          alt={t('Official school stamp')}
          className="h-12 w-12 object-contain"
          fallback={sealFallback}
        />
      </div>
      <div className="min-w-52">
        <TranscriptImage
          key={`registrar-signature-${registrarSignature || ''}`}
          src={registrarSignature}
          alt={t('Registrar digital signature')}
          className="mx-auto h-8 max-w-32 object-contain"
        />
        <p className="mt-1 border-t border-slate-700 pt-1 font-semibold">{t('Registrar')}</p>
        <p className="font-bold uppercase">REGISTRAR SIGNATURE</p>
      </div>
      <div className="min-w-52">
        <TranscriptImage
          key={`signature-${signature || ''}`}
          src={signature}
          alt={t('{role} digital signature', { role: t(approverRole) })}
          className="mx-auto h-8 max-w-32 object-contain"
        />
        <p className="mt-1 border-t border-slate-700 pt-1 font-semibold">{director || '\u00a0'}</p>
        <p className="font-bold uppercase">{approverRole.toUpperCase()} NAME AND SIGNATURE</p>
      </div>
    </footer>
  </article>
}

export default function TranscriptView({ onBack, registrarMode = false }) {
  const { t } = useTranslation()
  const school = useSchoolProfile()
  const [requestedId, setRequestedId] = useState('')
  const [requestedAcademicYear, setRequestedAcademicYear] = useState('')
  const [academicYears, setAcademicYears] = useState([])
  const [selectedAcademicYear, setSelectedAcademicYear] = useState('')
  const [studentSearch, setStudentSearch] = useState('')
  const [students, setStudents] = useState([])
  const [studentSearchLoading, setStudentSearchLoading] = useState(false)
  const [selectedStudentId, setSelectedStudentId] = useState('')
  const [transcriptStudent, setTranscriptStudent] = useState(null)
  const [transcriptSchool, setTranscriptSchool] = useState(null)
  const [records, setRecords] = useState([])
  const [loading, setLoading] = useState(!registrarMode)
  const [openPeriods, setOpenPeriods] = useState([])
  const [accessError, setAccessError] = useState('')

  useEffect(() => {
    if (!registrarMode) return undefined
    let active = true
    const name = studentSearch.trim()
    setStudentSearchLoading(Boolean(name))
    const timeout = window.setTimeout(async () => {
      const params = {}
      if (selectedAcademicYear) params.academicYear = selectedAcademicYear
      if (name) params.name = name
      try {
        const { data } = await axios.get('/api/registrar/transcripts/search', {
          headers: { Authorization: 'Bearer ' + readSessionToken() },
          params,
        })
        if (!active) return
        const availableYears = Array.isArray(data?.academicYears) ? data.academicYears : []
        setAcademicYears(availableYears)
        if (!academicYears.length && !selectedAcademicYear && availableYears.length) {
          setSelectedAcademicYear(String(availableYears[0].id))
        }
        setStudents(name && Array.isArray(data?.students) ? data.students : [])
      } catch (error) {
        if (!active) return
        setStudents([])
        toastApiError(error, 'Unable to search transcript records.', t)
      } finally {
        if (active) setStudentSearchLoading(false)
      }
    }, name ? 250 : 0)
    return () => {
      active = false
      window.clearTimeout(timeout)
    }
  }, [registrarMode, academicYears.length, selectedAcademicYear, studentSearch, t])

  useEffect(() => {
    let active = true
    if (registrarMode && !requestedId) {
      setLoading(false)
      setRecords([])
      setTranscriptStudent(null)
      setTranscriptSchool(null)
      setAccessError('')
      return () => { active = false }
    }
    const url = registrarMode
      ? `/api/registrar/academic-records/${encodeURIComponent(requestedId)}`
      : '/api/student/academic-records'
    setLoading(true)
    axios.get(url, {
      headers: { Authorization: 'Bearer ' + readSessionToken() },
      ...(registrarMode && requestedAcademicYear
        ? { params: { academicYear: requestedAcademicYear } }
        : {}),
    })
      .then(({ data }) => {
        if (!active) return
        const available = Array.isArray(data?.records) ? data.records : []
        setRecords(available)
        setTranscriptStudent(data?.student || null)
        setTranscriptSchool(data?.school || null)
        setAccessError('')
        setOpenPeriods(available.length ? [`${available[0].academicYear}:${available[0].semester}`] : [])
      })
      .catch((error) => {
        if (!active) return
        setRecords([])
        setTranscriptStudent(null)
        setTranscriptSchool(null)
        setAccessError(error.response?.data?.message || '')
        if (error.response?.status !== 404) {
          toastApiError(error, 'Unable to load archived academic records.', t)
        }
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [requestedId, requestedAcademicYear, registrarMode])

  const toggle = (key) => setOpenPeriods((current) => current.includes(key)
    ? current.filter((item) => item !== key) : [...current, key])
  const latest = records[0]
  const archivedSchool = {
    ...school,
    school_name: latest?.schoolName || school.school_name,
    school_code: latest?.schoolCode || school.school_code,
    address: latest?.schoolAddress || school.address,
    region: latest?.schoolRegion || school.region,
    zone: latest?.schoolZone || school.zone,
    wereda: latest?.schoolWereda || school.wereda,
    contact: latest?.schoolContact || school.contact || school.contact_details,
    logo_path: latest?.logoPath || school.logo_path,
    stamp_path: latest?.stampPath || school.school_stamp_url || school.stamp_path,
  }
  const coursesCount = records.reduce((sum, item) => sum + item.subjects.length, 0)
  const transcriptCanPrint = registrarMode ? Boolean(transcriptStudent && records.length) : records.length > 0
  const transcriptSubjectNames = [...TRANSCRIPT_SUBJECTS]
  for (const record of records) {
    for (const subject of record.subjects) {
      if (!transcriptSubjectNames.some((name) => name.toLowerCase() === subject.name.toLowerCase())) {
        transcriptSubjectNames.push(subject.name)
      }
    }
  }
  const transcriptGrades = TRANSCRIPT_GRADES.map((gradeLevel) => {
    const gradeRecords = records.filter((record) => record.gradeLevel === gradeLevel)
    const latestYearId = gradeRecords[0]?.academicYearId
    const latestYearRecords = latestYearId
      ? gradeRecords.filter((record) => Number(record.academicYearId) === Number(latestYearId))
      : gradeRecords
    const semester1 = latestYearRecords.find((record) => normalizeSemester(record.semester) === 'semester 1') || null
    const semester2 = latestYearRecords.find((record) => normalizeSemester(record.semester) === 'semester 2') || null
    const annualStreamConsistent = !['Grade 11', 'Grade 12'].includes(gradeLevel)
      || !semester1 || !semester2
      || Boolean(semester1.stream && semester1.stream === semester2.stream)
    const marksFor = (periodRecord) => periodRecord?.subjects || []
    const findMark = (periodRecord, subject) => (
      transcriptNumber(marksFor(periodRecord)
        .find((item) => String(item.name || '').trim().toLowerCase() === String(subject || '').trim().toLowerCase())
        ?.total100)
    )
    const averageOfMarks = (periodRecord) => {
      const marks = marksFor(periodRecord)
        .map((item) => transcriptNumber(item.total100))
        .filter((mark) => mark !== null)
      return marks.length ? marks.reduce((sum, mark) => sum + mark, 0) / marks.length : null
    }
    const semesterTotal = (periodRecord) => {
      const marks = marksFor(periodRecord)
        .map((item) => transcriptNumber(item.total100))
        .filter((mark) => mark !== null)
      return marks.length ? marks.reduce((sum, mark) => sum + mark, 0) : null
    }
    const annualMarks = (annualStreamConsistent ? transcriptSubjectNames : []).map((subject) => {
      const first = findMark(semester1, subject)
      const second = findMark(semester2, subject)
      return first !== null && second !== null ? (first + second) / 2 : null
    }).filter((mark) => mark !== null)
    const semester1Average = averageOfMarks(semester1)
    const semester2Average = averageOfMarks(semester2)
    const annualAverage = annualMarks.length
      ? annualMarks.reduce((sum, mark) => sum + mark, 0) / annualMarks.length
      : null
    return {
      gradeLevel,
      academicYear: latestYearRecords[0]?.academicYear || '',
      sectionName: latestYearRecords[0]?.sectionName || '',
      stream: [...new Set(latestYearRecords.map((record) => record.stream).filter(Boolean))].join(' / '),
      semester1,
      semester2,
      semester1Total: semesterTotal(semester1),
      semester2Total: semesterTotal(semester2),
      annualTotal: annualMarks.length ? annualMarks.reduce((sum, mark) => sum + mark, 0) : null,
      semester1Average,
      semester2Average,
      annualAverage,
      semester1Rank: semester1?.sectionRank ?? null,
      semester2Rank: semester2?.sectionRank ?? null,
      annualRank: annualStreamConsistent && semester1 && semester2 ? semester2.annualRank ?? null : null,
      promotionStatus: semester2?.promotionStatus || semester1?.promotionStatus || '',
      findMark,
    }
  })
  const transcriptSubjectRows = Array.from(
    { length: Math.max(17, transcriptSubjectNames.length) },
    (_, index) => transcriptSubjectNames[index] || ''
  )
  const download = () => window.print()

  return (
    <div>
      {!registrarMode && <div className="transcript-actions mb-5 flex items-center justify-between gap-3">
        <Button variant="secondary" onClick={onBack}><ArrowLeft className="h-4 w-4" />{t('Back to portal')}</Button>
        {transcriptCanPrint && <Button onClick={download}><Download className="h-4 w-4" />{t('Download Official Transcript PDF')}</Button>}
      </div>}
      {registrarMode && <form className="transcript-actions mb-5 flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault()
        setAccessError('')
        setRequestedId(selectedStudentId)
        setRequestedAcademicYear(selectedAcademicYear)
      }}>
        <label className="block text-sm font-medium text-slate-700">{t('End of academic year')}
          <select value={selectedAcademicYear} onChange={(event) => {
            setSelectedAcademicYear(event.target.value)
            setSelectedStudentId('')
            setStudents([])
            setRequestedId('')
            setRequestedAcademicYearId('')
            setRecords([])
            setTranscriptStudent(null)
            setTranscriptSchool(null)
            setAccessError('')
          }} className="mt-1 h-10 rounded-md border border-slate-300 px-3">
            <option value="">{t('All academic years')}</option>
            {academicYears.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}
          </select>
        </label>
        <label className="relative block min-w-64 text-sm font-medium text-slate-700">{t('Search student by full name')}
          <input
            value={studentSearch}
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={Boolean(studentSearch.trim() && !selectedStudentId)}
            onChange={(event) => {
              setStudentSearch(event.target.value)
              setSelectedStudentId('')
              setStudents([])
              setRequestedId('')
              setRequestedAcademicYearId('')
              setRecords([])
              setTranscriptStudent(null)
              setTranscriptSchool(null)
              setAccessError('')
              setStudentSearchLoading(Boolean(event.target.value.trim()))
            }}
            className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3"
          />
          {studentSearch.trim() && !selectedStudentId && <ul role="listbox" className="absolute left-0 right-0 top-full z-20 max-h-60 overflow-y-auto rounded-md border border-slate-300 bg-white py-1 shadow-lg">
            {students.map((student) => <li key={student.id} role="option" aria-selected={false}>
              <button
                type="button"
                onClick={() => {
                  setSelectedStudentId(String(student.id))
                  setStudentSearch(student.name)
                }}
                className="w-full px-3 py-2 text-left text-sm hover:bg-slate-100"
              >
                <span className="block font-medium">{student.name}</span>
                <span className="block text-xs text-slate-500">
                  {[student.studentNumber, student.gradeLevel ? t(student.gradeLevel) : ''].filter(Boolean).join(' · ')}
                </span>
              </button>
            </li>)}
            {studentSearchLoading && <li className="px-3 py-2 text-sm text-slate-500">{t('Searching students…')}</li>}
            {!studentSearchLoading && !students.length && <li className="px-3 py-2 text-sm text-slate-500">{t('No matching students found.')}</li>}
          </ul>}
        </label>
        <Button type="submit" disabled={!selectedStudentId || loading}>{t('Load transcript')}</Button>
        {transcriptCanPrint && <Button type="button" onClick={download}><Download className="h-4 w-4" />{t('Download Official Transcript PDF')}</Button>}
      </form>}
      {loading ? <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t(registrarMode ? 'Loading transcript…' : 'Loading archived academic records…')}</p>
        : registrarMode
          ? transcriptStudent && records.length
            ? <RegistrarTranscriptDocument
              school={transcriptSchool || school}
              student={transcriptStudent}
              records={records}
              subjectRows={transcriptSubjectRows}
              grades={transcriptGrades}
              t={t}
            />
            : transcriptStudent
              ? <p role="status" className="rounded-md border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">{t('No approved and archived academic results are available. The transcript can be issued after the Registrar archives Principal-approved results.')}</p>
            : accessError ? <p role="alert" className="rounded-md border border-red-200 bg-white p-5 text-sm text-red-700">{t(accessError)}</p> : null
          : !records.length ? <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t(accessError || 'No permanently archived academic records are available.')}</p>
          : <div className="transcript-document">
            <header className="flex items-center gap-4 border-b-2 border-primary-900 pb-5 text-center">
              <SchoolMark school={archivedSchool} />
              <div className="flex-1"><h1 className="text-xl font-bold uppercase tracking-wide">{archivedSchool.school_name || t('School')}</h1><p className="mt-1 text-xs text-slate-600"><SchoolAddress school={archivedSchool} /></p><p className="text-xs text-slate-600">{[archivedSchool.address, archivedSchool.contact].filter(Boolean).join(' · ')}</p><p className="mt-1 text-sm font-semibold">{t('Grade 9–12 Official Transcript')}</p><p className="mt-1 text-xs font-bold text-emerald-800">{t('Officially Approved')} · {t(latest.approvedByRole || 'Principal')} · {latest.approvedAt ? new Date(latest.approvedAt).toLocaleDateString() : '—'}</p></div>
              {archivedSchool.stamp_path && <img src={archivedSchool.stamp_path} alt={t('Official school stamp')} className="h-16 w-16 shrink-0 object-contain" />}
            </header>
            <div className="mt-4 grid grid-cols-1 gap-3 border border-slate-300 p-4 text-sm sm:grid-cols-3">
              <div><p className="text-xs text-slate-500">{t('Student name')}</p><p className="mt-1 font-bold">{latest.studentName}</p></div>
              <div><p className="text-xs text-slate-500">{t('Student ID')}</p><p className="mt-1 font-bold">{latest.studentNumber}</p></div>
              <div><p className="text-xs text-slate-500">{t('Transcript through academic year')}</p><p className="mt-1 font-bold">{academicYears.find((year) => String(year.id) === requestedAcademicYear)?.name || latest.academicYear}</p></div>
              {transcriptStudent?.photoUrl && <div><p className="text-xs text-slate-500">{t('Student photo')}</p><img src={transcriptStudent.photoUrl} alt={t('Student photo')} className="mt-1 h-20 w-16 object-cover" /></div>}
              <div><p className="text-xs text-slate-500">{t('Sex / Age')}</p><p className="mt-1 font-bold">{[transcriptStudent?.sex, getStudentAge(transcriptStudent?.dateOfBirth)].filter(Boolean).join(' / ') || '—'}</p></div>
              <div><p className="text-xs text-slate-500">{t('Admission date')}</p><p className="mt-1 font-bold">{transcriptStudent?.admissionDate ? formatEthiopianDate(transcriptStudent.admissionDate) : '—'}</p></div>
              <div><p className="text-xs text-slate-500">{t('Parent / Guardian')}</p><p className="mt-1 font-bold">{transcriptStudent?.guardianName || '—'}{transcriptStudent?.guardianPhone ? ` · ${transcriptStudent.guardianPhone}` : ''}</p></div>
              <div className="sm:col-span-3"><p className="text-xs text-slate-500">{t('Student address')}</p><p className="mt-1 font-bold">{transcriptStudent?.address || '—'}</p></div>
              <div><p className="text-xs text-slate-500">{t('Grade / Section')}</p><p className="mt-1 font-bold">{t(latest.gradeLevel)} · {t(latest.sectionName)}</p></div>
              <div><p className="text-xs text-slate-500">{t('Homeroom Teacher')}</p><p className="mt-1 font-bold">{latest.homeroomTeacherName || '—'}</p></div>
              <div><p className="text-xs text-slate-500">{t('Registrar')}</p><p className="mt-1 font-bold">{t('Officially archived')}</p></div>
            </div>
            <div className="mt-5 grid grid-cols-3 border border-slate-300 py-4 text-center">
              <div><p className="text-xs text-slate-500">{t('Cumulative GPA')}</p><p className="mt-1 text-xl font-bold">{Number(latest.cgpa).toFixed(2)}</p></div>
              <div><p className="text-xs text-slate-500">{t('Archived courses')}</p><p className="mt-1 text-xl font-bold">{coursesCount}</p></div>
              <div><p className="text-xs text-slate-500">{t('Record periods')}</p><p className="mt-1 text-xl font-bold">{records.length}</p></div>
            </div>
            <section className="space-y-3" aria-label={t('Academic records by year')}>
              {records.map((record) => {
                const key = `${record.academicYear}:${record.semester}`
                const open = openPeriods.includes(key)
                return <article key={key} className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
                  <div className="hidden border-b border-slate-100 px-5 py-3 print:block">
                    <p className="font-bold text-slate-900">{t(record.gradeLevel)} · {t(record.sectionName)}</p>
                    <p className="text-xs text-slate-500">{record.academicYear} · {t(record.semester)}</p>
                  </div>
                  <button type="button" onClick={() => toggle(key)} className="flex w-full items-center gap-3 px-5 py-4 text-left" aria-expanded={open}>
                    <span className="grid h-10 w-10 place-items-center rounded-md bg-primary-50 text-primary-700"><GraduationCap className="h-5 w-5" /></span>
                    <span className="flex-1"><span className="block font-bold text-slate-900">{t(record.gradeLevel)} · {t(record.sectionName)}</span><span className="mt-0.5 block text-xs text-slate-500">{record.academicYear} · {t(record.semester)}</span></span>
                    <span className="hidden text-right sm:block"><span className="block text-xs text-slate-500">{t('SGPA / CGPA')}</span><span className="font-bold text-slate-800">{Number(record.sgpa).toFixed(2)} / {Number(record.cgpa).toFixed(2)}</span></span>
                    <ChevronDown className={`h-5 w-5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
                  </button>
                  <div className={`${open ? 'block' : 'hidden'} print:block border-t border-slate-100`}>
                    <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">{t('Course')}</th><th className="px-5 py-3 text-right">{t('Assessment / 40')}</th><th className="px-5 py-3 text-right">{t('Final / 60')}</th><th className="px-5 py-3 text-right">{t('Total / 100')}</th><th className="px-5 py-3 text-right">{t('Grade point')}</th></tr></thead>
                      <tbody className="divide-y divide-slate-100">{record.subjects.map((subject) => <tr key={subject.name}><td className="px-5 py-4 font-semibold text-slate-800">{t(subject.name)}</td><td className="px-5 py-4 text-right">{Number(subject.assessment40).toFixed(2)}</td><td className="px-5 py-4 text-right">{Number(subject.final60).toFixed(2)}</td><td className="px-5 py-4 text-right font-bold">{Number(subject.total100).toFixed(2)}</td><td className="px-5 py-4 text-right">{Number(subject.gradePoint).toFixed(2)}</td></tr>)}</tbody>
                    </table></div>
                    <div className="flex justify-between border-t border-slate-100 bg-slate-50 px-5 py-3 text-xs"><span>{t('Semester GPA')}</span><strong>{Number(record.sgpa).toFixed(2)}</strong></div>
                  </div>
                </article>
              })}
            </section>
            <div className="mt-12 grid grid-cols-2 gap-5 text-center text-xs sm:grid-cols-4">
              {[
                ['Homeroom Teacher', latest.homeroomTeacherName, null],
                ['Registrar', '', latest.registrarSignaturePath],
                [latest.approvedByRole === 'Vice Principal' ? 'Vice Principal' : 'School Principal', latest.approvedByName || latest.principalName, latest.signaturePath],
              ].map(([label, name, signaturePath]) => <div key={label} className="pt-8">
                {signaturePath && <img src={signaturePath} alt={t('{role} digital signature', { role: t(label) })} className="mx-auto mb-1 h-10 max-w-32 object-contain" />}
                <p className="border-b border-slate-500 pb-1 font-semibold">{name || '\u00a0'}</p>
                <p className="mt-2 font-semibold uppercase">{t(label)}</p>
                <p className="mt-4 border-b border-slate-500 pb-1">&nbsp;</p>
                <p className="mt-1 uppercase">{t('Date')}</p>
              </div>)}
            </div>
            <p className="mt-4 text-xs">{t('Parent / Guardian name and signature')}: {transcriptStudent?.guardianName || '________________'} &nbsp; ____________________ &nbsp; {t('Date')}: __________</p>
            <p className="mt-4 text-right text-xs text-slate-600">{t('Approved: {date}', { date: latest.approvedAt ? new Date(latest.approvedAt).toLocaleDateString() : '—' })} · {t('Printed: {date}', { date: new Date().toLocaleDateString() })}</p>
          </div>}
    </div>
  )
}
