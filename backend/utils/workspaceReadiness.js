const systemAdminReadRoutesDuringStartup = new Set([
  '/admin/access',
  '/admin/school-admins',
  '/admin/system-overview',
  '/system-admin/status',
])

export function isSystemAdminReadRouteAvailableDuringStartup(method, path) {
  return method === 'GET' && systemAdminReadRoutesDuringStartup.has(path)
}
