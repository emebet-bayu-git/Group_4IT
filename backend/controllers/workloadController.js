import { pool } from '../config/db.js'
import { getActiveAcademicPeriod } from '../utils/activeAcademicPeriod.js'

const validId = (value) => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0
const grades = new Set(['Grade 9', 'Grade 10', 'Grade 11', 'Grade 12'])

function sectionIdentity(section) {
  const normalize = (value) => String(value ?? '').trim().toLowerCase().replace(/^section\s*/, '')
  const grade = normalize(section.gradeLevel).replace(/^grade\s*/, '')
  return [
    grade,
    normalize(section.sectionName),
    ['11', '12'].includes(grade) ? normalize(section.stream) : '',
  ].join('\u0000')
}

function deduplicateSections(rows, termId) {
  const sectionsByIdentity = new Map()
  for (const section of rows) {
    const key = sectionIdentity(section)
    const current = sectionsByIdentity.get(key)
    const isCurrentTerm = Number(section.academicTermId) === Number(termId)
    const currentIsCurrentTerm = Number(current?.academicTermId) === Number(termId)
    if (!current || (isCurrentTerm && !currentIsCurrentTerm)) {
      sectionsByIdentity.set(key, section)
    } else if (!current.homeroomTeacherId && section.homeroomTeacherId) {
      sectionsByIdentity.set(key, {
        ...current,
        homeroomTeacherId: section.homeroomTeacherId,
        homeroomTeacherName: section.homeroomTeacherName,
      })
    }
  }
  return [...sectionsByIdentity.values()].map(({ academicTermId, ...section }) => section)
}

async function getVicePrincipalSchoolId(userId) {
  const [[user]] = await pool.execute(
    `SELECT school_id AS schoolId FROM users
     WHERE id = ? AND is_active = TRUE
       AND (role = 'Vice Principal' OR EXISTS (
         SELECT 1 FROM user_roles assignedRole
         WHERE assignedRole.user_id = users.id
           AND assignedRole.role = 'Vice Principal' AND assignedRole.is_active = TRUE
       ))
     LIMIT 1`,
    [userId]
  )
  return user?.schoolId
}

async function getActivePeriod(executor, schoolId) {
  return getActiveAcademicPeriod(executor, schoolId)
}

async function getPeriodSections(executor, schoolId, period) {
  const [sections] = await executor.execute(
    `SELECT section.id, section.grade_level AS gradeLevel,
            section.section_name AS sectionName, section.stream,
            section.academic_term_id AS academicTermId,
            section.homeroom_teacher_id AS homeroomTeacherId,
            homeroom.full_name AS homeroomTeacherName
     FROM school_sections section
     LEFT JOIN users homeroom ON homeroom.id = section.homeroom_teacher_id
       AND homeroom.school_id = section.school_id AND homeroom.is_active = TRUE
     WHERE section.school_id = ? AND section.is_active = TRUE
       AND section.academic_year_id = ?
     ORDER BY (section.academic_term_id = ?) DESC,
              (section.academic_term_id IS NULL) DESC,
              section.id DESC`,
    [schoolId, period.academicYearId, period.termId]
  )
  return deduplicateSections(sections, period.termId)
}

async function hasUnarchivedGrades(executor, assignmentIds) {
  if (!assignmentIds.length) return false
  const [rows] = await executor.execute(
    `SELECT grade.assignment_id
     FROM student_grades grade
     LEFT JOIN permanent_academic_records archived
       ON archived.assignment_id = grade.assignment_id
       AND archived.student_id = grade.student_id
       AND archived.academic_year_id = grade.academic_year_id
       AND archived.term_id = grade.term_id
     WHERE grade.assignment_id IN (${assignmentIds.map(() => '?').join(', ')})
       AND archived.id IS NULL
     LIMIT 1`,
    assignmentIds
  )
  return rows.length > 0
}

