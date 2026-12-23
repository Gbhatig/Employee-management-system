const { logAudit } = require('../audit');

const ADMS_STATUS_MAP = {
  '0': 'CHECK_IN',
  '1': 'CHECK_OUT',
  '2': 'BREAK_OUT',
  '3': 'BREAK_IN',
  '4': 'OT_IN',
  '5': 'OT_OUT'
};

const ADMS_VERIFY_MAP = {
  '0': 'PIN',
  '1': 'FINGERPRINT',
  '4': 'CARD',
  '15': 'FACE',
  '20': 'FACE_FINGERPRINT'
};

/**
 * Convert local device timestamp + timezone offset (e.g. '2026-10-05 09:05:00', '+05:30') to ISO UTC string.
 */
function toUtcIso(timestampStr, tzOffset = '+05:30') {
  if (!timestampStr) throw new Error('Missing punch timestamp');
  const trimmed = String(timestampStr).trim();
  // Already ISO with Z or explicit offset
  if (trimmed.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(trimmed)) {
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) throw new Error(`Invalid timestamp: ${trimmed}`);
    return d.toISOString();
  }
  const normalized = trimmed.replace(' ', 'T') + (tzOffset || '+05:30');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid local timestamp: ${trimmed}`);
  return d.toISOString();
}

/**
 * Ingest a single canonical punch with:
 * 1. Hard Ingestion Deduplication (UNIQUE device_serial_number + device_user_id + punch_time_utc) -> returns duplicate_hard=true (HTTP 200 OK)
 * 2. Soft Double-Tap Suppression (configurable debounce_seconds, default 180s) -> persists with ignored_duplicate_tap=1
 */
function ingestPunch(db, payload) {
  const company = db.prepare('SELECT * FROM companies LIMIT 1').get();
  const debounceSeconds = company ? Number(company.debounce_seconds ?? 180) : 180;

  const sourceType = payload.source_type || 'ADMS_PUSH';
  const deviceSerial = String(payload.device_serial_number || 'UNKNOWN').trim();
  const deviceUserId = String(payload.device_user_id || '').trim();
  const tzOffset = payload.terminal_timezone_offset || payload.device_timezone || '+05:30';
  const punchTimeUtc = toUtcIso(payload.punch_timestamp_utc || payload.punch_time_utc, tzOffset);
  const punchState = payload.punch_state || 'AUTO';
  const verifyMode = payload.verify_mode || 'FINGERPRINT';
  const sourceLogId = payload.source_log_id ? String(payload.source_log_id) : null;

  if (!deviceUserId) {
    throw new Error('device_user_id is required');
  }

  // Update terminal heartbeat if registered
  db.prepare(`
    UPDATE biometric_devices SET last_heartbeat_at = datetime('now') WHERE serial_number = ?
  `).run(deviceSerial);

  // Hard deduplication check
  const existingExact = db.prepare(`
    SELECT id FROM raw_punch_logs
    WHERE device_serial_number = ? AND device_user_id = ? AND punch_time_utc = ?
  `).get(deviceSerial, deviceUserId, punchTimeUtc);

  if (existingExact) {
    return {
      status: 'DUPLICATE_HARD',
      id: existingExact.id,
      ignored_duplicate_tap: false,
      message: 'Exact punch already ingested; acknowledged with HTTP 200 OK without duplicating.'
    };
  }

  // Resolve employee mapping
  const emp = db.prepare(`
    SELECT id FROM employees WHERE device_user_id = ? LIMIT 1
  `).get(deviceUserId);
  const employeeId = emp ? emp.id : null;

  // Soft double-tap suppression: check any non-ignored punch for same device_user_id within +/- debounceSeconds
  const punchMs = new Date(punchTimeUtc).getTime();
  const windowStartIso = new Date(punchMs - debounceSeconds * 1000).toISOString();
  const windowEndIso = new Date(punchMs + debounceSeconds * 1000).toISOString();

  const nearbyPunch = db.prepare(`
    SELECT id, punch_time_utc FROM raw_punch_logs
    WHERE device_user_id = ?
      AND ignored_duplicate_tap = 0
      AND punch_time_utc >= ?
      AND punch_time_utc <= ?
    LIMIT 1
  `).get(deviceUserId, windowStartIso, windowEndIso);

  const ignoredDuplicateTap = nearbyPunch ? 1 : 0;

  const insert = db.prepare(`
    INSERT INTO raw_punch_logs (
      source_type, device_serial_number, source_log_id, device_user_id,
      employee_id, punch_time_utc, device_timezone, punch_state,
      verify_mode, ignored_duplicate_tap, raw_payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = insert.run(
    sourceType,
    deviceSerial,
    sourceLogId,
    deviceUserId,
    employeeId,
    punchTimeUtc,
    tzOffset,
    punchState,
    verifyMode,
    ignoredDuplicateTap,
    JSON.stringify(payload)
  );

  return {
    status: ignoredDuplicateTap ? 'SOFT_DEBOUNCED' : 'INGESTED',
    id: Number(info.lastInsertRowid),
    employee_id: employeeId,
    punch_time_utc: punchTimeUtc,
    ignored_duplicate_tap: Boolean(ignoredDuplicateTap)
  };
}

