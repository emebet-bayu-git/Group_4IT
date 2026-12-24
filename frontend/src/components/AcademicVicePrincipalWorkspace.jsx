import React, { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { BookOpen, CalendarDays, GraduationCap, LoaderCircle, Pencil, Save, Trash2, Users, X } from 'lucide-react'
import { toast } from 'react-hot-toast'
import { toastApiError } from '../utils/toast.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useAcademicContext } from '../contexts/AcademicContext.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import LeadershipResultsView from './LeadershipResultsView.jsx'
import { formatAcademicPeriodEc, formatAcademicYearEc } from '../utils/academicYearFormat.js'
import { normalizeAcademicYearName } from '../../../shared/ethiopianCalendar.js'

const grades = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']
const streams = ['Natural Science', 'Social Science']
const homeroomToastId = 'homeroom-assignment'
const sectionPeriodError = 'Choose a section in the active academic year.'
const sectionPeriodErrorToastId = 'active-academic-period-section'
const normalizeAcademicYearLabel = (value) => {
  const text = String(value ?? '').trim()
  const ethiopianYear = /^(\d{4})\s*(?:e\.?\s*c\.?|ethiopian calendar)$/i.exec(text)
  const comparable = ethiopianYear
    ? `${ethiopianYear[1]}/${Number(ethiopianYear[1]) + 1}`
    : text
  return normalizeAcademicYearName(comparable)?.toLowerCase()
    || comparable.toLowerCase().replace(/\s+/g, ' ')
}
export function filterSectionsForAcademicYear(sections, academicYearId, academicYear) {
  return (Array.isArray(sections) ? sections : []).filter((section) => {
    const sectionYearId = section.academicYearId
    const hasYearId = sectionYearId !== null && sectionYearId !== undefined
      && String(sectionYearId).trim() !== ''
    const sectionYearLabel = String(section.academicYearLabel ?? '').trim()
    const hasYearLabel = Boolean(sectionYearLabel)
    if (hasYearId && Number(sectionYearId) !== Number(academicYearId)) return false
    if (hasYearLabel
      && normalizeAcademicYearLabel(sectionYearLabel) !== normalizeAcademicYearLabel(academicYear)) {
      return false
    }
    return hasYearId || hasYearLabel
  })
}
const normalizeGrade = (value) => {
  const match = String(value || '').trim().toLowerCase().match(/^(?:grade\s*)?(\d+)$/)
  return match ? grades.find((item) => item.endsWith(match[1])) || '' : ''
}
const departmentCategories = ['Natural', 'Social', 'Both']
const requiresStream = (gradeLevel) => gradeLevel === 'Grade 11' || gradeLevel === 'Grade 12'
const isValidWeeklyPeriodCount = (value) => {
  const count = Number(value)
  return Number.isInteger(count) && count >= 1 && count <= 7
}
const normalizeStream = (value) => {
  const normalized = String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
  if (normalized === 'natural science') return 'Natural Science'
  if (normalized === 'social science') return 'Social Science'
  return ''
}
const streamForDepartment = (department) => ({
  Natural: 'Natural Science',
  Social: 'Social Science',
  Both: 'Both',
}[department] || '')
const departmentForStream = (stream) => ({
  'Natural Science': 'Natural',
  'Social Science': 'Social',
  Both: 'Both',
}[stream] || '')
const displayCurriculumStream = (subject) => {
  if (subject.stream === 'General') {
    return departmentCategories.includes(subject.department) ? subject.department : '—'
  }
  if (subject.stream === 'Both') return 'Both'
  return departmentForStream(subject.stream) || subject.stream || '—'
}
const isLegacySectionStream = (stream) => !streams.includes(String(stream || '').trim())
const inputClass = 'mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100'
const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const normalizeSectionName = (value) => String(value || '').trim().replace(/^section\s+/i, '').toUpperCase()

function MetricCard({ label, value, icon: Icon }) {
  return <article className="rounded-lg border border-slate-200 bg-white p-4 shadow-panel">
    <div className="flex items-center justify-between gap-3"><p className="text-sm font-medium text-slate-600">{label}</p><Icon className="h-5 w-5 text-primary-700" /></div>
    <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900">{value}</p>
  </article>
}

export default function AcademicVicePrincipalWorkspace({
  view = 'overview',
  curriculumApiBase = '/api/admin',
  hasActingPrincipalAuthority = false,
  onAuthorityLost,
}) {
  const { t } = useTranslation()
  const { period: activeAcademicPeriod } = useAcademicContext()
  const [workspace, setWorkspace] = useState(null)
  const workspaceRequestRef = useRef(0)
  const [grade, setGrade] = useState(grades[0])
  const [sectionId, setSectionId] = useState('')
  const [homeroomLookup, setHomeroomLookup] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState('')
  const [workloadAcademicYearId, setWorkloadAcademicYearId] = useState('')
  const [workloadSemester, setWorkloadSemester] = useState('all')
  const [workloadGrade, setWorkloadGrade] = useState('')
  const [workloadSection, setWorkloadSection] = useState('')
  const [workloadSubject, setWorkloadSubject] = useState('')
  const [workloadStatus, setWorkloadStatus] = useState('')
  const [curriculumStream, setCurriculumStream] = useState('General')
  const [sectionStream, setSectionStream] = useState('')
  const [curriculumForm, setCurriculumForm] = useState({
    subjectName: '', departmentType: '', department: '', weeklyPeriods: '4',
  })
  const [editingSubjectId, setEditingSubjectId] = useState(null)
  const [weeklyPeriodDrafts, setWeeklyPeriodDrafts] = useState({})
  const isSubjectRegister = view === 'subject-register'
  const isSubjectAssignments = view === 'subject-assignments'
  const isWorkload = view === 'teacher-workloads' || view === 'teacher-assignments'

  const load = async (
    nextGrade = grade,
    nextSectionId = sectionId,
    selectFirstSection = true,
    academicYearId = '',
    termId = '',
    streamValue = '',
  ) => {
    const requestId = ++workspaceRequestRef.current
    const requestStream = requiresStream(nextGrade)
      ? streamValue === 'Both' ? 'Both' : normalizeStream(streamValue) || normalizeStream(sectionStream) || streams[0]
      : 'General'
    const requestSectionName = workspace?.sections.find(
      (section) => String(section.id) === String(nextSectionId),
    )?.sectionName
    const includeAssignmentCurriculum = isSubjectAssignments && Boolean(nextGrade)
    if (isSubjectAssignments && requiresStream(nextGrade) && !normalizeStream(sectionStream)) {
      setSectionStream(requestStream)
    }
    setLoading(true)
    setLoadError('')
    const requestAcademicYearId = isWorkload
      ? academicYearId
      : activeAcademicPeriod?.academicYearId
    const requestTermId = isWorkload
      ? termId || 'all'
      : activeAcademicPeriod?.semesterId
    const params = {
      ...(nextGrade ? { grade: nextGrade } : {}),
      ...(nextSectionId ? { sectionId: nextSectionId } : {}),
      ...(isSubjectAssignments && requestSectionName ? { section: requestSectionName } : {}),
      ...(requestAcademicYearId ? { academicYearId: requestAcademicYearId } : {}),
      ...(requestTermId ? { termId: requestTermId } : isWorkload ? { termId: 'all' } : {}),
      ...(isSubjectRegister && (!requiresStream(nextGrade) || streams.includes(streamValue) || streamValue === 'Both')
        ? { stream: requestStream }
        : {}),
      ...(!isSubjectRegister && includeAssignmentCurriculum
        ? { includeCurriculum: 'true', stream: requestStream }
        : {}),
    }
    if (import.meta.env.DEV) {
      console.debug('Loading academic workspace with query params:', params)
    }
    try {
      const { data } = await axios.get(
        isSubjectRegister ? `${curriculumApiBase}/curriculum` : '/api/vice-principal/academic-workspace',
        {
          ...authConfig(),
          params,
        },
      )
      if (requestId !== workspaceRequestRef.current) return
      setWorkspace(data)
      if (isSubjectAssignments && requiresStream(nextGrade)) {
        setSectionStream(requestStream)
      } else if (isSubjectAssignments && nextSectionId) {
        const selected = data.sections.find((section) => String(section.id) === String(nextSectionId))
        if (selected) setSectionStream(selected.stream || '')
      }
      if (isWorkload && !workloadAcademicYearId && data.activeAcademicYearId) {
        setWorkloadAcademicYearId(String(data.activeAcademicYearId))
      }
      const periodSections = filterSectionsForAcademicYear(
        data.sections,
        data.academicYearId,
        data.academicYear,
      )
      const sectionExists = periodSections.some((section) => String(section.id) === String(nextSectionId))
      if (!sectionExists && selectFirstSection) {
        const gradeSections = periodSections.filter(
          (section) => normalizeGrade(section.gradeLevel) === normalizeGrade(nextGrade),
        )
        const firstSection = requiresStream(nextGrade)
          ? gradeSections.find((section) => normalizeStream(section.stream) === requestStream)
            || gradeSections.find((section) => isLegacySectionStream(section.stream))
            || null
          : gradeSections[0] || (!nextGrade ? periodSections[0] : null)
        setSectionId(firstSection ? String(firstSection.id) : '')
        if (firstSection) setGrade(firstSection.gradeLevel)
        if (!firstSection && isSubjectAssignments && requiresStream(nextGrade)) {
          setSectionStream(requestStream)
        }
      }
    } catch (error) {
      if (requestId !== workspaceRequestRef.current) return
      const message = error.response?.data?.message || 'Unable to load the academic director workspace.'
      setWorkspace(null)
      setSectionId('')
      setLoadError(message)
      console.error('Unable to load the academic director workspace:', {
        status: error.response?.status,
        response: error.response?.data,
        message: error.message,
        code: error.code,
      })
      toast.error(t(message), {
        id: message === sectionPeriodError ? sectionPeriodErrorToastId : `academic-workspace:${message}`,
      })
    } finally {
      if (requestId === workspaceRequestRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    if (isSubjectRegister) return
    if (isWorkload) load('', '', false, workloadAcademicYearId, workloadSemester)
    else if (sectionId) {
      const selected = workspace?.sections.find((section) => String(section.id) === String(sectionId))
      load(grade, sectionId, true, '', '', isSubjectAssignments ? selected?.stream || sectionStream : '')
    }
    else if (isSubjectAssignments) load(grade, '', true, '', '', sectionStream)
    else load('', '')
  }, [
    view,
    workloadAcademicYearId,
    workloadSemester,
    activeAcademicPeriod?.academicYearId,
    activeAcademicPeriod?.semesterId,
  ])
  useEffect(() => {
    if (isSubjectRegister) load(grade, '', false, '', '', curriculumStream)
  }, [isSubjectRegister, grade, curriculumStream, curriculumApiBase])
  useEffect(() => {
    if (!isWorkload && !isSubjectRegister && sectionId && workspace) {
      const selected = workspace.sections.find((section) => String(section.id) === String(sectionId))
      load(grade, sectionId, true, '', '', isSubjectAssignments ? selected?.stream || sectionStream : '')
    }
  }, [sectionId])
  useEffect(() => {
    const numericSectionId = Number(sectionId)
    if (!isSubjectAssignments || !Number.isSafeInteger(numericSectionId) || numericSectionId < 1) {
      setHomeroomLookup(null)
      return undefined
    }

    const requestController = new AbortController()
    const requestSectionId = String(numericSectionId)
    setHomeroomLookup({ sectionId: requestSectionId, loading: true, homeroomTeacher: null, error: false })
    axios.get(`/api/vice-principal/sections/${requestSectionId}/homeroom`, {
      ...authConfig(),
      signal: requestController.signal,
    }).then(({ data }) => {
      if (!requestController.signal.aborted) {
        setHomeroomLookup({
          sectionId: requestSectionId,
          loading: false,
          homeroomTeacher: data.homeroomTeacher || null,
          error: false,
        })
      }
    }).catch((error) => {
      if (requestController.signal.aborted || axios.isCancel(error)) return
      setHomeroomLookup({
        sectionId: requestSectionId,
        loading: false,
        homeroomTeacher: null,
        error: true,
      })
    })
    return () => requestController.abort()
  }, [isSubjectAssignments, sectionId])

  const sections = filterSectionsForAcademicYear(
    workspace?.sections,
    workspace?.academicYearId,
    workspace?.academicYear,
  )
  const allGradeSections = sections.filter(
    (section) => normalizeGrade(section.gradeLevel) === normalizeGrade(grade),
  )
  const gradeSections = requiresStream(grade) && streams.includes(sectionStream)
    ? allGradeSections.filter((section) => (
      section.stream === sectionStream
      || isLegacySectionStream(section.stream) && !allGradeSections.some((candidate) => (
        candidate.sectionName === section.sectionName && candidate.stream === sectionStream
      ))
    ))
    : allGradeSections
  const selectedSection = sections.find((section) => String(section.id) === sectionId)
  const currentHomeroomLookup = homeroomLookup?.sectionId === sectionId
    ? homeroomLookup
    : null
  const assignmentContextLabel = selectedSection
    ? `${t(selectedSection.gradeLevel)}${requiresStream(selectedSection.gradeLevel)
      ? ` · ${t(normalizeStream(selectedSection.stream) || normalizeStream(sectionStream) || streams[0])}`
      : ''} · ${t(selectedSection.sectionName)}`
    : `${t(grade)}${requiresStream(grade) ? ` · ${t(normalizeStream(sectionStream) || streams[0])}` : ''}`
  const subjectSlots = selectedSection ? workspace?.subjectSlots || [] : []
  const sectionSubjectTeacherIds = new Set(
    subjectSlots.map((slot) => Number(slot.teacherId)).filter(Boolean),
  )
  const curriculumSubjects = workspace?.curriculumSubjects || []
  const registeredSubjects = workspace?.registeredSubjects || []
  const teachers = workspace?.teachers || []
  const stats = workspace?.stats || {}
  const selectedWorkloadAcademicYearId = workloadAcademicYearId || workspace?.activeAcademicYearId || ''
  const selectedAcademicYear = (workspace?.academicYears || []).find(
    (year) => String(year.id) === String(selectedWorkloadAcademicYearId),
  )
  const allocatedSections = Number(workspace?.academicYearId) === Number(selectedWorkloadAcademicYearId)
    ? workspace?.allocatedSections || []
    : []
  const workloadSectionChoiceMap = new Map()
  for (const section of allocatedSections) {
    const name = String(section.sectionName || '').trim()
    if ((!workloadGrade || section.gradeLevel === workloadGrade) && name
      && !workloadSectionChoiceMap.has(name.toLowerCase())) {
      workloadSectionChoiceMap.set(name.toLowerCase(), name)
    }
  }
  const workloadSectionChoices = [...workloadSectionChoiceMap.values()]
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }))
  const workloadSubjectChoices = [...new Set(registeredSubjects
    .filter((subject) => !workloadGrade || subject.gradeLevel === workloadGrade)
    .map((subject) => subject.name)
    .filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }))
  const sectionLoads = useMemo(() => {
    const grouped = new Map()
    for (const loadItem of workspace?.loads || []) {
      const key = Number(loadItem.teacherId)
      if (!grouped.has(key)) grouped.set(key, [])
      grouped.get(key).push(loadItem)
    }
    return grouped
  }, [workspace?.loads])
  const selectedSectionPeriodsByTeacher = useMemo(() => {
    const totals = new Map()
    if (!selectedSection) return totals

    for (const loadItem of workspace?.loads || []) {
      const matchesSection = loadItem.gradeLevel === selectedSection.gradeLevel
        && normalizeSectionName(loadItem.sectionName) === normalizeSectionName(selectedSection.sectionName)
        && Number(loadItem.sectionAcademicYearId) === Number(selectedSection.academicYearId)
        && (!requiresStream(selectedSection.gradeLevel)
          || normalizeStream(loadItem.stream) === normalizeStream(selectedSection.stream))
      if (!matchesSection) continue

      const teacherId = Number(loadItem.teacherId)
      totals.set(teacherId, (totals.get(teacherId) || 0) + Number(loadItem.weeklyPeriods || 0))
    }

    return totals
  }, [workspace?.loads, selectedSection])
  const filteredWorkloadRows = useMemo(() => {
    const maxPeriods = Number(workspace?.maxWeeklyPeriods) || 24
    const hasAssignmentFilter = Boolean(workloadGrade || workloadSection || workloadSubject)
    return teachers.map((teacher) => {
      const items = sectionLoads.get(Number(teacher.id)) || []
      const matchingItems = items.filter((item) => (
        (!workloadGrade || item.gradeLevel === workloadGrade)
        && (!workloadSection || (
          Number(item.sectionAcademicYearId) === Number(selectedWorkloadAcademicYearId)
          && normalizeSectionName(item.sectionName) === normalizeSectionName(workloadSection)
        ))
        && (!workloadSubject || item.subject === workloadSubject)
      ))
      const totalLoad = items.reduce((total, item) => total + Number(item.weeklyPeriods || 0), 0)
      const filteredLoad = matchingItems.reduce((total, item) => total + Number(item.weeklyPeriods || 0), 0)
      const statusLoad = hasAssignmentFilter ? filteredLoad : totalLoad
      const matchesStatus = !workloadStatus
        || (workloadStatus === 'under' ? statusLoad < maxPeriods : statusLoad >= maxPeriods)
      return {
        teacher,
        items: hasAssignmentFilter ? matchingItems : items,
        filteredLoad: hasAssignmentFilter ? filteredLoad : totalLoad,
        totalLoad,
        matchesStatus,
      }
    }).filter((row) => (
      row.matchesStatus
      && (!hasAssignmentFilter || row.items.length > 0)
    ))
  }, [
    teachers,
    sectionLoads,
    workspace?.maxWeeklyPeriods,
    workloadGrade,
    workloadSection,
    workloadSubject,
    workloadStatus,
    selectedWorkloadAcademicYearId,
  ])
  const filteredWorkloadPeriodTotal = filteredWorkloadRows.reduce(
    (total, row) => total + row.filteredLoad,
    0,
  )
  const resetWorkloadFilters = () => {
    setWorkloadAcademicYearId(String(workspace?.activeAcademicYearId || ''))
    setWorkloadSemester('all')
    setWorkloadGrade('')
    setWorkloadSection('')
    setWorkloadSubject('')
    setWorkloadStatus('')
  }

  const refresh = () => load(grade, sectionId)
  const selectSection = async (value) => {
    if (!value) {
      setSectionId('')
      const nextStream = requiresStream(grade)
        ? normalizeStream(sectionStream) || streams[0]
        : 'General'
      setSectionStream(nextStream)
      await load(grade, '', false, '', '', nextStream)
      return
    }
    const selected = sections.find((section) => String(section.id) === String(value))
    if (!selected) return
    toast.dismiss(sectionPeriodErrorToastId)
    toast.dismiss(homeroomToastId)
    setSectionId(value)
    setSectionStream(requiresStream(grade)
      ? normalizeStream(selected.stream) || normalizeStream(sectionStream) || streams[0]
      : selected.stream || 'General')
  }

  const saveSectionStream = async (value) => {
    const stream = normalizeStream(value)
    if (!stream) return
    if (!sectionId) {
      setSectionStream(stream)
      await load(grade, '', false, '', '', stream)
      return
    }
    const currentSection = sections.find((section) => String(section.id) === String(sectionId))
    if (currentSection && streams.includes(currentSection.stream)) {
      if (currentSection.stream === stream) return
      const sibling = sections.find((section) => (
        section.gradeLevel === grade
        && section.sectionName === currentSection.sectionName
        && section.stream === stream
      ))
      setSectionStream(stream)
      setSectionId(sibling ? String(sibling.id) : '')
      if (!sibling) await load(grade, '', false, '', '', stream)
      return
    }
    setBusy('section-stream')
    try {
      const { data } = await axios.put(`/api/vice-principal/sections/${sectionId}/stream`, { stream }, authConfig())
      setSectionStream(stream)
      setSectionId(String(data.sectionId || sectionId))
      await load(grade, String(data.sectionId || sectionId), false, '', '', stream)
      toast.success(t('Section stream saved.'))
    } catch (error) {
      toastApiError(error, 'Unable to save the section stream.', t)
    } finally {
      setBusy('')
    }
  }

  const assignSubject = async (slot, teacherId) => {
    setBusy(`subject-${slot.subjectId}`)
    try {
      const { data } = await axios.put(
        `/api/vice-principal/sections/${sectionId}/subjects/${slot.subjectId}`,
        {
          teacherId: teacherId || null,
          stream: requiresStream(grade) ? normalizeStream(sectionStream) || streams[0] : sectionStream,
        },
        authConfig(),
      )
      if (data.sectionId && String(data.sectionId) !== sectionId) {
        setSectionId(String(data.sectionId))
      }
      toast.dismiss(sectionPeriodErrorToastId)
      toast.success(t(teacherId ? 'Subject teacher assigned.' : 'Subject assignment removed.'))
      const assignedSectionId = String(data.sectionId || sectionId)
      setSectionStream(data.stream || sectionStream)
      await load(grade, assignedSectionId, true, '', '', data.stream || sectionStream)
    } catch (error) {
      const message = error.response?.data?.message
      if (message === sectionPeriodError) {
        toast.error(t(message), { id: sectionPeriodErrorToastId })
      } else {
        toastApiError(error, 'Unable to save the subject teacher assignment.', t)
      }
    } finally {
      setBusy('')
    }
  }

  const saveWeeklyPeriods = async (slot) => {
    const rawWeeklyPeriods = weeklyPeriodDrafts[slot.subjectId] ?? slot.weeklyPeriods
    const weeklyPeriods = Number(rawWeeklyPeriods)
    if (!isValidWeeklyPeriodCount(rawWeeklyPeriods)) {
      toast.error(t('Weekly periods must be between 1 and 7.'))
      return
    }
    setBusy(`periods-${slot.subjectId}`)
    try {
      const { data } = await axios.put(
        `/api/vice-principal/sections/${sectionId}/subjects/${slot.subjectId}/weekly-periods`,
        {
          weeklyPeriods,
          stream: requiresStream(grade) ? normalizeStream(sectionStream) || streams[0] : sectionStream,
        },
        authConfig(),
      )
      setWeeklyPeriodDrafts((current) => ({ ...current, [slot.subjectId]: String(data.weeklyPeriods) }))
      toast.dismiss(sectionPeriodErrorToastId)
      toast.success(t('Weekly periods saved.'))
      await load(grade, sectionId, true, '', '', sectionStream)
      setWeeklyPeriodDrafts((current) => {
        const next = { ...current }
        delete next[slot.subjectId]
        return next
      })
    } catch (error) {
      const message = error.response?.data?.message
      if (message === sectionPeriodError) {
        toast.error(t(message), { id: sectionPeriodErrorToastId })
      } else {
        toastApiError(error, 'Unable to save weekly periods.', t)
      }
    } finally {
      setBusy('')
    }
  }

  const saveCurriculumSubject = async (event) => {
    event.preventDefault()
    if (!isValidWeeklyPeriodCount(curriculumForm.weeklyPeriods)) {
      toast.error(t('Weekly periods must be between 1 and 7.'))
      return
    }
    const selectedStream = departmentCategories.includes(curriculumForm.departmentType)
      ? streamForDepartment(curriculumForm.departmentType)
      : curriculumStream
    if (requiresStream(grade) && ![...streams, 'Both'].includes(selectedStream)) {
      toast.error(t('Select a stream before registering or viewing Grade 11 or Grade 12 subjects.'))
      return
    }
    setBusy('curriculum')
    try {
      const payload = {
        gradeLevel: grade,
        stream: requiresStream(grade) ? selectedStream : 'General',
        subjectName: curriculumForm.subjectName,
        department: curriculumForm.department,
        weeklyPeriods: Number(curriculumForm.weeklyPeriods),
      }
      if (editingSubjectId) {
        await axios.put(`${curriculumApiBase}/curriculum/${editingSubjectId}`, payload, authConfig())
      } else {
        await axios.post(`${curriculumApiBase}/curriculum`, payload, authConfig())
      }
      toast.success(t('Curriculum subject saved.'))
      setCurriculumForm({ subjectName: '', departmentType: '', department: '', weeklyPeriods: '4' })
      setEditingSubjectId(null)
      await load(grade, '', false, '', '', curriculumStream)
    } catch (error) {
      toastApiError(error, 'Unable to save the curriculum subject.', t)
    } finally {
      setBusy('')
    }
  }

  const deleteCurriculumSubject = async (subject) => {
    if (!window.confirm(t('Delete this curriculum subject?'))) return
    setBusy(`curriculum-delete-${subject.subjectId}`)
    try {
      await axios.delete(`${curriculumApiBase}/curriculum/${subject.subjectId}`, {
        ...authConfig(),
        data: {
          gradeLevel: grade,
          stream: requiresStream(grade) ? subject.stream : 'General',
        },
      })
      toast.success(t('Curriculum subject deleted.'))
      if (Number(editingSubjectId) === Number(subject.subjectId)) cancelCurriculumEdit()
      await load(grade, '', false, '', '', curriculumStream)
    } catch (error) {
      toastApiError(error, 'Unable to delete the curriculum subject.', t)
    } finally {
      setBusy('')
    }
  }

  const assignHomeroom = async (teacherId) => {
    const targetSectionId = Number(sectionId)
    const targetSection = sections.find((section) => Number(section.id) === targetSectionId)
    const academicYearId = Number(workspace?.academicYearId)
    const academicYear = String(workspace?.academicYear || '').trim()
    const sectionMatchesYear = targetSection && (
      targetSection.academicYearId !== null && targetSection.academicYearId !== undefined
        ? Number(targetSection.academicYearId) === academicYearId
        : targetSection.academicYearLabel === academicYear
    )
    const contextMatchesYear = !activeAcademicPeriod?.academicYearId
      || Number(activeAcademicPeriod.academicYearId) === academicYearId
    const contextMatchesSemester = !activeAcademicPeriod?.semesterId
      || Number(activeAcademicPeriod.semesterId) === Number(workspace?.semesterId)
    toast.dismiss(sectionPeriodErrorToastId)
    toast.dismiss(homeroomToastId)
    if (busy || loading
      || !Number.isSafeInteger(targetSectionId) || targetSectionId < 1
      || !Number.isSafeInteger(academicYearId) || academicYearId < 1
      || !academicYear || !sectionMatchesYear
      || !contextMatchesYear || !contextMatchesSemester) {
      toast.error(t('Choose a section and active academic period before assigning a homeroom teacher.'), {
        id: homeroomToastId,
      })
      return
    }

    workspaceRequestRef.current += 1
    setBusy('homeroom')
    try {
      const { data } = await axios.put(
        `/api/vice-principal/sections/${targetSectionId}/homeroom`,
        {
          teacherId: teacherId || null,
          academicYearId,
          academicYear,
          semesterId: workspace.semesterId ?? null,
          semester: workspace.semester ?? null,
        },
        authConfig(),
      )
      const homeroomTeacher = data.homeroomTeacher || null
      setHomeroomLookup({
        sectionId: String(targetSectionId),
        loading: false,
        homeroomTeacher,
        error: false,
      })
      setWorkspace((current) => current && ({
        ...current,
        sections: (current.sections || []).map((section) => (
          Number(section.id) === targetSectionId
            ? {
              ...section,
              homeroomTeacherId: homeroomTeacher?.id ?? null,
              homeroomTeacherName: homeroomTeacher?.name ?? null,
            }
            : section
        )),
      }))
      toast.dismiss(sectionPeriodErrorToastId)
      toast.success(t('Homeroom teacher assignment saved.'), { id: homeroomToastId })
    } catch (error) {
      const message = error.response?.data?.message || 'Unable to save the homeroom teacher assignment.'
      toast.error(t(message), {
        id: message === sectionPeriodError ? sectionPeriodErrorToastId : homeroomToastId,
      })
    } finally {
      setBusy('')
    }
  }

  const isOverview = view === 'overview'
  const title = isOverview ? 'Academic Overview'
    : isWorkload ? (view === 'teacher-assignments' ? 'View Teacher Assignments' : 'Teacher Workload & Schedule Overview')
      : isSubjectRegister ? 'Subject Register'
        : isSubjectAssignments ? 'Subject Assignment'
        : 'View Teacher Assignments'
  const editCurriculumSubject = (subject) => {
    setEditingSubjectId(subject.subjectId)
    if (requiresStream(grade)) {
      setCurriculumStream(subject.stream === 'Both' ? 'Both' : normalizeStream(subject.stream) || curriculumStream)
    }
    const category = departmentCategories.includes(subject.department)
      ? subject.department
      : departmentForStream(subject.stream)
    const isCustomDepartment = Boolean(subject.department) && !departmentCategories.includes(subject.department)
    setCurriculumForm({
      subjectName: subject.name,
      departmentType: category || (isCustomDepartment ? 'Custom' : ''),
      department: isCustomDepartment ? subject.department : category,
      weeklyPeriods: String(subject.weeklyPeriods),
    })
  }
  const cancelCurriculumEdit = () => {
    setEditingSubjectId(null)
    setCurriculumForm({ subjectName: '', departmentType: '', department: '', weeklyPeriods: '4' })
  }

  return (
    <section className="mx-auto max-w-[1600px] space-y-6" aria-labelledby="academic-vp-heading">
      <header className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-800">
            <GraduationCap className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-primary-700">{t(isSubjectRegister && curriculumApiBase === '/api/admin' ? 'School Admin Workspace' : 'Academic Vice Principal Workspace')}</p>
            <h1 id="academic-vp-heading" className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">{t(title)}</h1>
          </div>
        </div>
        <div className="inline-flex w-fit items-center gap-2 rounded-full bg-slate-50 px-3 py-2 text-sm font-medium text-slate-600 ring-1 ring-inset ring-slate-200">
          <CalendarDays className="h-4 w-4 text-primary-700" aria-hidden="true" />
          <span>{workspace?.academicYear
            ? formatAcademicPeriodEc(workspace.academicYear, workspace.semester ? t(workspace.semester) : '')
            : t('Loading active academic year…')}</span>
        </div>
      </header>

      {loadError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        {t(loadError)}
      </p>}

      {loading && workspace && <p role="status" className="inline-flex items-center gap-2 text-sm font-medium text-primary-700">
        <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />{t('Refreshing…')}
      </p>}

      {!isOverview && !isWorkload && <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className={isSubjectRegister && !requiresStream(grade) ? 'max-w-xl' : 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3'}>
          <label className="block text-sm font-semibold text-slate-700">
            <span className="mb-1.5 flex items-center gap-2"><GraduationCap className="h-4 w-4 text-primary-700" aria-hidden="true" />{t('Grade Level')}</span>
            <select value={grade} disabled={loading || isSubjectRegister && busy === 'curriculum'} onChange={(event) => {
              const nextGrade = event.target.value
              toast.dismiss(sectionPeriodErrorToastId)
              toast.dismiss(homeroomToastId)
              setGrade(nextGrade)
              if (isSubjectRegister) {
                cancelCurriculumEdit()
                setCurriculumStream(requiresStream(nextGrade) ? '' : 'General')
                return
              }
              const nextGradeSections = sections.filter((section) => section.gradeLevel === nextGrade)
              const nextStream = requiresStream(nextGrade)
                ? normalizeStream(nextGradeSections.find((section) => normalizeStream(section.stream))?.stream)
                  || normalizeStream(sectionStream)
                  || streams[0]
                : 'General'
              const first = requiresStream(nextGrade)
                ? nextGradeSections.find((section) => normalizeStream(section.stream) === nextStream)
                  || nextGradeSections.find((section) => isLegacySectionStream(section.stream))
                  || null
                : nextGradeSections[0] || null
              const nextSectionId = isSubjectAssignments ? '' : first ? String(first.id) : ''
              setSectionId(nextSectionId)
              setSectionStream(nextStream)
              load(nextGrade, nextSectionId, false, '', '', nextStream)
            }} className={`${inputClass} h-12 rounded-xl transition focus:border-primary-500 focus:ring-4 focus:ring-primary-100 disabled:cursor-not-allowed disabled:bg-slate-50`}>
              {grades.map((item) => <option key={item} value={item}>{t(item)}</option>)}
            </select>
          </label>
          {isSubjectRegister && requiresStream(grade) && <label className="block text-sm font-semibold text-slate-700">
            <span className="mb-1.5 flex items-center gap-2"><BookOpen className="h-4 w-4 text-primary-700" aria-hidden="true" />{t('Stream')}</span>
            <select required value={curriculumStream} disabled={loading || busy === 'curriculum'} onChange={(event) => {
              const nextStream = event.target.value
              cancelCurriculumEdit()
              setCurriculumStream(nextStream)
              setCurriculumForm((current) => {
                if (!departmentCategories.includes(current.departmentType)) return current
                const departmentType = departmentForStream(nextStream)
                return { ...current, departmentType, department: departmentType }
              })
            }} className={`${inputClass} h-12 rounded-xl transition focus:border-primary-500 focus:ring-4 focus:ring-primary-100 disabled:cursor-not-allowed disabled:bg-slate-50`}>
              <option value="">{t('Select a stream')}</option>
              {streams.map((stream) => <option key={stream} value={stream}>{t(stream)}</option>)}
              <option value="Both">{t('Both')}</option>
            </select>
          </label>}
          {isSubjectAssignments && requiresStream(grade) && <label className="block text-sm font-semibold text-slate-700">
            <span className="mb-1.5 flex items-center gap-2"><BookOpen className="h-4 w-4 text-primary-700" aria-hidden="true" />{t('Stream')}</span>
            <select required value={sectionStream} disabled={loading || busy === 'section-stream'} onChange={(event) => saveSectionStream(event.target.value)} className={`${inputClass} h-12 rounded-xl transition focus:border-primary-500 focus:ring-4 focus:ring-primary-100 disabled:cursor-not-allowed disabled:bg-slate-50`}>
              <option value="">{t('Select a stream')}</option>
              {streams.map((stream) => <option key={stream} value={stream}>{t(stream)}</option>)}
            </select>
          </label>}
          {!isSubjectRegister && <label className="block text-sm font-semibold text-slate-700">
            <span className="mb-1.5 flex items-center gap-2"><Users className="h-4 w-4 text-primary-700" aria-hidden="true" />{t('Section')}</span>
            <select value={sectionId} disabled={loading} onChange={(event) => selectSection(event.target.value)} className={`${inputClass} h-12 rounded-xl transition focus:border-primary-500 focus:ring-4 focus:ring-primary-100 disabled:cursor-not-allowed disabled:bg-slate-50`}>
              <option value="">
                {loading
                  ? t('Loading sections…')
                  : loadError
                    ? t('Sections unavailable')
                    : !gradeSections.length
                      ? t('No sections configured for this grade and academic period.')
                      : t('Select a section')}
              </option>
              {gradeSections.map((section) => <option key={section.id} value={section.id}>{t(section.sectionName)}</option>)}
            </select>
          </label>}
        </div>
      </div>}

      {isSubjectAssignments && workspace && !loading && !loadError && !gradeSections.length
        && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {t('No sections configured for this grade and academic period.')}
        </p>}

      {loading && !workspace
        ? <p role="status" className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading the academic director workspace…')}</p>
        : isOverview
          ? <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard label={t('Total Sections')} value={stats.totalSections || 0} icon={GraduationCap} />
              <MetricCard label={t('Unassigned Subject Slots')} value={stats.unassignedSubjectSlots || 0} icon={BookOpen} />
              <MetricCard label={t('Teachers Near Workload Target')} value={stats.teachersNearPeriodLimit || 0} icon={Users} />
              <MetricCard label={t('Sections Without Homeroom Teachers')} value={stats.sectionsWithoutHomeroomTeachers || 0} icon={CalendarDays} />
            </div>
            {hasActingPrincipalAuthority && <LeadershipResultsView onAuthorityLost={onAuthorityLost} />}
          </div>
          : <div className="space-y-5">
            {!selectedSection && !isWorkload && !isSubjectRegister && !isSubjectAssignments
              ? <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 px-5 py-8 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white text-primary-700 shadow-sm"><Users className="h-5 w-5" aria-hidden="true" /></div>
                <p className="mt-3 font-semibold text-slate-800">{t('Select a section')}</p>
                <p className="mx-auto mt-1 max-w-lg text-sm leading-6 text-slate-600">{t('Sections are created during Registrar section allocation.')}</p>
              </div>
              : <>
                {!isWorkload && !isSubjectRegister && (!isSubjectAssignments || selectedSection) && <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="border-b border-slate-100 bg-gradient-to-r from-primary-50/80 to-white px-5 py-5 sm:px-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-primary-800 shadow-sm ring-1 ring-primary-100">
                          <Users className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div>
                          <p className="text-xs font-bold uppercase tracking-[0.1em] text-primary-700">{t('Section Homeroom Teacher (Unit Leader)')}</p>
                          <h2 className="mt-1 text-lg font-bold text-slate-900">{t(selectedSection.gradeLevel)} · {t(selectedSection.sectionName)}</h2>
                          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">{t('Assign an active teacher as this section\'s homeroom teacher.')}</p>
                        </div>
                      </div>
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${selectedSection.homeroomTeacherId ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${selectedSection.homeroomTeacherId ? 'bg-emerald-600' : 'bg-amber-600'}`} />
                        {t(selectedSection.homeroomTeacherId ? 'Assigned' : 'Unassigned')}
                      </span>
                    </div>
                  </div>
                  <div className="grid gap-4 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(220px,0.65fr)]">
                    <label className="block text-sm font-semibold text-slate-700">{t('Assign Homeroom Teacher')}
                      <select disabled={busy === 'homeroom' || loading} value={selectedSection.homeroomTeacherId || ''} onChange={(event) => assignHomeroom(event.target.value)} className={`${inputClass} h-12 rounded-xl transition focus:border-primary-500 focus:ring-4 focus:ring-primary-100 disabled:cursor-not-allowed disabled:bg-slate-50`}>
                        <option value="">{t('Unassigned')}</option>
                        {(workspace?.homeroomCandidates || []).map((teacher) => <option key={teacher.id} value={teacher.id}>
                          {teacher.name}{sectionSubjectTeacherIds.has(Number(teacher.id)) ? ` · ${t('Assigned subject teacher')}` : ''}{teacher.specialization ? ` (${teacher.specialization})` : ''}
                        </option>)}
                      </select>
                    </label>
                    <div className="flex min-h-[76px] items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${(currentHomeroomLookup?.homeroomTeacher || selectedSection.homeroomTeacherName) ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-500'}`}>
                        <Users className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t('Current homeroom teacher')}</p>
                        <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                          {busy === 'homeroom'
                            ? t('Saving…')
                            : currentHomeroomLookup?.loading
                              ? t('Loading homeroom teacher…')
                              : currentHomeroomLookup?.error
                                ? t('Unable to load homeroom teacher.')
                                : currentHomeroomLookup
                                  ? currentHomeroomLookup.homeroomTeacher?.name || t('No homeroom teacher assigned')
                                  : selectedSection.homeroomTeacherName || t('No homeroom teacher assigned')}
                        </p>
                      </div>
                    </div>
                  </div>
                </article>}

                {isSubjectAssignments && selectedSection && <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-800">
                        <BookOpen className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div>
                        <h2 className="font-bold text-slate-900">{t('Curriculum subject assignments')}</h2>
                        <p className="mt-1 text-sm text-slate-600">{t('Teacher changes save automatically. Save weekly-period edits per subject.')}</p>
                      </div>
                    </div>
                    <span className="inline-flex w-fit items-center rounded-full bg-primary-50 px-3 py-1.5 text-xs font-semibold text-primary-800">
                      {assignmentContextLabel}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-sm">
                      <thead className="bg-white text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-5 py-3">{t('Subject')}</th>
                          <th className="px-5 py-3">{t('Weekly Periods')}</th>
                          <th className="px-5 py-3">{t('Teacher')}</th>
                          <th className="px-5 py-3">{t('Assignment')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {subjectSlots.map((slot) => (
                          <tr key={slot.subjectId} className="transition-colors hover:bg-slate-50/80">
                            <td className="px-5 py-4 font-semibold text-slate-900">{t(slot.name)}</td>
                            <td className="px-5 py-4">
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <input
                                    aria-label={`${t('Weekly Periods')} ${t(slot.name)}`}
                                    aria-invalid={!isValidWeeklyPeriodCount(weeklyPeriodDrafts[slot.subjectId] ?? slot.weeklyPeriods)}
                                    type="number"
                                    min={1}
                                    max={7}
                                    step={1}
                                    value={weeklyPeriodDrafts[slot.subjectId] ?? String(slot.weeklyPeriods)}
                                    onChange={(event) => setWeeklyPeriodDrafts((current) => ({
                                      ...current,
                                      [slot.subjectId]: event.target.value,
                                    }))}
                                    disabled={!selectedSection || loading || busy === `periods-${slot.subjectId}`}
                                    className="h-10 w-20 rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums outline-none transition focus:border-primary-500 focus:ring-4 focus:ring-primary-100 disabled:cursor-not-allowed disabled:bg-slate-50"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => saveWeeklyPeriods(slot)}
                                    disabled={!selectedSection || loading
                                      || busy === `periods-${slot.subjectId}`
                                      || !isValidWeeklyPeriodCount(weeklyPeriodDrafts[slot.subjectId] ?? slot.weeklyPeriods)}
                                    className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {busy === `periods-${slot.subjectId}`
                                      ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                                      : <Save className="h-4 w-4" aria-hidden="true" />}
                                    {t(busy === `periods-${slot.subjectId}` ? 'Saving…' : 'Save')}
                                  </button>
                                </div>
                                {!isValidWeeklyPeriodCount(weeklyPeriodDrafts[slot.subjectId] ?? slot.weeklyPeriods)
                                  && <p role="alert" className="text-xs font-medium text-red-700">{t('Weekly periods must be between 1 and 7.')}</p>}
                              </div>
                            </td>
                            <td className="px-5 py-4">
                              <select
                                aria-label={`${t('Assign teacher')} ${t(slot.name)}`}
                                disabled={!selectedSection || loading || busy === `subject-${slot.subjectId}`}
                                value={slot.teacherId || ''}
                                onChange={(event) => assignSubject(slot, event.target.value)}
                                className="h-10 w-full min-w-[280px] rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none transition focus:border-primary-500 focus:ring-4 focus:ring-primary-100 disabled:cursor-not-allowed disabled:bg-slate-50"
                              >
                                <option value="">{t('Unassigned')}</option>
                                {teachers.map((teacher) => (
                                  <option key={teacher.id} value={teacher.id}>
                                    {teacher.name} ({t('Section: {sectionPeriods} | Total {year}: {yearPeriods} periods', {
                                      sectionPeriods: selectedSectionPeriodsByTeacher.get(Number(teacher.id)) || 0,
                                      year: selectedAcademicYear?.name || t('active year'),
                                      yearPeriods: Number(teacher.currentPeriods) || 0,
                                    })})
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-5 py-4">
                              <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${slot.teacherName ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                                {t(slot.teacherName ? 'Assigned' : 'Unassigned')}
                              </span>
                              {slot.teacherName && <span className="ml-2 text-sm text-slate-600">{slot.teacherName}</span>}
                            </td>
                          </tr>
                        ))}
                        {!subjectSlots.length && <tr>
                          <td colSpan="4" className="px-5 py-10 text-center text-slate-500">
                            {t('No curriculum subjects are configured for this grade. Ask the School Admin to add them in Academic Infrastructure.')}
                          </td>
                        </tr>}
                      </tbody>
                    </table>
                  </div>
                </article>}

                {isSubjectRegister && <>
                  <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                    <div className="mb-5">
                      <h2 className="font-bold text-slate-900">{t('Register curriculum subject')}</h2>
                      <p className="mt-1 text-sm text-slate-600">{t('Add a subject to the selected grade curriculum.')}</p>
                    </div>
                    <form onSubmit={saveCurriculumSubject} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1.25fr)_minmax(130px,0.7fr)_auto] xl:items-end">
                      <label className="block text-sm font-semibold text-slate-700">
                        {t('Subject Name')}
                        <input required maxLength={100} value={curriculumForm.subjectName} onChange={(event) => setCurriculumForm((current) => ({ ...current, subjectName: event.target.value }))} className={`${inputClass} h-11 rounded-xl`} />
                      </label>
                      <label className="block text-sm font-semibold text-slate-700">
                        {t('Department / Specialization')}
                        <select
                          value={curriculumForm.departmentType}
                          onChange={(event) => {
                            const departmentType = event.target.value
                            setCurriculumForm((current) => ({
                              ...current,
                              departmentType,
                              department: departmentCategories.includes(departmentType) ? departmentType : '',
                            }))
                            const stream = streamForDepartment(departmentType)
                            if (requiresStream(grade) && stream) setCurriculumStream(stream)
                          }}
                          className={`${inputClass} h-11 rounded-xl`}
                        >
                          <option value="">{t('Select a department / stream')}</option>
                          {departmentCategories.map((category) => (
                            <option key={category} value={category}>{t(category)}</option>
                          ))}
                          <option value="Custom">{t('Custom department / specialization')}</option>
                        </select>
                        {curriculumForm.departmentType === 'Custom' && <input
                          maxLength={100}
                          aria-label={t('Custom department / specialization')}
                          placeholder={t('Enter a department or specialization')}
                          value={curriculumForm.department}
                          onChange={(event) => setCurriculumForm((current) => ({ ...current, department: event.target.value }))}
                          className={`${inputClass} h-11 rounded-xl`}
                        />}
                      </label>
                      <label className="block text-sm font-semibold text-slate-700">
                        {t('Weekly Periods')}
                        <input required type="number" min={1} max={7} step={1} value={curriculumForm.weeklyPeriods} onChange={(event) => setCurriculumForm((current) => ({ ...current, weeklyPeriods: event.target.value }))} className={`${inputClass} h-11 rounded-xl`} />
                        {!isValidWeeklyPeriodCount(curriculumForm.weeklyPeriods)
                          && <span role="alert" className="mt-1 block text-xs font-medium text-red-700">{t('Weekly periods must be between 1 and 7.')}</span>}
                      </label>
                      <div className="flex items-center gap-2">
                        <button disabled={busy === 'curriculum' || loading
                          || !isValidWeeklyPeriodCount(curriculumForm.weeklyPeriods)
                          || requiresStream(grade) && ![...streams, 'Both'].includes(
                            departmentCategories.includes(curriculumForm.departmentType)
                              ? streamForDepartment(curriculumForm.departmentType)
                              : curriculumStream,
                          )} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-primary-800 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">
                          {busy === 'curriculum' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
                          {t(busy === 'curriculum' ? 'Saving…' : editingSubjectId ? 'Save changes' : 'Register Subject')}
                        </button>
                        {editingSubjectId && <button type="button" disabled={busy === 'curriculum'} onClick={cancelCurriculumEdit} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                          <X className="h-4 w-4" aria-hidden="true" />{t('Cancel')}
                        </button>}
                      </div>
                    </form>
                  </article>

                  <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                    <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-4 sm:px-6">
                      <h2 className="font-bold text-slate-900">{t('Registered curriculum subjects')}</h2>
                      <p className="mt-1 text-sm text-slate-600">{t(grade)}{requiresStream(grade) && [...streams, 'Both'].includes(curriculumStream) ? ` · ${t(curriculumStream)}` : ''} · {curriculumSubjects.length} {t('subjects')}</p>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[840px] text-left text-sm">
                        <thead className="bg-white text-xs uppercase tracking-wide text-slate-500">
                          <tr>
                            <th className="px-5 py-3">{t('Subject')}</th>
                            <th className="px-5 py-3">{t('Department / Specialization')}</th>
                            <th className="px-5 py-3">{t('Stream')}</th>
                            <th className="px-5 py-3">{t('Weekly Periods')}</th>
                            <th className="px-5 py-3 text-right">{t('Actions')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {curriculumSubjects.map((subject) => (
                            <tr key={subject.subjectId} className="transition-colors hover:bg-slate-50/80">
                              <td className="px-5 py-4 font-semibold text-slate-900">{t(subject.name)}</td>
                              <td className="px-5 py-4 text-slate-600">{subject.department || '—'}</td>
                              <td className="px-5 py-4">
                                <span className="inline-flex rounded-full bg-primary-50 px-2.5 py-1 text-xs font-medium text-primary-800">
                                  {t(displayCurriculumStream(subject))}
                                </span>
                              </td>
                              <td className="px-5 py-4 tabular-nums text-slate-600">{subject.weeklyPeriods}</td>
                              <td className="px-5 py-4 text-right">
                                <div className="flex justify-end gap-1">
                                  <button
                                    type="button"
                                    disabled={loading || busy === 'curriculum' || busy.startsWith('curriculum-delete-')}
                                    onClick={() => editCurriculumSubject(subject)}
                                    aria-label={`${t('Edit')} ${t(subject.name)}`}
                                    title={t('Edit')}
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 text-slate-600 transition hover:bg-slate-50 hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    <Pencil className="h-4 w-4" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={loading || busy === 'curriculum' || busy.startsWith('curriculum-delete-')}
                                    onClick={() => deleteCurriculumSubject(subject)}
                                    aria-label={`${t('Delete')} ${t(subject.name)}`}
                                    title={t('Delete')}
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 text-rose-700 transition hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {busy === `curriculum-delete-${subject.subjectId}`
                                      ? <LoaderCircle className="h-4 w-4 animate-spin" />
                                      : <Trash2 className="h-4 w-4" aria-hidden="true" />}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                          {!curriculumSubjects.length && <tr>
                            <td colSpan="5" className="px-5 py-10 text-center text-slate-500">
                              {requiresStream(grade) && ![...streams, 'Both'].includes(curriculumStream)
                                ? t('Select a stream before registering or viewing Grade 11 or Grade 12 subjects.')
                                : t('No curriculum subjects are configured for this grade.')}
                            </td>
                          </tr>}
                        </tbody>
                      </table>
                    </div>
                  </article>
                </>}

                {isWorkload && <>
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-bold text-slate-900">{t('Filter teacher assignments')}</h2>
                        <p className="mt-1 text-sm text-slate-500">{t('Filter by academic period, teacher, and assigned class.')}</p>
                      </div>
                      <button type="button" onClick={resetWorkloadFilters} className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2">
                        {t('Reset Filters')}
                      </button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
                      <label className="block text-xs font-semibold text-slate-600">
                        {t('Academic Year')}
                        <select value={selectedWorkloadAcademicYearId} onChange={(event) => {
                          setWorkloadAcademicYearId(event.target.value)
                          setWorkloadSemester('all')
                          setWorkloadSection('')
                        }} className={inputClass}>
                          {(workspace?.academicYears || []).map((year) => <option key={year.id} value={year.id}>
                            {formatAcademicYearEc(year.name)}{year.isActive ? ` (${t('Active')})` : ''}
                          </option>)}
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-slate-600">
                        {t('Semester')}
                        <select value={workloadSemester} onChange={(event) => {
                          setWorkloadSemester(event.target.value)
                          setWorkloadSection('')
                        }} className={inputClass}>
                          <option value="all">{t('All Semesters')}</option>
                          {(selectedAcademicYear?.terms || []).map((term) => <option key={term.id} value={term.id}>{t(term.name)}</option>)}
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-slate-600">
                        {t('Grade Level')}
                        <select value={workloadGrade} onChange={(event) => {
                          setWorkloadGrade(event.target.value)
                          setWorkloadSection('')
                          setWorkloadSubject('')
                        }} className={inputClass}>
                          <option value="">{t('All Grades')}</option>
                          {grades.map((item) => <option key={item} value={item}>{t(item)}</option>)}
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-slate-600">
                        {t('Section')}
                        <select value={workloadSection} onChange={(event) => setWorkloadSection(event.target.value)} className={inputClass}>
                          <option value="">{t('All Sections')}</option>
                          {workloadSectionChoices.map((name) => <option key={name} value={name}>{t(name)}</option>)}
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-slate-600">
                        {t('Subject')}
                        <select value={workloadSubject} onChange={(event) => setWorkloadSubject(event.target.value)} className={inputClass}>
                          <option value="">{t('All Subjects')}</option>
                          {workloadSubjectChoices.map((subject) => <option key={subject} value={subject}>{t(subject)}</option>)}
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-slate-600">
                        {t('Workload Status')}
                        <select value={workloadStatus} onChange={(event) => setWorkloadStatus(event.target.value)} className={inputClass}>
                          <option value="">{t('All')}</option>
                          <option value="under">{t('Under Target (< {limit} periods)', { limit: workspace?.maxWeeklyPeriods || 24 })}</option>
                          <option value="over">{t('At / Over Target (≥ {limit} periods)', { limit: workspace?.maxWeeklyPeriods || 24 })}</option>
                        </select>
                      </label>
                    </div>
                  </div>
                  <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                    <div className="border-b border-slate-200 px-4 py-4 sm:px-5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h2 className="font-bold text-slate-900">{t('Weekly teacher workload')}</h2>
                          <p className="mt-1 text-sm text-slate-500">{t('The workload target is advisory and does not block assignments: {limit} periods per week.', { limit: workspace?.maxWeeklyPeriods || 24 })}</p>
                        </div>
                        <p className="rounded-full bg-primary-50 px-3 py-1.5 text-xs font-semibold text-primary-800">
                          {t('Showing {teachers} teachers · Total {periods} periods', { teachers: filteredWorkloadRows.length, periods: filteredWorkloadPeriodTotal })}
                        </p>
                      </div>
                    </div>
                    <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">{t('Teacher')}</th><th className="px-4 py-3">{t('Weekly Load')}</th><th className="px-4 py-3">{t('Assigned Sections & Subjects')}</th></tr></thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredWorkloadRows.map(({ teacher, items, filteredLoad, totalLoad }) => {
                          const target = Number(workspace?.maxWeeklyPeriods) || 24
                          const displayedLoad = workloadGrade || workloadSection || workloadSubject
                            ? filteredLoad
                            : totalLoad
                          const atOrOverTarget = displayedLoad >= target
                          return <tr key={teacher.id} className={atOrOverTarget ? 'bg-amber-50/60' : ''}>
                            <td className="px-4 py-3"><p className="font-semibold text-slate-900">{teacher.name}</p><p className="text-xs text-slate-500">{teacher.specialization || t('No specialization recorded')}</p></td>
                            <td className={`px-4 py-3 font-bold tabular-nums ${atOrOverTarget ? 'text-amber-800' : 'text-slate-700'}`}>{filteredLoad} / {totalLoad} {t('periods')}</td>
                            <td className="px-4 py-3">{items.length ? items.map((item, index) => <span key={`${item.sectionName}-${item.subject}-${index}`} className="mr-2 mb-1 inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700">{t(item.gradeLevel)} · {t(item.sectionName)} · {t(item.subject)} ({item.weeklyPeriods})</span>) : <span className="text-slate-500">{t('No subject assignments')}</span>}</td>
                          </tr>
                        })}
                        {!filteredWorkloadRows.length && <tr><td colSpan="3" className="px-4 py-10 text-center">
                          <p className="font-semibold text-slate-700">{t(teachers.length ? 'No assignments match the selected filters.' : 'No active teachers are registered.')}</p>
                          <p className="mt-1 text-sm text-slate-500">{t('Try changing or resetting the filters.')}</p>
                        </td></tr>}
                      </tbody>
                    </table></div>
                  </article>
                </>}
              </>}
          </div>}
    </section>
  )
}
