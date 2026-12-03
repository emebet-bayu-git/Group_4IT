const roleNames = new Map([
  ['super admin', 'Super Admin'],
  ['system admin', 'Super Admin'],
  ['system administrator', 'Super Admin'],
  ['school admin', 'School Admin'],
  ['registrar', 'Registrar'],
  ['teacher', 'Teacher'],
  ['student', 'Student'],
  ['principal', 'Principal'],
  ['vice principal', 'Vice Principal'],
  ['supervisor', 'Supervisor'],
  ['unit leader', 'Unit Leader'],
])

export function normalizeRole(role) {
  if (typeof role !== 'string') return null
  const normalizedName = role.trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').toLowerCase()
  return roleNames.get(normalizedName) || null
}

export function hasMultipleAssignedRoles(assignedRoles) {
  return Array.isArray(assignedRoles) && assignedRoles.length > 1
}
