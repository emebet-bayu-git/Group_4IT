import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { Camera, Check, ChevronLeft, ChevronRight, GraduationCap, ShieldCheck, Upload, UserRound } from 'lucide-react'
import { toast } from 'react-hot-toast'
import Button from './ui/Button.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicYearEc } from '../utils/academicYearFormat.js'
import {
  calculateStudentAge,
  deriveStudentDateOfBirth,
  normalizeStudentBirthDetails,
} from '../../../shared/studentAge.js'
import {
  isValidEthiopianMobilePhone,
  normalizeEthiopianMobilePhone,
} from '../../../shared/ethiopianMobilePhone.js'
import { formatEthiopianDate, parseFlexibleDate } from '../../../shared/ethiopianCalendar.js'

const steps = [
  { title: 'Personal details', short: 'Personal Details & Photo', icon: UserRound },
  { title: 'Guardian info', short: 'Guardian / Parent Info', icon: ShieldCheck },
  { title: 'Academic assignment', short: 'Class & Academic Year', icon: GraduationCap },
]

const getTodayDate = () => {
  const date = new Date()
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 10)
}
const initialData = {
  fullName: '', dob: '', gender: '', photoFile: null, parentPhoto: null, email: '',
  birthYear: '',
  phoneNumber: '', previousSchool: '', guardianName: '', guardianRelation: '', guardianPhone: '',
  guardianEmail: '', emergencyContactName: '', emergencyContactPhone: '',
  region: '', zone: '', woreda: '', kebele: '', houseNo: '',
  grade: '', section: '', academicYear: '', registrationDate: formatEthiopianDate(getTodayDate()),
}
const fallbackAcademicOptions = {
  years: [],
  sections: ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'].flatMap((gradeLevel) => (
    ['Section A', 'Section B', 'Section C'].map((sectionName) => ({ gradeLevel, sectionName }))
  )),
}

function Field({ name, label, type = 'text', requiredField = true, placeholder, options, emptyOption, formatOption, onChange, data, setField, touch, inputClass, hasError, touched, isValid, readOnly = false, valueOverride, hint, errorMessage = 'Enter a valid value.' }) {
  const { t } = useTranslation()
  return (
    <label className="block text-sm font-semibold text-slate-700">
      {t(label)}{requiredField && <span className="ml-1 text-danger-600">*</span>}
      <div className="relative">
        {options ? <select value={data[name]} onChange={(event) => onChange ? onChange(event.target.value) : setField(name, event.target.value)} onBlur={() => touch(name)} className={inputClass(name)}><option value="">{t(emptyOption || 'Select {field}', emptyOption ? undefined : { field: label.toLowerCase() })}</option>{options.map((option) => <option key={option} value={option}>{formatOption ? formatOption(option) : t(option)}</option>)}</select> : <input type={type} value={valueOverride ?? data[name] ?? ''} readOnly={readOnly} onChange={(event) => setField(name, event.target.value)} onBlur={() => touch(name)} placeholder={placeholder ? t(placeholder) : undefined} className={`${inputClass(name)} ${readOnly ? 'bg-slate-50 text-slate-600' : ''}`} />}
        {touched[name] && isValid(name) && data[name] && <Check className="absolute right-3 top-[19px] h-4 w-4 text-success-600" />}
      </div>
      {hint && <span className="mt-1 block text-xs font-normal text-slate-500">{t(hint)}</span>}
      {hasError(name) && <span className="mt-1 block text-xs font-medium text-danger-600">{t(errorMessage)}</span>}
    </label>
  )
}

