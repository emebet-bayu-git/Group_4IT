import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { Pencil, Plus, Trash2, X } from 'lucide-react'
import { toast } from 'react-hot-toast'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'

const grades = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12']

function sectionLabel(section, t) {
  const stream = section.stream && section.stream !== 'General' ? ` · ${t(section.stream)}` : ''
  return `${section.sectionName}${stream}`
}

export default function UnitLeaderAssignmentView() {
  const { t } = useTranslation()
  const [staff, setStaff] = useState([])
  const [sections, setSections] = useState([])
  const [assignments, setAssignments] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editingId, setEditingId] = useState('')
  const [form, setForm] = useState({ unitLeaderId: '', gradeLevel: '', sectionId: '' })
  const [filters, setFilters] = useState({ gradeLevel: '', sectionId: '', unitLeaderId: '' })
  const requestConfig = useMemo(() => ({
    headers: { Authorization: `Bearer ${readSessionToken()}` },
  }), [])

  const loadData = async () => {
    setLoading(true)
    setError('')
    try {
      const { data } = await axios.get('/api/vice-principal/unit-leader-assignments', requestConfig)
      setStaff(data.staff || [])
      setSections(data.sections || [])
      setAssignments(data.assignments || [])
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to load Unit Leader assignments.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  const formSections = sections.filter((section) => (
    section.gradeLevel === form.gradeLevel
    && (section.isActive || String(section.id) === form.sectionId)
  ))
  const filterSections = sections.filter((section) => !filters.gradeLevel || section.gradeLevel === filters.gradeLevel)
  const filteredAssignments = assignments.filter((assignment) => (
    (!filters.gradeLevel || assignment.gradeLevel === filters.gradeLevel)
    && (!filters.sectionId || String(assignment.sectionId) === filters.sectionId)
    && (!filters.unitLeaderId || String(assignment.unitLeaderId) === filters.unitLeaderId)
  ))

  const resetForm = () => {
    setEditingId('')
    setForm({ unitLeaderId: '', gradeLevel: '', sectionId: '' })
  }

  const saveAssignment = async (event) => {
    event.preventDefault()
    if (!form.unitLeaderId || !form.gradeLevel || !form.sectionId) {
      toast.error(t('Select a staff member, grade level, and section.'))
      return
    }
    setBusy(true)
    try {
      const payload = {
        unitLeaderId: Number(form.unitLeaderId),
        gradeLevel: form.gradeLevel,
        sectionId: Number(form.sectionId),
      }
      if (editingId) {
        await axios.put(`/api/vice-principal/unit-leader-assignments/${editingId}`, payload, requestConfig)
        toast.success(t('Unit Leader assignment updated.'))
      } else {
        await axios.post('/api/vice-principal/unit-leader-assignments', payload, requestConfig)
        toast.success(t('Unit Leader assigned to the section.'))
      }
      resetForm()
      await loadData()
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to save this Unit Leader assignment.'))
    } finally {
      setBusy(false)
    }
  }

  const editAssignment = (assignment) => {
    setEditingId(String(assignment.id))
    setForm({
      unitLeaderId: String(assignment.unitLeaderId),
      gradeLevel: assignment.gradeLevel,
      sectionId: String(assignment.sectionId),
    })
  }

  const removeAssignment = async (assignment) => {
    if (!window.confirm(t('Remove this Unit Leader assignment?'))) return
    setBusy(true)
    try {
      await axios.delete(`/api/vice-principal/unit-leader-assignments/${assignment.id}`, requestConfig)
      if (editingId === String(assignment.id)) resetForm()
      toast.success(t('Unit Leader assignment removed. The staff account remains registered.'))
      await loadData()
    } catch (requestError) {
      toast.error(t(requestError.response?.data?.message || 'Unable to remove this Unit Leader assignment.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 shadow-panel sm:p-6">
      <header>
        <h1 className="text-xl font-bold text-slate-900">{t('Unit Leader Assignment')}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {t('Assign Unit Leaders to registered grade sections. A staff member can be assigned to multiple sections.')}
        </p>
      </header>

      <form onSubmit={saveAssignment} className="grid gap-4 rounded-md bg-slate-50 p-4 md:grid-cols-[minmax(0,1.3fr)_minmax(150px,0.8fr)_minmax(180px,1fr)_auto] md:items-end">
        <label className="block min-w-0 text-sm font-medium text-slate-700">
          {t('Staff Member')}
          <select
            required
            value={form.unitLeaderId}
            onChange={(event) => setForm((current) => ({ ...current, unitLeaderId: event.target.value }))}
            disabled={loading || busy || staff.length === 0}
            className="mt-1 block w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">{t('Select a staff member')}</option>
            {staff.map((member) => (
              <option key={member.id} value={member.id}>{member.name} · {t(member.role)}</option>
            ))}
          </select>
        </label>

        <label className="block min-w-0 text-sm font-medium text-slate-700">
          {t('Grade Level')}
          <select
            required
            value={form.gradeLevel}
            onChange={(event) => setForm((current) => ({
              ...current,
              gradeLevel: event.target.value,
              sectionId: '',
            }))}
            disabled={busy}
            className="mt-1 block w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">{t('Select a grade')}</option>
            {grades.map((grade) => <option key={grade} value={grade}>{t(grade)}</option>)}
          </select>
        </label>

        <label className="block min-w-0 text-sm font-medium text-slate-700">
          {t('Section')}
          <select
            required
            value={form.sectionId}
            onChange={(event) => setForm((current) => ({ ...current, sectionId: event.target.value }))}
            disabled={busy || !form.gradeLevel || formSections.length === 0}
            className="mt-1 block w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">{t(form.gradeLevel ? 'Select a section' : 'Select a grade first')}</option>
            {formSections.map((section) => (
              <option key={section.id} value={section.id}>{sectionLabel(section, t)}</option>
            ))}
          </select>
        </label>

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={busy || loading || staff.length === 0 || !formSections.length}
            className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md bg-primary-800 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {editingId ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {busy ? t('Saving…') : editingId ? t('Save Changes') : t('Assign Unit Leader')}
          </button>
          {editingId && (
            <button type="button" onClick={resetForm} disabled={busy} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700">
              <X className="h-4 w-4" aria-label={t('Cancel edit')} />
            </button>
          )}
        </div>
      </form>

      {form.gradeLevel && formSections.length === 0 && (
        <p role="status" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {t('No sections registered for this grade')}
        </p>
      )}
      {!loading && staff.length === 0 && !error && (
        <p role="status" className="rounded-md border border-slate-200 p-4 text-sm text-slate-600">
          {t('No active teachers or registrars are available for assignment.')}
        </p>
      )}
      {error && <p role="alert" className="rounded-md border border-danger-200 bg-danger-50 p-4 text-sm text-danger-700">{t(error)}</p>}

      <div className="grid gap-3 rounded-md border border-slate-200 p-4 sm:grid-cols-3">
        <label className="block text-sm font-medium text-slate-700">
          {t('Filter by Grade')}
          <select
            value={filters.gradeLevel}
            onChange={(event) => setFilters((current) => ({ ...current, gradeLevel: event.target.value, sectionId: '' }))}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">{t('All grades')}</option>
            {grades.map((grade) => <option key={grade} value={grade}>{t(grade)}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium text-slate-700">
          {t('Filter by Section')}
          <select
            value={filters.sectionId}
            onChange={(event) => setFilters((current) => ({ ...current, sectionId: event.target.value }))}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">{t('All sections')}</option>
            {filterSections.map((section) => (
              <option key={section.id} value={section.id}>{t(section.gradeLevel)} · {sectionLabel(section, t)}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium text-slate-700">
          {t('Filter by Unit Leader')}
          <select
            value={filters.unitLeaderId}
            onChange={(event) => setFilters((current) => ({ ...current, unitLeaderId: event.target.value }))}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">{t('All Unit Leaders')}</option>
            {[...new Map(assignments.map((assignment) => [
              Number(assignment.unitLeaderId),
              { id: Number(assignment.unitLeaderId), name: assignment.unitLeaderName },
            ])).values()].sort((left, right) => left.name.localeCompare(right.name)).map((leader) => (
              <option key={leader.id} value={leader.id}>{leader.name}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="overflow-hidden rounded-md border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
          <h2 className="text-sm font-bold text-slate-800">{t('Existing Unit Leader Assignments')}</h2>
          <span className="text-xs text-slate-500">{filteredAssignments.length}</span>
        </div>
        {loading ? (
          <p role="status" className="p-4 text-sm text-slate-600">{t('Loading assignments…')}</p>
        ) : filteredAssignments.length === 0 ? (
          <p className="p-4 text-sm text-slate-600">{t('No Unit Leader assignments match these filters.')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-white text-slate-600">
                <tr>
                  <th className="px-4 py-3">{t('Unit Leader')}</th>
                  <th className="px-4 py-3">{t('Grade Level')}</th>
                  <th className="px-4 py-3">{t('Section')}</th>
                  <th className="px-4 py-3">{t('Action')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredAssignments.map((assignment) => (
                  <tr key={assignment.id} className="border-t border-slate-200">
                    <td className="px-4 py-3 font-medium text-slate-800">{assignment.unitLeaderName}</td>
                    <td className="px-4 py-3">{t(assignment.gradeLevel)}</td>
                    <td className="px-4 py-3">
                      {sectionLabel(assignment, t)}
                      {!assignment.sectionIsActive && <span className="ml-2 text-xs text-slate-500">({t('Inactive')})</span>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => editAssignment(assignment)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-700 disabled:opacity-50"
                        >
                          <Pencil className="h-3.5 w-3.5" />{t('Edit')}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeAssignment(assignment)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 rounded-md border border-danger-300 px-2.5 py-1.5 text-xs font-bold text-danger-700 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />{t('Remove')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
