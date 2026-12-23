const { logAudit } = require('../audit');
const { enumerateDates } = require('./attendanceEngine');

/**
 * Double-Entry Leave Balance Accounting (Spec Section 4.4)
 * Current Available Balance = Opening + SUM(Accruals) + SUM(Adjustments) - SUM(Availed) - SUM(Encashments) - SUM(Lapsed)
 * Stored as signed units in append-only leave_transactions table.
 */
function getEmployeeLeaveBalances(db, employeeId) {
  const rows = db.prepare(`
    SELECT
      lt.id AS leave_type_id,
      lt.code,
      lt.name,
      lt.is_paid,
      lt.annual_limit,
      lt.max_carry_forward,
      COALESCE(SUM(CASE WHEN t.transaction_type = 'OPENING' THEN t.units ELSE 0 END), 0) AS opening,
      COALESCE(SUM(CASE WHEN t.transaction_type = 'ACCRUAL' THEN t.units ELSE 0 END), 0) AS accruals,
      COALESCE(SUM(CASE WHEN t.transaction_type = 'ADJUSTMENT' THEN t.units ELSE 0 END), 0) AS adjustments,
      COALESCE(SUM(CASE WHEN t.transaction_type = 'AVAILED' THEN ABS(t.units) ELSE 0 END), 0) AS availed,
      COALESCE(SUM(CASE WHEN t.transaction_type = 'ENCASHMENT' THEN ABS(t.units) ELSE 0 END), 0) AS encashed,
      COALESCE(SUM(CASE WHEN t.transaction_type = 'LAPSED' THEN ABS(t.units) ELSE 0 END), 0) AS lapsed,
      COALESCE(SUM(t.units), 0) AS available_balance
    FROM leave_types lt
    LEFT JOIN leave_transactions t
      ON t.leave_type_id = lt.id AND t.employee_id = ?
    GROUP BY lt.id
    ORDER BY lt.id ASC
  `).all(employeeId);

  return rows.map(r => ({
    ...r,
    available_balance: Math.round(Number(r.available_balance) * 100) / 100
  }));
}

function appendLeaveTransaction(db, { employeeId, leaveTypeId, transactionType, units, referenceId = null, notes = '' }) {
  const signedUnits = ['AVAILED', 'ENCASHMENT', 'LAPSED'].includes(transactionType)
    ? -Math.abs(Number(units))
    : Number(units);

  const info = db.prepare(`
    INSERT INTO leave_transactions (employee_id, leave_type_id, transaction_type, units, reference_id, notes)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(employeeId, leaveTypeId, transactionType, signedUnits, referenceId, notes);

  return Number(info.lastInsertRowid);
}

function approveLeaveRequest(db, requestId, approverId = null, actorUserId = 'supervisor', actorRole = 'SUPERVISOR') {
  const req = db.prepare(`
    SELECT lr.*, lt.code AS leave_code, lt.is_paid
    FROM leave_requests lr
    JOIN leave_types lt ON lt.id = lr.leave_type_id
    WHERE lr.id = ?
  `).get(requestId);

  if (!req) throw new Error('Leave request not found');
  if (req.status !== 'PENDING') throw new Error(`Leave request is already ${req.status}`);

  // Check if any date in range is locked by payroll
  const dates = enumerateDates(req.from_date, req.to_date);
  for (const d of dates) {
    const locked = db.prepare(`
      SELECT locked_by_payroll_run_id FROM attendance_daily_summaries
      WHERE employee_id = ? AND attendance_date = ? AND locked_by_payroll_run_id IS NOT NULL
    `).get(req.employee_id, d);
    if (locked) {
      throw new Error(`Cannot approve leave for ${d}: month is LOCKED by Payroll Run #${locked.locked_by_payroll_run_id}`);
    }
  }

  // Check balance for paid leave types (except LWP)
  if (req.leave_code !== 'LWP') {
    const balances = getEmployeeLeaveBalances(db, req.employee_id);
    const bal = balances.find(b => b.leave_type_id === req.leave_type_id);
    if (!bal || bal.available_balance < req.days_count) {
      throw new Error(`Insufficient ${req.leave_code} balance (available: ${bal ? bal.available_balance : 0}, requested: ${req.days_count})`);
    }
  }

  // Update request
  db.prepare(`
    UPDATE leave_requests
    SET status = 'APPROVED', approver_id = ?, approved_at = datetime('now')
    WHERE id = ?
  `).run(approverId, requestId);

  // Append double-entry ledger transaction
  appendLeaveTransaction(db, {
    employeeId: req.employee_id,
    leaveTypeId: req.leave_type_id,
    transactionType: 'AVAILED',
    units: req.days_count,
    referenceId: requestId,
    notes: `Approved ${req.leave_code} (${req.from_date} to ${req.to_date})`
  });

  // Update attendance_daily_summaries for those dates
  for (const d of dates) {
    db.prepare(`
      INSERT INTO attendance_daily_summaries (employee_id, attendance_date, status_code, is_manual_override, override_reason)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(employee_id, attendance_date) DO UPDATE SET
        status_code = excluded.status_code,
        is_manual_override = 1,
        override_reason = excluded.override_reason
    `).run(req.employee_id, d, req.leave_code, `Approved Leave #${requestId}`);
  }

  logAudit(db, {
    actorUserId,
    actorRole,
    action: 'APPROVE_LEAVE',
    entityType: 'leave_request',
    entityId: requestId,
    before: { status: 'PENDING' },
    after: { status: 'APPROVED', days_count: req.days_count, leave_code: req.leave_code },
    reason: req.reason
  });

  return { approved: true, requestId, dates };
}

module.exports = {
  getEmployeeLeaveBalances,
  appendLeaveTransaction,
  approveLeaveRequest
};
