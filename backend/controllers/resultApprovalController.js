import { pool } from '../config/db.js'
import { recordActivity } from '../utils/activityLog.js'

const validId = (value) => /^\d+$/.test(String(value))
  && Number.isSafeInteger(Number(value))
  && Number(value) > 0

async function getDelegationManager(req) {
  const managerRole = req.user.role
  if (!['Principal', 'School Admin'].includes(managerRole)) return null
  const [[user]] = await pool.execute(
    `SELECT id, school_id AS schoolId, full_name AS name
     FROM users
     WHERE id = ? AND is_active = TRUE
     LIMIT 1`,
    [req.user.id]
  )
  if (user?.schoolId) return { ...user, role: managerRole }
  if (managerRole !== 'School Admin') return null
  const [[assignment]] = await pool.execute(
    `SELECT school_id AS schoolId
     FROM school_admin_assignments
     WHERE user_id = ? ORDER BY assigned_at DESC LIMIT 1`,
    [req.user.id]
  )
  return assignment?.schoolId ? { ...user, role: managerRole, schoolId: assignment.schoolId } : null
}

export async function getResultApprovalAuthority(executor, schoolId, userId, forUpdate = false) {
  const [[user]] = await executor.execute(
    `SELECT id, full_name AS name,
            CASE WHEN EXISTS (SELECT 1 FROM user_roles assignedRole
                              WHERE assignedRole.user_id = users.id
                                AND assignedRole.role = 'Principal' AND assignedRole.is_active = TRUE)
                 THEN 'Principal' ELSE 'Vice Principal' END AS role
     FROM users
     WHERE id = ? AND school_id = ? AND is_active = TRUE
       AND (role IN ('Principal', 'Vice Principal')
         OR EXISTS (SELECT 1 FROM user_roles assignedRole
                    WHERE assignedRole.user_id = users.id
                      AND assignedRole.role IN ('Principal', 'Vice Principal')
                      AND assignedRole.is_active = TRUE))
     LIMIT 1`,
    [userId, schoolId]
  )
  if (!user) return { canApprove: false, actingPrincipal: false, user: null, delegation: null }
  if (user.role === 'Principal') {
    return { canApprove: true, actingPrincipal: false, user, delegation: null }
  }
  const lockClause = forUpdate ? ' FOR UPDATE' : ''
  const [[delegation]] = await executor.execute(
    `SELECT delegation.id,
            delegation.delegated_by_user_id AS delegatedByUserId,
            grantor.full_name AS delegatedByName,
            delegation.delegated_by_role AS delegatedByRole,
            delegation.ends_at AS endsAt
     FROM principal_result_approval_delegations delegation
     JOIN users vicePrincipal ON vicePrincipal.id = delegation.vice_principal_id
       AND vicePrincipal.school_id = delegation.school_id
       AND vicePrincipal.is_active = TRUE
       AND (vicePrincipal.role = 'Vice Principal' OR EXISTS (
         SELECT 1 FROM user_roles vpRole
         WHERE vpRole.user_id = vicePrincipal.id
           AND vpRole.role = 'Vice Principal' AND vpRole.is_active = TRUE
       ))
     JOIN users grantor ON grantor.id = delegation.delegated_by_user_id
       AND grantor.is_active = TRUE
       AND (grantor.role COLLATE utf8mb4_unicode_ci
         = delegation.delegated_by_role COLLATE utf8mb4_unicode_ci OR EXISTS (
         SELECT 1 FROM user_roles grantorRole
         WHERE grantorRole.user_id = grantor.id
           AND grantorRole.role COLLATE utf8mb4_unicode_ci
             = delegation.delegated_by_role COLLATE utf8mb4_unicode_ci
           AND grantorRole.is_active = TRUE
       ))
       AND delegation.delegated_by_role IN ('Principal', 'School Admin')
     LEFT JOIN school_admin_assignments grantorAssignment
       ON grantorAssignment.user_id = grantor.id
       AND grantorAssignment.school_id = delegation.school_id
     WHERE delegation.school_id = ? AND delegation.vice_principal_id = ?
       AND (
         grantor.school_id = delegation.school_id
         OR (delegation.delegated_by_role = 'School Admin' AND grantorAssignment.user_id IS NOT NULL)
       )
       AND delegation.revoked_at IS NULL
       AND delegation.starts_at <= UTC_TIMESTAMP()
       AND (delegation.ends_at IS NULL OR delegation.ends_at > UTC_TIMESTAMP())
     ORDER BY delegation.starts_at DESC, delegation.id DESC
     LIMIT 1${lockClause}`,
    [schoolId, userId]
  )
  return {
    canApprove: Boolean(delegation),
    actingPrincipal: Boolean(delegation),
    user,
    delegation: delegation || null,
  }
}

