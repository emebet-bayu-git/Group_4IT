const schoolSignatoryRoles = [
  ['principal', 'Principal'],
  ['vicePrincipal', 'Vice Principal'],
  ['registrar', 'Registrar'],
  ['teacher', 'Teacher'],
]

export async function getActiveSchoolSignatories(executor, schoolId) {
  const numericSchoolId = Number(schoolId)
  if (!Number.isSafeInteger(numericSchoolId) || numericSchoolId < 1) {
    throw new Error('A valid school ID is required to load active signatories.')
  }

  const entries = await Promise.all(schoolSignatoryRoles.map(async ([key, role]) => {
    const [rows] = await executor.execute(
      `SELECT candidate.id, candidate.full_name AS name,
              candidate.role, candidate.signature_url AS signatureUrl
       FROM users candidate
       WHERE candidate.school_id = ? AND candidate.is_active = TRUE
         AND (
           candidate.role = ?
           OR EXISTS (
             SELECT 1 FROM user_roles assignedRole
             WHERE assignedRole.user_id = candidate.id
               AND assignedRole.role = ? AND assignedRole.is_active = TRUE
           )
         )
       ORDER BY candidate.updated_at DESC, candidate.id DESC
       LIMIT 1`,
      [numericSchoolId, role, role]
    )
    return [key, rows[0] || null]
  }))

  return Object.fromEntries(entries)
}
