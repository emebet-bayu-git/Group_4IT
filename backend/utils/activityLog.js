export async function recordActivity(executor, req, {
  action,
  module,
  details = {},
  actor = req.user,
}) {
  if (typeof action !== 'string' || !action || typeof module !== 'string' || !module) {
    throw new TypeError('An activity action and module are required.')
  }

  const actorId = Number.isSafeInteger(Number(actor?.id)) && Number(actor.id) > 0
    ? Number(actor.id)
    : null
  const actorName = typeof (actor?.name ?? actor?.full_name) === 'string'
    ? (actor.name ?? actor.full_name).trim().slice(0, 150) || null
    : null
  const actorRole = typeof actor?.role === 'string' ? actor.role.slice(0, 50) : null
  const ipAddress = typeof req?.ip === 'string' ? req.ip.slice(0, 45) : null

  await executor.execute(
    `INSERT INTO activity_logs
       (actor_id, actor_name, actor_role, ip_address, action, module, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [actorId, actorName, actorRole, ipAddress, action.slice(0, 120), module.slice(0, 60), JSON.stringify(details)]
  )
}