export default function RegisterStudent({
  onCancel,
  onComplete,
  student = null,
  allowUnassigned = false,
  transferRegistration = null,
}) {
  const { t } = useTranslation()
  const transferMode = Boolean(transferRegistration)
  const transferIdentity = transferRegistration || {}
  const transferDateOfBirth = deriveStudentDateOfBirth(
    transferIdentity.sourceStudentDateOfBirth,
    transferIdentity.sourceStudentBirthYear,
    transferIdentity.sourceStudentAge
  )
  const transferDate = parseFlexibleDate(transferDateOfBirth || '')
  const transferPhone = String(transferIdentity.sourceStudentPhone || '').trim()
  const transferPhoneIsValid = isValidEthiopianMobilePhone(transferPhone)
  const transferHasCompleteIdentity = Boolean(
    transferIdentity.sourceStudentName
    && transferIdentity.sourceStudentGender
    && transferDateOfBirth
  )
  const studentDateOfBirth = deriveStudentDateOfBirth(
    student?.dob || student?.dateOfBirth || student?.birth_date,
    student?.birthYear,
    student?.age
  )
  const studentBirthDate = parseFlexibleDate(studentDateOfBirth || '')
  const [step, setStep] = useState(transferHasCompleteIdentity ? 1 : 0)
  const [data, setData] = useState(() => {
    if (transferMode) {
      return {
        ...initialData,
        fullName: transferIdentity.sourceStudentName || '',
        dob: formatEthiopianDate(transferDateOfBirth || ''),
        birthYear: String(transferDate.ethiopianYear || transferIdentity.sourceStudentBirthYear || ''),
        gender: transferIdentity.sourceStudentGender || '',
        phoneNumber: transferPhoneIsValid ? normalizeEthiopianMobilePhone(transferPhone) : '',
        previousSchool: transferIdentity.sourceSchoolName || '',
      }
    }
    return student ? {
      ...initialData,
      ...student,
      dob: formatEthiopianDate(studentDateOfBirth || ''),
      birthYear: String(studentBirthDate.ethiopianYear || student.birthYear || ''),
      registrationDate: formatEthiopianDate(student.registrationDate || ''),
      photoFile: null,
      parentPhoto: null,
    } : initialData
  })
  const [touched, setTouched] = useState({})
  const [photoPreview, setPhotoPreview] = useState(student?.photoUrl || transferIdentity.sourceStudentPhotoUrl || '')
  const [parentPhotoPreview, setParentPhotoPreview] = useState(student?.parentPhotoUrl || '')
  const [saving, setSaving] = useState(false)
  const [studentId, setStudentId] = useState('')
  const [academicOptions, setAcademicOptions] = useState(fallbackAcademicOptions)
  const [activeAcademicPeriod, setActiveAcademicPeriod] = useState(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraTarget, setCameraTarget] = useState('student')
  const [cameraError, setCameraError] = useState('')
  const cameraVideoRef = useRef(null)
  const cameraStreamRef = useRef(null)
  const setField = (field, value) => {
    const parsedDate = field === 'dob' ? parseFlexibleDate(value) : null
    const fieldValue = ['phoneNumber', 'guardianPhone', 'emergencyContactPhone'].includes(field)
      ? normalizeEthiopianMobilePhone(value)
      : value
    setData((current) => ({
      ...current,
      [field]: fieldValue,
      ...(parsedDate?.valid && parsedDate.ethiopianYear
        ? { birthYear: String(parsedDate.ethiopianYear) }
        : {}),
    }))
  }
  const touch = (field) => setTouched((current) => ({ ...current, [field]: true }))
  const age = calculateStudentAge(data.dob, data.birthYear)
  useEffect(() => {
    if (transferMode) return undefined
    let active = true
    axios.get('/api/academic-options', {
      headers: { Authorization: `Bearer ${readSessionToken()}` },
    }).then(({ data }) => {
      if (!active) return
      setAcademicOptions(data)
      const token = readSessionToken()
      axios.get('/api/academic/active-year', {
        headers: { Authorization: `Bearer ${token}` },
      }).then(({ data: activePeriod }) => {
        if (!active) return
        const years = [...data.years]
        for (const year of [activePeriod?.academicYear, student?.academicYear]) {
          if (year && !years.includes(year)) years.unshift(year)
        }
        setActiveAcademicPeriod(activePeriod)
        setAcademicOptions({ ...data, years })
        setData((current) => ({
          ...current,
          academicYear: student?.academicYear || activePeriod?.academicYear || years[0] || '',
          section: data.sections.some((section) => section.gradeLevel === current.grade && section.sectionName === current.section)
            ? current.section
            : '',
        }))
      }).catch((error) => {
        if (!active) return
        setActiveAcademicPeriod(null)
        setData((current) => ({
          ...current,
          academicYear: student?.academicYear || data.years[0] || '',
          section: '',
        }))
        toast.error(t(error.response?.data?.message || 'Unable to load the active academic year and semester.'))
      })
    }).catch((error) => {
      if (active) toast.error(t(error.response?.data?.message || 'Unable to load current academic assignments.'))
    })
    return () => { active = false }
  }, [])
  useEffect(() => {
    const refreshActiveAcademicContext = async () => {
      if (student || transferMode) return
      try {
        const token = readSessionToken()
        const [{ data: activePeriod }, { data: options }] = await Promise.all([
          axios.get('/api/academic/active-year', { headers: { Authorization: `Bearer ${token}` } }),
          axios.get('/api/academic-options', { headers: { Authorization: `Bearer ${token}` } }),
        ])
        setActiveAcademicPeriod(activePeriod)
        const years = [...options.years]
        if (activePeriod?.academicYear && !years.includes(activePeriod.academicYear)) {
          years.unshift(activePeriod.academicYear)
        }
        setAcademicOptions({ ...options, years })
        setData((current) => ({
          ...current,
          academicYear: activePeriod?.academicYear || years[0] || '',
        }))
      } catch (error) {
        toast.error(t(error.response?.data?.message || 'Unable to refresh the active academic year.'))
      }
    }
    window.addEventListener('academic-context-changed', refreshActiveAcademicContext)
    let channel
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel('academic-context')
      channel.addEventListener('message', refreshActiveAcademicContext)
    }
    return () => {
      window.removeEventListener('academic-context-changed', refreshActiveAcademicContext)
      channel?.close()
    }
  }, [student, transferMode, t])
  useEffect(() => {
    if (!data.photoFile || typeof URL.createObjectURL !== 'function') return undefined
    const previewUrl = URL.createObjectURL(data.photoFile)
    setPhotoPreview(previewUrl)
    return () => URL.revokeObjectURL?.(previewUrl)
  }, [data.photoFile])
  useEffect(() => {
    if (!data.parentPhoto || typeof URL.createObjectURL !== 'function') return undefined
    const previewUrl = URL.createObjectURL(data.parentPhoto)
    setParentPhotoPreview(previewUrl)
    return () => URL.revokeObjectURL?.(previewUrl)
  }, [data.parentPhoto])
  useEffect(() => () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop())
  }, [])
  const isValid = (field) => {
    const value = data[field]?.trim?.() ?? data[field]
    if (field === 'dob') return !value || normalizeStudentBirthDetails(value, data.birthYear).valid
    if (field === 'birthYear') return !value
      ? !data.dob || normalizeStudentBirthDetails(data.dob, '').valid
      : normalizeStudentBirthDetails(data.dob, value).valid
    if (field === 'section') return !value || academicOptions.sections.some((section) => section.gradeLevel === data.grade && section.sectionName === value)
    if (field === 'houseNo') return !value || value.length <= 40
    if (field === 'email') return !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    if (field === 'guardianEmail') return !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    if (['phoneNumber', 'guardianPhone', 'emergencyContactPhone'].includes(field)) return isValidEthiopianMobilePhone(value)
    return value !== undefined && value !== '' && value !== null
  }
  const required = {
    0: ['fullName', 'gender', 'phoneNumber', 'previousSchool'],
    1: ['region', 'zone', 'woreda', 'kebele', 'guardianName', 'guardianRelation', 'guardianPhone', 'emergencyContactName', 'emergencyContactPhone'],
    2: ['grade', 'academicYear', 'registrationDate'],
  }
  const hasError = (field) => touched[field] && !isValid(field)
  const requiredFields = transferMode
    ? step === 0
      ? required[0].filter((field) => field !== 'phoneNumber')
      : required[step]
    : required[step]
  const stepValid = () => requiredFields.every((field) => isValid(field))
    && (!transferMode || !data.phoneNumber || isValid('phoneNumber'))
    && (step !== 0 || (transferMode
      ? Boolean(data.dob) && isValid('dob')
      : data.dob
        ? isValid('dob') && isValid('birthYear')
        : isValid('birthYear') && Boolean(data.birthYear)))
  const next = () => {
    requiredFields.forEach(touch)
    if (step === 0) {
      touch('dob')
      touch('birthYear')
    }
    if (transferMode && data.phoneNumber) touch('phoneNumber')
    if (stepValid()) setStep((current) => Math.min(2, current + 1))
  }
  const inputClass = (field) => `mt-1.5 h-10 w-full rounded-md border bg-white px-3 text-sm outline-none transition ${hasError(field) ? 'border-danger-500 ring-2 ring-danger-100' : touched[field] && isValid(field) ? 'border-success-500 ring-2 ring-success-100' : 'border-slate-300 focus:border-primary-500 focus:ring-2 focus:ring-primary-100'}`
  const fieldProps = { data, setField, touch, inputClass, hasError, touched, isValid }
  const stopCamera = () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop())
    cameraStreamRef.current = null
  }
  const closeCamera = () => {
    stopCamera()
    setCameraOpen(false)
    setCameraError('')
  }
  const openCamera = async (target = 'student') => {
    setCameraTarget(target)
    setCameraError('')
    setCameraOpen(true)
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(t('Camera access is not supported by this browser. Please upload a photo instead.'))
      return
    }
    try {
      stopCamera()
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } },
        audio: false,
      })
      cameraStreamRef.current = stream
      window.setTimeout(async () => {
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream
          await cameraVideoRef.current.play?.()
        }
      }, 0)
    } catch (error) {
      const message = error?.name === 'NotAllowedError'
        ? t('Camera permission was denied. Allow camera access or upload a photo instead.')
        : t('Unable to open the camera. Please upload a photo instead.')
      setCameraError(message)
      toast.error(message)
    }
  }
  const capturePhoto = () => {
    const video = cameraVideoRef.current
    if (!video || !video.videoWidth || !video.videoHeight) {
      const message = t('The camera is not ready yet. Please wait a moment and try again.')
      setCameraError(message)
      toast.error(message)
      return
    }
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    canvas.toBlob((blob) => {
      if (!blob) {
        const message = t('Unable to capture the photo. Please try again or upload a photo.')
        setCameraError(message)
        toast.error(message)
        return
      }
      const file = new File([blob], `${cameraTarget}-photo.jpg`, { type: 'image/jpeg' })
      if (cameraTarget === 'parent') setField('parentPhoto', file)
      else setField('photoFile', file)
      closeCamera()
      toast.success(t('Photo captured successfully.'))
    }, 'image/jpeg', 0.92)
  }
  const selectStudentPhoto = (file) => {
    if (!file) return
    if (/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setField('photoFile', file)
      return
    }
    toast.error(t('Please select a clear JPG, PNG, or WebP photo.'))
  }
  const selectParentPhoto = (file) => {
    if (!file) return
    if (/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setField('parentPhoto', file)
      return
    }
    toast.error(t('Please select a clear JPG, PNG, or WebP photo.'))
  }
  const completeRegistration = async () => {
    requiredFields.forEach(touch)
    if (!stepValid()) return
    setSaving(true)
    try {
      const submissionData = {
        ...data,
        phoneNumber: normalizeEthiopianMobilePhone(data.phoneNumber),
        guardianPhone: normalizeEthiopianMobilePhone(data.guardianPhone),
        emergencyContactPhone: normalizeEthiopianMobilePhone(data.emergencyContactPhone),
      }
      const createdStudent = await onComplete?.(submissionData)
      if (transferMode) return
      setStudentId(createdStudent.studentId)
      toast.success(t(student ? 'Student details updated successfully.' : 'Student registration saved successfully.'))
    } catch (error) {
      const message = error.response?.data?.message || error.message || t('Unable to save student registration.')
      toast.error(t(message))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="mx-auto max-w-5xl">
      {studentId ? <section className="rounded-lg border border-success-200 bg-white p-8 text-center shadow-panel"><span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-success-50 text-success-700"><Check className="h-6 w-6" /></span><h1 className="mt-4 text-2xl font-bold text-slate-900">{t(student ? 'Student updated' : 'Student registered')}</h1><p className="mt-2 text-sm text-slate-600">{data.fullName} {t(student ? 'has been updated.' : 'is saved and can sign in with this Student ID:')}</p>{!student && <p className="mt-3 text-2xl font-bold text-primary-800">{studentId}</p>}{!student && <p className="mt-2 text-xs text-slate-500">{t('Temporary password: 12345678. It must be changed at first sign-in.')}</p>}<Button className="mt-6" onClick={onCancel}>{t('Back to student directory')}</Button></section> : <>
      <div className="mb-6"><p className="text-sm font-semibold text-primary-700">{t(student ? 'Student records' : 'Enrollment')}</p><h1 className="mt-1 text-2xl font-bold text-slate-900">{student ? t('Edit {name}', { name: student.fullName }) : t('Register new student')}</h1></div>
      <nav className="mb-6 rounded-lg border border-slate-200 bg-white px-4 py-5 shadow-panel" aria-label={t('Registration progress')}>
        <ol className="grid grid-cols-3 gap-2">{steps.map((item, index) => { const Icon = item.icon; return <li key={item.title} className="relative flex items-center gap-2 sm:gap-3"><span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-bold ${index < step ? 'bg-success-600 text-white' : index === step ? 'bg-primary-800 text-white' : 'bg-slate-100 text-slate-500'}`}>{index < step ? <Check className="h-4 w-4" /> : index + 1}</span><div className="hidden min-w-0 sm:block"><p className={`truncate text-xs font-semibold ${index <= step ? 'text-slate-900' : 'text-slate-400'}`}>{t(item.short)}</p><p className="mt-0.5 text-xs text-slate-400">{t('Step {step}', { step: index + 1 })}</p></div>{index < 2 && <span className={`absolute left-[calc(50%+20px)] right-0 top-4 hidden h-px sm:block ${index < step ? 'bg-success-500' : 'bg-slate-200'}`} />}</li> })}</ol>
      </nav>
      <section className="rounded-lg border border-slate-200 bg-white shadow-panel"><div className="border-b border-slate-200 px-5 py-4"><h2 className="font-bold text-slate-900">{t(steps[step].short)}</h2><p className="mt-1 text-sm text-slate-500">{t('Step {step} of 3', { step: step + 1 })}</p></div><div className="p-5 sm:p-6">
        {step === 0 && <div className="grid gap-6 md:grid-cols-[180px_minmax(0,1fr)]">
          <div>
            <p className="mb-2 text-sm font-semibold text-slate-700">{t('Student photo')}</p>
            <div className="grid aspect-square w-full place-items-center overflow-hidden rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 text-slate-400">{photoPreview ? <img src={photoPreview} alt={t('Student preview')} className="h-full w-full object-cover" /> : <Camera className="h-9 w-9" />}</div>
            <div className="mt-3 grid gap-2">
              <button type="button" onClick={() => openCamera('student')} className="flex w-full items-center justify-center gap-2 rounded-md border border-primary-300 bg-primary-50 px-3 py-2 text-sm font-semibold text-primary-800 hover:bg-primary-100"><Camera className="h-4 w-4" />{t('Use camera')}</button>
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Upload className="h-4 w-4" />{t('Upload clear photo')}<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={(event) => selectStudentPhoto(event.target.files?.[0] || null)} /></label>
            </div>
            <p className="mt-2 text-xs text-slate-500">{t('Use a clear front-facing image in JPG, PNG, or WebP format.')}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field {...fieldProps} name="fullName" label="Full name" placeholder="Student full name" />
            <Field {...fieldProps} name="dob" label="Date of birth" requiredField={transferMode} placeholder="DD/MM/YYYY or 1 Meskerem YYYY" />
            <Field {...fieldProps} name="birthYear" label="Birth year" type="number" requiredField={false} placeholder="Birth year" />
            <Field {...fieldProps} name="age" label="Age" requiredField={false} readOnly valueOverride={age ?? ''} hint="Automatically calculated from date of birth or birth year." />
            <Field {...fieldProps} name="gender" label="Gender" options={["Female", "Male"]} />
            <Field {...fieldProps} name="phoneNumber" label="Phone number" requiredField={!transferMode} type="tel" placeholder="Student phone number" errorMessage="Enter a valid Ethiopian mobile number: 10 digits starting with 09 or 07." />
            <Field {...fieldProps} name="previousSchool" label="Previous school" placeholder="Previous school" />
            <Field {...fieldProps} name="email" label="Email (optional)" type="email" requiredField={false} placeholder="student@example.com" />
          </div>
        </div>}
        {!student && <p className="mt-4 rounded-md bg-slate-50 p-3 text-sm text-slate-600">{t('New student accounts receive temporary password 12345678 and must change it at first sign-in.')}</p>}
        {transferMode && step === 1 && <div className="mb-5 flex flex-wrap items-center gap-4 rounded-md border border-primary-100 bg-primary-50 p-4">
          <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-md border border-slate-200 bg-white text-slate-400">
            {photoPreview
              ? <img src={photoPreview} alt={t('Student preview')} className="h-full w-full object-cover" />
              : <UserRound className="h-8 w-8" />}
          </div>
          <div className="min-w-0 text-sm text-primary-900">
            <p className="font-semibold">{data.fullName}</p>
            <p className="mt-1">{t(data.gender)} · {t('Date of birth')}: {data.dob}</p>
            {data.birthYear && <p className="mt-1">{t('Birth year')}: {data.birthYear} · {t('Age')}: {age ?? ''}</p>}
            {data.phoneNumber && <p className="mt-1">{t('Phone number')}: {data.phoneNumber}</p>}
            <p className="mt-1 text-xs text-primary-700">{t('Previous school')}: {transferIdentity.sourceSchoolName || ''}</p>
          </div>
        </div>}
        {step === 1 && <div className="grid gap-6 md:grid-cols-[180px_minmax(0,1fr)]">
          <div>
            <p className="mb-2 text-sm font-semibold text-slate-700">{t('Parent photo')}</p>
            <div onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); selectParentPhoto(event.dataTransfer.files?.[0]) }} className="grid aspect-square w-full place-items-center overflow-hidden rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 text-slate-400">
              {parentPhotoPreview ? <img src={parentPhotoPreview} alt={t('Parent or guardian preview')} className="h-full w-full object-cover" /> : <Camera className="h-9 w-9" />}
            </div>
            <div className="mt-3 grid gap-2">
              <button type="button" onClick={() => openCamera('parent')} className="flex w-full items-center justify-center gap-2 rounded-md border border-primary-300 bg-primary-50 px-3 py-2 text-sm font-semibold text-primary-800 hover:bg-primary-100"><Camera className="h-4 w-4" />{t('Use camera')}</button>
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Upload className="h-4 w-4" />{t('Upload clear photo')}<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={(event) => selectParentPhoto(event.target.files?.[0] || null)} /></label>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field {...fieldProps} name="region" label="Region" placeholder="Region" />
            <Field {...fieldProps} name="zone" label="Zone" placeholder="Zone" />
            <Field {...fieldProps} name="woreda" label="Woreda" placeholder="Woreda" />
            <Field {...fieldProps} name="kebele" label="Kebele" placeholder="Kebele" />
            <Field {...fieldProps} name="houseNo" label="House number (optional)" requiredField={false} placeholder="House number" />
            <Field {...fieldProps} name="guardianName" label="Guardian name" placeholder="Parent or guardian full name" />
            <Field {...fieldProps} name="guardianRelation" label="Guardian relation" options={["Mother", "Father", "Parent", "Uncle", "Aunt", "Sibling", "Guardian", "Other"]} />
            <Field {...fieldProps} name="guardianPhone" label="Guardian phone" type="tel" placeholder="Guardian phone number" errorMessage="Enter a valid Ethiopian mobile number: 10 digits starting with 09 or 07." />
            <Field {...fieldProps} name="guardianEmail" label="Guardian email (optional)" requiredField={false} type="email" placeholder="guardian@example.com" />
            <Field {...fieldProps} name="emergencyContactName" label="Emergency contact name" placeholder="Emergency contact full name" />
            <Field {...fieldProps} name="emergencyContactPhone" label="Emergency contact phone" type="tel" placeholder="Emergency contact phone" errorMessage="Enter a valid Ethiopian mobile number: 10 digits starting with 09 or 07." />
          </div>
        </div>}
        {step === 2 && <div className="grid gap-4 sm:grid-cols-2">
          <Field {...fieldProps} name="grade" label="Grade" options={['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']} onChange={(grade) => { setField('grade', grade); if (!academicOptions.sections.some((item) => item.gradeLevel === grade && item.sectionName === data.section)) setField('section', '') }} />
          {allowUnassigned
            ? <div className="rounded-md border border-warning-200 bg-warning-50 p-4 text-sm text-warning-800">
              {t('Section assignment is locked until the Registrar completes student check-in.')}
            </div>
            : <Field {...fieldProps} name="section" label="Section" requiredField={false} emptyOption="Unassigned — assign a section later" options={academicOptions.sections.filter((item) => item.gradeLevel === data.grade).map((item) => item.sectionName)} />}
          <Field {...fieldProps} name="academicYear" label="Academic year" options={academicOptions.years} formatOption={formatAcademicYearEc} emptyOption={academicOptions.years.length ? undefined : 'No academic years configured'} />
          {activeAcademicPeriod?.semester && <p className="text-sm text-slate-600 sm:col-span-2">
            {t('Current academic period')}: {formatAcademicYearEc(activeAcademicPeriod.academicYear)} · {activeAcademicPeriod.semester}
          </p>}
          <Field {...fieldProps} name="registrationDate" label="Registration date" placeholder="DD/MM/YYYY or 1 Meskerem YYYY" />
          <div className="rounded-md border border-primary-100 bg-primary-50 p-4 sm:col-span-2"><p className="text-sm font-semibold text-primary-900">{t('Registration summary')}</p><p className="mt-1 text-sm text-primary-700">{data.fullName || t('Student')} will be assigned to {data.grade || t('a grade')} · {data.section || t('Unassigned — assign a section later')} for {formatAcademicYearEc(data.academicYear)}.</p></div>
        </div>}
      </div><div className="flex items-center justify-between border-t border-slate-200 px-5 py-4">
        <Button
          variant="secondary"
          disabled={saving}
          onClick={step === 0 || (transferMode && step === 1)
            ? onCancel
            : () => setStep((current) => current - 1)}
        >
          <ChevronLeft className="h-4 w-4" />
          {step === 0 || (transferMode && step === 1) ? t('Cancel') : t('Previous')}
        </Button>
        {step < 2 && !(transferMode && step === 1)
          ? <Button disabled={transferMode && !stepValid()} onClick={next}>{t('Continue')}<ChevronRight className="h-4 w-4" /></Button>
          : <Button variant="success" disabled={transferMode && !stepValid()} loading={saving} onClick={completeRegistration}>
            <Check className="h-4 w-4" />{t(transferMode ? 'Accept and add to transcript' : 'Complete registration')}
          </Button>}
      </div></section>
      </>}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-label={t('Take a photo')}>
          <div className="w-full max-w-lg rounded-lg bg-white p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="font-bold text-slate-900">{t(cameraTarget === 'parent' ? 'Parent photo camera' : 'Student photo camera')}</h2>
                <p className="mt-1 text-xs text-slate-500">{t('Position the face clearly in the center and use good light.')}</p>
              </div>
              <button type="button" onClick={closeCamera} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">{t('Close')}</button>
            </div>
            {cameraError
              ? <div role="alert" className="rounded-md border border-danger-200 bg-danger-50 p-4 text-sm text-danger-700">{cameraError}</div>
              : <video ref={cameraVideoRef} muted playsInline autoPlay className="aspect-square w-full rounded-md bg-slate-950 object-cover" aria-label={t('Camera preview')} />}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" onClick={closeCamera}>{t('Cancel')}</Button>
              <Button onClick={capturePhoto} disabled={Boolean(cameraError)}><Camera className="h-4 w-4" />{t('Capture photo')}</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