function ingestBatch(db, payloads) {
  const results = {
    total: payloads.length,
    ingested: 0,
    soft_debounced: 0,
    hard_duplicates: 0,
    errors: [],
    records: []
  };

  // Sort chronologically so debouncing always preserves the earliest tap in a burst
  const sorted = [...payloads].sort((a, b) => {
    const ta = a.punch_timestamp_utc || a.punch_time_utc || '';
    const tb = b.punch_timestamp_utc || b.punch_time_utc || '';
    return ta.localeCompare(tb);
  });

  for (const item of sorted) {
    try {
      const res = ingestPunch(db, item);
      if (res.status === 'INGESTED') results.ingested++;
      else if (res.status === 'SOFT_DEBOUNCED') results.soft_debounced++;
      else if (res.status === 'DUPLICATE_HARD') results.hard_duplicates++;
      results.records.push(res);
    } catch (err) {
      results.errors.push({ item, error: err.message });
    }
  }
  return results;
}

/**
 * Parse ZKTeco ADMS / iClock ATTLOG raw body:
 * PIN\tYYYY-MM-DD HH:MM:SS\tStatus\tVerifyType\tWorkCode\tReserved\tReserved
 */
function parseAdmsAttlog(rawText, deviceSerial, tzOffset = '+05:30') {
  const lines = String(rawText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const payloads = [];
  lines.forEach((line, idx) => {
    const cols = line.split('\t').map(c => c.trim());
    if (cols.length < 2) return;
    const [pin, dtStr, status = '0', verify = '1'] = cols;
    payloads.push({
      source_type: 'ADMS_PUSH',
      device_serial_number: deviceSerial,
      source_log_id: `ADMS-${Date.now()}-${idx}`,
      device_user_id: pin,
      punch_timestamp_utc: toUtcIso(dtStr, tzOffset),
      terminal_timezone_offset: tzOffset,
      punch_state: ADMS_STATUS_MAP[status] || 'AUTO',
      verify_mode: ADMS_VERIFY_MAP[verify] || 'FINGERPRINT'
    });
  });
  return payloads;
}

/**
 * Parse offline USB/CSV/DAT file export
 */
function parseOfflineFile(content, deviceSerial = 'USB-IMPORT', tzOffset = '+05:30') {
  const lines = String(content || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const payloads = [];
  lines.forEach((line, idx) => {
    // Skip header line
    if (idx === 0 && /device_user_id|pin|emp/i.test(line)) return;
    const sep = line.includes('\t') ? '\t' : ',';
    const cols = line.split(sep).map(c => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 2) return;
    const [pin, dtStr, status = '0', verify = '1'] = cols;
    payloads.push({
      source_type: 'USB_IMPORT',
      device_serial_number: deviceSerial,
      source_log_id: `FILE-${idx + 1}`,
      device_user_id: pin,
      punch_timestamp_utc: toUtcIso(dtStr, tzOffset),
      terminal_timezone_offset: tzOffset,
      punch_state: ADMS_STATUS_MAP[status] || status || 'AUTO',
      verify_mode: ADMS_VERIFY_MAP[verify] || verify || 'FINGERPRINT'
    });
  });
  return payloads;
}

function enqueueTemplateDeletion(db, employee, actor = 'HR_ADMIN') {
  const devices = db.prepare('SELECT serial_number FROM biometric_devices WHERE is_active = 1').all();
  const stmt = db.prepare(`
    INSERT INTO device_commands (device_serial_number, command_type, payload, status)
    VALUES (?, 'DELETE_USER_TEMPLATE', ?, 'PENDING')
  `);
  const queued = [];
  for (const dev of devices) {
    const cmdPayload = `C:DEL_${employee.device_user_id}_${Date.now()}:DATA DELETE USERINFO PIN=${employee.device_user_id}`;
    const info = stmt.run(dev.serial_number, cmdPayload);
    queued.push({ id: Number(info.lastInsertRowid), device: dev.serial_number, payload: cmdPayload });
  }
  logAudit(db, {
    actorUserId: actor,
    action: 'QUEUE_TEMPLATE_PURGE',
    entityType: 'employee',
    entityId: employee.id,
    after: { device_user_id: employee.device_user_id, commands_queued: queued.length },
    reason: 'Offboarding automated biometric template purge'
  });
  return queued;
}

module.exports = {
  toUtcIso,
  ingestPunch,
  ingestBatch,
  parseAdmsAttlog,
  parseOfflineFile,
  enqueueTemplateDeletion
};
