import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { ArrowDownToLine, ArrowLeftRight, Send, UserRound } from 'lucide-react'
import { toast } from 'react-hot-toast'
import Button from './ui/Button.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { toastApiError } from '../utils/toast.jsx'
import { transcriptNumber } from '../utils/transcriptData.js'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicYearEc } from '../utils/academicYearFormat.js'
import { deriveStudentDateOfBirth } from '../../../shared/studentAge.js'
import RegisterStudent from './RegisterStudent.jsx'

const transferPeriodKey = (period) => [
  period.academicYearId,
  period.termId,
  period.gradeLevel,
].join(':')

const formatMark = (value) => {
  const mark = transcriptNumber(value)
  return mark === null ? '' : mark.toFixed(2)
}

function studentOptionLabel(student, t) {
  return [
    student.fullName,
    student.gradeLevel && t(student.gradeLevel),
    student.section && `${t('Section')} ${student.section}`,
    student.studentCode && `${t('ID/Code')} ${student.studentCode}`,
    `${t('ID')} ${student.id}`,
  ].filter(Boolean).join(' · ')
}

function periodLabel(period, t) {
  return [
    t(period.gradeLevel),
    period.sectionName && `${t('Section')} ${period.sectionName}`,
    formatAcademicYearEc(period.academicYear),
    t(period.semester),
  ].filter(Boolean).join(' · ')
}

function formatTransferDate(value) {
  if (!value) return ''
  const date = String(value).slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ''
  return new Date(`${date}T00:00:00`).toLocaleDateString()
}

function TransferStudentPhoto({ src, t }) {
  const [failed, setFailed] = useState(false)
  const imageUrl = typeof src === 'string' ? src.trim() : ''
  const allowed = /^(?:https?:\/\/|\/(?!\/)|\.{1,2}\/)/i.test(imageUrl)
  useEffect(() => setFailed(false), [imageUrl])
  return <div className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
    {imageUrl && allowed && !failed
      ? <img
        src={imageUrl}
        alt={t('Student photo')}
        className="h-full w-full object-cover"
        onError={() => setFailed(true)}
      />
      : <UserRound className="h-10 w-10 text-slate-400" aria-label={t('Student photo unavailable')} />}
  </div>
}

function TransferPeriodMarks({ period, t }) {
  return <div className="mt-2 rounded-md bg-slate-50 p-3">
    <h4 className="text-sm font-semibold text-slate-800">{periodLabel(period, t)}</h4>
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      {period.subjects.map((subject) => <span key={subject.name}>
        {subject.name}: {formatMark(subject.total100) || '—'}
      </span>)}
    </div>
  </div>
}

