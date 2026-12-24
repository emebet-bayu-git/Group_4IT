import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { CalendarDays, LoaderCircle, Printer, Save, Trash2 } from 'lucide-react'
import { toast } from 'react-hot-toast'
import { toastApiError } from '../utils/toast.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicPeriodEc, formatAcademicYearEc } from '../utils/academicYearFormat.js'
import {
  CLASS_SCHEDULE_SHIFTS,
  getClassSchedulePeriodSlots,
} from '../../../shared/classScheduleTime.js'

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const inputClass = 'mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100'
const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })

function sectionTitle(section) {
  if (!section) return ''
  return `${section.gradeLevel} ${section.sectionName}${section.stream ? ` (${section.stream})` : ''}`
}

function entryAt(entries, dayOfWeek, periodNumber) {
  return entries.find((entry) => (
    entry.dayOfWeek === dayOfWeek && Number(entry.periodNumber) === periodNumber
  ))
}

function PrintableSchedule({ title, subtitle, entries, sections = null, shift = 'Morning' }) {
  const { t } = useTranslation()
  const grouped = (sections || [{ id: 'class', title, entries, shift }]).map((group) => ({
    ...group,
    slots: getClassSchedulePeriodSlots({ shift: group.shift || shift }),
  }))
  return (
    <div className="class-schedule-print">
      {grouped.map((group) => (
        <section className="class-schedule-print-page" key={group.id}>
          <header>
            <h1>{group.title || title}</h1>
            <p>{subtitle}</p>
            <p>{t(group.shift || shift)} {t('Shift')}</p>
          </header>
          <table>
            <thead>
              <tr>
                <th>Day</th>
                {group.slots.map((slot) => (
                  <th
                    className={slot.type === 'break' ? 'class-schedule-break-cell' : ''}
                    key={slot.type === 'break' ? 'break' : slot.periodNumber}
                  >
                    {slot.label}<br />{slot.timeRange}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((day) => (
                <tr key={day}>
                  <th>{day}</th>
                  {group.slots.map((slot) => {
                    if (slot.type === 'break') {
                      return <td className="class-schedule-break-cell" key="break" aria-label={`${slot.label}, ${slot.timeRange}`} />
                    }
                    const item = entryAt(group.entries, day, slot.periodNumber)
                    return (
                      <td key={slot.periodNumber}>
                        {item ? <><strong>{item.subjectName}</strong><br />{item.teacherName}{item.sectionName ? <><br />{item.gradeLevel} {item.sectionName}</> : null}</> : ''}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  )
}

function ScheduleGrid({ entries, onChoose, readOnly = false, shift = 'Morning' }) {
  const scheduleSlots = getClassSchedulePeriodSlots({ shift })
  return (
    <div className="overflow-x-auto">
      <table className="min-w-[960px] w-full border-collapse text-left text-xs">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-slate-200 p-2">Day</th>
            {scheduleSlots.map((slot) => slot.type === 'break' ? (
              <th className="class-schedule-break-cell border border-slate-200 bg-amber-50 p-2 text-[10px] text-amber-900" key="break">
                <span className="block font-semibold">{slot.label}</span>
                <span className="mt-1 block font-normal">{slot.timeRange}</span>
              </th>
            ) : (
              <th className="border border-slate-200 p-2" key={slot.periodNumber}>
                <span className="block">{slot.label}</span>
                <span className="mt-1 block text-[10px] font-normal text-slate-600">{slot.timeRange}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day}>
              <th className="whitespace-nowrap border border-slate-200 bg-slate-50 p-2">{day}</th>
              {scheduleSlots.map((slot) => {
                if (slot.type === 'break') {
                  return <td className="class-schedule-break-cell border border-slate-200 bg-amber-50 p-1" key="break" aria-label={`${slot.label}, ${slot.timeRange}`} />
                }
                const item = entryAt(entries, day, slot.periodNumber)
                return (
                  <td className="h-20 min-w-24 border border-slate-200 p-1 align-top" key={slot.periodNumber}>
                    {readOnly ? (
                      item ? (
                        <div className="rounded bg-primary-50 p-2 text-slate-800">
                          <p className="font-semibold">{item.subjectName}</p>
                          <p>{item.teacherName}</p>
                          {item.gradeLevel && <p className="mt-1 text-[10px] text-slate-500">{item.gradeLevel} {item.sectionName}{item.stream ? ` (${item.stream})` : ''}</p>}
                          {item.status === 'Draft' && <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Draft</span>}
                        </div>
                      ) : null
                    ) : (
                      <button
                        type="button"
                        disabled={readOnly}
                        onClick={() => onChoose(day, slot.periodNumber, item)}
                        className="h-full min-h-16 w-full rounded p-1 text-left hover:bg-primary-50 focus:outline-none focus:ring-2 focus:ring-primary-300"
                        aria-label={`${day}, period ${slot.periodNumber}${item ? `: ${item.subjectName}` : ': add subject'}`}
                      >
                        {item
                          ? <><span className="block font-semibold text-slate-900">{item.subjectName}</span><span className="block text-slate-600">{item.teacherName}</span></>
                          : <span className="text-slate-400">+ Add</span>}
                      </button>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ClassScheduleManagementView() {
  const { t } = useTranslation()
  const [options, setOptions] = useState(null)
  const [academicYearId, setAcademicYearId] = useState('')
  const [termId, setTermId] = useState('')
  const [gradeLevel, setGradeLevel] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [schedule, setSchedule] = useState(null)
  const [shift, setShift] = useState('Morning')
  const [entries, setEntries] = useState([])
  const [formSlot, setFormSlot] = useState(null)
  const [subjectId, setSubjectId] = useState('')
  const [teacherId, setTeacherId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const loadWorkspace = async (year = '', term = '', section = '', selectedGrade = null, selectedShift = shift) => {
    setSchedule(null)
    setEntries([])
    setFormSlot(null)
    setShift(selectedShift)
    setLoading(true)
    try {
      const params = {}
      if (year) params.academicYearId = year
      if (term) params.termId = term
      if (section) params.sectionId = section
      const { data: nextOptions } = await axios.get('/api/class-schedules/options', {
        ...authConfig(),
        params,
      })
      setOptions(nextOptions)
      const nextYear = String(nextOptions.selectedAcademicYearId)
      const nextTerm = String(nextOptions.selectedTermId)
      const nextSection = String(nextOptions.selectedSectionId || '')
      setAcademicYearId(nextYear)
      setTermId(nextTerm)
      setSectionId(nextSection)
      setGradeLevel(selectedGrade ?? (nextOptions.sections?.find((item) => String(item.id) === nextSection)?.gradeLevel || ''))
      if (!nextSection) {
        setSchedule(null)
        setShift(selectedShift)
        setEntries([])
        return
      }
      const { data } = await axios.get('/api/class-schedules/section', {
        ...authConfig(),
        params: {
          academicYearId: nextYear,
          termId: nextTerm,
          sectionId: nextSection,
          shift: selectedShift,
        },
      })
      setSchedule(data.schedule)
      setShift(data.schedule?.shift || selectedShift)
      setEntries(data.entries || [])
      setFormSlot(null)
    } catch (error) {
      toastApiError(error, t('Unable to load class schedule options.'), t)
      setOptions(null)
      setEntries([])
      setSchedule(null)
      setShift(selectedShift)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadWorkspace() }, [])

  const assignments = options?.assignments || []
  const subjects = useMemo(() => {
    const unique = new Map()
    assignments.forEach((assignment) => unique.set(String(assignment.subjectId), assignment))
    return [...unique.values()]
  }, [assignments])
  const selectedSubjectAssignments = assignments.filter((assignment) => String(assignment.subjectId) === String(subjectId))
  const isPublished = schedule?.status === 'Published'
  const section = options?.sections?.find((item) => String(item.id) === sectionId)
  const gradeLevels = [...new Set((options?.sections || []).map((item) => item.gradeLevel))]
  const filteredSections = (options?.sections || []).filter((item) => (
    !gradeLevel || item.gradeLevel === gradeLevel
  ))

  const chooseSlot = (dayOfWeek, periodNumber, item) => {
    if (isPublished) return
    const assignment = item
      ? assignments.find((candidate) => (
        String(candidate.subjectId) === String(item.subjectId)
        && String(candidate.teacherId) === String(item.teacherId)
      ))
      : assignments[0]
    const nextSubjectId = String(item?.subjectId ?? assignment?.subjectId ?? '')
    const subjectTeachers = assignments.filter((candidate) => (
      String(candidate.subjectId) === nextSubjectId
    ))
    const currentTeacherIsAssigned = item && subjectTeachers.some((candidate) => (
      String(candidate.teacherId) === String(item.teacherId)
    ))
    setFormSlot({ dayOfWeek, periodNumber })
    setSubjectId(nextSubjectId)
    setTeacherId(currentTeacherIsAssigned
      ? String(item.teacherId)
      : subjectTeachers.length === 1 ? String(subjectTeachers[0].teacherId) : '')
  }

  const saveSlot = (event) => {
    event.preventDefault()
    if (!formSlot || !subjectId || !teacherId) return
    const assignment = assignments.find((item) => (
      String(item.subjectId) === subjectId && String(item.teacherId) === teacherId
    ))
    if (!assignment) {
      toast.error(t('Choose a teacher assigned to the selected subject and section.'))
      return
    }
    const nextEntry = {
      ...formSlot,
      subjectId: Number(subjectId),
      teacherId: Number(teacherId),
      subjectName: assignment.subjectName,
      teacherName: assignment.teacherName,
    }
    setEntries((current) => [
      ...current.filter((item) => !(item.dayOfWeek === formSlot.dayOfWeek && Number(item.periodNumber) === formSlot.periodNumber)),
      nextEntry,
    ])
    setFormSlot(null)
  }

  const removeSlot = (dayOfWeek, periodNumber) => {
    setEntries((current) => current.filter((item) => (
      item.dayOfWeek !== dayOfWeek || Number(item.periodNumber) !== periodNumber
    )))
    setFormSlot(null)
  }

  const saveDraft = async () => {
    if (!sectionId) return
    setSaving(true)
    try {
      const { data } = await axios.put(
        `/api/class-schedules/sections/${sectionId}`,
        { academicYearId: Number(academicYearId), termId: Number(termId), shift, entries },
        authConfig(),
      )
      setSchedule(data.schedule)
      setShift(data.schedule?.shift || shift)
      setEntries(data.entries || [])
      toast.success(t(data.message || 'Draft schedule saved.'))
    } catch (error) {
      toastApiError(error, t('Unable to save the class schedule.'), t)
    } finally {
      setSaving(false)
    }
  }

  const publishSchedule = async () => {
    if (!sectionId) return
    setSaving(true)
    try {
      const { data: saved } = await axios.put(
        `/api/class-schedules/sections/${sectionId}`,
        { academicYearId: Number(academicYearId), termId: Number(termId), shift, entries },
        authConfig(),
      )
      const scheduleId = saved.schedule?.scheduleId
      if (!scheduleId) throw new Error(t('Save at least one schedule period before publishing.'))
      const { data: published } = await axios.put(
        `/api/class-schedules/${scheduleId}/status`,
        { status: 'Published' },
        authConfig(),
      )
      setSchedule({ ...saved.schedule, status: published.status })
      setShift(saved.schedule?.shift || shift)
      setEntries(saved.entries || [])
      toast.success(t(published.message || 'Schedule published.'))
    } catch (error) {
      toastApiError(error, t('Unable to publish the class schedule.'), t)
    } finally {
      setSaving(false)
    }
  }

  const title = sectionTitle(section)
  const subtitle = formatAcademicPeriodEc(options?.academicYears?.find((year) => String(year.id) === academicYearId)?.name, options?.terms?.find((term) => String(term.id) === termId)?.name)

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-panel md:p-6">
      <div className="class-schedule-screen">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-primary-700"><CalendarDays className="h-4 w-4" />{t('Vice Principal workspace')}</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">{t('Class Schedule Management')}</h1>
            <p className="mt-1 text-sm text-slate-600">{t('Build a timetable for an academic year, semester, and section. Save drafts privately, or publish schedules for the active period to students and teachers.')}</p>
          </div>
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50" disabled={!sectionId}>
            <Printer className="h-4 w-4" />{t('Print schedule')}
          </button>
        </header>

        <p className="mb-2 text-sm font-semibold text-slate-700">{t('Current active period')}</p>
        <div className="grid gap-3 sm:grid-cols-5">
          <label className="text-sm font-medium text-slate-700">{t('Academic year')}
            <span className={`${inputClass} flex items-center bg-slate-50 text-slate-700`}>
              {formatAcademicYearEc(options?.academicYears?.find((year) => String(year.id) === academicYearId)?.name)
                || t(loading ? 'Loading academic period…' : 'No active academic period')}
            </span>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Semester')}
            <span className={`${inputClass} flex items-center bg-slate-50 text-slate-700`}>
              {options?.terms?.find((term) => String(term.id) === termId)?.name
                || t(loading ? 'Loading academic period…' : 'No active academic period')}
            </span>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Grade')}
            <select className={inputClass} value={gradeLevel} onChange={(event) => {
              const nextGrade = event.target.value
              const firstSection = options?.sections?.find((item) => !nextGrade || item.gradeLevel === nextGrade)
              void loadWorkspace(academicYearId, termId, firstSection?.id || '', nextGrade)
            }}>
              <option value="">{t('All grades')}</option>
              {gradeLevels.map((grade) => <option value={grade} key={grade}>{t(grade)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Class / Section')}
            <select className={inputClass} value={sectionId} onChange={(event) => void loadWorkspace(academicYearId, termId, event.target.value, gradeLevel)}>
              {filteredSections.map((item) => <option value={item.id} key={item.id}>{sectionTitle(item)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Shift')}
            <select className={inputClass} value={shift} onChange={(event) => {
              void loadWorkspace(academicYearId, termId, sectionId, gradeLevel, event.target.value)
            }}>
              {CLASS_SCHEDULE_SHIFTS.map((scheduleShift) => (
                <option value={scheduleShift} key={scheduleShift}>{t(scheduleShift)}</option>
              ))}
            </select>
          </label>
        </div>

        {loading ? <p role="status" className="mt-5 flex items-center gap-2 text-sm text-slate-600"><LoaderCircle className="h-4 w-4 animate-spin" />{t('Loading schedule…')}</p> : null}
        {!loading && sectionId ? (
          <>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-slate-900">{title}</h2>
                <p className="text-sm text-slate-600">{subtitle}</p>
                <p className="text-sm text-slate-600">{t(shift)} {t('Shift')}</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${isPublished ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                {t(schedule?.status || 'Draft')}
              </span>
            </div>
            {assignments.length === 0 ? (
              <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{t('Assign subjects and teachers to this section before building its schedule.')}</p>
            ) : null}
            <div className="mt-4">
              <ScheduleGrid entries={entries} onChoose={chooseSlot} readOnly={isPublished} shift={shift} />
            </div>
            {formSlot && !isPublished ? (
              <form className="mt-4 grid gap-3 rounded-lg border border-primary-200 bg-primary-50 p-4 sm:grid-cols-4" onSubmit={saveSlot}>
                <div className="text-sm font-semibold text-slate-800 sm:col-span-4">
                  {t(formSlot.dayOfWeek)}, {t('Period')} {formSlot.periodNumber}
                </div>
                <label className="text-sm font-medium text-slate-700">{t('Subject')}
                  <select className={inputClass} value={subjectId} onChange={(event) => {
                    const nextSubject = event.target.value
                    const subjectTeachers = assignments.filter((item) => String(item.subjectId) === nextSubject)
                    setSubjectId(nextSubject)
                    setTeacherId(subjectTeachers.length === 1
                      ? String(subjectTeachers[0].teacherId)
                      : '')
                  }}>
                    {subjects.map((item) => <option value={item.subjectId} key={item.subjectId}>{item.subjectName}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium text-slate-700">{t('Teacher')}
                  <select className={inputClass} value={teacherId} onChange={(event) => setTeacherId(event.target.value)} required disabled={!selectedSubjectAssignments.length}>
                    {selectedSubjectAssignments.length !== 1 && <option value="">{t('Choose a teacher')}</option>}
                    {selectedSubjectAssignments.map((item) => <option value={item.teacherId} key={item.teacherId}>{item.teacherName}</option>)}
                  </select>
                </label>
                <div className="flex items-end gap-2 sm:col-span-2">
                  <button type="submit" className="h-10 rounded-md bg-primary-800 px-4 text-sm font-semibold text-white">{t('Use this slot')}</button>
                  <button type="button" onClick={() => removeSlot(formSlot.dayOfWeek, formSlot.periodNumber)} className="inline-flex h-10 items-center gap-2 rounded-md border border-rose-200 px-3 text-sm font-semibold text-rose-700">
                    <Trash2 className="h-4 w-4" />{t('Clear slot')}
                  </button>
                  <button type="button" onClick={() => setFormSlot(null)} className="h-10 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700">{t('Cancel')}</button>
                </div>
              </form>
            ) : null}
            {isPublished ? (
              <p className="mt-3 text-sm text-slate-600">{t('Published schedule assignments are locked. Ask the Principal to return this shift to Draft before changing assignments.')}</p>
            ) : (
              <div className="mt-4 flex justify-end">
                <button type="button" onClick={() => void saveDraft()} disabled={saving || !sectionId} className="inline-flex items-center gap-2 rounded-md border border-primary-800 px-4 py-2 text-sm font-semibold text-primary-800 disabled:opacity-50">
                  {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{t('Save draft')}
                </button>
                <button type="button" onClick={() => void publishSchedule()} disabled={saving || !sectionId || !entries.length || !options?.isActivePeriod} className="ml-2 inline-flex items-center gap-2 rounded-md bg-primary-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                  {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}{t('Publish now')}
                </button>
              </div>
            )}
            {!isPublished && !options?.isActivePeriod ? (
              <p className="mt-2 text-right text-xs text-slate-500">{t('Only schedules for the active academic year and semester can be published.')}</p>
            ) : null}
          </>
        ) : null}
      </div>
      <PrintableSchedule title={title || t('Class Schedule')} subtitle={subtitle} entries={entries} shift={shift} />
    </section>
  )
}

export function ClassScheduleApprovalView() {
  const { t } = useTranslation()
  const [options, setOptions] = useState(null)
  const [academicYearId, setAcademicYearId] = useState('')
  const [termId, setTermId] = useState('')
  const [gradeLevel, setGradeLevel] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [schedules, setSchedules] = useState([])
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState('')

  const loadApprovals = async (year = '', term = '') => {
    setLoading(true)
    try {
      const optionParams = {}
      if (year) optionParams.academicYearId = year
      if (term) optionParams.termId = term
      const { data: nextOptions } = await axios.get('/api/class-schedules/options', {
        ...authConfig(),
        params: optionParams,
      })
      setOptions(nextOptions)
      const nextYear = String(nextOptions.selectedAcademicYearId)
      const nextTerm = String(nextOptions.selectedTermId)
      setAcademicYearId(nextYear)
      setTermId(nextTerm)
      setGradeLevel('')
      setSectionId('')
      const { data } = await axios.get('/api/class-schedules/approvals', {
        ...authConfig(),
        params: { academicYearId: nextYear, termId: nextTerm },
      })
      setSchedules(data.schedules || [])
    } catch (error) {
      toastApiError(error, t('Unable to load schedules for approval.'), t)
      setSchedules([])
      setOptions(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadApprovals() }, [])

  const changeStatus = async (schedule, status) => {
    setUpdating(String(schedule.scheduleId))
    try {
      await axios.put(`/api/class-schedules/${schedule.scheduleId}/status`, { status }, authConfig())
      toast.success(t(`Schedule ${status.toLowerCase()}.`))
      await loadApprovals(academicYearId, termId)
    } catch (error) {
      toastApiError(error, t('Unable to update schedule status.'), t)
    } finally {
      setUpdating('')
    }
  }

  const subtitle = formatAcademicPeriodEc(options?.academicYears?.find((year) => String(year.id) === academicYearId)?.name, options?.terms?.find((term) => String(term.id) === termId)?.name)
  const gradeLevels = [...new Set(schedules.map((schedule) => schedule.section.gradeLevel))]
  const sectionsForGrade = schedules.filter((schedule) => !gradeLevel || schedule.section.gradeLevel === gradeLevel)
  const visibleSchedules = sectionsForGrade.filter((schedule) => (
    !sectionId || String(schedule.section.id) === sectionId
  ))

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-panel md:p-6">
      <div className="class-schedule-screen">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-primary-700">{t('Principal workspace')}</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">{t('Class Schedule Approval')}</h1>
            <p className="mt-1 text-sm text-slate-600">{t('Review Vice Principal draft timetables and publish approved schedules.')}</p>
          </div>
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            <Printer className="h-4 w-4" />{t('Print schedules')}
          </button>
        </header>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="text-sm font-medium text-slate-700">{t('Academic year')}
            <select className={inputClass} value={academicYearId} onChange={(event) => void loadApprovals(event.target.value)}>
              {(options?.academicYears || []).map((year) => <option value={year.id} key={year.id}>{formatAcademicYearEc(year.name)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Semester')}
            <select className={inputClass} value={termId} onChange={(event) => void loadApprovals(academicYearId, event.target.value)}>
              {(options?.terms || []).map((term) => <option value={term.id} key={term.id}>{term.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Grade')}
            <select className={inputClass} value={gradeLevel} onChange={(event) => {
              setGradeLevel(event.target.value)
              setSectionId('')
            }}>
              <option value="">{t('All grades')}</option>
              {gradeLevels.map((grade) => <option value={grade} key={grade}>{t(grade)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Class / Section')}
            <select className={inputClass} value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
              <option value="">{t('All sections')}</option>
              {sectionsForGrade.map((schedule) => <option value={schedule.section.id} key={schedule.section.id}>{sectionTitle(schedule.section)}</option>)}
            </select>
          </label>
        </div>
        <p className="mt-4 text-sm font-medium text-slate-600">{subtitle}</p>
        {loading ? <p role="status" className="mt-4 flex items-center gap-2 text-sm text-slate-600"><LoaderCircle className="h-4 w-4 animate-spin" />{t('Loading schedules…')}</p> : null}
        {!loading && visibleSchedules.length === 0 ? <p className="mt-4 rounded-md bg-slate-50 p-4 text-sm text-slate-600">{t('No schedules have been created for this academic period.')}</p> : null}
        <div className="mt-4 space-y-4">
          {visibleSchedules.map((schedule) => (
            <article key={schedule.scheduleId} className="rounded-lg border border-slate-200 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-slate-900">{sectionTitle(schedule.section)}</h2>
                  <p className="mt-1 text-sm text-slate-600">{t(schedule.shift || 'Morning')} {t('Shift')}</p>
                  <span className={`mt-1 inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${schedule.status === 'Published' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{t(schedule.status)}</span>
                </div>
                <button
                  type="button"
                  disabled={updating === String(schedule.scheduleId) || (schedule.status !== 'Published' && !options?.isActivePeriod)}
                  onClick={() => void changeStatus(schedule, schedule.status === 'Published' ? 'Draft' : 'Published')}
                  className="rounded-md bg-primary-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {updating === String(schedule.scheduleId) ? t('Saving…') : t(schedule.status === 'Published' ? 'Return to Draft' : 'Publish')}
                </button>
              </div>
              {schedule.status !== 'Published' && !options?.isActivePeriod ? (
                <p className="mt-2 text-right text-xs text-slate-500">{t('Only schedules for the active academic year and semester can be published.')}</p>
              ) : null}
              <div className="mt-3">
                <ScheduleGrid entries={schedule.entries} readOnly shift={schedule.shift || 'Morning'} />
              </div>
            </article>
          ))}
        </div>
      </div>
      <PrintableSchedule
        title={t('Class Schedules')}
        subtitle={subtitle}
        sections={visibleSchedules.map((schedule) => ({
          id: schedule.scheduleId,
          title: sectionTitle(schedule.section),
          entries: schedule.entries,
          shift: schedule.shift || 'Morning',
        }))}
      />
    </section>
  )
}

export function MyClassScheduleView({ role }) {
  const { t } = useTranslation()
  const [options, setOptions] = useState(null)
  const [data, setData] = useState(null)
  const [academicYearId, setAcademicYearId] = useState('')
  const [termId, setTermId] = useState('')
  const [gradeLevel, setGradeLevel] = useState('')
  const [sectionId, setSectionId] = useState('')
  const [loading, setLoading] = useState(true)

  const loadSchedule = async (year = '', term = '') => {
    setLoading(true)
    try {
      const params = {}
      if (year) params.academicYearId = year
      if (term) params.termId = term
      const { data: nextOptions } = await axios.get('/api/class-schedules/options', {
        ...authConfig(),
        params,
      })
      const nextYear = String(nextOptions.selectedAcademicYearId)
      const nextTerm = String(nextOptions.selectedTermId)
      setOptions(nextOptions)
      setAcademicYearId(nextYear)
      setTermId(nextTerm)
      setGradeLevel('')
      setSectionId('')
      const { data: result } = await axios.get('/api/class-schedules/my', {
        ...authConfig(),
        params: { academicYearId: nextYear, termId: nextTerm },
      })
      setData(result)
    } catch (error) {
      toastApiError(error, t('Unable to load your class schedule.'), t)
      setData(null)
      setOptions(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadSchedule()
  }, [t])

  const entries = data?.entries || []
  const groupedSections = useMemo(() => {
    const groups = new Map()
    for (const entry of entries) {
      const sectionId = String(entry.sectionId)
      const shift = entry.shift || 'Morning'
      const key = `${sectionId}:${shift}`
      if (!groups.has(key)) {
        groups.set(key, {
          id: key,
          sectionId,
          title: sectionTitle(entry),
          shift,
          entries: [],
        })
      }
      groups.get(key).entries.push(entry)
    }
    return [...groups.values()]
  }, [entries])
  const subtitle = formatAcademicPeriodEc(data?.academicYear, data?.semester)
  const gradeLevels = [...new Set(entries.map((entry) => entry.gradeLevel).filter(Boolean))]
  const filteredSections = [...new Map(entries
    .filter((entry) => !gradeLevel || entry.gradeLevel === gradeLevel)
    .map((entry) => [String(entry.sectionId), entry])).values()]
  const visibleEntries = entries.filter((entry) => (
    (!gradeLevel || entry.gradeLevel === gradeLevel)
    && (!sectionId || String(entry.sectionId) === sectionId)
  ))
  const visibleGroupedSections = groupedSections.filter((group) => (
    visibleEntries.some((entry) => (
      String(entry.sectionId) === group.sectionId
      && (entry.shift || 'Morning') === group.shift
    ))
  )).map((group) => ({
    ...group,
    entries: visibleEntries.filter((entry) => (
      String(entry.sectionId) === group.sectionId
      && (entry.shift || 'Morning') === group.shift
    )),
  }))

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-panel md:p-6">
      <div className="class-schedule-screen">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-primary-700"><CalendarDays className="h-4 w-4" />{t(role === 'Student' ? 'Student workspace' : 'Teacher workspace')}</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">{t(role === 'Student' ? 'Class Schedule' : 'My Teaching Schedule')}</h1>
            <p className="mt-1 text-sm text-slate-600">{subtitle}</p>
          </div>
          <button type="button" onClick={() => window.print()} disabled={!visibleEntries.length} className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <Printer className="h-4 w-4" />{t('Print schedule')}
          </button>
        </header>
        <div className="mb-4 grid gap-3 sm:grid-cols-4">
          <label className="text-sm font-medium text-slate-700">{t('Academic year')}
            <select className={inputClass} value={academicYearId} onChange={(event) => void loadSchedule(event.target.value)}>
              {(options?.academicYears || []).map((year) => <option value={year.id} key={year.id}>{formatAcademicYearEc(year.name)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Semester')}
            <select className={inputClass} value={termId} onChange={(event) => void loadSchedule(academicYearId, event.target.value)}>
              {(options?.terms || []).map((term) => <option value={term.id} key={term.id}>{term.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Grade')}
            <select className={inputClass} value={gradeLevel} onChange={(event) => {
              setGradeLevel(event.target.value)
              setSectionId('')
            }}>
              <option value="">{t('All grades')}</option>
              {gradeLevels.map((grade) => <option value={grade} key={grade}>{t(grade)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Class / Section')}
            <select className={inputClass} value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
              <option value="">{t('All sections')}</option>
              {filteredSections.map((item) => <option value={item.sectionId} key={item.sectionId}>{sectionTitle(item)}</option>)}
            </select>
          </label>
        </div>
        {loading ? <p role="status" className="flex items-center gap-2 text-sm text-slate-600"><LoaderCircle className="h-4 w-4 animate-spin" />{t('Loading schedule…')}</p> : null}
        {!loading && !visibleEntries.length ? <p className="rounded-md bg-slate-50 p-4 text-sm text-slate-600">{t(data?.message || 'No schedule periods are available for this academic period.')}</p> : null}
        {!loading ? visibleGroupedSections.map((group) => (
          <article key={group.id} className="mb-5 rounded-lg border border-slate-200 p-3">
            <h2 className="font-semibold text-slate-900">{group.title}</h2>
            <p className="mb-3 text-sm text-slate-600">{t(group.shift)} {t('Shift')}</p>
            <ScheduleGrid entries={group.entries} readOnly shift={group.shift} />
          </article>
        )) : null}
      </div>
      {!loading && visibleEntries.length ? (
        <PrintableSchedule
          title={role === 'Student' ? t('Class Schedule') : t('My Teaching Schedule')}
          subtitle={subtitle}
          sections={visibleGroupedSections}
        />
      ) : null}
    </section>
  )
}

export default ClassScheduleManagementView
