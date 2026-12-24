import { pool } from '../config/db.js'
import { getSchoolId } from './academicVicePrincipalController.js'
import { getActiveAcademicPeriod, normalizeSemesterNumber } from '../utils/activeAcademicPeriod.js'
import { resolveTeacherIdentity } from '../utils/teacherIdentity.js'
import { getActiveEnrolledSectionCounts } from '../utils/activeEnrolledSectionCounts.js'
import { CLASS_SCHEDULE_SHIFTS } from '../../shared/classScheduleTime.js'
import {
  buildClassScheduleViewerScope,
  findClassScheduleTeacherConflict,
  isActiveClassSchedulePeriod,
  selectPublishedScheduleEntriesForPeriod,
  selectClassScheduleSectionsForTerm,
  validateClassScheduleEntries,
  validateClassScheduleStatusChange,
} from '../utils/classSchedule.js'

const isValidId = (value) => /^\d+$/.test(String(value ?? ''))
  && Number.isSafeInteger(Number(value))
  && Number(value) > 0

const makeError = (message, status = 400) => Object.assign(new Error(message), { status })

function requireActiveBuilderPeriod(context) {
  if (!isActiveClassSchedulePeriod(context)) {
    throw makeError('Class schedules can only be managed for the active academic year and semester.', 409)
  }
}

async function getUserSchoolId(req) {
  const schoolId = await getSchoolId(req.user.id, req.user.role)
  if (!isValidId(schoolId)) {
    throw makeError('Your account is not assigned to a school.', 403)
  }
  return Number(schoolId)
}

async function loadAcademicOptions(executor, schoolId, query = {}) {
  const [yearRows] = await executor.execute(
    `SELECT id, name, is_active AS isActive
     FROM academic_years
     WHERE school_id = ?
     ORDER BY start_date DESC, id DESC`,
    [schoolId]
  )
  const [termRows] = await executor.execute(
    `SELECT id, academic_year_id AS academicYearId, name,
            start_date AS startDate, end_date AS endDate,
            is_active AS isActive, is_current AS isCurrent
     FROM academic_terms
     WHERE school_id = ?
     ORDER BY start_date, id`,
    [schoolId]
  )
  if (!yearRows.length) throw makeError('Configure an academic year before managing class schedules.', 409)

  const activePeriod = await getActiveAcademicPeriod(executor, schoolId, {}, { requireTerm: false })
  const requestedYearId = query.academicYearId === undefined
    ? Number(activePeriod?.academicYearId ?? yearRows[0].id)
    : isValidId(query.academicYearId) ? Number(query.academicYearId) : null
  const year = yearRows.find((candidate) => Number(candidate.id) === requestedYearId)
  if (!year) throw makeError('Choose an academic year in this school.')

  const terms = termRows.filter((term) => Number(term.academicYearId) === Number(year.id))
  const requestedTermId = query.termId === undefined
    ? Number(activePeriod?.academicYearId) === Number(year.id)
      ? Number(activePeriod?.termId ?? 0) || null
      : Number(terms.find((term) => Number(term.isCurrent) || Number(term.isActive))?.id ?? terms[0]?.id ?? 0) || null
    : isValidId(query.termId) ? Number(query.termId) : null
  const term = terms.find((candidate) => Number(candidate.id) === requestedTermId)
  if (!term) throw makeError('Choose a semester in the selected academic year.')

  const academicYears = yearRows.map((academicYear) => ({
    id: Number(academicYear.id),
    name: academicYear.name,
    isActive: Boolean(academicYear.isActive),
    terms: termRows
      .filter((candidate) => Number(candidate.academicYearId) === Number(academicYear.id))
      .map((candidate) => ({
        id: Number(candidate.id),
        name: candidate.name,
        isActive: Boolean(candidate.isActive),
        isCurrent: Boolean(candidate.isCurrent),
      })),
  }))

  return {
    academicYears,
    year: { id: Number(year.id), name: year.name },
    terms: terms.map((candidate) => ({
      id: Number(candidate.id),
      name: candidate.name,
      startDate: candidate.startDate,
      endDate: candidate.endDate,
      isActive: Boolean(candidate.isActive),
      isCurrent: Boolean(candidate.isCurrent),
    })),
    term: {
      id: Number(term.id),
      name: term.name,
      startDate: term.startDate,
      endDate: term.endDate,
    },
    activeAcademicYearId: Number(activePeriod?.academicYearId ?? 0),
    activeTermId: Number(activePeriod?.termId ?? 0),
  }
}