export async function getVicePrincipalWorkload(req, res, next) {
  try {
    const schoolId = await getVicePrincipalSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    }
    const period = await getActivePeriod(pool, schoolId)
    if (!period) {
      return res.status(409).json({ message: 'Configure an active academic year and semester before assigning teacher workloads.' })
    }
    const sections = await getPeriodSections(pool, schoolId, period)
    const [teachers] = await pool.execute(
      `SELECT profile.id, account.full_name AS name, account.email,
              profile.woreda_employee_id AS woredaEmployeeId,
              profile.specialization, profile.qualification_degree AS qualificationDegree,
              COALESCE(
                (SELECT DISTINCT subject.name
                 FROM section_subject_teachers assignment
                 JOIN school_subjects subject ON subject.id = assignment.subject_id
                   AND subject.school_id = assignment.school_id
                 WHERE assignment.teacher_id = profile.id
                   AND assignment.school_id = profile.school_id
                   AND assignment.academic_year_id = ?
                 LIMIT 1),
                (SELECT DISTINCT legacy.subject
                 FROM teacher_class_assignments legacy
                 WHERE legacy.teacher_id = profile.id
                   AND legacy.school_id = profile.school_id
                 LIMIT 1),
                NULLIF(profile.specialization, ''),
                account.department
              ) AS singleSubject
       FROM teachers profile
       JOIN users account ON account.id = profile.id AND account.school_id = profile.school_id
       WHERE profile.school_id = ? AND account.is_active = TRUE
         AND (account.role IN ('Teacher', 'Unit Leader') OR account.previous_role = 'Teacher'
           OR EXISTS (SELECT 1 FROM user_roles assignedRole
                      WHERE assignedRole.user_id = account.id
                        AND assignedRole.role IN ('Teacher', 'Unit Leader')
                        AND assignedRole.is_active = TRUE))
       ORDER BY account.full_name, profile.id`,
      [period.academicYearId, schoolId]
    )
    const teacherId = req.query.teacherId
    let assignments = []
    let homeroomSectionId = null
    if (teacherId !== undefined && teacherId !== '') {
      if (!validId(teacherId)) return res.status(400).json({ message: 'Provide a valid teacher ID.' })
      const [[teacher]] = await pool.execute(
        `SELECT id FROM teachers WHERE id = ? AND school_id = ? LIMIT 1`,
        [teacherId, schoolId]
      )
      if (!teacher) return res.status(404).json({ message: 'Teacher not found in your school.' })
      const [rows] = await pool.execute(
        `SELECT assignment.section_id AS sectionId,
                section.grade_level AS gradeLevel, section.section_name AS sectionName,
                section.stream, assignment.subject_id AS subjectId, subject.name AS subject
         FROM teacher_subject_assignments assignment
         JOIN school_subjects subject ON subject.id = assignment.subject_id
           AND subject.school_id = assignment.school_id
         JOIN school_sections section ON section.id = assignment.section_id
           AND section.school_id = assignment.school_id AND section.is_active = TRUE
         WHERE assignment.teacher_id = ? AND assignment.school_id = ?
           AND section.academic_year_id = ?
         ORDER BY assignment.grade_level, section.section_name, subject.name`,
        [teacherId, schoolId, period.academicYearId]
      )
      const sectionByIdentity = new Map(sections.map((section) => [sectionIdentity(section), section]))
      const assignmentsByKey = new Map()
      for (const row of rows) {
        const section = sectionByIdentity.get(sectionIdentity(row))
        if (!section) continue
        const key = `${section.id}:${row.subjectId}`
        if (!assignmentsByKey.has(key)) {
          assignmentsByKey.set(key, {
            sectionId: section.id,
            gradeLevel: section.gradeLevel,
            subjectId: row.subjectId,
            subject: row.subject,
          })
        }
      }
      assignments = [...assignmentsByKey.values()]
      homeroomSectionId = sections.find((section) =>
        Number(section.homeroomTeacherId) === Number(teacherId)
      )?.id ?? null
    }
    return res.json({
      academicYearId: period.academicYearId,
      termId: period.termId,
      teachers,
      sections,
      assignments,
      homeroomSectionId,
    })
  } catch (error) {
    return next(error)
  }
}

