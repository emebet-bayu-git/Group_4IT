import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { Pencil, Send, Trash2 } from 'lucide-react'
import { toast } from 'react-hot-toast'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { useAcademicContext } from '../contexts/AcademicContext.jsx'
import { formatAcademicPeriodEc, formatAcademicYearEc } from '../utils/academicYearFormat.js'

const authConfig = (period = null) => ({
  headers: {
    Authorization: `Bearer ${readSessionToken()}`,
    ...(period?.academicYearId ? { 'X-Academic-Year-Id': String(period.academicYearId) } : {}),
    ...(period?.semesterId ? { 'X-Academic-Semester-Id': String(period.semesterId) } : {}),
    ...(period?.semester ? { 'X-Academic-Semester': String(period.semester) } : {}),
  },
})

function getClassSectionName(gradeLevel, sectionName) {
  const gradeNumber = String(gradeLevel).match(/\d+/)?.[0]
  return gradeNumber
    ? String(sectionName || '')
      .trim()
      .replace(new RegExp(`^Grade\\s*${gradeNumber}\\s*[·.-]?\\s*`, 'i'), '')
      .replace(new RegExp(`^${gradeNumber}\\s*`, 'i'), '')
    : sectionName
}

function normalizeGradeLevel(value) {
  const text = String(value ?? '').trim()
  const match = /^(?:grade\s*)?(\d+)$/i.exec(text)
  return match ? `Grade ${Number(match[1])}` : text
}

function normalizeStudents(students) {
  return (Array.isArray(students) ? students : []).map((student) => ({
    ...student,
    assessment40: student.assessment40 ?? '',
    final60: student.final60 ?? '',
  }))
}

function normalizeMarkValue(value) {
  if (value === '' || value === null || value === undefined) return ''
  const numeric = Number(value)
  return Number.isNaN(numeric) ? String(value) : String(numeric)
}

function markSignature(student) {
  return `${normalizeMarkValue(student.assessment40)}:${normalizeMarkValue(student.final60)}`
}

function getMarkError(value, maximum) {
  if (value === '') return ''
  const mark = Number(value)
  if (!Number.isFinite(mark)) return 'Enter a valid mark'
  if (mark < 0) return 'Min 0'
  if (mark > maximum) return `Max ${maximum}`
  if (Math.abs(mark * 100 - Math.round(mark * 100)) > 1e-8) return 'Use at most 2 decimal places'
  return ''
}

