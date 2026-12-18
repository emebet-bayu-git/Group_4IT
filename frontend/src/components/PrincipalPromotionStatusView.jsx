import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { AlertTriangle, CheckCircle2, GraduationCap, Search, Users } from 'lucide-react'
import { readSessionToken } from '../pages/LoginPage.jsx'
import { useTranslation } from '../i18n/I18nContext.jsx'
import { formatAcademicYearEc } from '../utils/academicYearFormat.js'

const authConfig = () => ({ headers: { Authorization: `Bearer ${readSessionToken()}` } })
const percentage = (part, total) => total ? `${(part / total * 100).toFixed(1)}%` : '0.0%'
const isRetained = (status) => status === 'Retained' || status === 'Detained'
const isActingPrincipalDelegationError = (error) => error.response?.status === 403
  && error.response?.data?.message === 'An active Acting Principal delegation is required for this workspace.'

export default function PrincipalPromotionStatusView({ view = 'all', onAuthorityLost }) {
  const { t } = useTranslation()
  const subjectsOnly = view === 'subjects'
  const [students, setStudents] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('All')
  const [gradeFilter, setGradeFilter] = useState('All')
  const [sectionFilter, setSectionFilter] = useState('All')
  const [yearFilter, setYearFilter] = useState('All')
  const [streamFilter, setStreamFilter] = useState('All')
  const [semester, setSemester] = useState('')
  const [subjects, setSubjects] = useState([])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    axios.get('/api/principal/promotion-status', {
      ...authConfig(),
      params: semester ? { semester } : {},
    })
      .then(({ data }) => {
        if (active) {
          setStudents(Array.isArray(data?.students) ? data.students : [])
          setSubjects(Array.isArray(data?.subjects) ? data.subjects : [])
          if (!semester) setSemester(data?.semester || 'annual')
          setError('')
        }
      })
      .catch((requestError) => {
        if (!active) return
        if (onAuthorityLost && isActingPrincipalDelegationError(requestError)) onAuthorityLost()
        else setError(requestError.response?.data?.message || 'Unable to load promotion results.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [semester])

  const grades = useMemo(() => [...new Set(students.map((student) => student.gradeLevel).filter(Boolean))].sort(), [students])
  const years = useMemo(() => [...new Set(students.map((student) => student.academicYear).filter(Boolean))], [students])
  const streams = useMemo(() => [...new Set(students.map((student) => student.stream || 'General'))].sort(), [students])
  const sections = useMemo(() => [...new Set(students
    .filter((student) => gradeFilter === 'All' || student.gradeLevel === gradeFilter)
    .map((student) => student.sectionName)
    .filter(Boolean))].sort(), [students, gradeFilter])

  const filteredStudents = useMemo(() => {
    const search = query.trim().toLowerCase()
    return students.filter((student) => {
      if (!subjectsOnly && statusFilter !== 'All'
        && (statusFilter === 'Retained' ? !isRetained(student.promotionStatus) : student.promotionStatus !== statusFilter)) return false
      if (gradeFilter !== 'All' && student.gradeLevel !== gradeFilter) return false
      if (sectionFilter !== 'All' && student.sectionName !== sectionFilter) return false
      if (yearFilter !== 'All' && student.academicYear !== yearFilter) return false
      if (streamFilter !== 'All' && (student.stream || 'General') !== streamFilter) return false
      if (subjectsOnly) return true
      return !search || [
        student.name,
        student.studentNumber,
        student.gradeLevel,
        student.sectionName,
        student.academicYear,
        ...(student.failedSubjects || []),
      ].some((value) => String(value || '').toLowerCase().includes(search))
    })
  }, [students, statusFilter, gradeFilter, sectionFilter, yearFilter, streamFilter, query, subjectsOnly])

  const summary = useMemo(() => {
    const promoted = filteredStudents.filter((student) => student.promotionStatus === 'Promoted').length
    const retained = filteredStudents.filter((student) => isRetained(student.promotionStatus)).length
    return { total: filteredStudents.length, promoted, retained }
  }, [filteredStudents])

  const streamStats = useMemo(() => {
    const groups = new Map()
    for (const student of filteredStudents) {
      const stream = student.stream || 'General'
      const group = groups.get(stream) || { stream, students: 0, promoted: 0, retained: 0 }
      group.students += 1
      if (student.promotionStatus === 'Promoted') group.promoted += 1
      if (isRetained(student.promotionStatus)) group.retained += 1
      groups.set(stream, group)
    }
    return [...groups.values()].sort((left, right) => left.stream.localeCompare(right.stream))
  }, [filteredStudents])

  const subjectStats = useMemo(() => {
    const subjectsByName = new Map(subjects.map((name) => {
      const key = String(name).trim().toLowerCase()
      return [key, { name, students: 0, passed: 0, failed: 0 }]
    }))
    for (const student of filteredStudents) {
      for (const subject of student.subjects || []) {
        const key = String(subject.name).trim().toLowerCase()
        const stats = subjectsByName.get(key) || {
          name: subject.name,
          students: 0,
          passed: 0,
          failed: 0,
        }
        stats.students += 1
        if (Number(subject.average) < 50) stats.failed += 1
        else stats.passed += 1
        subjectsByName.set(key, stats)
      }
    }
    return [...subjectsByName.values()].sort((left, right) => left.name.localeCompare(right.name))
  }, [filteredStudents, subjects])

  const gradeStats = useMemo(() => {
    const grades = ['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'].map((grade) => ({
      grade,
      students: 0,
      passed: 0,
      failed: 0,
    }))
    const gradesByName = new Map(grades.map((item) => [item.grade, item]))
    for (const student of filteredStudents) {
      const stats = gradesByName.get(student.gradeLevel)
      if (!stats) continue
      stats.students += 1
      if (student.promotionStatus === 'Promoted') stats.passed += 1
      else stats.failed += 1
    }
    return grades
  }, [filteredStudents])
  const gradeTotal = useMemo(() => gradeStats.reduce((total, grade) => ({
    students: total.students + grade.students,
    passed: total.passed + grade.passed,
    failed: total.failed + grade.failed,
  }), { students: 0, passed: 0, failed: 0 }), [gradeStats])
  const subjectTotal = useMemo(() => subjectStats.reduce((total, subject) => ({
    students: total.students + subject.students,
    passed: total.passed + subject.passed,
    failed: total.failed + subject.failed,
  }), { students: 0, passed: 0, failed: 0 }), [subjectStats])

  const resetFilters = () => {
    setQuery('')
    setStatusFilter('All')
    setGradeFilter('All')
    setSectionFilter('All')
    setYearFilter('All')
    setStreamFilter('All')
  }

  return (
    <section className="space-y-6" aria-labelledby="principal-promotion-heading">
      <header>
        <p className="text-sm font-semibold text-primary-700">{t('Principal workspace')}</p>
        <h1 id="principal-promotion-heading" className="mt-1 text-2xl font-bold text-slate-900">{t(subjectsOnly ? 'Subject Pass & Fail Overview' : 'Pass & Fail Students')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t(subjectsOnly
          ? 'Review pass and fail rates for every school subject.'
          : semester === 'annual'
            ? 'Annual promotion decisions use approved marks from both semesters and the school passing rules.'
            : 'Pass/fail results use the selected semester marks; 50% or above is a pass.')}</p>
      </header>

      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">{t(error)}</p>}
      {!subjectsOnly && <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label={t('Promotion summary')}>
        {[
          { label: semester === 'annual' ? 'Students with annual results' : 'Students with semester results', value: summary.total, icon: Users, tone: 'bg-primary-50 text-primary-700' },
          { label: 'Promoted', value: summary.promoted, icon: CheckCircle2, tone: 'bg-success-50 text-success-700' },
          { label: 'Retained', value: summary.retained, icon: AlertTriangle, tone: 'bg-red-50 text-red-700' },
          { label: 'Pass rate', value: percentage(summary.promoted, summary.total), icon: GraduationCap, tone: 'bg-warning-50 text-warning-700' },
        ].map(({ label, value, icon: Icon, tone }) => (
          <article key={label} className="rounded-lg border border-slate-200 bg-white p-5 shadow-panel">
            <div className={`grid h-10 w-10 place-items-center rounded-md ${tone}`}><Icon className="h-5 w-5" /></div>
            <p className="mt-4 text-sm font-medium text-slate-500">{t(label)}</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{loading ? '—' : value}</p>
          </article>
        ))}
      </section>}

      <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-panel sm:p-5" aria-label={t('Promotion filters')}>
        <div className={`grid gap-3 sm:grid-cols-2 ${subjectsOnly ? 'xl:grid-cols-5' : 'xl:grid-cols-8'}`}>
          <label className="block">
            <span className="sr-only">{t('Filter by semester')}</span>
            <select value={semester} onChange={(event) => {
              setSemester(event.target.value)
              setQuery('')
              setStatusFilter('All')
              setGradeFilter('All')
              setSectionFilter('All')
              setYearFilter('All')
              setStreamFilter('All')
            }} disabled={loading} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
              <option value="" disabled>{t('Select semester')}</option>
              <option value="semester1">{t('Semester 1')}</option>
              <option value="semester2">{t('Semester 2')}</option>
              <option value="annual">{t('Annual')}</option>
            </select>
          </label>
          {!subjectsOnly && <label className="relative block xl:col-span-2">
            <span className="sr-only">{t('Search students')}</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search name or Student ID')} className="h-10 w-full rounded-md border border-slate-300 pl-9 pr-3 text-sm" />
          </label>}
          {!subjectsOnly && <label className="block">
            <span className="sr-only">{t('Filter by status')}</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
              <option value="All">{t('All statuses')}</option>
              <option value="Promoted">{t('Pass (Promoted)')}</option>
              <option value="Retained">{t('Retained')}</option>
            </select>
          </label>}
          <label className="block">
            <span className="sr-only">{t('Filter by grade')}</span>
            <select value={gradeFilter} onChange={(event) => { setGradeFilter(event.target.value); setSectionFilter('All') }} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
              <option value="All">{t('All grades')}</option>
              {grades.map((grade) => <option key={grade} value={grade}>{t(grade)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="sr-only">{t('Filter by section')}</span>
            <select value={sectionFilter} onChange={(event) => setSectionFilter(event.target.value)} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
              <option value="All">{t('All sections')}</option>
              {sections.map((section) => <option key={section} value={section}>{t(section)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="sr-only">{t('Filter by academic year')}</span>
            <select value={yearFilter} onChange={(event) => setYearFilter(event.target.value)} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
              <option value="All">{t('All academic years')}</option>
              {years.map((year) => <option key={year} value={year}>{formatAcademicYearEc(year)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="sr-only">{t('Filter by stream')}</span>
            <select value={streamFilter} onChange={(event) => setStreamFilter(event.target.value)} className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm">
              <option value="All">{t('All streams')}</option>
              {streams.map((stream) => <option key={stream} value={stream}>{t(stream)}</option>)}
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
          <span>{t('{count} students', { count: filteredStudents.length })}</span>
          <button type="button" onClick={resetFilters} className="font-semibold text-primary-700 hover:text-primary-900">{t('Clear filters')}</button>
        </div>
      </section>

      {!subjectsOnly && <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel" aria-labelledby="grade-overview-heading">
        <div className="border-b border-slate-200 px-4 py-4 sm:px-5">
          <h2 id="grade-overview-heading" className="font-bold text-slate-900">{t('Grade 9–12 Overview')}</h2>
          <p className="mt-1 text-sm text-slate-500">{t('Student counts and pass/fail rates only; student names are not shown.')}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr><th className="px-4 py-3">{t('Grade')}</th><th className="px-4 py-3">{t('Total Students')}</th><th className="px-4 py-3">{t('Passed Count')}</th><th className="px-4 py-3">{t('Failed Count')}</th><th className="px-4 py-3">{t('Pass %')}</th><th className="px-4 py-3">{t('Fail %')}</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {gradeStats.map((grade) => (
                <tr key={grade.grade}>
                  <td className="px-4 py-3 font-semibold">{t(grade.grade)}</td>
                  <td className="px-4 py-3">{grade.students}</td>
                  <td className="px-4 py-3 text-success-700">{grade.passed}</td>
                  <td className="px-4 py-3 text-red-700">{grade.failed}</td>
                  <td className="px-4 py-3">{percentage(grade.passed, grade.students)}</td>
                  <td className="px-4 py-3">{percentage(grade.failed, grade.students)}</td>
                </tr>
              ))}
              <tr className="bg-slate-50 font-bold">
                <td className="px-4 py-3">{t('Total Grade 9–12')}</td>
                <td className="px-4 py-3">{gradeTotal.students}</td>
                <td className="px-4 py-3 text-success-700">{gradeTotal.passed}</td>
                <td className="px-4 py-3 text-red-700">{gradeTotal.failed}</td>
                <td className="px-4 py-3">{percentage(gradeTotal.passed, gradeTotal.students)}</td>
                <td className="px-4 py-3">{percentage(gradeTotal.failed, gradeTotal.students)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>}

      {!subjectsOnly && <section className="space-y-4" aria-labelledby="stream-pass-rate-heading">
        <div>
          <h2 id="stream-pass-rate-heading" className="font-bold text-slate-900">{t('Pass and fail by stream')}</h2>
          <p className="mt-1 text-sm text-slate-500">{t('Natural and Social Science stream results for the selected filters.')}</p>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {streamStats.map((group) => (
            <article key={group.stream} className="rounded-lg border border-slate-200 bg-white p-4 shadow-panel">
              <h3 className="font-semibold text-slate-900">{t(group.stream)}</h3>
              <p className="mt-1 text-sm text-slate-500">{t('{count} students', { count: group.students })}</p>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <span className="font-semibold text-success-700">{t('Pass')} {percentage(group.promoted, group.students)}</span>
                <span className="font-semibold text-red-700">{t('Fail')} {percentage(group.retained, group.students)}</span>
              </div>
              <p className="mt-2 text-xs text-slate-500">{t('Promoted')}: {group.promoted} · {t('Retained')}: {group.retained}</p>
            </article>
          ))}
          {!loading && !streamStats.length && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">{t('No promotion results match these filters.')}</p>}
        </div>
      </section>}

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel" aria-labelledby="subject-pass-rate-heading">
        <div className="border-b border-slate-200 px-4 py-4 sm:px-5">
          <h2 id="subject-pass-rate-heading" className="font-bold text-slate-900">{t('Subject pass and fail overview')}</h2>
          <p className="mt-1 text-sm text-slate-500">{t(semester === 'annual'
            ? 'Course pass rates are based on annual subject averages; 50% or above is a pass.'
            : 'Course pass rates use the selected semester marks; 50% or above is a pass.')}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr><th className="px-4 py-3">{t('Subject')}</th><th className="px-4 py-3">{t('Students')}</th><th className="px-4 py-3">{t('Passed')}</th><th className="px-4 py-3">{t('Failed')}</th><th className="px-4 py-3">{t('Pass %')}</th><th className="px-4 py-3">{t('Fail %')}</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {subjectStats.map((subject) => (
                <tr key={subject.name}>
                  <td className="px-4 py-3 font-semibold text-slate-900">{t(subject.name)}</td>
                  <td className="px-4 py-3">{subject.students}</td>
                  <td className="px-4 py-3 text-success-700">{subject.passed}</td>
                  <td className="px-4 py-3 text-red-700">{subject.failed}</td>
                  <td className="px-4 py-3 font-semibold">{percentage(subject.passed, subject.students)}</td>
                  <td className="px-4 py-3 font-semibold">{percentage(subject.failed, subject.students)}</td>
                </tr>
              ))}
              <tr className="bg-slate-50 font-bold">
                <td className="px-4 py-3">{t('Total Summary')}</td>
                <td className="px-4 py-3">{subjectTotal.students}</td>
                <td className="px-4 py-3 text-success-700">{subjectTotal.passed}</td>
                <td className="px-4 py-3 text-red-700">{subjectTotal.failed}</td>
                <td className="px-4 py-3">{percentage(subjectTotal.passed, subjectTotal.students)}</td>
                <td className="px-4 py-3">{percentage(subjectTotal.failed, subjectTotal.students)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

    </section>
  )
}
