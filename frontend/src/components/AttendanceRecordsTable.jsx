import React, { useId, useMemo, useState } from 'react'
import { useTranslation } from '../i18n/I18nContext.jsx'

const statuses = ['Present', 'Absent', 'Late', 'Excused']
const statusTotals = {
  Present: 'presentDays',
  Absent: 'absentDays',
  Late: 'lateDays',
  Excused: 'excusedDays',
}
const statusCodes = { Present: 'P', Absent: 'A', Late: 'L', Excused: 'E' }

function recordKey(record) {
  return `${record.studentId}:${record.attendanceDate}`
}

function displayTotal(value) {
  return Number(value) || 0
}

function groupDatesByMonth(dates) {
  return dates.reduce((groups, date) => {
    const month = date.slice(0, 7)
    const current = groups[groups.length - 1]
    if (current?.month === month) current.dates.push(date)
    else groups.push({ month, dates: [date] })
    return groups
  }, [])
}

export default function AttendanceRecordsTable({
  records = [],
  summary,
  loading = false,
  canEdit = false,
  onSave,
  printMode = false,
}) {
  const { t } = useTranslation()
  const filterId = useId()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [editingKey, setEditingKey] = useState('')
  const [draft, setDraft] = useState({ status: 'Present', remarks: '' })
  const [savingKey, setSavingKey] = useState('')

  const tableDates = useMemo(() => {
    return [...new Set(records.map((record) => record.attendanceDate).filter(Boolean))].sort()
  }, [records])
  const monthGroups = useMemo(() => groupDatesByMonth(tableDates), [tableDates])
  const recordsByCell = useMemo(() => new Map(records.map((record) => [
    `${record.studentId}:${record.attendanceDate}`,
    record,
  ])), [records])
  const students = useMemo(() => {
    if (summary?.students?.length) return summary.students
    const byStudent = new Map()
    records.forEach((record) => {
      const studentId = Number(record.studentId)
      const student = byStudent.get(studentId) || {
        studentId,
        fullName: record.studentName,
        studentCode: record.studentCode,
        presentDays: 0,
        absentDays: 0,
        lateDays: 0,
        excusedDays: 0,
      }
      const totalKey = statusTotals[record.status]
      if (totalKey) student[totalKey] += 1
      byStudent.set(studentId, student)
    })
    return [...byStudent.values()]
  }, [records, summary?.students])
  const visibleStudents = useMemo(() => {
    const query = search.trim().toLowerCase()
    return students.filter((student) => {
      const studentRecords = records.filter((record) => Number(record.studentId) === Number(student.studentId))
      if (statusFilter && !studentRecords.some((record) => record.status === statusFilter)) return false
      if (!query) return true
      return [
        student.fullName,
        student.studentCode,
        student.studentId,
        ...studentRecords.flatMap((record) => [
          record.attendanceDate,
          record.month,
          record.status,
          record.remarks,
        ]),
      ].some((value) => String(value || '').toLowerCase().includes(query))
    })
  }, [records, search, statusFilter, students])

  const beginEdit = (record) => {
    setEditingKey(recordKey(record))
    setDraft({ status: record.status, remarks: record.remarks || '' })
  }

  const saveEdit = async (record) => {
    const key = recordKey(record)
    setSavingKey(key)
    try {
      const saved = await onSave(record, draft)
      if (saved) setEditingKey('')
    } finally {
      setSavingKey('')
    }
  }

  const inputClass = 'h-9 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900'
  const columnCount = tableDates.length + 6
  return (
    <article className="attendance-matrix-table overflow-hidden rounded-lg border border-slate-200 bg-white shadow-panel">
      {!printMode && <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 p-4">
        <div>
          <h2 className="font-bold text-slate-900">{t('Attendance Report Table')}</h2>
          <p className="mt-1 text-sm text-slate-500">
            {canEdit
              ? t('Search saved attendance records and correct a status or note inline.')
              : t('Search saved attendance records and review each student status and note.')}
          </p>
        </div>
        <div className="attendance-record-controls flex flex-wrap gap-2 print:hidden">
          <label className="sr-only" htmlFor={`${filterId}-search`}>{t('Search attendance records')}</label>
          <input
            id={`${filterId}-search`}
            className={inputClass}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('Search attendance records')}
          />
          <label className="sr-only" htmlFor={`${filterId}-status`}>{t('Filter by status')}</label>
          <select
            id={`${filterId}-status`}
            className={inputClass}
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            <option value="">{t('All statuses')}</option>
            {statuses.map((status) => <option key={status} value={status}>{t(status)}</option>)}
          </select>
        </div>
      </header>}

      {loading ? <p role="status" className="p-5 text-sm text-slate-500">{t('Loading attendance records…')}</p>
        : !records.length ? <p role="status" className="p-5 text-sm text-slate-500">{t('No saved attendance records for this period.')}</p>
          : <div className="overflow-x-auto">
          <table className="w-full min-w-max border-collapse text-sm" aria-label={t('Attendance report by student and date')}>
            <caption className="sr-only">{t('Attendance report with per-student status totals')}</caption>
            <thead className="bg-slate-50 text-center text-xs text-slate-700">
              <tr>
                <th rowSpan={2} className="attendance-name-column border border-slate-200 px-3 py-2 text-left">{t('Student name')}</th>
                <th rowSpan={2} className="attendance-id-column border border-slate-200 px-2 py-2">{t('Student ID')}</th>
                {monthGroups.map((group) => <th
                  key={group.month}
                  colSpan={group.dates.length}
                  scope="colgroup"
                  className="border border-slate-200 px-2 py-2"
                >{group.month}</th>)}
                <th colSpan={4} className="border border-slate-200 px-2 py-2">{t('Per-student attendance totals')}</th>
              </tr>
              <tr>
                {tableDates.map((date) => <th
                  key={date}
                  scope="col"
                  aria-label={date}
                  title={date}
                  className="attendance-date-column border border-slate-200 px-1 py-2"
                >{date.slice(-2)}</th>)}
                {statuses.map((status) => <th key={status} scope="col" className="border border-slate-200 px-2 py-2">
                  {t(status)}
                </th>)}
              </tr>
            </thead>
            <tbody>
              {visibleStudents.map((student) => {
                const studentId = Number(student.studentId)
                const studentRecords = tableDates.map((date) => recordsByCell.get(`${studentId}:${date}`))
                const rowEdit = studentRecords.find((record) => record && recordKey(record) === editingKey)
                const isSaving = rowEdit && savingKey === recordKey(rowEdit)
                return <React.Fragment key={studentId}>
                  <tr className="odd:bg-white even:bg-slate-50/60">
                    <th scope="row" className="attendance-name-column border border-slate-100 px-3 py-2 text-left font-medium text-slate-900">{student.fullName}</th>
                    <td className="attendance-id-column border border-slate-100 px-2 py-2 text-center">{student.studentCode || studentId}</td>
                    {studentRecords.map((record, index) => {
                      const date = tableDates[index]
                      const editing = record && recordKey(record) === editingKey
                      const label = record
                        ? t('{status} for {name} on {date}', { status: t(record.status), name: student.fullName, date })
                        : t('No attendance recorded for {name} on {date}', { name: student.fullName, date })
                      const content = record
                        ? statusCodes[record.status] || record.status.slice(0, 1)
                        : '—'
                      return <td key={date} className="attendance-date-column border border-slate-100 px-1 py-2 text-center">
                        {record && canEdit && !printMode
                          ? <button
                            type="button"
                            className={`min-w-6 rounded px-1 font-bold ${record.status === 'Absent' ? 'bg-red-100 text-red-800' : record.status === 'Late' ? 'bg-amber-100 text-amber-800' : record.status === 'Excused' ? 'bg-blue-100 text-blue-800' : 'bg-emerald-100 text-emerald-800'}`}
                            onClick={() => beginEdit(record)}
                            aria-label={t('Edit {name} on {date}', { name: student.fullName, date })}
                            title={`${t(record.status)}${record.remarks ? ` · ${record.remarks}` : ''}`}
                          >{content}</button>
                          : <span aria-label={label} title={record ? `${t(record.status)}${record.remarks ? ` · ${record.remarks}` : ''}` : label}>
                            {content}
                          </span>}
                        {editing && <span className="sr-only">{label}</span>}
                      </td>
                    })}
                    {statuses.map((status) => <td key={status} className="border border-slate-100 px-2 py-2 text-center font-medium">
                      {displayTotal(student[statusTotals[status]])}
                    </td>)}
                  </tr>
                  {rowEdit && <tr className="bg-primary-50/60">
                    <td colSpan={columnCount} className="border border-slate-200 p-3">
                      <div className="flex flex-wrap items-end gap-3">
                        <label className="text-xs font-semibold text-slate-700">
                          {t('Status for {name} on {date}', { name: student.fullName, date: rowEdit.attendanceDate })}
                          <select
                            aria-label={t('Status for {name} on {date}', { name: student.fullName, date: rowEdit.attendanceDate })}
                            className={`${inputClass} mt-1 block`}
                            value={draft.status}
                            onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value }))}
                          >
                            {statuses.map((status) => <option key={status} value={status}>{t(status)}</option>)}
                          </select>
                        </label>
                        <label className="min-w-56 flex-1 text-xs font-semibold text-slate-700">
                          {t('Note for {name} on {date}', { name: student.fullName, date: rowEdit.attendanceDate })}
                          <input
                            aria-label={t('Note for {name} on {date}', { name: student.fullName, date: rowEdit.attendanceDate })}
                            className={`${inputClass} mt-1 block w-full`}
                            maxLength={500}
                            value={draft.remarks}
                            onChange={(event) => setDraft((current) => ({ ...current, remarks: event.target.value }))}
                          />
                        </label>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            className="rounded-md bg-primary-800 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                            disabled={isSaving}
                            onClick={() => saveEdit(rowEdit)}
                          >{isSaving ? t('Saving…') : t('Save')}</button>
                          <button
                            type="button"
                            className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50"
                            disabled={isSaving}
                            onClick={() => setEditingKey('')}
                          >{t('Cancel')}</button>
                        </div>
                      </div>
                    </td>
                  </tr>}
                </React.Fragment>
              })}
              {!visibleStudents.length && <tr>
                <td colSpan={columnCount} className="px-3 py-6 text-center text-slate-500">
                  {students.length ? t('No attendance records match this search.') : t('No students are included in this report.')}
                </td>
              </tr>}
            </tbody>
          </table>
        </div>}

      {!loading && records.length > 0 && <p className="border-t border-slate-200 px-4 py-3 text-xs text-slate-500">
        {t('Attendance statuses: P = Present, A = Absent, L = Late, E = Excused.')}
      </p>}
    </article>
  )
}
