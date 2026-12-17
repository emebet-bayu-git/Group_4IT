import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { ArrowLeft, Download, Plus, Save, Trash2 } from 'lucide-react'
import { toastApiError } from '../utils/toast.jsx'
import Button from './ui/Button.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useSchoolProfile } from './SchoolIdentity.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicYearEc } from '../utils/academicYearFormat.js'
import {
  buildTranscriptData,
  normalizeTranscriptRecords,
  TRANSCRIPT_GRADES,
  transcriptNumber,
} from '../utils/transcriptData.js'

const formatTranscriptMark = (mark) => {
  const number = transcriptNumber(mark)
  return number === null ? '' : number.toFixed(2)
}
const isPriorTranscriptAttachmentUrl = (value) => typeof value === 'string'
  && /^\/api\/registrar\/prior-school-records\/\d+\/attachment$/.test(value)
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

function getTranscriptCertification(student, records, grades) {
  const status = String(student.academicStatus || '').trim()
  if (status === 'Completed Grade 12') return 'completed Grade 12'
  if (/^Promoted to Grade \d+$/i.test(status)) return status.toLowerCase()
  if (/^Repeating Grade \d+$/i.test(status)) return status.toLowerCase()
  if (status === 'Transferred' || status === 'Transferred Out') return 'transferred out'

  const grade12 = grades.find((grade) => grade.gradeLevel === 'Grade 12')
  if (grade12?.semester2) return 'completed Grade 12'

  const latestPromotion = records.find((record) => record.promotionStatus)
  if (latestPromotion?.promotionStatus === 'Promoted') {
    return `promoted from ${latestPromotion.gradeLevel || 'current grade'}`
  }
  if (latestPromotion?.promotionStatus === 'Retained') {
    return `retained in ${latestPromotion.gradeLevel || 'current grade'}`
  }
  return ''
}