export default function GradeEntryView({
  initialAssignmentId,
  readOnly = false,
  workspaceTitle,
  submissionTarget = 'Unit Leader',
}) {
  const { t } = useTranslation()
  const { period: academicContextPeriod } = useAcademicContext()
  const academicYearContextId = academicContextPeriod?.academicYearId ?? ''
  const academicTermContextId = academicContextPeriod?.semesterId ?? ''
  const [classes, setClasses] = useState([])
  const [selectedId, setSelectedId] = useState(initialAssignmentId ? String(initialAssignmentId) : '')
  const [selectedGrade, setSelectedGrade] = useState('')
  const [selectedSection, setSelectedSection] = useState('')
  const [period, setPeriod] = useState(null)
  const [classInfo, setClassInfo] = useState(null)
  const [students, setStudents] = useState([])
  const [loadingClasses, setLoadingClasses] = useState(true)
  const [loadingStudents, setLoadingStudents] = useState(false)
  const [saving, setSaving] = useState(false)
  const [subjectSubmitting, setSubjectSubmitting] = useState(false)
  const [rowBusy, setRowBusy] = useState('')
  const [loadError, setLoadError] = useState(false)
  const [loadErrorMessage, setLoadErrorMessage] = useState('')
  const [editingRows, setEditingRows] = useState({})
  const [hasUnsavedMarkChanges, setHasUnsavedMarkChanges] = useState(false)
  const [focusTarget, setFocusTarget] = useState(null)
  const gradeInputRefs = useRef(new Map())
  const savedMarkSignaturesRef = useRef(new Map())

  const syncStudentMarks = (studentRows) => {
    const normalized = normalizeStudents(studentRows)
    savedMarkSignaturesRef.current = new Map(normalized.map((student) => [
      String(student.id),
      markSignature(student),
    ]))
    setStudents(normalized)
    setHasUnsavedMarkChanges(false)
  }

  const setEditedStudentMarks = (nextStudents) => {
    setStudents(nextStudents)
    setHasUnsavedMarkChanges(nextStudents.some((student) => (
      savedMarkSignaturesRef.current.get(String(student.id)) !== markSignature(student)
    )))
  }

  useEffect(() => {
    if (!focusTarget) return
    const input = gradeInputRefs.current.get(`${focusTarget.studentId}:${focusTarget.field}`)
    input?.focus()
    input?.select()
  }, [focusTarget])

  useEffect(() => {
    let active = true
    setLoadingClasses(true)
    setStudents([])
    savedMarkSignaturesRef.current = new Map()
    setHasUnsavedMarkChanges(false)
    setEditingRows({})
    setClassInfo(null)
    axios.get('/api/teacher/classes', authConfig(academicContextPeriod)).then(({ data }) => {
      if (!active) return
      const available = (Array.isArray(data?.classes) ? data.classes : []).map((item) => ({
        ...item,
        gradeLevel: normalizeGradeLevel(item.gradeLevel),
      }))
      setClasses(available)
      setPeriod(data?.period ?? null)
      setLoadError(false)
      setLoadErrorMessage('')
      setSelectedId((current) => available.some((item) => String(item.id) === current)
        ? current
        : String(available[0]?.id || ''))
    }).catch((requestError) => {
      if (active) {
        setLoadError(true)
        const message = requestError.response?.data?.message || 'Unable to load assigned classes.'
        setLoadErrorMessage(message)
        setClasses([])
        setSelectedId('')
        toast.error(t(message), {
          id: 'teacher-assigned-classes-load',
        })
      }
    }).finally(() => {
      if (active) setLoadingClasses(false)
    })
    return () => { active = false }
  }, [academicYearContextId, academicTermContextId])

  useEffect(() => {
    if (!classes.length) {
      setSelectedGrade('')
      setSelectedSection('')
      return
    }
    const selected = classes.find((item) => String(item.id) === selectedId)
    const nextGrade = selected?.gradeLevel || selectedGrade || classes[0].gradeLevel
    const gradeClasses = classes.filter((item) => item.gradeLevel === nextGrade)
    const nextSection = gradeClasses.some((item) => item.sectionName === selectedSection)
      ? selectedSection
      : gradeClasses[0]?.sectionName || ''
    setSelectedGrade(nextGrade)
    setSelectedSection(nextSection)
  }, [classes])

  useEffect(() => {
    if (!selectedId) {
      setStudents([])
      setClassInfo(null)
      setLoadingStudents(false)
      return undefined
    }
    let active = true
    savedMarkSignaturesRef.current = new Map()
    setHasUnsavedMarkChanges(false)
    setLoadError(false)
    setLoadErrorMessage('')
    setLoadingStudents(true)
    axios.get(`/api/teacher/classes/${selectedId}/grades`, authConfig(academicContextPeriod)).then(({ data }) => {
      if (!active) return
      setClassInfo(data?.class ?? null)
      setPeriod(data?.period ?? null)
      syncStudentMarks(data?.students)
    }).catch((requestError) => {
      if (active) {
        setLoadError(true)
        setStudents([])
        const message = requestError.response?.data?.message || 'Unable to load students for this class.'
        setLoadErrorMessage(message)
        toast.error(t(message), {
          id: 'teacher-class-roster-load',
        })
      }
    }).finally(() => {
      if (active) setLoadingStudents(false)
    })
    return () => { active = false }
  }, [selectedId, academicYearContextId, academicTermContextId])

  const updateScore = (studentId, field, value) => {
    const nextStudents = students.map((student) => (
      student.id === studentId ? { ...student, [field]: value } : student
    ))
    setEditedStudentMarks(nextStudents)
  }
  const handleScoreChange = (studentId, field, maximum) => (event) => {
    const value = event.target.value
    if (value === '') {
      updateScore(studentId, field, value)
      return
    }

    const mark = Number(value)
    if (Number.isNaN(mark) || mark < 0 || mark > maximum) return
    updateScore(studentId, field, value)
  }
  const hasInvalidMarks = students.some((student) => (
    getMarkError(student.assessment40, 40) || getMarkError(student.final60, 60)
  ))
  const isLockedForRegistrar = classInfo?.isLockedForRegistrar === true
  const isSubmittedToUnitLeader = classInfo?.isSubmittedToUnitLeader === true
  const isLockedForEditing = isLockedForRegistrar || isSubmittedToUnitLeader
  const workflowStatus = isLockedForRegistrar
    ? classInfo?.workflowStatus || 'Pending Registrar Approval'
    : isSubmittedToUnitLeader
      ? 'Pending Unit Leader Review'
      : classInfo?.workflowStatus === 'Returned for Revision'
        ? 'Returned for Revision'
        : 'Draft'
  const hasPriorUnitLeaderSubmission = Boolean(classInfo?.subjectSubmissionAt)
  const isReturnedForRevision = workflowStatus === 'Returned for Revision'
  const needsResubmission = !isLockedForRegistrar && (
    isReturnedForRevision
    || (isSubmittedToUnitLeader && hasUnsavedMarkChanges)
    || (hasPriorUnitLeaderSubmission && !isSubmittedToUnitLeader)
  )
  const unitLeaderSubmissionState = isLockedForRegistrar || isSubmittedToUnitLeader && !needsResubmission
    ? 'Sent to Unit Leader'
    : needsResubmission
      ? 'Needs Resubmission'
      : 'Not Sent'
  const unitLeaderSubmissionNote = isLockedForRegistrar
    ? 'These marks were sent to the Unit Leader and forwarded to the Registrar.'
    : needsResubmission && hasUnsavedMarkChanges
      ? 'New edits need to be saved and submitted again to the Unit Leader.'
      : needsResubmission && isReturnedForRevision
        ? 'These marks were returned. Correct them and resubmit to the Unit Leader.'
        : needsResubmission
          ? 'Saved changes need to be resubmitted to the Unit Leader.'
          : isSubmittedToUnitLeader
            ? 'These marks have been sent to the Unit Leader. Editing is locked until they are returned for revision.'
            : 'These marks have not been sent to the Unit Leader yet. Save them, then submit to send.'
  const submitButtonLabel = !isLockedForRegistrar
    && (isSubmittedToUnitLeader || hasPriorUnitLeaderSubmission || isReturnedForRevision)
    ? 'Resubmit Marks to Unit Leader'
    : 'Submit Marks to Unit Leader'

  const startEditingRow = (student, field = 'assessment40') => {
    const studentKey = String(student.id)
    setEditingRows((current) => current[studentKey]
      ? current
      : {
          ...current,
          [studentKey]: {
            assessment40: student.assessment40,
            final60: student.final60,
          },
        })
    setFocusTarget({ studentId: studentKey, field })
  }

  const cancelEditingRow = (student) => {
    const studentKey = String(student.id)
    const original = editingRows[studentKey]
    if (original) {
      const nextStudents = students.map((row) => (
        String(row.id) === studentKey ? { ...row, ...original } : row
      ))
      setEditedStudentMarks(nextStudents)
    }
    setEditingRows((current) => {
      const next = { ...current }
      delete next[studentKey]
      return next
    })
  }

  const handleGradeKeyDown = (event, student, field, studentIndex) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      if (field === 'assessment40') {
        gradeInputRefs.current.get(`${student.id}:final60`)?.focus()
      } else {
        const nextStudent = students[studentIndex + 1]
        if (nextStudent) startEditingRow(nextStudent)
      }
      return
    }
    if (event.key !== 'Tab' || event.shiftKey) return
    if (field === 'assessment40') {
      event.preventDefault()
      gradeInputRefs.current.get(`${student.id}:final60`)?.focus()
      return
    }
    const nextStudent = students[studentIndex + 1]
    if (nextStudent) {
      event.preventDefault()
      startEditingRow(nextStudent)
    }
  }

  const saveStudentGrade = async (student) => {
    if (getMarkError(student.assessment40, 40) || getMarkError(student.final60, 60)) {
      toast.error(t('Marks must be between 0 and 40 for Assessment and 0 and 60 for Final.'))
      return
    }
    if (student.assessment40 === '' || student.final60 === '') {
      toast.error(t('Enter both marks before saving this row.'))
      return
    }
    setRowBusy(String(student.id))
    try {
      const { data } = await axios.put(`/api/teacher/classes/${selectedId}/grades`, {
        grades: [{
          studentId: student.id,
          assessment40: Number(student.assessment40),
          final60: Number(student.final60),
        }],
      }, authConfig(academicContextPeriod))
      const { data: refreshed } = await axios.get(`/api/teacher/classes/${selectedId}/grades`, authConfig(academicContextPeriod))
      setClassInfo(refreshed?.class ?? null)
      setPeriod(refreshed?.period ?? null)
      syncStudentMarks(refreshed?.students)
      setEditingRows((current) => {
        const next = { ...current }
        delete next[String(student.id)]
        return next
      })
      toast.success(t("{name}'s marks updated · {semester}, {year}.", { name: student.name, semester: data.semester, year: formatAcademicYearEc(data.academicYear) }))
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || `Unable to update ${student.name}'s marks.`))
    } finally {
      setRowBusy('')
    }
  }

  const deleteStudentGrade = async (student) => {
    if (!window.confirm(t("Delete {name}'s marks for this class and semester?", { name: student.name }))) return
    setRowBusy(String(student.id))
    try {
      await axios.delete(`/api/teacher/classes/${selectedId}/grades/${student.id}`, authConfig(academicContextPeriod))
      const { data } = await axios.get(`/api/teacher/classes/${selectedId}/grades`, authConfig(academicContextPeriod))
      setClassInfo(data?.class ?? null)
      setPeriod(data?.period ?? null)
      syncStudentMarks(data?.students)
      toast.success(t("{name}'s marks deleted.", { name: student.name }))
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || `Unable to delete ${student.name}'s result.`))
    } finally {
      setRowBusy('')
    }
  }

  const saveGrades = async (event) => {
    event.preventDefault()
    if (hasInvalidMarks) {
      toast.error(t('Marks must be between 0 and 40 for Assessment and 0 and 60 for Final.'))
      return
    }
    const grades = students.filter((student) => student.assessment40 !== '' && student.final60 !== '')
      .map((student) => ({ studentId: student.id, assessment40: Number(student.assessment40), final60: Number(student.final60) }))
    if (!grades.length) {
      toast.error(t('Enter both marks for at least one student before saving.'))
      return
    }
    setSaving(true)
    try {
      const { data } = await axios.put(`/api/teacher/classes/${selectedId}/grades`, { grades }, authConfig(academicContextPeriod))
      toast.success(t('Saved scores for {count} students · {semester}, {year}.', { count: data.saved, semester: data.semester, year: formatAcademicYearEc(data.academicYear) }))
      const { data: refreshed } = await axios.get(`/api/teacher/classes/${selectedId}/grades`, authConfig(academicContextPeriod))
      setClassInfo(refreshed?.class ?? null)
      setPeriod(refreshed?.period ?? null)
      syncStudentMarks(refreshed?.students)
      setEditingRows({})
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to save these marks.'))
    } finally {
      setSaving(false)
    }
  }

  const submitGradesToUnitLeader = async () => {
    if (!selectedId || isLockedForEditing || !students.length) return
    if (hasInvalidMarks) {
      toast.error(t('Marks must be between 0 and 40 for Assessment and 0 and 60 for Final.'))
      return
    }
    const gradesForSubmission = students
      .filter((student) => student.assessment40 !== '' && student.final60 !== '')
      .map((student) => ({
        studentId: student.id,
        assessment40: Number(student.assessment40),
        final60: Number(student.final60),
      }))
    if (!gradesForSubmission.length) {
      toast.error(t('Enter both marks for at least one student before submitting.'))
      return
    }
    if (!window.confirm(t('Submit these marks to the assigned Unit Leader?'))) return
    setSubjectSubmitting(true)
    try {
      await axios.put(`/api/teacher/classes/${selectedId}/grades`, {
        grades: gradesForSubmission,
      }, authConfig(academicContextPeriod))
      await axios.post(`/api/teacher/classes/${selectedId}/submit`, {}, authConfig(academicContextPeriod))
      const { data } = await axios.get(`/api/teacher/classes/${selectedId}/grades`, authConfig(academicContextPeriod))
      setClassInfo(data?.class ?? null)
      setPeriod(data?.period ?? null)
      syncStudentMarks(data?.students)
      setEditingRows({})
      toast.success(t('Marks submitted to the assigned Unit Leader.'))
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to submit marks to the Unit Leader.'))
    } finally {
      setSubjectSubmitting(false)
    }
  }

  const gradeOptions = [...new Set(classes.map((item) => item.gradeLevel))].filter(Boolean)
  const sectionOptions = [...new Set(classes
    .filter((item) => item.gradeLevel === selectedGrade)
    .map((item) => item.sectionName))].filter(Boolean)
  const sectionClasses = classes.filter((item) => (
    item.gradeLevel === selectedGrade && item.sectionName === selectedSection
  ))
  const subjectOptions = [...new Map(sectionClasses.map((item) => [
    String(item.subjectId ?? item.id),
    item,
  ])).values()]
  const selectedAssignment = classes.find((item) => String(item.id) === selectedId)
  const subjectName = selectedAssignment?.subject
    || classInfo?.subject
    || ''

  const chooseGrade = (grade) => {
    const nextSections = classes.filter((item) => item.gradeLevel === grade)
    const nextSection = nextSections[0]?.sectionName || ''
    setSelectedGrade(grade)
    setSelectedSection(nextSection)
    setSelectedId(String(nextSections[0]?.id || ''))
  }

  const chooseSection = (sectionName) => {
    const match = classes.find((item) => (
      item.gradeLevel === selectedGrade && item.sectionName === sectionName
    ))
    setSelectedSection(sectionName)
    setSelectedId(String(match?.id || ''))
  }

  const chooseSubject = (subjectId) => {
    const match = sectionClasses.find((item) => String(item.subjectId ?? item.id) === subjectId)
    if (match) setSelectedId(String(match.id))
  }

  return (
    <section className="space-y-5" aria-labelledby="marks-entry-heading">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-primary-700">{t(submissionTarget === 'Registrar' ? 'Unit Leader workspace' : 'Teacher workspace')}</p>
          <h1 id="marks-entry-heading" className="mt-1 text-2xl font-bold text-slate-900">{t(workspaceTitle || (readOnly ? 'Student Roster' : 'Marks Entry'))}</h1>
          <p className="mt-1 text-sm text-slate-500">{period ? formatAcademicPeriodEc(period.academicYear, t(period.semester)) : t('No active academic semester')}</p>
          {subjectName && <p className="mt-1 text-sm font-semibold text-slate-700">{t('Subject')}: {t(subjectName)}</p>}
          {classInfo && <p className="mt-1 text-sm text-slate-600">{t('Unit Leader')}: {classInfo.unitLeaderName || t('Unassigned')}</p>}
        </div>
        <div className="flex flex-wrap gap-3">
          <label className="block min-w-40 text-sm font-medium text-slate-700">
            {t('Grade')}
            <select value={selectedGrade} onChange={(event) => chooseGrade(event.target.value)} disabled={loadingClasses || !classes.length || saving || subjectSubmitting || Boolean(rowBusy)} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
              {!gradeOptions.length && <option value="">{t('No classes assigned')}</option>}
              {gradeOptions.map((grade) => <option key={grade} value={grade}>{t(grade)}</option>)}
            </select>
          </label>
          <label className="block min-w-40 text-sm font-medium text-slate-700">
            {t('Class (Section)')}
            <select value={selectedSection} onChange={(event) => chooseSection(event.target.value)} disabled={loadingClasses || !sectionOptions.length || saving || subjectSubmitting || Boolean(rowBusy)} className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
              {!sectionOptions.length && <option value="">{t('No classes assigned')}</option>}
              {sectionOptions.map((section) => <option key={section} value={section}>{t(getClassSectionName(selectedGrade, section))}</option>)}
            </select>
          </label>
          <label className="block min-w-40 text-sm font-medium text-slate-700">
            {t('Subject')}
            <select
              value={String(selectedAssignment?.subjectId ?? selectedAssignment?.id ?? '')}
              onChange={(event) => chooseSubject(event.target.value)}
              disabled={loadingClasses || !subjectOptions.length || saving || subjectSubmitting || Boolean(rowBusy)}
              className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm"
            >
              {!subjectOptions.length && <option value="">{t('No subjects assigned')}</option>}
              {subjectOptions.map((item) => (
                <option key={item.subjectId ?? item.id} value={String(item.subjectId ?? item.id)}>
                  {t(item.subject)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      {classInfo && <p className="text-sm font-semibold text-slate-700">{t(classInfo.gradeLevel)} · {t(getClassSectionName(classInfo.gradeLevel, classInfo.sectionName))} · {t(classInfo.subject)}</p>}
      {classInfo && <div role="status" className={`rounded-md border p-3 text-sm ${
        isLockedForRegistrar
          ? 'border-danger-200 bg-danger-50 text-danger-800'
          : workflowStatus === 'Returned for Revision'
            ? 'border-warning-200 bg-warning-50 text-warning-800'
            : 'border-slate-200 bg-white text-slate-700'
      }`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p>
            {t('Workflow status')}: <strong>{t(workflowStatus)}</strong>
            {isLockedForRegistrar && ` · ${t('Editing is locked because results have been forwarded to the Registrar.')}`}
            {isSubmittedToUnitLeader && !isLockedForRegistrar
              && ` · ${t('Editing is locked while the Unit Leader reviews these marks. The Unit Leader must return them for revision before you can edit.')}`}
            {!isLockedForRegistrar && workflowStatus === 'Returned for Revision'
              && ` · ${t('You can edit and resubmit these marks.')}`}
          </p>
          <span className={`inline-flex shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${
            unitLeaderSubmissionState === 'Needs Resubmission'
              ? 'bg-amber-100 text-amber-900'
              : unitLeaderSubmissionState === 'Sent to Unit Leader'
                ? 'bg-emerald-100 text-emerald-900'
                : 'bg-slate-100 text-slate-700'
          }`}>
            {t(unitLeaderSubmissionState)}
          </span>
        </div>
        <p className="mt-1 text-xs">{t(unitLeaderSubmissionNote)}</p>
      </div>}
      {loadError && !loadingClasses && !loadingStudents && <p role="alert" className="rounded-md border border-danger-200 bg-danger-50 p-3 text-sm text-danger-800">
        {t(loadErrorMessage || 'Unable to load assigned classes.')}
      </p>}
      {loadingClasses || loadingStudents ? <p role="status" className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading class roster…')}</p>
        : selectedId && !loadError ? <form noValidate onSubmit={saveGrades} className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
          <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">{t('Student')}</th><th className="px-4 py-3">{t('Class')}</th>{!readOnly && <><th className="px-4 py-3">{t('Assessment Marks / 40')}</th><th className="px-4 py-3">{t('Final Marks / 60')}</th><th className="px-4 py-3">{t('Total Marks / 100')}</th><th className="px-4 py-3 text-right">{t('Actions')}</th></>}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {students?.map((student, studentIndex) => {
                const assessmentError = getMarkError(student.assessment40, 40)
                const finalError = getMarkError(student.final60, 60)
                const hasScores = student.assessment40 !== '' && student.final60 !== ''
                const hasValidScores = hasScores && !assessmentError && !finalError
                const total = hasValidScores
                  ? (Number(student.assessment40) + Number(student.final60)).toFixed(2)
                  : '—'
                const studentKey = String(student.id)
                const isEditing = Boolean(editingRows[studentKey])
                return <tr key={student.id}>
                  <td className="px-4 py-3"><span className="block font-semibold text-slate-900">{student.name}</span><span className="text-xs text-slate-500">{t('ID {id}', { id: student.id })}</span></td>
                  <td className="px-4 py-3">{t(student.gradeLevel)} · {t(getClassSectionName(student.gradeLevel, student.section))}</td>
                  {!readOnly && <>
                    <td className="px-4 py-3">
                      <input ref={(element) => { const key = `${student.id}:assessment40`; if (element) gradeInputRefs.current.set(key, element); else gradeInputRefs.current.delete(key) }} aria-label={`${student.name} assessment marks out of 40`} aria-invalid={Boolean(assessmentError)} type="number" min="0" max="40" step="0.5" value={student.assessment40} disabled={isLockedForEditing || saving || subjectSubmitting || Boolean(rowBusy)} onFocus={(event) => event.target.select()} onKeyDown={(event) => handleGradeKeyDown(event, student, 'assessment40', studentIndex)} onChange={handleScoreChange(student.id, 'assessment40', 40)} className={`h-9 w-28 appearance-none rounded-md border px-2 outline-none focus:ring-2 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none disabled:bg-slate-100 ${assessmentError ? 'border-danger-600 focus:border-danger-600 focus:ring-danger-100' : 'border-slate-300 focus:border-primary-500 focus:ring-primary-100'}`} />
                      {assessmentError && <span className="mt-1 block text-xs font-medium text-danger-700">{t(assessmentError)}</span>}
                    </td>
                    <td className="px-4 py-3">
                      <input ref={(element) => { const key = `${student.id}:final60`; if (element) gradeInputRefs.current.set(key, element); else gradeInputRefs.current.delete(key) }} aria-label={`${student.name} final exam marks out of 60`} aria-invalid={Boolean(finalError)} type="number" min="0" max="60" step="0.5" value={student.final60} disabled={isLockedForEditing || saving || subjectSubmitting || Boolean(rowBusy)} onFocus={(event) => event.target.select()} onKeyDown={(event) => handleGradeKeyDown(event, student, 'final60', studentIndex)} onChange={handleScoreChange(student.id, 'final60', 60)} className={`h-9 w-28 appearance-none rounded-md border px-2 outline-none focus:ring-2 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none disabled:bg-slate-100 ${finalError ? 'border-danger-600 focus:border-danger-600 focus:ring-danger-100' : 'border-slate-300 focus:border-primary-500 focus:ring-primary-100'}`} />
                      {finalError && <span className="mt-1 block text-xs font-medium text-danger-700">{t(finalError)}</span>}
                    </td>
                    <td className="px-4 py-3 font-bold tabular-nums text-slate-900">{total}</td>
                    <td className="px-4 py-3"><div className="flex justify-end gap-1">
                      {isEditing
                        ? <>
                          <button type="button" disabled={isLockedForEditing || saving || subjectSubmitting || Boolean(rowBusy) || !period || !hasValidScores || hasInvalidMarks} onClick={() => saveStudentGrade(student)} className="rounded-md bg-primary-800 px-2 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{rowBusy === studentKey ? t('Saving…') : t('Save Marks')}</button>
                          <button type="button" disabled={rowBusy === studentKey} onClick={() => cancelEditingRow(student)} className="rounded-md border border-slate-300 px-2 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50">{t('Cancel')}</button>
                        </>
                        : <>
                          <button type="button" disabled={isLockedForEditing || saving || subjectSubmitting || Boolean(rowBusy) || !period || hasInvalidMarks} onClick={() => startEditingRow(student)} title={t('Update marks')} aria-label={t("Update {name}'s marks", { name: student.name })} className="inline-flex items-center gap-1 rounded-md border border-primary-200 px-2 py-1.5 text-xs font-semibold text-primary-800 hover:bg-primary-50 disabled:opacity-50"><Pencil className="h-4 w-4" /><span>{t('Update')}</span></button>
                          <button type="button" disabled={isLockedForEditing || saving || subjectSubmitting || Boolean(rowBusy) || Object.keys(editingRows).length > 0 || !hasValidScores || !period} onClick={() => deleteStudentGrade(student)} title={t('Delete marks')} aria-label={t("Delete {name}'s marks", { name: student.name })} className="rounded-md p-2 text-slate-500 hover:bg-danger-50 hover:text-danger-700 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
                        </>}
                    </div></td>
                  </>}
                </tr>
              })}
              {!students?.length && <tr><td colSpan={readOnly ? 2 : 6} className="px-4 py-10 text-center text-slate-500">{t('No active students are enrolled in this assigned class.')}</td></tr>}
            </tbody>
          </table></div>
          {!readOnly && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-4"><p className="text-xs text-slate-500">{t(period ? 'Total updates as marks are entered. Rows need both marks to save.' : 'An active academic year and semester are required before marks can be saved.')}</p><div className="flex flex-wrap gap-2"><button type="submit" disabled={isLockedForEditing || saving || subjectSubmitting || Boolean(rowBusy) || !students.length || !period || hasInvalidMarks} className="rounded-md bg-primary-800 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">{saving ? t('Saving…') : t('Save marks')}</button><button type="button" onClick={submitGradesToUnitLeader} disabled={isLockedForEditing || saving || subjectSubmitting || Boolean(rowBusy) || !students.length || !period || hasInvalidMarks || !students.some((student) => student.assessment40 !== '' && student.final60 !== '')} className="inline-flex items-center gap-2 rounded-md border border-primary-300 bg-white px-4 py-2 text-sm font-bold text-primary-800 hover:bg-primary-50 disabled:cursor-not-allowed disabled:opacity-50"><Send className="h-4 w-4" />{subjectSubmitting ? t('Submitting…') : t(submitButtonLabel)}</button></div></div>}
        </form> : !loadError && !loadingClasses && <p className="rounded-md border border-slate-200 bg-white p-5 text-sm text-slate-600">{t('No classes have been assigned to your account.')}</p>}
    </section>
  )
}