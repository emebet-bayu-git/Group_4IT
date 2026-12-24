function isValidId(value) {
  return /^\d+$/.test(String(value ?? ''))
    && Number.isSafeInteger(Number(value))
    && Number(value) > 0
}

export async function resolveTeacherIdentity(executor, userId, schoolId = null) {
  if (!isValidId(userId) || schoolId !== null && !isValidId(schoolId)) return null

  const schoolScope = schoolId === null ? '' : 'AND account.school_id = ?'
  const parameters = schoolId === null ? [userId] : [userId, schoolId]
  const [[identity]] = await executor.execute(
    `SELECT account.id AS userId,
            COALESCE(profile.id, account.id) AS teacherId,
            account.school_id AS schoolId
     FROM users account
     LEFT JOIN teachers profile
       ON profile.id = account.id AND profile.school_id = account.school_id
     WHERE account.id = ? AND account.is_active = TRUE
       ${schoolScope}
     LIMIT 1`,
    parameters
  )
  if (!identity || !isValidId(identity.schoolId)) return null

  return {
    userId: Number(identity.userId),
    teacherId: Number(identity.teacherId),
    schoolId: Number(identity.schoolId),
  }
}
