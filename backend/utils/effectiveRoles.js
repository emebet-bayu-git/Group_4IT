import { pool } from '../config/db.js'
import { normalizeRole } from '../../shared/roles.js'

export { normalizeRole } from '../../shared/roles.js'

const rolePriority = [
  'Super Admin', 'School Admin', 'Principal', 'Vice Principal',
  'Supervisor', 'Registrar', 'Unit Leader', 'Teacher', 'Student',
]
const leadershipRoles = ['Principal', 'Vice Principal', 'Supervisor', 'Registrar', 'Unit Leader']

export function getAssignedRolesFromRows(primaryRoleValue, previousRoleValue, roleRows = []) {
  const primaryRole = normalizeRole(primaryRoleValue)
  const previousRole = normalizeRole(previousRoleValue)
  const roleNames = roleRows.map((row) => normalizeRole(typeof row === 'string' ? row : row?.role)).filter(Boolean)
  const hasAssignedLeadershipRole = roleNames.some((role) => role !== primaryRole && leadershipRoles.includes(role))
  const hasUnitLeaderRole = primaryRole === 'Unit Leader' || roleNames.includes('Unit Leader')
  const isTeacherUnitLeader = hasUnitLeaderRole
    && (primaryRole === 'Teacher' || (primaryRole === 'Unit Leader' && previousRole === 'Teacher'))
  const suppressBaseStaffRole = hasAssignedLeadershipRole
    && ['Teacher', 'Registrar'].includes(primaryRole)
    && !(primaryRole === 'Teacher' && hasUnitLeaderRole)
  const assignedRoles = new Set()

  if (primaryRole && !suppressBaseStaffRole) assignedRoles.add(primaryRole)
  for (const assignedRole of roleNames) {
    if (assignedRole === previousRole && assignedRole !== primaryRole) continue
    if (suppressBaseStaffRole && assignedRole === primaryRole) continue
    assignedRoles.add(assignedRole)
  }
  if (isTeacherUnitLeader) assignedRoles.add('Teacher')

  return [...assignedRoles].sort((left, right) => rolePriority.indexOf(left) - rolePriority.indexOf(right))
}

export async function getAssignedRoles(user, executor = pool) {
  const [rows] = await executor.execute(
    `SELECT account.role AS primaryRole, account.previous_role AS previousRole,
            assignedRole.role AS role
     FROM users account
     LEFT JOIN user_roles assignedRole
       ON assignedRole.user_id = account.id AND assignedRole.is_active = TRUE
     WHERE account.id = ? AND account.is_active = TRUE`,
    [user.id]
  )

  if (!rows.length) return []
  return getAssignedRolesFromRows(rows[0].primaryRole, rows[0].previousRole, rows)
}