export async function saveVicePrincipalWorkload(req, res, next) {
  const teacherId = req.params.teacherId
  const assignments = req.body?.assignments
  let homeroomSectionId = req.body?.homeroomSectionId === '' || req.body?.homeroomSectionId == null
    ? null
    : req.body.homeroomSectionId
  if (!validId(teacherId)) return res.status(400).json({ message: 'Provide a valid teacher ID.' })
  if (!Array.isArray(assignments) || assignments.length > 100) {
    return res.status(400).json({ message: 'Submit no more than 100 subject assignments.' })
  }
  if (homeroomSectionId !== null && !validId(homeroomSectionId)) {
    return res.status(400).json({ message: 'Choose a valid homeroom section or leave it unassigned.' })
  }
  const normalized = assignments.map((item) => ({
    sectionId: Number(item?.sectionId),
    subject: typeof item?.subject === 'string' ? item.subject.trim() : '',
  }))
  if (normalized.some((item) => !validId(item.sectionId) || !item.subject || item.subject.length > 100)) {
    return res.status(400).json({ message: 'Every subject assignment needs a valid section and a subject of at most 100 characters.' })
  }
  const assignmentKeys = normalized.map((item) => `${item.sectionId}:${item.subject.toLowerCase()}`)
  if (new Set(assignmentKeys).size !== assignmentKeys.length) {
    return res.status(400).json({ message: 'Duplicate subject assignments are not allowed.' })
  }

  let connection
  try {
    const schoolId = await getVicePrincipalSchoolId(req.user.id)
    if (!validId(schoolId)) {
      return res.status(403).json({ message: 'Your Vice Principal account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    const period = await getActivePeriod(connection, schoolId)
    if (!period) {
      await connection.rollback()
      return res.status(409).json({ message: 'Configure an active academic year and semester before assigning teacher workloads.' })
    }
    const [[teacher]] = await connection.execute(
      `SELECT profile.id, account.full_name AS name, account.role FROM teachers profile
       JOIN users account ON account.id = profile.id AND account.school_id = profile.school_id
       WHERE profile.id = ? AND profile.school_id = ?
         AND account.is_active = TRUE
         AND (account.role IN ('Teacher', 'Unit Leader') OR account.previous_role = 'Teacher'
           OR EXISTS (SELECT 1 FROM user_roles assignedRole
                      WHERE assignedRole.user_id = account.id
                        AND assignedRole.role IN ('Teacher', 'Unit Leader')
                        AND assignedRole.is_active = TRUE))
       FOR UPDATE`,
      [teacherId, schoolId]
    )
    if (!teacher) {
      await connection.rollback()
      return res.status(404).json({ message: 'Active teacher not found in your school.' })
    }
    const sectionIds = [...new Set([
      ...normalized.map((item) => item.sectionId),
      ...(homeroomSectionId === null ? [] : [Number(homeroomSectionId)]),
    ])]
    const [sections] = sectionIds.length
      ? await connection.execute(
        `SELECT id, grade_level AS gradeLevel, section_name AS sectionName, stream
         FROM school_sections
         WHERE school_id = ? AND is_active = TRUE AND id IN (${sectionIds.map(() => '?').join(', ')})
           AND academic_year_id = ?
         FOR UPDATE`,
        [schoolId, ...sectionIds, period.academicYearId]
      )
      : [[]]
    if (sections.length !== sectionIds.length) {
      await connection.rollback()
      return res.status(400).json({ message: 'Choose active sections from the current academic year.' })
    }
    const sectionById = new Map(sections.map((section) => [Number(section.id), section]))

    const [existingAssignments] = await connection.execute(
      `SELECT assignment.id, assignment.section_id AS sectionId, assignment.subject,
              section.grade_level AS gradeLevel, section.section_name AS sectionName,
              section.stream
       FROM teacher_class_assignments assignment
       JOIN school_sections section ON section.id = assignment.section_id
         AND section.school_id = assignment.school_id AND section.is_active = TRUE
       WHERE assignment.teacher_id = ? AND assignment.school_id = ?
         AND section.academic_year_id = ?
       FOR UPDATE`,
      [teacherId, schoolId, period.academicYearId]
    )
    for (const assignment of normalized) {
      const selectedSection = sectionById.get(assignment.sectionId)
      const inheritedAssignment = existingAssignments.find((existing) =>
        sectionIdentity(existing) === sectionIdentity(selectedSection)
        && existing.subject.toLowerCase() === assignment.subject.toLowerCase())
      if (inheritedAssignment) {
        assignment.sectionId = Number(inheritedAssignment.sectionId)
        sectionById.set(Number(inheritedAssignment.sectionId), {
          id: Number(inheritedAssignment.sectionId),
          gradeLevel: inheritedAssignment.gradeLevel,
          sectionName: inheritedAssignment.sectionName,
          stream: inheritedAssignment.stream,
        })
      }
    }

    if (homeroomSectionId !== null) {
      const selectedSection = sectionById.get(Number(homeroomSectionId))
      const [inheritedHomeroomSections] = await connection.execute(
        `SELECT id, grade_level AS gradeLevel, section_name AS sectionName, stream
         FROM school_sections
         WHERE school_id = ? AND homeroom_teacher_id = ? AND is_active = TRUE
           AND academic_year_id = ?
         FOR UPDATE`,
        [schoolId, teacherId, period.academicYearId]
      )
      const inheritedHomeroom = inheritedHomeroomSections.find((section) =>
        sectionIdentity(section) === sectionIdentity(selectedSection))
      if (inheritedHomeroom) homeroomSectionId = Number(inheritedHomeroom.id)
    }

    const remappedKeys = normalized.map((item) => `${item.sectionId}:${item.subject.toLowerCase()}`)
    if (new Set(remappedKeys).size !== remappedKeys.length) {
      await connection.rollback()
      return res.status(400).json({ message: 'Duplicate subject assignments are not allowed.' })
    }
    if (normalized.some((item) => !grades.has(sectionById.get(item.sectionId)?.gradeLevel))) {
      await connection.rollback()
      return res.status(400).json({ message: 'Subject assignments must use a supported Grade 9–12 section.' })
    }
    const subjectsBySection = new Map()
    for (const assignment of normalized) {
      const section = sectionById.get(assignment.sectionId)
      const stream = ['Grade 11', 'Grade 12'].includes(section.gradeLevel)
        ? String(section.stream || '').trim().toLowerCase()
        : 'general'
      const sectionKey = [
        section.gradeLevel,
        String(section.sectionName || '').trim().toLowerCase(),
        stream,
      ].join(':')
      if (!subjectsBySection.has(sectionKey)) subjectsBySection.set(sectionKey, new Set())
      subjectsBySection.get(sectionKey).add(assignment.subject.toLowerCase())
      if (subjectsBySection.get(sectionKey).size > 2) {
        await connection.rollback()
        return res.status(409).json({
          message: 'A teacher can be assigned at most 2 subjects in the same section.',
        })
      }
    }
    if (homeroomSectionId !== null) {
      const [[occupied]] = await connection.execute(
        `SELECT homeroom_teacher_id AS teacherId FROM school_sections
         WHERE id = ? AND school_id = ?`,
        [homeroomSectionId, schoolId]
      )
      if (occupied?.teacherId && Number(occupied.teacherId) !== Number(teacherId)) {
        await connection.rollback()
        return res.status(409).json({ message: 'That section already has a homeroom advisor. Assign another section or clear its current advisor first.' })
      }
    }

    const existingByKey = new Map(existingAssignments.map((assignment) => [
      `${assignment.sectionId}:${assignment.subject.toLowerCase()}`,
      assignment,
    ]))
    const desiredByKey = new Map(normalized.map((assignment) => [
      `${assignment.sectionId}:${assignment.subject.toLowerCase()}`,
      assignment,
    ]))
    const removedAssignmentIds = existingAssignments
      .filter((assignment) => !desiredByKey.has(`${assignment.sectionId}:${assignment.subject.toLowerCase()}`))
      .map((assignment) => Number(assignment.id))
    if (await hasUnarchivedGrades(connection, removedAssignmentIds)) {
      await connection.rollback()
      return res.status(409).json({
        message: 'A subject assignment has unarchived student grades. Finalize those results before removing or changing the teacher workload.',
      })
    }
    for (const assignment of existingAssignments) {
      const key = `${assignment.sectionId}:${assignment.subject.toLowerCase()}`
      const desired = desiredByKey.get(key)
      if (!desired) {
        await connection.execute('DELETE FROM teacher_class_assignments WHERE id = ?', [assignment.id])
      } else if (desired.subject !== assignment.subject) {
        await connection.execute(
          'UPDATE teacher_class_assignments SET subject = ? WHERE id = ?',
          [desired.subject, assignment.id]
        )
      }
    }
    await connection.execute(
      `DELETE FROM teacher_subject_assignments
       WHERE teacher_id = ? AND school_id = ?
         AND section_id IN (
           SELECT id FROM school_sections
           WHERE school_id = ? AND is_active = TRUE
             AND academic_year_id = ?
         )`,
      [teacherId, schoolId, schoolId, period.academicYearId]
    )
    for (const assignment of normalized) {
      const section = sectionById.get(assignment.sectionId)
      const [subjectResult] = await connection.execute(
        `INSERT INTO school_subjects (school_id, name) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
        [schoolId, assignment.subject]
      )
      const subjectId = Number(subjectResult.insertId)
      await connection.execute(
        `INSERT INTO teacher_subject_assignments
           (teacher_id, school_id, subject_id, grade_level, section_id)
         VALUES (?, ?, ?, ?, ?)`,
        [teacherId, schoolId, subjectId, section.gradeLevel, section.id]
      )
      const key = `${section.id}:${assignment.subject.toLowerCase()}`
      if (!existingByKey.has(key)) {
        await connection.execute(
          `INSERT INTO teacher_class_assignments (teacher_id, school_id, section_id, subject)
           VALUES (?, ?, ?, ?)`,
          [teacherId, schoolId, section.id, assignment.subject]
        )
      }
    }
    await connection.execute(
      `UPDATE school_sections
       SET homeroom_teacher_id = NULL
       WHERE school_id = ? AND homeroom_teacher_id = ?
         AND academic_year_id = ?`,
      [schoolId, teacherId, period.academicYearId]
    )
    if (homeroomSectionId !== null) {
      await connection.execute(
        `UPDATE school_sections SET homeroom_teacher_id = ?
         WHERE id = ? AND school_id = ?`,
        [teacherId, homeroomSectionId, schoolId]
      )
    }
    await connection.execute(
      `UPDATE users
       SET subjects = ?
       WHERE id = ? AND school_id = ?
         AND (role IN ('Teacher', 'Unit Leader') OR previous_role = 'Teacher'
           OR EXISTS (SELECT 1 FROM user_roles assignedRole
                      WHERE assignedRole.user_id = users.id
                        AND assignedRole.role IN ('Teacher', 'Unit Leader')
                        AND assignedRole.is_active = TRUE))`,
      [[...new Set(normalized.map((item) => item.subject))].join(', ') || null, teacherId, schoolId]
    )
    await connection.execute(
      `INSERT INTO activity_logs (actor_id, actor_role, ip_address, action, module, details)
       VALUES (?, ?, ?, 'teacher.workload.updated', 'workload', ?)`,
      [req.user.id, req.user.role, req.ip, JSON.stringify({
        teacherId: Number(teacherId),
        targetName: teacher.name,
        targetRole: teacher.role,
        subjectAssignmentCount: normalized.length,
        homeroomSectionId: homeroomSectionId === null ? null : Number(homeroomSectionId),
      })]
    )
    await connection.commit()
    return res.json({ message: 'Teacher workload and homeroom assignment saved.', teacherId: Number(teacherId) })
  } catch (error) {
    if (connection) await connection.rollback()
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'That subject assignment already exists for the selected section.' })
    }
    return next(error)
  } finally {
    connection?.release()
  }
}