export default function RegistrarTransferResultsView() {
  const { t } = useTranslation()
  const [students, setStudents] = useState([])
  const [recipientSchools, setRecipientSchools] = useState([])
  const [sourceSchool, setSourceSchool] = useState(null)
  const [incomingTransfers, setIncomingTransfers] = useState([])
  const [optionsLoading, setOptionsLoading] = useState(true)
  const [incomingLoading, setIncomingLoading] = useState(true)
  const [selectedStudentId, setSelectedStudentId] = useState('')
  const [recipientSchoolId, setRecipientSchoolId] = useState('')
  const [sourcePeriods, setSourcePeriods] = useState([])
  const [selectedPeriods, setSelectedPeriods] = useState(new Set())
  const [periodsLoading, setPeriodsLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [acceptingTransferId, setAcceptingTransferId] = useState('')
  const [deletingTransferId, setDeletingTransferId] = useState('')
  const [receivingStudentIds, setReceivingStudentIds] = useState({})
  const [acceptModes, setAcceptModes] = useState({})

  useEffect(() => {
    let active = true
    const headers = { Authorization: 'Bearer ' + readSessionToken() }
    Promise.all([
      axios.get('/api/registrar/result-transfers/options', { headers }),
      axios.get('/api/registrar/result-transfers/incoming', { headers }),
    ])
      .then(([optionsResponse, incomingResponse]) => {
        if (!active) return
        const options = optionsResponse.data || {}
        setSourceSchool(options.sourceSchool || null)
        setStudents(Array.isArray(options.students) ? options.students : [])
        setRecipientSchools(Array.isArray(options.recipientSchools) ? options.recipientSchools : [])
        setIncomingTransfers(Array.isArray(incomingResponse.data?.transfers)
          ? incomingResponse.data.transfers : [])
      })
      .catch((error) => {
        if (active) toastApiError(error, 'Unable to load result transfer workspace.', t)
      })
      .finally(() => {
        if (active) {
          setOptionsLoading(false)
          setIncomingLoading(false)
        }
      })
    return () => { active = false }
  }, [t])

  useEffect(() => {
    if (!selectedStudentId) {
      setSourcePeriods([])
      setSelectedPeriods(new Set())
      setPeriodsLoading(false)
      return undefined
    }
    let active = true
    setPeriodsLoading(true)
    setSourcePeriods([])
    setSelectedPeriods(new Set())
    axios.get(
      `/api/registrar/result-transfers/students/${encodeURIComponent(selectedStudentId)}/periods`,
      { headers: { Authorization: 'Bearer ' + readSessionToken() } }
    )
      .then(({ data }) => {
        if (active) setSourcePeriods(Array.isArray(data?.periods) ? data.periods : [])
      })
      .catch((error) => {
        if (active) toastApiError(error, 'Unable to load this student’s archived marks.', t)
      })
      .finally(() => { if (active) setPeriodsLoading(false) })
    return () => { active = false }
  }, [selectedStudentId, t])

  const togglePeriod = (period, checked) => {
    const key = transferPeriodKey(period)
    setSelectedPeriods((current) => {
      const next = new Set(current)
      if (checked) next.add(key)
      else next.delete(key)
      return next
    })
  }

  const changeSelectedStudent = (event) => {
    const nextStudentId = event.target.value
    setSelectedStudentId(nextStudentId)
    setSourcePeriods([])
    setSelectedPeriods(new Set())
    setPeriodsLoading(Boolean(nextStudentId))
  }

  const sendSelectedResults = async (event) => {
    event.preventDefault()
    if (!recipientSchoolId || !selectedStudentId || !selectedPeriods.size) return
    setSending(true)
    try {
      const periods = sourcePeriods.filter((period) => selectedPeriods.has(transferPeriodKey(period)))
        .map(({ academicYearId, termId, gradeLevel }) => ({ academicYearId, termId, gradeLevel }))
      const { data } = await axios.post('/api/registrar/result-transfers', {
        recipientSchoolId: Number(recipientSchoolId),
        studentId: Number(selectedStudentId),
        periods,
      }, {
        headers: { Authorization: 'Bearer ' + readSessionToken() },
      })
      toast.success(t(data?.message || 'Student marks sent to the receiving school.'))
      setSelectedPeriods(new Set())
      setSelectedStudentId('')
      setRecipientSchoolId('')
    } catch (error) {
      toastApiError(error, 'Unable to send student marks.', t)
    } finally {
      setSending(false)
    }
  }

  const acceptTransfer = async (transfer, registrationData = null) => {
    const mode = acceptModes[transfer.id] || 'match'
    const studentId = receivingStudentIds[transfer.id]
    if (mode === 'match' && !studentId) return
    setAcceptingTransferId(String(transfer.id))
    try {
      const requestBody = mode === 'match'
        ? { mode, studentId: Number(studentId) }
        : new FormData()
      if (mode === 'register') {
        requestBody.append('mode', mode)
        const append = (field, value) => requestBody.append(field, String(value ?? ''))
        append('fullName', transfer.sourceStudentName || registrationData.fullName)
        append('gender', transfer.sourceStudentGender || registrationData.gender)
        append('dateOfBirth', transfer.sourceStudentDateOfBirth || registrationData.dob)
        append('studentPhone', registrationData.phoneNumber)
        append('email', registrationData.email)
        append('region', registrationData.region)
        append('zone', registrationData.zone)
        append('woreda', registrationData.woreda)
        append('kebele', registrationData.kebele)
        append('houseNo', registrationData.houseNo)
        append('guardianName', registrationData.guardianName)
        append('guardianPhone', registrationData.guardianPhone)
        append('guardianEmail', registrationData.guardianEmail)
        append('guardianRelationship', registrationData.guardianRelation)
        append('localAddress', [
          registrationData.region,
          registrationData.zone,
          registrationData.woreda,
          registrationData.kebele,
          registrationData.houseNo,
        ].filter(Boolean).join(', '))
        append('emergencyContactName', registrationData.emergencyContactName)
        append('emergencyContactPhone', registrationData.emergencyContactPhone)
        if (registrationData.photoFile) requestBody.append('photo', registrationData.photoFile)
        if (registrationData.parentPhoto) requestBody.append('parent_photo', registrationData.parentPhoto)
      }
      const { data } = await axios.post(
        `/api/registrar/result-transfers/${encodeURIComponent(transfer.id)}/accept`,
        requestBody,
        { headers: { Authorization: 'Bearer ' + readSessionToken() } }
      )
      const recipient = data?.student || students.find((student) => String(student.id) === String(studentId))
      if (mode === 'register' && recipient?.id) {
        setStudents((current) => current.some((student) => String(student.id) === String(recipient.id))
          ? current
          : [...current, {
            ...recipient,
            section: '',
            gradeLevel: '',
          }])
      }
      setIncomingTransfers((current) => current.map((item) => item.id === transfer.id
        ? {
          ...item,
          status: 'Accepted',
          recipientStudentName: recipient?.fullName || '',
          recipientStudentNumber: recipient?.studentCode || '',
        }
        : item))
      toast.success(t(data?.message || 'Transferred marks were added to the student transcript.'))
    } catch (error) {
      if (mode === 'register') throw error
      toastApiError(error, 'Unable to accept transferred marks.', t)
    } finally {
      setAcceptingTransferId('')
    }
  }

  const deleteTransfer = async (transfer) => {
    if (!window.confirm(t('Delete this pending transfer request?'))) return
    setDeletingTransferId(String(transfer.id))
    try {
      const { data } = await axios.delete(
        `/api/registrar/result-transfers/${encodeURIComponent(transfer.id)}`,
        { headers: { Authorization: 'Bearer ' + readSessionToken() } }
      )
      setIncomingTransfers((current) => current.filter((item) => item.id !== transfer.id))
      toast.success(t(data?.message || 'Pending incoming transfer request deleted.'))
    } catch (error) {
      toastApiError(error, 'Unable to delete incoming transfer request.', t)
    } finally {
      setDeletingTransferId('')
    }
  }

  return <section className="space-y-6" aria-labelledby="registrar-transfer-results-heading">
    <header>
      <p className="text-sm font-semibold text-primary-700">{t('Registrar workspace')}</p>
      <h1 id="registrar-transfer-results-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Transfer Results')}</h1>
      <p className="mt-1 text-sm text-slate-500">{t('Send archived student marks to another school or add incoming prior-school marks to a student transcript.')}</p>
    </header>

    <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-panel" aria-labelledby="send-results-heading">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-primary-50 text-primary-700">
          <Send className="h-5 w-5" />
        </span>
        <div>
          <h2 id="send-results-heading" className="font-bold text-slate-900">{t('Send student marks')}</h2>
          <p className="mt-1 text-sm text-slate-600">
            {t('Choose the receiving school, a student, and the archived grade/semester marks to send.')}
          </p>
          {sourceSchool && <p className="mt-1 text-xs text-slate-500">
            {t('Sending school')}: {sourceSchool.name}
            {sourceSchool.code ? ` (${sourceSchool.code})` : ''}
          </p>}
        </div>
      </div>

      <form className="mt-4 space-y-4" onSubmit={sendSelectedResults}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium text-slate-700">{t('Receiving school')}
            <select
              required
              value={recipientSchoolId}
              disabled={optionsLoading || !recipientSchools.length}
              onChange={(event) => setRecipientSchoolId(event.target.value)}
              className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3 disabled:bg-slate-100"
            >
              <option value="">{t('Select a receiving school')}</option>
              {recipientSchools.map((school) => <option key={school.id} value={school.id}>
                {school.name}{school.code ? ` (${school.code})` : ''}
              </option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Sending student')}
            <select
              required
              value={selectedStudentId}
              disabled={optionsLoading || !students.length}
              onChange={changeSelectedStudent}
              className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3 disabled:bg-slate-100"
            >
              <option value="">{t('Select a student')}</option>
              {students.map((student) => <option key={student.id} value={student.id}>
                {studentOptionLabel(student, t)}
              </option>)}
            </select>
          </label>
        </div>

        {selectedStudentId && <div>
          <h3 className="text-sm font-semibold text-slate-800">{t('Archived grade and semester marks')}</h3>
          {periodsLoading
            ? <p role="status" className="mt-2 text-sm text-slate-500">{t('Loading archived marks…')}</p>
            : !sourcePeriods.length
              ? <p className="mt-2 rounded-md bg-slate-50 p-3 text-sm text-slate-600">{t('No archived marks are available to send for this student.')}</p>
              : <div className="mt-2 max-h-80 space-y-2 overflow-y-auto">
                {sourcePeriods.map((period) => {
                  const key = transferPeriodKey(period)
                  return <label key={key} className="block rounded-md border border-slate-200 p-3 hover:bg-slate-50">
                    <span className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={selectedPeriods.has(key)}
                        onChange={(event) => togglePeriod(period, event.target.checked)}
                        className="mt-1"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-slate-800">{periodLabel(period, t)}</span>
                        <span className="mt-1 block text-xs text-slate-600">
                          {period.subjects.map((subject) => `${subject.name}: ${formatMark(subject.total100) || '—'}`).join(' · ')}
                        </span>
                      </span>
                    </span>
                  </label>
                })}
              </div>}
        </div>}
        {!optionsLoading && !recipientSchools.length && <p role="status" className="text-sm text-slate-500">{t('No other active receiving schools are available.')}</p>}
        <Button
          type="submit"
          loading={sending}
          disabled={!recipientSchoolId || !selectedStudentId || !selectedPeriods.size || periodsLoading}
        >
          <ArrowLeftRight className="h-4 w-4" />{t('Send selected marks')}
        </Button>
      </form>
    </section>

    <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-panel" aria-labelledby="incoming-results-heading">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-primary-50 text-primary-700">
          <ArrowDownToLine className="h-5 w-5" />
        </span>
        <div>
          <h2 id="incoming-results-heading" className="font-bold text-slate-900">{t('Incoming student marks')}</h2>
          <p className="mt-1 text-sm text-slate-600">{t('Review the source school and marks, select the matching student, and accept to add the results to their transcript.')}</p>
        </div>
      </div>

      {incomingLoading
        ? <p role="status" className="mt-4 text-sm text-slate-500">{t('Loading incoming results…')}</p>
        : !incomingTransfers.length
          ? <p className="mt-4 rounded-md bg-slate-50 p-3 text-sm text-slate-600">{t('No incoming student results.')}</p>
          : <ul className="mt-4 space-y-4">
            {incomingTransfers.map((transfer) => {
              const isPending = transfer.status === 'Pending'
              const acceptMode = acceptModes[transfer.id] || 'match'
              const dateOfBirth = formatTransferDate(deriveStudentDateOfBirth(
                transfer.sourceStudentDateOfBirth,
                transfer.sourceStudentBirthYear,
                transfer.sourceStudentAge
              ))
              return <li key={transfer.id} className="rounded-lg border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-slate-900">
                      {transfer.sourceSchoolName}
                      {transfer.sourceSchoolIdentifier ? ` (${transfer.sourceSchoolIdentifier})` : ''}
                    </h3>
                    <p className="mt-1 text-sm text-slate-600">
                      {t('Source student')}: {transfer.sourceStudentName}
                      {transfer.sourceStudentNumber ? ` · ${t('ID/Code')} ${transfer.sourceStudentNumber}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {isPending && <Button
                      type="button"
                      variant="danger"
                      className="h-8 px-3"
                      loading={deletingTransferId === String(transfer.id)}
                      disabled={Boolean(deletingTransferId) || Boolean(acceptingTransferId)}
                      onClick={() => deleteTransfer(transfer)}
                    >
                      {t('Delete')}
                    </Button>}
                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${isPending ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                      {t(transfer.status)}
                    </span>
                  </div>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-[6rem_minmax(0,1fr)]">
                  <TransferStudentPhoto
                    src={transfer.sourceStudentPhotoUrl}
                    t={t}
                  />
                  <div className="min-w-0 text-sm text-slate-600">
                    <h4 className="font-semibold text-slate-900">{transfer.sourceStudentName}</h4>
                    <p className="mt-1">
                      {[transfer.sourceStudentGender && t(transfer.sourceStudentGender),
                        transfer.sourceStudentAge !== null && transfer.sourceStudentAge !== undefined
                          && `${t('Age')}: ${transfer.sourceStudentAge}`,
                        dateOfBirth && `${t('Date of birth')}: ${dateOfBirth}`]
                        .filter(Boolean).join(' · ') || t('Profile details unavailable')}
                    </p>
                    {transfer.sourceStudentAddress && <p className="mt-1 break-words">
                      {t('Sending-school address (reference)')}: {transfer.sourceStudentAddress}
                    </p>}
                    {(transfer.sourceStudentGuardianName || transfer.sourceStudentGuardianPhone)
                      && <p className="mt-1">
                        {t('Sending-school guardian (reference)')}: {[transfer.sourceStudentGuardianName, transfer.sourceStudentGuardianPhone]
                          .filter(Boolean).join(' · ')}
                      </p>}
                    {transfer.sourceStudentInitialAdmissionDate && <p className="mt-1">
                      {t('Initial admission date')}: {formatTransferDate(transfer.sourceStudentInitialAdmissionDate)}
                    </p>}
                  </div>
                </div>

                <div className="mt-3 space-y-2">
                  {transfer.periods.map((period) => <TransferPeriodMarks key={period.id} period={period} t={t} />)}
                </div>

                {isPending
                  ? <div className="mt-4 space-y-3">
                    <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700">
                      <legend className="mb-2 font-medium">{t('Accept transfer as')}</legend>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="radio"
                          name={`accept-mode-${transfer.id}`}
                          checked={acceptMode === 'match'}
                          onChange={() => setAcceptModes((current) => ({ ...current, [transfer.id]: 'match' }))}
                        />
                        {t('Match existing student')}
                      </label>
                      <label className="inline-flex items-center gap-2">
                        <input
                          type="radio"
                          name={`accept-mode-${transfer.id}`}
                          checked={acceptMode === 'register'}
                          onChange={() => setAcceptModes((current) => ({ ...current, [transfer.id]: 'register' }))}
                        />
                        {t('Register as new student & Accept')}
                      </label>
                    </fieldset>
                    {acceptMode === 'match' && <label className="block text-sm font-medium text-slate-700">
                      {t('Receiving student')}
                      <select
                        value={receivingStudentIds[transfer.id] || ''}
                        onChange={(event) => setReceivingStudentIds((current) => ({
                          ...current,
                          [transfer.id]: event.target.value,
                        }))}
                        className="mt-1 h-10 w-full rounded-md border border-slate-300 px-3"
                      >
                        <option value="">{t('Select the matching student')}</option>
                        {students.map((student) => <option key={student.id} value={student.id}>
                          {studentOptionLabel(student, t)}
                        </option>)}
                      </select>
                    </label>}
                    {acceptMode === 'register' && <RegisterStudent
                      key={`transfer-registration-${transfer.id}`}
                      transferRegistration={transfer}
                      onCancel={() => setAcceptModes((current) => ({ ...current, [transfer.id]: 'match' }))}
                      onComplete={(registrationData) => acceptTransfer(transfer, registrationData)}
                    />}
                    {acceptMode === 'match' && <Button
                      type="button"
                      loading={acceptingTransferId === String(transfer.id)}
                      disabled={!receivingStudentIds[transfer.id] || Boolean(acceptingTransferId)}
                      onClick={() => acceptTransfer(transfer)}
                    >
                      {t('Accept and add to transcript')}
                    </Button>}
                  </div>
                  : <p className="mt-3 text-sm text-emerald-800">
                    {t('Added to')}: {transfer.recipientStudentName}
                    {transfer.recipientStudentNumber ? ` · ${t('ID/Code')} ${transfer.recipientStudentNumber}` : ''}
                  </p>}
              </li>
            })}
          </ul>}
    </section>
  </section>
}