async function loadEligibleSections(executor, schoolId, year, term) {
  const [sections] = await executor.execute(
    `SELECT section.id, section.grade_level AS gradeLevel,
            section.section_name AS sectionName, section.stream,
            section.academic_year_label AS academicYearLabel,
            section.academic_term_id AS academicTermId,
            term.start_date AS termStartDate
     FROM school_sections section
     LEFT JOIN academic_terms term ON term.id = section.academic_term_id
       AND term.school_id = section.school_id
     WHERE section.school_id = ? AND section.is_active = TRUE
       AND (section.academic_year_id = ?
         OR (section.academic_year_id IS NULL AND section.academic_year_label = ?))
     ORDER BY section.grade_level, section.section_name, section.stream, section.id`,
    [schoolId, year.id, year.name]
  )
  return selectClassScheduleSectionsForTerm(sections, term.id, term.startDate)
}

async function loadSectionAssignments(executor, schoolId, yearId, sectionId) {
  const [assignments] = await executor.execute(
    `SELECT assignment.subject_id AS subjectId, subject.name AS subjectName,
            assignment.teacher_id AS teacherId, teacher.full_name AS teacherName,
            assignment.weekly_periods AS weeklyPeriods
     FROM section_subject_teachers assignment
     JOIN school_subjects subject
       ON subject.id = assignment.subject_id AND subject.school_id = assignment.school_id
     JOIN users teacher
       ON teacher.id = assignment.teacher_id AND teacher.school_id = assignment.school_id
          AND teacher.is_active = TRUE
          AND (teacher.role IN ('Teacher', 'Unit Leader')
            OR teacher.previous_role = 'Teacher'
            OR EXISTS (
              SELECT 1 FROM user_roles assignedRole
              WHERE assignedRole.user_id = teacher.id
                AND assignedRole.role = 'Teacher' AND assignedRole.is_active = TRUE
            ))
     WHERE assignment.school_id = ? AND assignment.academic_year_id = ?
       AND assignment.section_id = ? AND assignment.teacher_id IS NOT NULL
     ORDER BY subject.name, teacher.full_name`,
    [schoolId, yearId, sectionId]
  )
  return assignments.map((assignment) => ({
    ...assignment,
    subjectId: Number(assignment.subjectId),
    teacherId: Number(assignment.teacherId),
    weeklyPeriods: Number(assignment.weeklyPeriods),
  }))
}

async function loadSectionSchedule(executor, schoolId, year, term, sectionId, shift = 'Morning') {
  const [[schedule]] = await executor.execute(
    `SELECT id AS scheduleId, shift, status, created_by AS createdBy,
            updated_by AS updatedBy, published_by AS publishedBy,
            published_at AS publishedAt
     FROM class_schedules
     WHERE school_id = ? AND academic_year_id = ?
       AND academic_term_id = ? AND section_id = ? AND shift = ?
     LIMIT 1`,
    [schoolId, year.id, term.id, sectionId, shift]
  )
  if (!schedule) return { schedule: null, entries: [] }

  const [entries] = await executor.execute(
    `SELECT entry.id, entry.day_of_week AS dayOfWeek,
            entry.period_number AS periodNumber,
            entry.subject_id AS subjectId, subject.name AS subjectName,
            entry.teacher_id AS teacherId, teacher.full_name AS teacherName
     FROM class_schedule_entries entry
     JOIN school_subjects subject
       ON subject.id = entry.subject_id AND subject.school_id = entry.school_id
     JOIN users teacher
       ON teacher.id = entry.teacher_id AND teacher.school_id = entry.school_id
     WHERE entry.schedule_id = ? AND entry.school_id = ?
       AND entry.academic_year_id = ? AND entry.academic_term_id = ?
       AND entry.section_id = ?
     ORDER BY FIELD(entry.day_of_week, 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'),
              entry.period_number`,
    [schedule.scheduleId, schoolId, year.id, term.id, sectionId]
  )
  return {
    schedule: {
      ...schedule,
      scheduleId: Number(schedule.scheduleId),
      shift: CLASS_SCHEDULE_SHIFTS.includes(schedule.shift) ? schedule.shift : 'Morning',
    },
    entries: entries.map((entry) => ({
      ...entry,
      id: Number(entry.id),
      periodNumber: Number(entry.periodNumber),
      subjectId: Number(entry.subjectId),
      teacherId: Number(entry.teacherId),
    })),
  }
}

