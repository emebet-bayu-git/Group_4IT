import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-hot-toast'
import Button from './ui/Button.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const grades = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']
const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })

export default function UnitLeaderAssignmentView({
  apiBase = '/api/vice-principal/unit-leader-assignments',
}) {
  const { t } = useTranslation()
  const [sections, setSections] = useState([])
  const [staff, setStaff] = useState([])
  const [assignments, setAssignments] = useState([])
  const [grade, setGrade] = useState(grades[0])
  const [sectionId, setSectionId] = useState('')
  const [assignmentId, setAssignmentId] = useState('')
  const [unitLeaderId, setUnitLeaderId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const loadSequence = useRef(0)

  const load = async (requestedGrade = grade) => {
    const requestSequence = ++loadSequence.current
    setLoading(true)
    try {
      const { data } = await axios.get(apiBase, {
        ...authConfig(),
        params: { gradeLevel: requestedGrade },
      })
      if (requestSequence !== loadSequence.current) return
      setSections(Array.isArray(data?.sections) ? data.sections : [])
      setStaff(Array.isArray(data?.staff) ? data.staff : [])
      const activeAcademicYearId = Number(data?.period?.academicYearId)
      setAssignments(Number.isSafeInteger(activeAcademicYearId) && activeAcademicYearId > 0
        ? (Array.isArray(data?.assignments) ? data.assignments : [])
          .filter((assignment) => Number(assignment.assignmentAcademicYearId) === activeAcademicYearId)
        : [])
    } catch (error) {
      if (requestSequence !== loadSequence.current) return
      setSections([])
      setStaff([])
      setAssignments([])
      toast.error(t(error.response?.data?.message || 'Unable to load Unit Leader assignments.'), {
        id: 'unit-leader-assignments-load',
      })
    } finally {
      if (requestSequence === loadSequence.current) setLoading(false)
    }
  }

  useEffect(() => { load(grade) }, [apiBase, grade])

  const sectionsForGrade = sections.filter((section) => (
    section.gradeLevel === grade && section.isActive !== false
  ))
  const assignmentsForSection = assignments.filter((assignment) => (
    Number(assignment.sectionId) === Number(sectionId)
  ))
  const activeSection = sections.find((section) => (
    String(section.id) === sectionId && section.isActive !== false
  ))
  const selectedAssignment = assignmentsForSection.find((assignment) => (
    String(assignment.id) === assignmentId
  )) || assignmentsForSection[0]

  const changeGrade = (nextGrade) => {
    if (nextGrade === grade) return
    setGrade(nextGrade)
    setSections([])
    setAssignments([])
    setSectionId('')
    setAssignmentId('')
    setUnitLeaderId('')
  }

  useEffect(() => {
    const currentSectionIsValid = sectionsForGrade.some((section) => String(section.id) === sectionId)
    if (!currentSectionIsValid) setSectionId(String(sectionsForGrade[0]?.id || ''))
    if (!sectionsForGrade.length) {
      setAssignmentId('')
      setUnitLeaderId('')
    }
  }, [grade, sections])

  useEffect(() => {
    const selected = assignmentsForSection.find((assignment) => (
      String(assignment.id) === assignmentId
    )) || assignmentsForSection[0]
    const nextAssignmentId = String(selected?.id || '')
    if (assignmentId !== nextAssignmentId) setAssignmentId(nextAssignmentId)
    setUnitLeaderId(String(selected?.unitLeaderId || ''))
  }, [sectionId, assignments, assignmentId])

  const save = async () => {
    if (!activeSection || !unitLeaderId) return
    setBusy(true)
    try {
      const payload = {
        gradeLevel: grade,
        sectionId: Number(sectionId),
        unitLeaderId: Number(unitLeaderId),
      }
      if (selectedAssignment) {
        await axios.put(`${apiBase}/${selectedAssignment.id}`, payload, authConfig())
        toast.success(t('Unit Leader assignment updated.'), { id: 'unit-leader-assignment-save' })
      } else {
        await axios.post(apiBase, payload, authConfig())
        toast.success(t('Unit Leader assigned to the section.'), { id: 'unit-leader-assignment-save' })
      }
      await load(grade)
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to save Unit Leader assignment.'), {
        id: 'unit-leader-assignment-save',
      })
    } finally {
      setBusy(false)
    }
  }

  const cancel = () => setUnitLeaderId(String(selectedAssignment?.unitLeaderId || ''))

  const remove = async () => {
    if (!selectedAssignment || !window.confirm(t('Remove this Unit Leader assignment?'))) return
    setBusy(true)
    try {
      await axios.delete(`${apiBase}/${selectedAssignment.id}`, authConfig())
      toast.success(t('Unit Leader assignment removed.'), { id: 'unit-leader-assignment-save' })
      await load(grade)
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to remove Unit Leader assignment.'), {
        id: 'unit-leader-assignment-save',
      })
    } finally {
      setBusy(false)
    }
  }

  const edit = (section, assignment) => {
    setGrade(section.gradeLevel)
    setSectionId(String(section.id))
    setAssignmentId(String(assignment?.id || ''))
    setUnitLeaderId(String(assignment?.unitLeaderId || ''))
  }

  return (
    <section className="space-y-5" aria-labelledby="unit-leader-assignment-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Vice Principal workspace')}</p>
        <h1 id="unit-leader-assignment-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Unit Leader Assignment')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('Assign a Unit Leader to each active grade section. The same staff member may lead more than one section.')}</p>
      </header>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          <label className="text-sm font-medium text-slate-700">{t('Grade level')}
            <select
              value={grade}
              onChange={(event) => changeGrade(event.target.value)}
              disabled={loading || busy}
              className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3"
            >
              {grades.map((item) => <option key={item} value={item}>{t(item)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Section')}
            <select
              value={sectionId}
              onChange={(event) => setSectionId(event.target.value)}
              disabled={loading || busy || !sectionsForGrade.length}
              className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3"
            >
              {!sectionsForGrade.length && <option value="">{t('No sections available')}</option>}
              {sectionsForGrade.map((section) => (
                <option key={section.id} value={section.id}>
                  {t(section.sectionName)}{section.stream ? ` · ${t(section.stream)}` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">{t('Unit Leader')}
            <select
              value={unitLeaderId}
              onChange={(event) => setUnitLeaderId(event.target.value)}
              disabled={loading || busy || !activeSection || !staff.length}
              className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3"
            >
              <option value="">{t('Select a staff member')}</option>
              {staff.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}{employee.employeeId ? ` · ${employee.employeeId}` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        {loading
          ? <p role="status" className="px-4 pb-4 text-sm text-slate-500">{t('Loading assignments…')}</p>
          : !activeSection
            ? <p role="status" className="px-4 pb-4 text-sm text-slate-600">
              {t('No sections configured for {grade} in this academic year', { grade: t(grade) })}
            </p>
            : <div className="flex flex-wrap items-center gap-2 px-4 pb-4">
              <Button
                disabled={busy || !unitLeaderId || (
                  selectedAssignment
                  && String(selectedAssignment.unitLeaderId) === unitLeaderId
                )}
                loading={busy}
                onClick={save}
              >
                {t(selectedAssignment ? 'Update assignment' : 'Save assignment')}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={cancel}>{t('Cancel')}</Button>
              {selectedAssignment && <Button variant="danger" disabled={busy} onClick={remove}>
                {t('Remove assignment')}
              </Button>}
              {!staff.length && <span className="text-sm text-slate-500">{t('No active teachers are available for assignment.')}</span>}
            </div>}
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
        <h2 className="px-4 pt-4 font-bold text-slate-900">{t('Section Unit Leader Assignments')}</h2>
        {loading
          ? <p role="status" className="p-4 text-sm text-slate-500">{t('Loading assignments…')}</p>
          : !sectionsForGrade.length
            ? <p role="status" className="p-4 text-sm text-slate-600">
              {t('No sections configured for {grade} in this academic year', { grade: t(grade) })}
            </p>
            : <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>
                  <th className="px-4 py-3">{t('Grade')}</th>
                  <th className="px-4 py-3">{t('Section')}</th>
                  <th className="px-4 py-3">{t('Unit Leader Name')}</th>
                  <th className="px-4 py-3">{t('Employee ID')}</th>
                  <th className="px-4 py-3">{t('Contact information')}</th>
                  <th className="px-4 py-3">{t('Assignment Status')}</th>
                  <th className="px-4 py-3">{t('Action')}</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">{sectionsForGrade.flatMap((section) => {
                  const sectionAssignments = assignments.filter((assignment) => (
                    Number(assignment.sectionId) === Number(section.id)
                  ))
                  const rows = sectionAssignments.length ? sectionAssignments : [null]
                  return rows.map((assignment, index) => {
                    const isActiveSection = section.isActive !== false
                    return <tr key={assignment?.id || `${section.id}-unassigned-${index}`}>
                      <td className="px-4 py-3">{t(section.gradeLevel)}</td>
                      <td className="px-4 py-3">{t(section.sectionName)}{section.stream ? ` · ${t(section.stream)}` : ''}</td>
                      <td className="px-4 py-3 font-medium text-slate-800">{assignment?.unitLeaderName || '—'}</td>
                      <td className="px-4 py-3">{assignment?.employeeId || '—'}</td>
                      <td className="px-4 py-3">{[assignment?.phone, assignment?.email].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-1 text-xs font-semibold ${!isActiveSection ? 'bg-slate-100 text-slate-600' : assignment ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                          {t(!isActiveSection ? 'Inactive section' : assignment ? 'Assigned' : 'Unassigned')}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {isActiveSection && <Button variant="secondary" disabled={busy} onClick={() => edit(section, assignment)}>
                          {t('Edit')}
                        </Button>}
                      </td>
                    </tr>
                  })
                })}</tbody>
              </table>
            </div>}
      </section>
    </section>
  )
}
