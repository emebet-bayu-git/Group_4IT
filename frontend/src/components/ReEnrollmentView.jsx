import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { CheckCircle2, Search } from 'lucide-react'
import { toast } from 'react-hot-toast'
import Button from './ui/Button.jsx'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { useAcademicContext } from '../contexts/AcademicContext.jsx'
import { formatAcademicYearEc } from '../utils/academicYearFormat.js'

const authConfig = () => ({ headers: { Authorization: 'Bearer ' + readSessionToken() } })

export default function ReEnrollmentView() {
  const { t } = useTranslation()
  const { period: activePeriod } = useAcademicContext()
  const [search, setSearch] = useState('')
  const [students, setStudents] = useState([])
  const [filterOptions, setFilterOptions] = useState({ lastYearGrades: [], lastYearSections: [] })
  const [lastYearGrade, setLastYearGrade] = useState('')
  const [lastYearSection, setLastYearSection] = useState('')
  const [promotionStatus, setPromotionStatus] = useState('')
  const [academicYear, setAcademicYear] = useState('')
  const [semester, setSemester] = useState('')
  const [transitionReady, setTransitionReady] = useState(false)
  const [academicSetupRequired, setAcademicSetupRequired] = useState(false)
  const [loading, setLoading] = useState(true)
  const [checkingIn, setCheckingIn] = useState('')
  const currentAcademicYear = academicYear || activePeriod?.academicYear || ''
  const currentAcademicYearLabel = formatAcademicYearEc(currentAcademicYear)
  const currentSemester = semester || activePeriod?.semester || ''

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await axios.get('/api/registrar/re-enrollment', {
        ...authConfig(),
        params: { search, lastYearGrade, lastYearSection, promotionStatus },
      })
      setStudents(Array.isArray(data?.students) ? data.students : [])
      setFilterOptions({
        lastYearGrades: Array.isArray(data?.filterOptions?.lastYearGrades)
          ? data.filterOptions.lastYearGrades : [],
        lastYearSections: Array.isArray(data?.filterOptions?.lastYearSections)
          ? data.filterOptions.lastYearSections : [],
      })
      setAcademicYear(data?.academicYear || '')
      setSemester(data?.semester || '')
      const periodAvailable = data?.academicPeriodAvailable ?? Boolean(data?.academicYearId)
      setAcademicSetupRequired(Boolean(data?.academicSetupRequired ?? !periodAvailable))
      setTransitionReady(Boolean(data?.semesterOneWorkflowOpen ?? data?.transitionReady))
    } catch (error) {
      setStudents([])
      setFilterOptions({ lastYearGrades: [], lastYearSections: [] })
      setTransitionReady(false)
      setAcademicSetupRequired(error.response?.data?.code === 'ACADEMIC_TRANSITION_REQUIRED')
      toast.error(t(error.response?.data?.message || 'Unable to load students awaiting check-in.'), {
        id: 'registrar-re-enrollment-load',
      })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [search, lastYearGrade, lastYearSection, promotionStatus])

  const hasActiveFilters = Boolean(
    search.trim() || lastYearGrade || lastYearSection || promotionStatus
  )

  const clearFilters = () => {
    setSearch('')
    setLastYearGrade('')
    setLastYearSection('')
    setPromotionStatus('')
  }

  const checkIn = async (student) => {
    if (!transitionReady) {
      toast.error(t(academicSetupRequired
        ? 'School Admin must first set and activate the new Academic Year and Semester 1 in Academic Infrastructure before student re-enrollment or section allocation can proceed.'
        : 'New student check-in and section allocation are available in Semester 1. Existing section assignments remain active across semesters in the same academic year.'))
      return
    }
    if (!window.confirm(t('Confirm that {name} has completed re-enrollment for {year}?', {
      name: student.name,
      year: currentAcademicYearLabel,
    }))) return
    setCheckingIn(String(student.id))
    try {
      await axios.post(`/api/registrar/re-enrollment/${student.id}/check-in`, {}, authConfig())
      toast.success(t('{name} checked in for {year}.', { name: student.name, year: currentAcademicYearLabel }))
      await load()
    } catch (error) {
      toast.error(t(error.response?.data?.message || 'Unable to check in this student.'))
    } finally {
      setCheckingIn('')
    }
  }

  return (
    <section className="space-y-5" aria-labelledby="reenrollment-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Registrar workspace')}</p>
        <h1 id="reenrollment-heading" className="mt-1 text-2xl font-bold text-slate-900">{t('Student Re-Enrollment / Check-In')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('Confirm returning and promoted students for the active academic year before section assignment.')}</p>
        <p className="mt-2 text-sm font-semibold text-primary-800">{t('Active academic period')}: {currentAcademicYearLabel || t('No active academic period')}{currentSemester ? ` · ${t(currentSemester)}` : ''}</p>
        {academicSetupRequired && <p role="status" className="mt-2 rounded-md border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800">{t('School Admin must first set and activate the new Academic Year and Semester 1 in Academic Infrastructure before student re-enrollment or section allocation can proceed.')}</p>}
        {!loading && !academicSetupRequired && !transitionReady && <p role="status" className="mt-2 rounded-md border border-primary-200 bg-primary-50 p-3 text-sm text-primary-800">{t('New student check-in and section allocation are available in Semester 1. Existing section assignments remain active across semesters in the same academic year.')}</p>}
      </header>

      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
        <label className="relative block w-full max-w-xl md:flex-1">
          <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('Search by student name, student ID, or number')}
            aria-label={t('Search students awaiting check-in')}
            className="h-10 w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm"
          />
        </label>
        <label>
          <span className="sr-only">{t('Last year grade')}</span>
          <select
            value={lastYearGrade}
            onChange={(event) => setLastYearGrade(event.target.value)}
            aria-label={t('Last year grade')}
            className="h-10 min-w-40 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-700"
          >
            <option value="">{t('All grades')}</option>
            {filterOptions.lastYearGrades.map((grade) => (
              <option key={grade} value={grade}>{t(grade)}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">{t('Last year section')}</span>
          <select
            value={lastYearSection}
            onChange={(event) => setLastYearSection(event.target.value)}
            aria-label={t('Last year section')}
            className="h-10 min-w-40 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-700"
          >
            <option value="">{t('All sections')}</option>
            {filterOptions.lastYearSections.map((section) => (
              <option key={section} value={section}>{t(section)}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">{t('Academic status')}</span>
          <select
            value={promotionStatus}
            onChange={(event) => setPromotionStatus(event.target.value)}
            aria-label={t('Academic status')}
            className="h-10 min-w-40 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-700"
          >
            <option value="">{t('All statuses')}</option>
            <option value="Promoted">{t('Promoted')}</option>
            <option value="Retained">{t('Retained')}</option>
          </select>
        </label>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="h-10 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {t('Clear filters')}
          </button>
        )}
      </div>

      {loading ? <p role="status" className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-500">{t('Loading students…')}</p>
        : !students.length ? <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600">{t(hasActiveFilters ? 'No students match these filters.' : 'No students are awaiting check-in.')}</p>
          : <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-panel">
            <table className="w-full min-w-[940px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">{t('Student')}</th>
                  <th className="px-4 py-3">{t('Student ID')}</th>
                  <th className="px-4 py-3">{t('Grade progression')}</th>
                  <th className="px-4 py-3">{t('Prior-year average (%)')}</th>
                  <th className="px-4 py-3">{t('Last year section')}</th>
                  <th className="px-4 py-3">{t('Academic status')}</th>
                  <th className="px-4 py-3">{t('Check-in status')}</th>
                  <th className="px-4 py-3">{t('Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {students.map((student) => <tr key={student.id}>
                  <td className="px-4 py-3 font-semibold text-slate-900">{student.name}</td>
                  <td className="px-4 py-3 text-slate-600">{student.studentNumber || student.id}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {t(student.priorGradeLevel)} → {t(student.targetGradeLevel || student.gradeLevel)}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {student.priorYearAverage === null || student.priorYearAverage === undefined
                      || !Number.isFinite(Number(student.priorYearAverage))
                      ? '—' : `${Number(student.priorYearAverage).toFixed(2)}%`}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{t(student.lastYearSection || '—')}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {student.promotionStatus ? `${t(student.promotionStatus)} · ` : ''}{t(student.academicStatus)}
                  </td>
                  <td className="px-4 py-3 text-warning-700">{t(student.sectionStatus)}</td>
                  <td className="px-4 py-3">
                    <Button
                      disabled={!transitionReady || loading || Boolean(checkingIn)}
                      loading={checkingIn === String(student.id)}
                      onClick={() => checkIn(student)}
                    >
                      <CheckCircle2 className="h-4 w-4" />{t('Confirm / Enroll')}
                    </Button>
                  </td>
                </tr>)}
              </tbody>
            </table>
          </div>}
    </section>
  )
}