async function findTeacherScheduleConflict(executor, {
  schoolId,
  academicYearId,
  termId,
  sectionId,
  scheduleId,
  shift = 'Morning',
  entries,
}) {
  if (!entries.length) return null
  const conflictPredicates = entries
    .map(() => '(entry.day_of_week = ? AND entry.period_number = ? AND entry.teacher_id = ?)')
    .join(' OR ')
  const conflictParameters = entries.flatMap((entry) => [
    entry.dayOfWeek, entry.periodNumber, entry.teacherId,
  ])
  const [conflicts] = await executor.execute(
    `SELECT entry.school_id AS schoolId,
            entry.academic_year_id AS academicYearId,
            entry.academic_term_id AS termId,
            entry.section_id AS sectionId,
            schedule.shift AS shift,
            entry.teacher_id AS teacherId,
            entry.day_of_week AS dayOfWeek,
            entry.period_number AS periodNumber,
            teacher.full_name AS teacherName,
            section.grade_level AS gradeLevel,
            section.section_name AS sectionName,
            section.stream
     FROM class_schedule_entries entry
     JOIN class_schedules schedule ON schedule.id = entry.schedule_id
       AND schedule.school_id = entry.school_id
     JOIN school_sections section ON section.id = entry.section_id
       AND section.school_id = entry.school_id
     JOIN users teacher ON teacher.id = entry.teacher_id
       AND teacher.school_id = entry.school_id
     WHERE entry.school_id = ? AND entry.academic_year_id = ?
       AND entry.academic_term_id = ? AND schedule.shift = ? AND schedule.id <> ?
       AND (${conflictPredicates})
     LIMIT 1`,
    [
      schoolId,
      academicYearId,
      termId,
      shift,
      Number(scheduleId ?? 0),
      ...conflictParameters,
    ]
  )
  return findClassScheduleTeacherConflict(
    entries.map((entry) => ({
      ...entry,
      schoolId,
      academicYearId,
      termId,
      sectionId,
      shift,
    })),
    conflicts
  )
}

function getTeacherConflictMessage(conflictingSchedule) {
  const conflict = conflictingSchedule.conflict
  const sectionName = `${conflict.gradeLevel} ${conflict.sectionName}${conflict.stream ? ` (${conflict.stream})` : ''}`
  return `${conflict.teacherName} is already scheduled for ${conflict.dayOfWeek}, period ${conflict.periodNumber} in ${sectionName}.`
}