export async function hasActingPrincipalAuthority(executor, schoolId, userId) {
  if (!validId(schoolId) || !validId(userId)) return false
  const authority = await getResultApprovalAuthority(executor, schoolId, userId)
  return authority.actingPrincipal
}

export async function authorizePrincipalOrActing(req, res, next) {
  if (req.user?.role === 'Principal') return next()
  if (req.user?.role !== 'Vice Principal') {
    return res.status(403).json({ message: 'Principal workspace access requires an active Principal or Acting Principal authority.' })
  }
  try {
    const hasAuthority = await hasActingPrincipalAuthority(pool, req.user.schoolId, req.user.id)
    if (!hasAuthority) {
      return res.status(403).json({ message: 'An active Acting Principal delegation is required for this workspace.' })
    }
    req.user.hasActingPrincipalAuthority = true
    return next()
  } catch (error) {
    return next(error)
  }
}

export async function getResultApprovalDelegation(req, res, next) {
  try {
    const manager = await getDelegationManager(req)
    if (!manager?.schoolId) {
      return res.status(403).json({ message: 'Your Principal or School Admin account is not assigned to a school.' })
    }
    const [vicePrincipals] = await pool.execute(
      `SELECT id, full_name AS name
       FROM users
       WHERE school_id = ? AND is_active = TRUE
         AND (role = 'Vice Principal' OR EXISTS (
           SELECT 1 FROM user_roles assignedRole
           WHERE assignedRole.user_id = users.id
             AND assignedRole.role = 'Vice Principal' AND assignedRole.is_active = TRUE
         ))
       ORDER BY full_name`,
      [manager.schoolId]
    )
    const [delegations] = await pool.execute(
      `SELECT delegation.id,
              delegation.vice_principal_id AS vicePrincipalId,
              vicePrincipal.full_name AS vicePrincipalName,
              delegation.delegated_by_user_id AS delegatedByUserId,
              grantor.full_name AS delegatedByName,
              delegation.delegated_by_role AS delegatedByRole,
              delegation.starts_at AS startsAt, delegation.ends_at AS endsAt,
              delegation.revoked_by_user_id AS revokedByUserId,
              revoker.full_name AS revokedByName, delegation.revoked_at AS revokedAt,
              CASE
                WHEN delegation.revoked_at IS NOT NULL THEN 'revoked'
                WHEN delegation.starts_at > UTC_TIMESTAMP() THEN 'scheduled'
                WHEN delegation.ends_at IS NOT NULL AND delegation.ends_at <= UTC_TIMESTAMP() THEN 'expired'
                ELSE 'active'
              END AS status
       FROM principal_result_approval_delegations delegation
       JOIN users vicePrincipal ON vicePrincipal.id = delegation.vice_principal_id
       JOIN users grantor ON grantor.id = delegation.delegated_by_user_id
       LEFT JOIN users revoker ON revoker.id = delegation.revoked_by_user_id
       WHERE delegation.school_id = ?
       ORDER BY delegation.id DESC LIMIT 20`,
      [manager.schoolId]
    )
    return res.json({
      vicePrincipals,
      currentDelegation: delegations.find((item) => item.status === 'active') || null,
      delegations,
    })
  } catch (error) {
    return next(error)
  }
}