function AnrsTranscriptDocument({
  school: schoolProfile,
  student,
  records,
  priorRecords = [],
  subjectRows,
  grades,
  editableCertification = false,
  t,
}) {
  const school = schoolProfile && typeof schoolProfile === 'object' && !Array.isArray(schoolProfile)
    ? schoolProfile : {}
  const safeStudent = student && typeof student === 'object' && !Array.isArray(student) ? student : {}
  const safeRecords = normalizeTranscriptRecords(records)
  const safePriorRecords = Array.isArray(priorRecords)
    ? priorRecords.filter((record) => record && typeof record === 'object' && !Array.isArray(record))
    : []
  const safeSubjectRows = Array.isArray(subjectRows) ? subjectRows.filter((subject) => typeof subject === 'string') : []
  const safeGrades = Array.isArray(grades)
    ? grades.filter((grade) => grade && typeof grade === 'object' && !Array.isArray(grade))
    : []
  const suggestedCertification = getTranscriptCertification(safeStudent, safeRecords, safeGrades)
  const [certification, setCertification] = useState(suggestedCertification)
  useEffect(() => {
    setCertification(suggestedCertification)
  }, [suggestedCertification])
  const gradesByLevel = new Map(safeGrades
    .filter((grade) => typeof grade.gradeLevel === 'string')
    .map((grade) => [grade.gradeLevel, grade]))
  const transcriptGrades = TRANSCRIPT_GRADES.map((gradeLevel) => {
    const grade = gradesByLevel.get(gradeLevel) || {}
    return {
      ...grade,
      gradeLevel,
      academicYear: typeof grade.academicYear === 'string' ? grade.academicYear : '',
      sourceSchoolNames: Array.isArray(grade.sourceSchoolNames)
        ? grade.sourceSchoolNames.filter((name) => typeof name === 'string' && name.trim())
        : [],
      sectionName: typeof grade.sectionName === 'string' ? grade.sectionName : '',
      stream: typeof grade.stream === 'string' ? grade.stream : '',
      semester1: grade.semester1 && typeof grade.semester1 === 'object' ? grade.semester1 : null,
      semester2: grade.semester2 && typeof grade.semester2 === 'object' ? grade.semester2 : null,
      findMark: typeof grade.findMark === 'function' ? grade.findMark : () => null,
    }
  })
  const latestRecord = safeRecords[0] || {}
  const preparerRecord = safeRecords.find((record) => record.registrarSignaturePath || record.registrarName)
    || safePriorRecords.find((record) => record.registrarSignaturePath || record.registrarName)
    || latestRecord
  const schoolName = latestRecord.schoolName || school.school_name || t('School')
  const director = latestRecord.approvedByName || latestRecord.principalName || ''
  const seal = latestRecord.stampPath || school.school_stamp_url || school.stamp_path
  const directorSignature = latestRecord.signaturePath || (
    latestRecord.approvedByRole === 'Vice Principal'
      ? school.vice_principal_signature_url
      : school.principal_signature_url || school.signature_path
  )
  const registrarName = preparerRecord.registrarName || ''
  const registrarSignature = preparerRecord.registrarSignaturePath || school.registrar_signature_url
  const logo = latestRecord.logoPath || school.logo_path
  const town = latestRecord.schoolTown || school.town || school.city
  const administrativeZone = latestRecord.schoolZone || school.adm_zone || school.admin_zone || school.zone
  const region = latestRecord.schoolRegion || school.region
  const woreda = latestRecord.schoolWereda || school.wereda
  const address = latestRecord.schoolAddress || school.address
  const telephone = latestRecord.schoolContact || school.telephone || school.contact || school.contact_details
  const poBox = latestRecord.schoolPoBox || school.po_box || school.poBox || school.postal_code
  const infoCell = (label, value, className = '') => (
    <div className={`border-b border-r border-slate-500 px-2 py-1 ${className}`}>
      <strong>{label}</strong> {value || '\u00a0'}
    </div>
  )
  const gradeSummaryValue = (grade, row) => {
    if (row === 'total') return [grade.semester1Total, grade.semester2Total, grade.annualTotal]
    if (row === 'average') return [grade.semester1Average, grade.semester2Average, grade.annualAverage]
    if (row === 'rank') return [grade.semester1Rank, grade.semester2Rank, grade.annualRank]
    if (row === 'conduct') return [
      grade.semester1?.conduct || '',
      grade.semester2?.conduct || '',
      grade.semester2?.conduct || grade.semester1?.conduct || '',
    ]
    return ['', '', '']
  }
  const summaryRows = [
    ['TOTAL', 'total'],
    ['AVERAGE', 'average'],
    ['RANK', 'rank'],
    ['CONDUCT', 'conduct'],
  ]

  const photoFallback = <span className="px-1 text-center text-[7px] font-semibold">STUDENT PHOTO</span>
  const subjectLabels = {
    Amharic: 'AMHARIC',
    English: 'ENGLISH',
    Mathematics: 'MATHEMATICS',
    Physics: 'PHYSICS',
    Chemistry: 'CHEMISTRY',
    Biology: 'BIOLOGY',
    Geography: 'GEOGRAPH',
    History: 'HISTORY',
    'Civics & Ethical': 'CIVICS&ETHICAL',
    'Information Technology': 'INFORM. TECH',
    'H.P.E / Sport': 'H.P.E/SPORT',
    Economics: 'ECONOMICS',
    Agriculture: 'AGRICULTURE',
  }

  const tableDensity = Math.min(1, 25 / Math.max(25, safeSubjectRows.length + summaryRows.length))

  return <article className="anrs-transcript-document mx-auto w-full max-w-[1100px] bg-white p-3 text-slate-900">
    <header className="relative flex items-center justify-center border-b border-slate-700 pb-2 text-center font-serif">
      <TranscriptImage
        key={`logo-${logo || ''}`}
        src={logo}
        alt={t('School logo')}
        className="absolute left-0 top-0 h-10 w-10 object-contain"
      />
      <div>
        <h1 className="text-sm font-bold uppercase tracking-wide">A.N.R.S. EDUCATION BUREAU</h1>
        <h2 className="mt-1 text-base font-bold uppercase">REGULAR STUDENT TRANSCRIPT</h2>
      </div>
    </header>

    <section className="mt-2 grid grid-cols-12 border-l border-t border-slate-500 text-[8px] leading-tight font-serif">
      <div className="col-span-10 grid grid-cols-10">
        {infoCell('SCHOOL:', schoolName, 'col-span-5')}
        {infoCell('TOWN:', town, 'col-span-3')}
        {infoCell('ADM.ZONE:', administrativeZone, 'col-span-2')}
        {infoCell('REGION:', region, 'col-span-3')}
        {infoCell('WOREDA:', woreda, 'col-span-3')}
        {infoCell('TEL.NO:', telephone, 'col-span-2')}
        {infoCell('P.O.BOX:', poBox, 'col-span-2')}
        {infoCell('ADDRESS:', address, 'col-span-6')}
        {infoCell('SERIAL NO:', safeStudent.studentNumber || '__________', 'col-span-4')}
        {infoCell('FULL NAME OF THE STUDENT:', safeStudent.name, 'col-span-10')}
        {infoCell('DATE OF ADMISSION:', formatEthiopianDate(safeStudent.admissionDate), 'col-span-4')}
        {infoCell('E.C. DATE OF LEAVING:', formatEthiopianDate(safeStudent.leavingDate), 'col-span-4')}
        {infoCell('SEX:', safeStudent.sex, 'col-span-1')}
        {infoCell('AGE:', getStudentAge(safeStudent.dateOfBirth), 'col-span-1')}
      </div>
      <div className="relative col-span-2 row-span-5 flex min-h-20 items-center justify-center overflow-hidden border-b border-r border-slate-500">
        <TranscriptImage
          key={`photo-${safeStudent.photoUrl || ''}`}
          src={safeStudent.photoUrl}
          alt={t('Student photo')}
          className="h-full max-h-28 w-full object-cover"
          fallback={photoFallback}
        />
        <TranscriptImage
          key={`photo-seal-${seal || ''}`}
          src={seal}
          alt={t('School seal on student photograph')}
          className="absolute bottom-1 right-1 h-7 w-7 object-contain opacity-80"
        />
      </div>
    </section>

    <table
      className="anrs-transcript-table mt-2 w-full table-fixed border-collapse text-center text-[7px] leading-tight"
      style={{
        '--transcript-font-size': `${6.5 * tableDensity}pt`,
        '--transcript-cell-padding': `${tableDensity}mm`,
        '--transcript-cell-inline-padding': `${0.5 * tableDensity}mm`,
      }}
    >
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
          {transcriptGrades.map((grade) => <th key={grade.gradeLevel} colSpan={3} className="border border-slate-700 px-1 py-1">
            {grade.gradeLevel}<br />
            SEC. {grade.sectionName || '\u00a0'}{grade.stream ? ` · ${grade.stream}` : ''}<br />
            YEAR {formatAcademicYearEc(grade.academicYear) || '\u00a0'}
            {grade.sourceSchoolNames.length ? ` · PRIOR: ${grade.sourceSchoolNames.join(', ')}` : ''}
          </th>)}
          <th rowSpan={2} className="border border-slate-700 px-1 py-1">REMARK</th>
        </tr>
        <tr>
          {transcriptGrades.flatMap((grade) => [
            <th key={`${grade.gradeLevel}-sem1`} className="border border-slate-700 px-1 py-1">SEMESTER I</th>,
            <th key={`${grade.gradeLevel}-sem2`} className="border border-slate-700 px-1 py-1">SEMESTER II</th>,
            <th key={`${grade.gradeLevel}-average`} className="border border-slate-700 px-1 py-1">AVERAGE</th>,
          ])}
        </tr>
      </thead>
      <tbody>
        {safeSubjectRows.map((subject, index) => {
          const subjectMarks = transcriptGrades.map((grade) => {
            const first = subject ? grade.findMark(grade.semester1, subject) : null
            const second = subject ? grade.findMark(grade.semester2, subject) : null
            return first !== null && second !== null ? (Number(first) + Number(second)) / 2 : first ?? second
          }).filter((mark) => mark !== null)
          const finalSubjectMark = subjectMarks[subjectMarks.length - 1]
          const subjectRemark = finalSubjectMark !== undefined
            ? finalSubjectMark >= 50 ? 'PASS' : 'FAIL'
            : ''
          return <tr key={subject || `blank-${index}`}>
            <td className="border border-slate-600 px-1 py-1">{index + 1}</td>
            <td className="border border-slate-600 px-1 py-1 text-left uppercase">{subject ? subjectLabels[subject] || subject.toUpperCase() : '\u00a0'}</td>
            {transcriptGrades.flatMap((grade) => {
              const first = subject ? grade.findMark(grade.semester1, subject) : null
              const second = subject ? grade.findMark(grade.semester2, subject) : null
              const availableMarks = [first, second].filter((mark) => mark !== null)
              const average = availableMarks.length
                ? availableMarks.reduce((sum, mark) => sum + Number(mark), 0) / availableMarks.length
                : null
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
          {transcriptGrades.flatMap((grade) => gradeSummaryValue(grade, row).map((value, index) => {
            const displayValue = row === 'rank' ? transcriptNumber(value)?.toString()
              : row === 'conduct' ? value
                : formatTranscriptMark(value)
            return <td key={`${grade.gradeLevel}-${row}-${index}`} className="border border-slate-600 px-1 py-1">{displayValue || '\u00a0'}</td>
          }))}
          <td className="border border-slate-600 px-1 py-1">&nbsp;</td>
        </tr>)}
      </tbody>
    </table>

    <footer className="mt-3 grid grid-cols-12 gap-4 text-[8px] font-serif leading-snug">
      <div className="col-span-8">
        <p className="flex flex-wrap items-baseline gap-x-1">
          <strong>IMPORTANT:</strong>
          <span>1. This transcript prepared by {registrarName || '__________________'} sign</span>
          <TranscriptImage
            key={`registrar-signature-${registrarSignature || ''}`}
            src={registrarSignature}
            alt={t('Registrar digital signature')}
            className="inline-block h-5 max-w-20 align-middle object-contain"
            fallback={<span>__________</span>}
          />
          <span>date ____________________</span>
        </p>
        <label className="print-certification mt-1 flex items-baseline gap-1">
          <span className="shrink-0">1. The student&apos;s academic record shows he/she has</span>
          {editableCertification
            ? <input
              aria-label={t('Transcript completion or promotion status')}
              value={certification}
              onChange={(event) => setCertification(event.target.value)}
              className="min-w-0 flex-1 border-b border-slate-700 bg-transparent px-1 outline-none"
            />
            : <span className="min-w-0 flex-1 border-b border-slate-700 px-1">{certification || '\u00a0'}</span>}
        </label>
        <p className="mt-1">2. This transcript is valid only when it has no alteration, erasures and bears the seal of the school on the photograph.</p>
      </div>
      <div className="col-span-4 text-center">
        <TranscriptImage
          key={`director-signature-${directorSignature || ''}`}
          src={directorSignature}
          alt={t('Director digital signature')}
          className="mx-auto h-8 max-w-32 object-contain"
        />
        <p className="mt-1 border-b border-slate-700 font-semibold">{director || '\u00a0'}</p>
        <p className="mt-1 font-bold uppercase">DIRECTORS NAME AND SIGNATURE</p>
      </div>
    </footer>
  </article>
}

const emptyPriorRecord = {
  sourceSchoolName: '',
  sourceSchoolLocation: '',
  gradeLevel: 'Grade 9',
  academicYear: '',
  semester: 'Semester 1',
  sectionName: '',
  rank: '',
  conduct: '',
}

function PriorSchoolRecordManager({ studentId, records, onChanged, t }) {
  const savedRecords = normalizeTranscriptRecords(records).filter((record) => (
    record.id !== null && record.id !== undefined && String(record.id).trim() !== ''
  ))
  const [form, setForm] = useState(emptyPriorRecord)
  const [subjects, setSubjects] = useState([{ name: '', total100: '' }])
  const [attachment, setAttachment] = useState(null)
  const [attachmentInputVersion, setAttachmentInputVersion] = useState(0)
  const [editingId, setEditingId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')

  const resetForm = () => {
    setForm(emptyPriorRecord)
    setSubjects([{ name: '', total100: '' }])
    setAttachment(null)
    setAttachmentInputVersion((version) => version + 1)
    setEditingId(null)
  }

  const editRecord = (record) => {
    setForm({
      sourceSchoolName: record.sourceSchoolName || '',
      sourceSchoolLocation: record.sourceSchoolLocation || '',
      gradeLevel: TRANSCRIPT_GRADES.includes(record.gradeLevel) ? record.gradeLevel : 'Grade 9',
      academicYear: record.academicYear || '',
      semester: ['Semester 1', 'Semester 2'].includes(record.semester) ? record.semester : 'Semester 1',
      sectionName: record.sectionName || '',
      rank: record.sectionRank ?? '',
      conduct: record.conduct || '',
    })
    setSubjects(record.subjects.length
      ? record.subjects.map((subject) => ({ name: subject.name, total100: subject.total100 ?? '' }))
      : [{ name: '', total100: '' }])
    setAttachment(null)
    setEditingId(record.id)
    setMessage('')
    setErrorMessage('')
  }

  const updateForm = (field, value) => setForm((current) => ({ ...current, [field]: value }))
  const updateSubject = (index, field, value) => setSubjects((current) => current.map((subject, row) => (
    row === index ? { ...subject, [field]: value } : subject
  )))

  const saveRecord = async (event) => {
    event.preventDefault()
    setSaving(true)
    setMessage('')
    setErrorMessage('')
    const body = new FormData()
    body.append('record', JSON.stringify({
      ...form,
      rank: form.rank,
      subjects: subjects.map(({ name, total100 }) => ({ name, total100 })),
    }))
    if (attachment) body.append('attachment', attachment)
    try {
      await axios.put(`/api/registrar/academic-records/${encodeURIComponent(studentId)}/prior-records`, body, {
        headers: { Authorization: 'Bearer ' + readSessionToken() },
      })
      setMessage(t('Prior-school record saved.'))
      resetForm()
      onChanged()
    } catch (error) {
      setErrorMessage(error.response?.data?.message || t('Unable to save the prior-school record.'))
    } finally {
      setSaving(false)
    }
  }

  const deleteRecord = async (record) => {
    if (!record?.id || !studentId) {
      setErrorMessage(t('Unable to delete the prior-school record.'))
      return
    }
    if (!window.confirm(t('Delete this prior-school transcript record?'))) return
    setMessage('')
    setErrorMessage('')
    try {
      await axios.delete(
        `/api/registrar/academic-records/${encodeURIComponent(studentId)}/prior-records/${encodeURIComponent(record.id)}`,
        { headers: { Authorization: 'Bearer ' + readSessionToken() } }
      )
      if (editingId === record.id) resetForm()
      setMessage(t('Prior-school record deleted.'))
      onChanged()
    } catch (error) {
      setErrorMessage(error.response?.data?.message || t('Unable to delete the prior-school record.'))
    }
  }

  const downloadAttachment = async (record) => {
    if (!isPriorTranscriptAttachmentUrl(record?.attachmentUrl)) {
      setErrorMessage(t('The prior-school attachment is unavailable.'))
      return
    }
    try {
      const { data } = await axios.get(record.attachmentUrl, {
        headers: { Authorization: 'Bearer ' + readSessionToken() },
        responseType: 'blob',
      })
      const objectUrl = URL.createObjectURL(data)
      const link = document.createElement('a')
      link.href = objectUrl
      const extension = ['.pdf', '.jpg', '.jpeg', '.png'].includes(record.attachmentExtension)
        ? record.attachmentExtension : '.pdf'
      link.download = `prior-school-transcript${extension}`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
    } catch (error) {
      toastApiError(error, 'Unable to download the prior-school attachment.', t)
    }
  }

  return <section className="prior-record-editor mb-5 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
    <h2 className="text-base font-semibold text-slate-900">{t('Prior-school Grade 9–12 records')}</h2>
    <p className="mt-1 text-sm text-slate-600">{t('Enter prior marks to include them in the transcript grid. Attachments are stored privately and are not OCR-processed.')}</p>
    <form className="mt-4 space-y-4" onSubmit={saveRecord}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm font-medium text-slate-700">{t('Prior school')}
          <input required maxLength={150} value={form.sourceSchoolName} onChange={(event) => updateForm('sourceSchoolName', event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3" />
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Prior school location')}
          <input maxLength={200} value={form.sourceSchoolLocation} onChange={(event) => updateForm('sourceSchoolLocation', event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3" />
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Grade')}
          <select disabled={Boolean(editingId)} value={form.gradeLevel} onChange={(event) => updateForm('gradeLevel', event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3 disabled:bg-slate-100">
            <option>Grade 9</option>
            <option>Grade 10</option>
            <option>Grade 11</option>
            <option>Grade 12</option>
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Academic year')}
          <input disabled={Boolean(editingId)} required placeholder="2028/2029" value={form.academicYear} onChange={(event) => updateForm('academicYear', event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3 disabled:bg-slate-100" />
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Semester')}
          <select disabled={Boolean(editingId)} value={form.semester} onChange={(event) => updateForm('semester', event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3 disabled:bg-slate-100">
            <option>Semester 1</option>
            <option>Semester 2</option>
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Section')}
          <input maxLength={30} value={form.sectionName} onChange={(event) => updateForm('sectionName', event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3" />
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Rank')}
          <input type="number" min="1" max="5000" step="1" value={form.rank} onChange={(event) => updateForm('rank', event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3" />
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Conduct')}
          <input maxLength={100} value={form.conduct} onChange={(event) => updateForm('conduct', event.target.value)} className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3" />
        </label>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">{t('Subject marks')}</h3>
          <button type="button" onClick={() => setSubjects((current) => [...current, { name: '', total100: '' }])} className="inline-flex items-center gap-1 text-sm font-medium text-primary-700">
            <Plus className="h-4 w-4" />{t('Add subject')}
          </button>
        </div>
        <div className="space-y-2">
          {subjects.map((subject, index) => <div key={index} className="flex items-center gap-2">
            <input aria-label={t('Subject name')} value={subject.name} maxLength={100} onChange={(event) => updateSubject(index, 'name', event.target.value)} placeholder={t('Subject name')} className="h-10 min-w-0 flex-1 rounded-md border border-slate-300 px-3" />
            <input aria-label={t('Mark out of 100')} type="number" min="0" max="100" step="0.01" value={subject.total100} onChange={(event) => updateSubject(index, 'total100', event.target.value)} placeholder={t('Mark / 100')} className="h-10 w-32 rounded-md border border-slate-300 px-3" />
            <button type="button" aria-label={t('Remove subject')} disabled={subjects.length === 1} onClick={() => setSubjects((current) => current.filter((_row, row) => row !== index))} className="rounded-md p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>)}
        </div>
      </div>

      <label className="block text-sm font-medium text-slate-700">{t('Optional original transcript attachment')}
        <input key={attachmentInputVersion} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(event) => setAttachment(event.target.files?.[0] || null)} className="mt-1 block w-full text-sm text-slate-600" />
        <span className="mt-1 block text-xs font-normal text-slate-500">{t('PDF, JPEG, or PNG; maximum 10 MB. Existing attachments remain unchanged unless replaced.')}</span>
      </label>
      {errorMessage && <p role="alert" className="text-sm text-red-700">{errorMessage}</p>}
      {message && <p role="status" className="text-sm text-emerald-700">{message}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          <Save className="h-4 w-4" />{t(saving ? 'Saving…' : editingId ? 'Update prior record' : 'Save prior record')}
        </Button>
        {editingId && <Button type="button" variant="secondary" onClick={resetForm}>{t('Cancel editing')}</Button>}
      </div>
    </form>

    {savedRecords.length > 0 && <div className="mt-5 border-t border-slate-200 pt-4">
      <h3 className="text-sm font-semibold text-slate-800">{t('Saved prior-school periods')}</h3>
      <ul className="mt-2 divide-y divide-slate-100">
        {savedRecords.map((record) => <li key={record.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <span>{record.gradeLevel} · {formatAcademicYearEc(record.academicYear)} · {record.semester} · {record.sourceSchoolName}{record.sourceSchoolIdentifier ? ` (${record.sourceSchoolIdentifier})` : ''}</span>
          <span className="flex items-center gap-3">
            {record.attachmentAvailable === true && isPriorTranscriptAttachmentUrl(record.attachmentUrl) && <button type="button" onClick={() => downloadAttachment(record)} className="font-medium text-primary-700">{t('Download attachment')}</button>}
            <button type="button" onClick={() => editRecord(record)} className="font-medium text-primary-700">{t('Edit')}</button>
            <button type="button" onClick={() => deleteRecord(record)} className="font-medium text-red-700">{t('Delete')}</button>
          </span>
        </li>)}
      </ul>
    </div>}
  </section>
}

export default function TranscriptView({ onBack, registrarMode = false }) {
  const { t } = useTranslation()
  const school = useSchoolProfile()
  const schoolProfile = school && typeof school === 'object' && !Array.isArray(school) ? school : {}
  const [requestedId, setRequestedId] = useState('')
  const [requestedAcademicYear, setRequestedAcademicYear] = useState('')
  const [academicYears, setAcademicYears] = useState([])
  const [selectedAcademicYear, setSelectedAcademicYear] = useState('')
  const [sections, setSections] = useState([])
  const [sectionFilter, setSectionFilter] = useState('')
  const [studentSearch, setStudentSearch] = useState('')
  const [students, setStudents] = useState([])
  const [studentSearchLoading, setStudentSearchLoading] = useState(false)
  const [selectedStudentId, setSelectedStudentId] = useState('')
  const [transcriptStudent, setTranscriptStudent] = useState(null)
  const [transcriptSchool, setTranscriptSchool] = useState(null)
  const [records, setRecords] = useState([])
  const [priorRecords, setPriorRecords] = useState([])
  const [loading, setLoading] = useState(!registrarMode)
  const [accessError, setAccessError] = useState('')
  const [transcriptRefreshCount, setTranscriptRefreshCount] = useState(0)

  useEffect(() => {
    if (!registrarMode) return undefined
    let active = true
    const search = studentSearch.trim()
    setStudentSearchLoading(Boolean(selectedAcademicYear))
    const timeout = window.setTimeout(async () => {
      const params = {}
      if (selectedAcademicYear) params.academicYear = selectedAcademicYear
      if (sectionFilter) params.section = sectionFilter
      if (search) params.search = search
      try {
        const { data } = await axios.get('/api/registrar/transcripts/search', {
          headers: { Authorization: 'Bearer ' + readSessionToken() },
          params,
        })
        if (!active) return
        const availableYears = Array.isArray(data?.academicYears)
          ? data.academicYears.filter((year) => year && typeof year === 'object'
            && year.id !== null && year.id !== undefined && typeof year.name === 'string')
          : []
        setAcademicYears(availableYears)
        if (!academicYears.length && !selectedAcademicYear && availableYears.length) {
          setSelectedAcademicYear(String(availableYears[0].id))
        }
        setSections(Array.isArray(data?.sections)
          ? data.sections.filter((value) => typeof value === 'string' && value.trim())
          : [])
        setStudents(Array.isArray(data?.students)
          ? data.students.filter((student) => student && typeof student === 'object'
            && (typeof student.id === 'number' || typeof student.id === 'string')
            && typeof (student.fullName || student.name) === 'string'
            && (student.fullName || student.name).trim())
            .map((student) => ({
              ...student,
              name: (student.fullName || student.name).trim(),
              studentCode: typeof (student.studentCode ?? student.studentNumber) === 'string'
                || typeof (student.studentCode ?? student.studentNumber) === 'number'
                ? String(student.studentCode ?? student.studentNumber) : '',
              section: typeof student.section === 'string' ? student.section : '',
              stream: typeof student.stream === 'string' ? student.stream : '',
            }))
          : [])
      } catch (error) {
        if (!active) return
        setSections([])
        setStudents([])
        toastApiError(error, 'Unable to search transcript records.', t)
      } finally {
        if (active) setStudentSearchLoading(false)
      }
    }, search ? 250 : 0)
    return () => {
      active = false
      window.clearTimeout(timeout)
    }
  }, [registrarMode, academicYears.length, selectedAcademicYear, sectionFilter, studentSearch, t])

  useEffect(() => {
    let active = true
    if (registrarMode && !requestedId) {
      setLoading(false)
      setRecords([])
      setPriorRecords([])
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
        const available = normalizeTranscriptRecords(data?.records)
        const availablePrior = normalizeTranscriptRecords(data?.priorRecords)
        setRecords(available)
        setPriorRecords(availablePrior)
        setTranscriptStudent(data?.student && typeof data.student === 'object' && !Array.isArray(data.student)
          ? data.student : null)
        setTranscriptSchool(data?.school && typeof data.school === 'object' && !Array.isArray(data.school)
          ? data.school : null)
        setAccessError('')
      })
      .catch((error) => {
        if (!active) return
        setRecords([])
        setPriorRecords([])
        setTranscriptStudent(null)
        setTranscriptSchool(null)
        setAccessError(error.response?.data?.message || '')
        if (error.response?.status !== 404) {
          toastApiError(error, 'Unable to load archived academic records.', t)
        }
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [requestedId, requestedAcademicYear, registrarMode, transcriptRefreshCount])

  const latest = records[0]
  const archivedSchool = {
    ...schoolProfile,
    school_name: latest?.schoolName || schoolProfile.school_name,
    school_code: latest?.schoolCode || schoolProfile.school_code,
    address: latest?.schoolAddress || schoolProfile.address,
    region: latest?.schoolRegion || schoolProfile.region,
    zone: latest?.schoolZone || schoolProfile.zone,
    wereda: latest?.schoolWereda || schoolProfile.wereda,
    contact: latest?.schoolContact || schoolProfile.contact || schoolProfile.contact_details,
    logo_path: latest?.logoPath || schoolProfile.logo_path,
    stamp_path: latest?.stampPath || schoolProfile.school_stamp_url || schoolProfile.stamp_path,
  }
  const transcriptCanPrint = registrarMode
    ? Boolean(transcriptStudent && (records.length || priorRecords.length))
    : records.length > 0 || priorRecords.length > 0
  const { grades: transcriptGrades, subjectNames: transcriptSubjectNames } = buildTranscriptData(
    records,
    priorRecords
  )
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
            setSectionFilter('')
            setSelectedStudentId('')
            setStudentSearchLoading(Boolean(event.target.value))
            setSections([])
            setStudents([])
            setRequestedId('')
            setRecords([])
            setPriorRecords([])
            setTranscriptStudent(null)
            setTranscriptSchool(null)
            setAccessError('')
          }} className="mt-1 h-10 rounded-md border border-slate-300 px-3">
            <option value="">{t('Select completion year')}</option>
            {academicYears.map((year) => <option key={year.id} value={year.id}>{formatAcademicYearEc(year.name)}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium text-slate-700">{t('Section')}
          <select
            value={sectionFilter}
            disabled={!selectedAcademicYear || studentSearchLoading}
            onChange={(event) => {
              setSectionFilter(event.target.value)
              setSelectedStudentId('')
              setStudentSearchLoading(Boolean(selectedAcademicYear))
              setStudents([])
              setRequestedId('')
              setRecords([])
              setPriorRecords([])
              setTranscriptStudent(null)
              setTranscriptSchool(null)
              setAccessError('')
            }}
            className="mt-1 h-10 rounded-md border border-slate-300 px-3 disabled:bg-slate-100"
          >
            <option value="">{t('All sections')}</option>
            {sections.map((section) => <option key={section} value={section}>{section}</option>)}
          </select>
        </label>
        <label className="block min-w-64 text-sm font-medium text-slate-700">{t('Search by name, student ID/code, or guardian')}
          <input
            value={studentSearch}
            type="search"
            maxLength={100}
            disabled={!selectedAcademicYear}
            autoComplete="off"
            placeholder={t('Enter name, ID, code, or guardian details')}
            onChange={(event) => {
              setStudentSearch(event.target.value)
              setSelectedStudentId('')
              setStudentSearchLoading(Boolean(selectedAcademicYear))
              setStudents([])
              setRequestedId('')
              setRecords([])
              setPriorRecords([])
              setTranscriptStudent(null)
              setTranscriptSchool(null)
              setAccessError('')
            }}
            className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3 disabled:bg-slate-100"
          />
        </label>
        <label className="block min-w-64 text-sm font-medium text-slate-700">{t('Student')}
          <select
            value={selectedStudentId}
            disabled={!selectedAcademicYear || studentSearchLoading || !students.length}
            onChange={(event) => {
              setSelectedStudentId(event.target.value)
              setRequestedId('')
              setRecords([])
              setPriorRecords([])
              setTranscriptStudent(null)
              setTranscriptSchool(null)
              setAccessError('')
            }}
            className="mt-1 h-10 max-w-full rounded-md border border-slate-300 px-3 disabled:bg-slate-100"
          >
            <option value="">{t('Select a student')}</option>
            {students.map((student) => <option key={student.id} value={String(student.id)}>
              {[student.name, student.section && `${t('Section')} ${student.section}`,
                student.stream, student.studentCode && `${t('ID/Code')} ${student.studentCode}`,
                `${t('ID')} ${student.id}`].filter(Boolean).join(' · ')}
            </option>)}
          </select>
        </label>
        {studentSearchLoading && <span role="status" className="pb-2 text-sm text-slate-500">{t('Loading students…')}</span>}
        {!studentSearchLoading && selectedAcademicYear && !students.length
          && <span role="status" className="pb-2 text-sm text-slate-500">{t('No matching students found.')}</span>}
        <Button type="submit" disabled={!selectedStudentId || loading}>{t('Load transcript')}</Button>
        {transcriptCanPrint && <Button type="button" onClick={download}><Download className="h-4 w-4" />{t('Download Official Transcript PDF')}</Button>}
      </form>}
      {!loading && registrarMode && transcriptStudent && <PriorSchoolRecordManager
        studentId={transcriptStudent.id}
        records={priorRecords}
        onChanged={() => setTranscriptRefreshCount((count) => count + 1)}
        t={t}
      />}
      {loading ? <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t(registrarMode ? 'Loading transcript…' : 'Loading archived academic records…')}</p>
        : registrarMode
          ? transcriptStudent && transcriptCanPrint
            ? <AnrsTranscriptDocument
              school={transcriptSchool || school}
              student={transcriptStudent}
              records={records}
              priorRecords={priorRecords}
              subjectRows={transcriptSubjectRows}
              grades={transcriptGrades}
              editableCertification
              t={t}
            />
            : transcriptStudent
              ? <p role="status" className="rounded-md border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">{t('No archived or prior-school results are available yet. Add verified prior-school records above or archive Principal-approved results.')}</p>
            : accessError ? <p role="alert" className="rounded-md border border-red-200 bg-white p-5 text-sm text-red-700">{t(accessError)}</p> : null
          : !records.length && !priorRecords.length ? <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t(accessError || 'No permanently archived academic records are available.')}</p>
          : <AnrsTranscriptDocument
            school={transcriptSchool || archivedSchool || schoolProfile}
            student={transcriptStudent || {
              name: latest?.studentName || '',
              studentNumber: latest?.studentNumber || '',
            }}
            records={records}
            priorRecords={priorRecords}
            subjectRows={transcriptSubjectRows}
            grades={transcriptGrades}
            t={t}
          />}
    </div>
  )
}