export async function copySemesterOneScheduleIfMissing(database, {
  schoolId,
  year,
  term,
  section,
  userId,
  shift = 'Morning',
}) {
  if (normalizeSemesterNumber(term.name) !== 2) return
  if (!CLASS_SCHEDULE_SHIFTS.includes(shift)) {
    throw makeError('Choose Morning or Afternoon for the class schedule shift.')
  }

  let connection
  try {
    connection = await database.getConnection()
    await connection.beginTransaction()
    const [[existingSchedule]] = await connection.execute(
      `SELECT id
       FROM class_schedules
       WHERE school_id = ? AND academic_year_id = ?
         AND academic_term_id = ? AND section_id = ? AND shift = ?
       LIMIT 1 FOR UPDATE`,
      [schoolId, year.id, term.id, section.id, shift]
    )
    if (existingSchedule) {
      await connection.commit()
      return
    }

    const [terms] = await connection.execute(
      `SELECT id, name
       FROM academic_terms
       WHERE school_id = ? AND academic_year_id = ?
       ORDER BY start_date, id`,
      [schoolId, year.id]
    )
    const semesterOne = terms.find((candidate) => normalizeSemesterNumber(candidate.name) === 1)
    if (!semesterOne) {
      await connection.commit()
      return
    }

    const [[sourceSchedule]] = await connection.execute(
      `SELECT id, shift
       FROM class_schedules
       WHERE school_id = ? AND academic_year_id = ?
         AND academic_term_id = ? AND section_id = ? AND shift = ?
       LIMIT 1`,
      [schoolId, year.id, semesterOne.id, section.id, shift]
    )
    if (!sourceSchedule) {
      await connection.commit()
      return
    }

    const [sourceEntries] = await connection.execute(
      `SELECT day_of_week AS dayOfWeek,
              period_number AS periodNumber,
              subject_id AS subjectId,
              teacher_id AS teacherId
       FROM class_schedule_entries
       WHERE schedule_id = ? AND school_id = ?
         AND academic_year_id = ? AND academic_term_id = ?
         AND section_id = ?
       ORDER BY FIELD(day_of_week, 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'),
                period_number`,
      [sourceSchedule.id, schoolId, year.id, semesterOne.id, section.id]
    )
    const assignments = await loadSectionAssignments(connection, schoolId, year.id, section.id)
    const validation = validateClassScheduleEntries(sourceEntries, assignments)
    if (!validation.valid) {
      throw makeError(`Semester 1 slots cannot be copied: ${validation.message}`, 409)
    }

    const conflictingSchedule = await findTeacherScheduleConflict(connection, {
      schoolId,
      academicYearId: year.id,
      termId: term.id,
      sectionId: section.id,
      shift,
      entries: validation.entries,
    })
    if (conflictingSchedule) {
      throw makeError(getTeacherConflictMessage(conflictingSchedule), 409)
    }

    const [insertResult] = await connection.execute(
      `INSERT INTO class_schedules
         (school_id, academic_year_id, academic_term_id, section_id, shift, status, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, 'Draft', ?, ?)`,
      [schoolId, year.id, term.id, section.id, shift, userId, userId]
    )
    const scheduleId = Number(insertResult.insertId)
    for (const entry of validation.entries) {
      await connection.execute(
        `INSERT INTO class_schedule_entries
           (schedule_id, school_id, academic_year_id, academic_term_id, section_id,
            day_of_week, period_number, shift, subject_id, teacher_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          scheduleId, schoolId, year.id, term.id, section.id,
          entry.dayOfWeek, entry.periodNumber, shift, entry.subjectId, entry.teacherId,
        ]
      )
    }
    await connection.commit()
  } catch (error) {
    if (connection) {
      await connection.rollback()
      connection.release()
      connection = null
    }
    if (error.code === 'ER_DUP_ENTRY') {
      const currentSchedule = await loadSectionSchedule(database, schoolId, year, term, section.id, shift)
      if (currentSchedule.schedule) return
      throw makeError('A teacher or section is already booked for one of these schedule slots.', 409)
    }
    throw error
  } finally {
    connection?.release()
  }
}

export async function getClassScheduleOptions(req, res, next) {
  try {
    const schoolId = await getUserSchoolId(req)
    const isBuilder = ['Vice Principal', 'Principal'].includes(req.user.role)
    const context = await loadAcademicOptions(pool, schoolId, isBuilder ? {} : req.query)
    if (isBuilder) requireActiveBuilderPeriod(context)
    const sections = isBuilder
      ? await loadEligibleSections(pool, schoolId, context.year, context.term)
      : []
    const requestedSectionId = req.query.sectionId === undefined
      ? Number(sections[0]?.id ?? 0) || null
      : isValidId(req.query.sectionId) ? Number(req.query.sectionId) : null
    const section = sections.find((item) => Number(item.id) === requestedSectionId)
    if (req.query.sectionId !== undefined && !section) {
      throw makeError('Choose an active section in the selected academic year.')
    }
    const assignments = section && req.user.role === 'Vice Principal'
      ? await loadSectionAssignments(pool, schoolId, context.year.id, section.id)
      : []
    return res.json({
      academicYears: isBuilder
        ? context.academicYears.filter((year) => Number(year.id) === Number(context.year.id))
        : context.academicYears,
      selectedAcademicYearId: context.year.id,
      terms: isBuilder
        ? context.terms.filter((term) => Number(term.id) === Number(context.term.id))
        : context.terms,
      selectedTermId: context.term.id,
      isActivePeriod: context.year.id === context.activeAcademicYearId
        && context.term.id === context.activeTermId,
      sections,
      selectedSectionId: section ? Number(section.id) : null,
      assignments,
    })
  } catch (error) {
    return next(error)
  }
}

export async function getManagedClassSchedule(req, res, next) {
  try {
    const schoolId = await getUserSchoolId(req)
    const shift = req.query.shift ?? 'Morning'
    if (!CLASS_SCHEDULE_SHIFTS.includes(shift)) {
      throw makeError('Choose Morning or Afternoon for the class schedule shift.')
    }
    const context = await loadAcademicOptions(pool, schoolId, req.query)
    requireActiveBuilderPeriod(context)
    if (!isValidId(req.query.sectionId)) throw makeError('Choose a section to view its schedule.')
    const sections = await loadEligibleSections(pool, schoolId, context.year, context.term)
    const section = sections.find((item) => Number(item.id) === Number(req.query.sectionId))
    if (!section) throw makeError('The selected section is not available in this academic year.', 404)
    await copySemesterOneScheduleIfMissing(pool, {
      schoolId,
      year: context.year,
      term: context.term,
      section,
      userId: req.user.id,
      shift,
    })
    const schedule = await loadSectionSchedule(pool, schoolId, context.year, context.term, section.id, shift)
    return res.json({
      academicYear: context.year,
      semester: context.term,
      section,
      ...schedule,
    })
  } catch (error) {
    return next(error)
  }
}

export async function saveManagedClassSchedule(req, res, next) {
  let connection
  try {
    const schoolId = await getUserSchoolId(req)
    const academicYearId = Number(req.body?.academicYearId)
    const termId = Number(req.body?.termId)
    const sectionId = Number(req.params.sectionId)
    const requestedShift = req.body?.shift
    if (![academicYearId, termId, sectionId].every(isValidId)) {
      throw makeError('Choose a valid academic year, semester, and section.')
    }
    if (requestedShift !== undefined && !CLASS_SCHEDULE_SHIFTS.includes(requestedShift)) {
      throw makeError('Choose Morning or Afternoon for the class schedule shift.')
    }
    const shift = requestedShift ?? 'Morning'
    const context = await loadAcademicOptions(pool, schoolId, {
      academicYearId: String(academicYearId),
      termId: String(termId),
    })
    requireActiveBuilderPeriod(context)
    const sections = await loadEligibleSections(pool, schoolId, context.year, context.term)
    const section = sections.find((item) => Number(item.id) === sectionId)
    if (!section) throw makeError('The selected section is not available in this academic year.', 404)

    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[existing]] = await connection.execute(
      `SELECT id, status, shift
       FROM class_schedules
       WHERE school_id = ? AND academic_year_id = ?
         AND academic_term_id = ? AND section_id = ? AND shift = ?
       LIMIT 1 FOR UPDATE`,
      [schoolId, academicYearId, termId, sectionId, shift]
    )
    if (existing?.status === 'Published') {
      throw makeError('Published schedules must be returned to Draft by the Principal before editing.', 409)
    }
    const assignments = await loadSectionAssignments(connection, schoolId, academicYearId, sectionId)
    const validation = validateClassScheduleEntries(req.body?.entries, assignments)
    if (!validation.valid) throw makeError(validation.message)
    const entries = validation.entries

    const conflictingSchedule = await findTeacherScheduleConflict(connection, {
      schoolId,
      academicYearId,
      termId,
      sectionId,
      scheduleId: existing?.id,
      shift,
      entries,
    })
    if (conflictingSchedule) {
      throw makeError(getTeacherConflictMessage(conflictingSchedule), 409)
    }

    let scheduleId = Number(existing?.id ?? 0)
    if (!scheduleId) {
      const [insertResult] = await connection.execute(
        `INSERT INTO class_schedules
           (school_id, academic_year_id, academic_term_id, section_id, shift, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [schoolId, academicYearId, termId, sectionId, shift, req.user.id, req.user.id]
      )
      scheduleId = Number(insertResult.insertId)
    } else {
      await connection.execute(
        'UPDATE class_schedules SET updated_by = ? WHERE id = ? AND school_id = ?',
        [req.user.id, scheduleId, schoolId]
      )
    }

    await connection.execute(
      'DELETE FROM class_schedule_entries WHERE schedule_id = ? AND school_id = ?',
      [scheduleId, schoolId]
    )
    for (const entry of entries) {
      await connection.execute(
        `INSERT INTO class_schedule_entries
           (schedule_id, school_id, academic_year_id, academic_term_id, section_id,
            day_of_week, period_number, shift, subject_id, teacher_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          scheduleId, schoolId, academicYearId, termId, sectionId,
          entry.dayOfWeek, entry.periodNumber, shift, entry.subjectId, entry.teacherId,
        ]
      )
    }
    await connection.commit()
    const schedule = await loadSectionSchedule(pool, schoolId, context.year, context.term, sectionId, shift)
    return res.json({
      academicYear: context.year,
      semester: context.term,
      section,
      ...schedule,
      message: 'Draft schedule saved.',
    })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        message: 'A teacher or section is already booked for one of these schedule slots. Review the timetable and try again.',
      })
    }
    if (error.status) return res.status(error.status).json({ message: error.message })
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function getClassScheduleApprovals(req, res, next) {
  try {
    const schoolId = await getUserSchoolId(req)
    const context = await loadAcademicOptions(pool, schoolId, req.query)
    requireActiveBuilderPeriod(context)
    const [rows] = await pool.execute(
      `SELECT schedule.id AS scheduleId, schedule.shift, schedule.status,
              schedule.published_at AS publishedAt,
              section.id AS sectionId, section.grade_level AS gradeLevel,
              section.section_name AS sectionName, section.stream,
              entry.id AS entryId, entry.day_of_week AS dayOfWeek,
              entry.period_number AS periodNumber,
              entry.subject_id AS subjectId, subject.name AS subjectName,
              entry.teacher_id AS teacherId, teacher.full_name AS teacherName
       FROM class_schedules schedule
       JOIN school_sections section ON section.id = schedule.section_id
         AND section.school_id = schedule.school_id
       LEFT JOIN class_schedule_entries entry ON entry.schedule_id = schedule.id
         AND entry.school_id = schedule.school_id
       LEFT JOIN school_subjects subject ON subject.id = entry.subject_id
         AND subject.school_id = schedule.school_id
       LEFT JOIN users teacher ON teacher.id = entry.teacher_id
         AND teacher.school_id = schedule.school_id
       WHERE schedule.school_id = ? AND schedule.academic_year_id = ?
         AND schedule.academic_term_id = ?
       ORDER BY FIELD(schedule.status, 'Draft', 'Published'),
                section.grade_level, section.section_name, section.stream,
                FIELD(entry.day_of_week, 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'),
                entry.period_number`,
      [schoolId, context.year.id, context.term.id]
    )
    const schedules = new Map()
    for (const row of rows) {
      const scheduleId = Number(row.scheduleId)
      if (!schedules.has(scheduleId)) {
        schedules.set(scheduleId, {
          scheduleId,
          status: row.status,
          shift: CLASS_SCHEDULE_SHIFTS.includes(row.shift) ? row.shift : 'Morning',
          publishedAt: row.publishedAt,
          section: {
            id: Number(row.sectionId),
            gradeLevel: row.gradeLevel,
            sectionName: row.sectionName,
            stream: row.stream,
          },
          entries: [],
        })
      }
      if (row.entryId) {
        schedules.get(scheduleId).entries.push({
          id: Number(row.entryId),
          dayOfWeek: row.dayOfWeek,
          periodNumber: Number(row.periodNumber),
          subjectId: Number(row.subjectId),
          subjectName: row.subjectName,
          teacherId: Number(row.teacherId),
          teacherName: row.teacherName,
        })
      }
    }
    return res.json({
      academicYear: context.year,
      semester: context.term,
      schedules: [...schedules.values()],
    })
  } catch (error) {
    return next(error)
  }
}

export async function updateClassScheduleStatus(req, res, next) {
  let connection
  try {
    const schoolId = await getUserSchoolId(req)
    const scheduleId = Number(req.params.scheduleId)
    const status = req.body?.status
    if (!isValidId(scheduleId)) throw makeError('Choose a valid schedule.')
    const roleValidation = validateClassScheduleStatusChange({
      role: req.user.role,
      status,
      entryCount: status === 'Published' ? 1 : 0,
    })
    if (!roleValidation.valid) throw makeError(roleValidation.message)

    connection = await pool.getConnection()
    await connection.beginTransaction()
    const [[schedule]] = await connection.execute(
      `SELECT id, status, academic_year_id AS academicYearId,
              academic_term_id AS termId
       FROM class_schedules
       WHERE id = ? AND school_id = ?
       LIMIT 1 FOR UPDATE`,
      [scheduleId, schoolId]
    )
    if (!schedule) throw makeError('Schedule not found in your school.', 404)
    const activePeriod = await getActiveAcademicPeriod(connection, schoolId)
    const isActiveSchedule = Number(schedule.academicYearId) === Number(activePeriod?.academicYearId)
      && Number(schedule.termId) === Number(activePeriod?.termId)
    if (!isActiveSchedule) {
      throw makeError('Class schedules can only be managed for the active academic year and semester.', 409)
    }
    if (status === 'Published') {
      const [[entryCount]] = await connection.execute(
        `SELECT COUNT(*) AS entryCount
         FROM class_schedule_entries
         WHERE schedule_id = ? AND school_id = ?`,
        [scheduleId, schoolId]
      )
      const validation = validateClassScheduleStatusChange({
        role: req.user.role,
        status,
        entryCount: entryCount.entryCount,
      })
      if (!validation.valid) throw makeError(validation.message)
    }
    await connection.execute(
      `UPDATE class_schedules
       SET published_by = CASE WHEN ? = 'Published'
             THEN CASE WHEN status = 'Published' THEN published_by ELSE ? END
             ELSE NULL END,
           published_at = CASE WHEN ? = 'Published'
             THEN CASE WHEN status = 'Published' THEN published_at ELSE CURRENT_TIMESTAMP END
             ELSE NULL END,
           status = ?,
           updated_by = ?
       WHERE id = ? AND school_id = ?`,
      [status, req.user.id, status, status, req.user.id, scheduleId, schoolId]
    )
    await connection.commit()
    return res.json({ scheduleId, status, message: `Schedule ${status.toLowerCase()}.` })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.status) return res.status(error.status).json({ message: error.message })
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function loadStudentSectionForAcademicYear(executor, userId, schoolId, year) {
  const [sections] = await executor.execute(
    `SELECT section.id, section.grade_level AS gradeLevel,
            section.section_name AS sectionName, section.stream
     FROM students student
     JOIN school_sections section ON section.id = student.section_id
       AND section.school_id = student.school_id
     WHERE student.user_id = ? AND student.school_id = ?
       AND student.status = 'Active' AND student.section_id IS NOT NULL
       AND section.is_active = TRUE
       AND (section.academic_year_id = ?
         OR (section.academic_year_id IS NULL AND section.academic_year_label = ?))
     ORDER BY student.id DESC
     LIMIT 1`,
    [userId, schoolId, year.id, year.name]
  )
  return sections[0] ?? null
}

export async function getMyClassSchedule(req, res, next) {
  try {
    const schoolId = await getUserSchoolId(req)
    const isTeacher = req.user.role === 'Teacher'
      || (req.user.role === 'Unit Leader' && req.user.assignedRoles?.includes('Teacher'))
    const isUnitLeader = req.user.role === 'Unit Leader'
    const teacherIdentity = isTeacher
      ? await resolveTeacherIdentity(pool, req.user.id, schoolId)
      : null
    if (isTeacher && !teacherIdentity) {
      throw makeError('Your teacher account is not assigned to a school.', 403)
    }
    const context = await loadAcademicOptions(pool, schoolId, req.query)
    const period = {
      academicYearId: context.year.id,
      academicYear: context.year.name,
      termId: context.term.id,
      semester: context.term.name,
    }

    let section = null
    if (req.user.role === 'Student') {
      const studentSection = await loadStudentSectionForAcademicYear(
        pool,
        req.user.id,
        schoolId,
        { id: period.academicYearId, name: period.academicYear, termId: period.termId }
      )
      if (!studentSection) {
        return res.json({
          academicYear: period.academicYear,
          semester: period.semester,
          section: null,
          entries: [],
          message: 'No class section is assigned to your student record for this academic year.',
        })
      }
      section = {
        id: Number(studentSection.id),
        gradeLevel: studentSection.gradeLevel,
        sectionName: studentSection.sectionName,
        stream: studentSection.stream,
      }
    }

    const viewerScope = buildClassScheduleViewerScope(isTeacher ? 'Teacher' : isUnitLeader ? 'Unit Leader' : req.user.role, {
      sectionId: section?.id,
      userId: req.user.id,
      teacherId: teacherIdentity?.teacherId ?? req.user.id,
    })
    const activeTeacherAssignmentSql = isTeacher
      ? `AND EXISTS (
           SELECT 1 FROM section_subject_teachers activeAssignment
           WHERE activeAssignment.school_id = schedule.school_id
             AND activeAssignment.academic_year_id = schedule.academic_year_id
             AND activeAssignment.section_id = section.id
             AND activeAssignment.teacher_id = entry.teacher_id
         )`
      : ''
    const [entries] = await pool.execute(
      `SELECT entry.id, schedule.id AS scheduleId,
              schedule.shift AS shift,
              schedule.academic_term_id AS termId,
              term.start_date AS termStartDate,
              EXISTS (
                SELECT 1
                FROM class_schedules selectedSchedule
                WHERE selectedSchedule.school_id = schedule.school_id
                  AND selectedSchedule.academic_year_id = schedule.academic_year_id
                  AND selectedSchedule.academic_term_id = ?
                  AND selectedSchedule.section_id = schedule.section_id
                  AND selectedSchedule.shift = schedule.shift
                  AND selectedSchedule.status = 'Published'
              ) AS hasSelectedSemesterSchedule,
              entry.day_of_week AS dayOfWeek,
              entry.period_number AS periodNumber,
              entry.subject_id AS subjectId, subject.name AS subjectName,
              entry.teacher_id AS teacherId, teacher.full_name AS teacherName,
              section.id AS sectionId, section.grade_level AS gradeLevel,
              section.section_name AS sectionName, section.stream,
              schedule.status
       FROM class_schedule_entries entry
       JOIN class_schedules schedule ON schedule.id = entry.schedule_id
         AND schedule.school_id = entry.school_id
       JOIN school_sections section ON section.id = entry.section_id
         AND section.school_id = entry.school_id AND section.is_active = TRUE
       JOIN school_subjects subject ON subject.id = entry.subject_id
         AND subject.school_id = entry.school_id
       JOIN users teacher ON teacher.id = entry.teacher_id
         AND teacher.school_id = entry.school_id
       JOIN academic_terms term ON term.id = schedule.academic_term_id
         AND term.school_id = schedule.school_id
         AND term.academic_year_id = schedule.academic_year_id
       WHERE schedule.school_id = ? AND schedule.academic_year_id = ?
         AND entry.academic_year_id = ?
         AND entry.academic_term_id = schedule.academic_term_id
         AND entry.section_id = schedule.section_id
         AND (section.academic_year_id = ?
           OR (section.academic_year_id IS NULL AND section.academic_year_label = ?))
         ${viewerScope.sql}
         ${activeTeacherAssignmentSql}
       ORDER BY FIELD(entry.day_of_week, 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'),
                entry.period_number, section.grade_level, section.section_name`,
      [period.termId, schoolId, period.academicYearId,
        period.academicYearId, period.academicYearId,
        period.academicYear, ...viewerScope.parameters]
    )
    let periodEntries = selectPublishedScheduleEntriesForPeriod(
      entries, period.termId, context.term.startDate
    )
    if (isTeacher) {
      const activeSectionCounts = await getActiveEnrolledSectionCounts(
        pool,
        schoolId,
        period,
        periodEntries.map((entry) => Number(entry.sectionId))
      )
      periodEntries = periodEntries.filter((entry) => (
        activeSectionCounts.get(Number(entry.sectionId)) > 0
      ))
    }
    const normalizedEntries = periodEntries.map(({
      scheduleId: _scheduleId,
      termId: _termId,
      termStartDate: _termStartDate,
      hasSelectedSemesterSchedule: _hasSelectedSemesterSchedule,
      ...entry
    }) => ({
      ...entry,
      id: Number(entry.id),
      periodNumber: Number(entry.periodNumber),
      subjectId: Number(entry.subjectId),
      teacherId: Number(entry.teacherId),
      sectionId: Number(entry.sectionId),
    }))
    return res.json({
      academicYear: period.academicYear,
      semester: period.semester,
      section,
      entries: normalizedEntries,
      message: normalizedEntries.length ? null : 'No schedule periods are available for this academic period.',
    })
  } catch (error) {
    return next(error)
  }
}