export async function grantResultApprovalDelegation(req, res, next) {
  const vicePrincipalId = req.body?.vicePrincipalId
  const rawEndsAt = req.body?.endsAt
  if (!validId(vicePrincipalId) || rawEndsAt !== undefined && rawEndsAt !== null && rawEndsAt !== ''
    && typeof rawEndsAt !== 'string') {
    return res.status(400).json({ message: 'Choose an active Vice Principal and a valid optional expiry date.' })
  }
  let endsAt = null
  if (rawEndsAt) {
    const parsedEndsAt = new Date(rawEndsAt)
    if (!Number.isFinite(parsedEndsAt.getTime()) || parsedEndsAt.getTime() <= Date.now()) {
      return res.status(400).json({ message: 'The delegation expiry must be in the future.' })
    }
    endsAt = parsedEndsAt.toISOString().slice(0, 19).replace('T', ' ')
  }
  let connection
  let manager
  try {
    manager = await getDelegationManager(req)
    if (!manager?.schoolId) {
      return res.status(403).json({ message: 'Your Principal or School Admin account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    await connection.execute('SELECT id FROM schools WHERE id = ? FOR UPDATE', [manager.schoolId])
    const [[vicePrincipal]] = await connection.execute(
      `SELECT id, full_name AS name FROM users
       WHERE id = ? AND school_id = ? AND is_active = TRUE
         AND (role = 'Vice Principal' OR EXISTS (
           SELECT 1 FROM user_roles assignedRole
           WHERE assignedRole.user_id = users.id
             AND assignedRole.role = 'Vice Principal' AND assignedRole.is_active = TRUE
         ))
       FOR UPDATE`,
      [vicePrincipalId, manager.schoolId]
    )
    if (!vicePrincipal) {
      await connection.rollback()
      return res.status(404).json({ message: 'Choose an active Vice Principal in your school.' })
    }
    const [priorDelegations] = await connection.execute(
      `SELECT id, vice_principal_id AS vicePrincipalId
       FROM principal_result_approval_delegations
       WHERE school_id = ? AND revoked_at IS NULL
         AND (ends_at IS NULL OR ends_at > UTC_TIMESTAMP())
       FOR UPDATE`,
      [manager.schoolId]
    )
    if (priorDelegations.length) {
      await connection.execute(
        `UPDATE principal_result_approval_delegations
         SET revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP()
         WHERE school_id = ? AND revoked_at IS NULL
           AND (ends_at IS NULL OR ends_at > UTC_TIMESTAMP())`,
        [req.user.id, manager.schoolId]
      )
      for (const prior of priorDelegations) {
        await recordActivity(connection, req, {
          action: 'result_approval.delegation_superseded',
          module: 'evaluations',
          actor: { id: req.user.id, name: manager.name, role: manager.role },
          details: {
            delegationId: Number(prior.id),
            vicePrincipalId: Number(prior.vicePrincipalId),
            schoolId: Number(manager.schoolId),
          },
        })
      }
    }
    const [result] = await connection.execute(
      `INSERT INTO principal_result_approval_delegations
         (school_id, vice_principal_id, delegated_by_user_id, delegated_by_role, starts_at, ends_at)
       VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), ?)`,
      [manager.schoolId, vicePrincipal.id, req.user.id, manager.role, endsAt]
    )
    await recordActivity(connection, req, {
      action: 'result_approval.delegation_granted',
      module: 'evaluations',
      actor: { id: req.user.id, name: manager.name, role: manager.role },
      details: {
        delegationId: Number(result.insertId),
        vicePrincipalId: Number(vicePrincipal.id),
        vicePrincipalName: vicePrincipal.name,
        schoolId: Number(manager.schoolId),
        endsAt,
      },
    })
    await connection.commit()
    return res.status(201).json({ message: 'Acting Principal result-approval delegation granted.' })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}

export async function revokeResultApprovalDelegation(req, res, next) {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Provide a valid delegation ID.' })
  let connection
  let manager
  try {
    manager = await getDelegationManager(req)
    if (!manager?.schoolId) {
      return res.status(403).json({ message: 'Your Principal or School Admin account is not assigned to a school.' })
    }
    connection = await pool.getConnection()
    await connection.beginTransaction()
    await connection.execute('SELECT id FROM schools WHERE id = ? FOR UPDATE', [manager.schoolId])
    const [[delegation]] = await connection.execute(
      `SELECT id, vice_principal_id AS vicePrincipalId
       FROM principal_result_approval_delegations
       WHERE id = ? AND school_id = ? AND revoked_at IS NULL
       FOR UPDATE`,
      [req.params.id, manager.schoolId]
    )
    if (!delegation) {
      await connection.rollback()
      return res.status(404).json({ message: 'An active delegation with that ID was not found.' })
    }
    await connection.execute(
      `UPDATE principal_result_approval_delegations
       SET revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP()
       WHERE id = ? AND school_id = ? AND revoked_at IS NULL`,
      [req.user.id, delegation.id, manager.schoolId]
    )
    await recordActivity(connection, req, {
      action: 'result_approval.delegation_revoked',
      module: 'evaluations',
      actor: { id: req.user.id, name: manager.name, role: manager.role },
      details: {
        delegationId: Number(delegation.id),
        vicePrincipalId: Number(delegation.vicePrincipalId),
        schoolId: Number(manager.schoolId),
      },
    })
    await connection.commit()
    return res.json({ message: 'Acting Principal result-approval delegation revoked.' })
  } catch (error) {
    if (connection) await connection.rollback()
    return next(error)
  } finally {
    connection?.release()
  }
}
