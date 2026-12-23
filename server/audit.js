function logAudit(db, { actorUserId = 'admin', actorRole = 'SUPER_ADMIN', action, entityType, entityId, before = null, after = null, reason = null, ipAddress = '127.0.0.1' }) {
  const stmt = db.prepare(`
    INSERT INTO audit_logs (actor_user_id, actor_role, action, entity_type, entity_id, before_json, after_json, reason, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    String(actorUserId),
    String(actorRole),
    action,
    entityType,
    Number(entityId) || 0,
    before ? JSON.stringify(before) : null,
    after ? JSON.stringify(after) : null,
    reason,
    ipAddress
  );
}

module.exports = { logAudit };
