/**
 * Attendance Processing & Exception Engine (Spec Section 4.2 & 4.3)
 * - Supports Fixed, Rotational, Overnight (Cross-Midnight), and Split shifts
 * - Supports First-In/Last-Out AND Strict In/Out Alternation
 * - Handles Unpaired Punches (MP), Late-In grace, Early-Going buffer, OT detection
 * - Handles Weekly-Off patterns (SUN, SAT_SUN, ALT_SAT_SUN), Holidays, Approved Leaves
 * - Handles Configurable Sandwich Policy
 * - Protects LOCKED payroll months from retroactive mutation
 */

const IST_OFFSET_MINS = 330; // +05:30 default

function parseTzOffsetMins(tzOffset = '+05:30') {
  const m = String(tzOffset).match(/^([+-])(\d{2}):(\d{2})$/);
  if (!m) return IST_OFFSET_MINS;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (parseInt(m[2], 10) * 60 + parseInt(m[3], 10));
}

function parseTimeToMins(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + (m || 0);
}

/**
 * Given a business date 'YYYY-MM-DD' and minutes offset from local midnight,
 * return UTC Date object.
 */
function localDateMinsToUtc(dateStr, minsFromMidnight, tzMins = IST_OFFSET_MINS) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const utcMs = Date.UTC(y, mo - 1, d, 0, 0, 0) + (minsFromMidnight - tzMins) * 60 * 1000;
  return new Date(utcMs);
}

function isWeeklyOff(dateStr, pattern = 'SUN') {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay(); // 0=Sun, 6=Sat
  if (pattern === 'SUN') return dow === 0;
  if (pattern === 'SAT_SUN') return dow === 0 || dow === 6;
  if (pattern === 'ALT_SAT_SUN') {
    if (dow === 0) return true;
    if (dow === 6) {
      const nth = Math.ceil(d / 7);
      return nth === 2 || nth === 4;
    }
    return false;
  }
  return dow === 0;
}

function enumerateDates(startDate, endDate) {
  const dates = [];
  const cur = new Date(startDate + 'T00:00:00Z');
  const end = new Date(endDate + 'T00:00:00Z');
  while (cur <= end) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

function processAttendanceForEmployeeDate(db, employee, shift, dateStr, company, holidaySet, approvedLeavesMap) {
  // Check if already locked by payroll run
  const existing = db.prepare(`
    SELECT * FROM attendance_daily_summaries WHERE employee_id = ? AND attendance_date = ?
  `).get(employee.id, dateStr);

  if (existing && existing.locked_by_payroll_run_id) {
    return { skipped: true, reason: 'LOCKED', summary: existing };
  }
  // Preserve manual regularization override unless forced
  if (existing && existing.is_manual_override) {
    return { skipped: true, reason: 'MANUAL_OVERRIDE', summary: existing };
  }

  // Mid-month joining or post-exit check
  if (dateStr < employee.date_of_joining || (employee.exit_date && dateStr > employee.exit_date)) {
    upsertSummary(db, {
      employee_id: employee.id,
      attendance_date: dateStr,
      shift_id: shift ? shift.id : null,
      first_in_utc: null,
      last_out_utc: null,
      total_worked_mins: 0,
      late_mins: 0,
      early_exit_mins: 0,
      overtime_mins: 0,
      status_code: 'A'
    });
    return { skipped: false, status_code: 'A', reason: 'OUTSIDE_EMPLOYMENT_DATES' };
  }

  // Approved leave takes precedence if present
  const leaveCode = approvedLeavesMap.get(dateStr);
  if (leaveCode) {
    upsertSummary(db, {
      employee_id: employee.id,
      attendance_date: dateStr,
      shift_id: shift ? shift.id : null,
      first_in_utc: null,
      last_out_utc: null,
      total_worked_mins: 0,
      late_mins: 0,
      early_exit_mins: 0,
      overtime_mins: 0,
      status_code: leaveCode
    });
    return { skipped: false, status_code: leaveCode };
  }

  const tzMins = IST_OFFSET_MINS;
  const startMins = parseTimeToMins(shift.start_time);
  let endMins = parseTimeToMins(shift.end_time);
  if (shift.crosses_midnight || endMins <= startMins) {
    endMins += 1440; // Next day
  }

  const windowStartUtc = localDateMinsToUtc(dateStr, startMins - (shift.capture_before_mins || 120), tzMins);
  const windowEndUtc = localDateMinsToUtc(dateStr, endMins + (shift.capture_after_mins || 240), tzMins);
  const shiftStartUtc = localDateMinsToUtc(dateStr, startMins, tzMins);
  const shiftEndUtc = localDateMinsToUtc(dateStr, endMins, tzMins);

  // Fetch non-debounced punches inside this shift's capture window
  const punches = db.prepare(`
    SELECT * FROM raw_punch_logs
    WHERE employee_id = ?
      AND ignored_duplicate_tap = 0
      AND punch_time_utc >= ?
      AND punch_time_utc <= ?
    ORDER BY punch_time_utc ASC
  `).all(employee.id, windowStartUtc.toISOString(), windowEndUtc.toISOString());

  if (punches.length === 0) {
    // Check holiday or weekly off
    let statusCode = 'A';
    if (holidaySet.has(dateStr)) statusCode = 'H';
    else if (isWeeklyOff(dateStr, employee.weekly_off_pattern)) statusCode = 'WO';
    else if (employee.attendance_exempt) statusCode = 'P';

    upsertSummary(db, {
      employee_id: employee.id,
      attendance_date: dateStr,
      shift_id: shift.id,
      first_in_utc: null,
      last_out_utc: null,
      total_worked_mins: 0,
      late_mins: 0,
      early_exit_mins: 0,
      overtime_mins: 0,
      status_code: statusCode
    });
    return { skipped: false, status_code: statusCode };
  }

  // Unpaired single punch -> Missed Punch (MP)
  if (punches.length === 1) {
    upsertSummary(db, {
      employee_id: employee.id,
      attendance_date: dateStr,
      shift_id: shift.id,
      first_in_utc: punches[0].punch_time_utc,
      last_out_utc: null,
      total_worked_mins: 0,
      late_mins: 0,
      early_exit_mins: 0,
      overtime_mins: 0,
      status_code: 'MP'
    });
    return { skipped: false, status_code: 'MP' };
  }

  let totalWorkedMins = 0;
  let firstInUtc = punches[0].punch_time_utc;
  let lastOutUtc = punches[punches.length - 1].punch_time_utc;
  let statusCode = 'P';

  if (shift.pairing_mode === 'STRICT_ALTERNATING') {
    if (punches.length % 2 !== 0) {
      upsertSummary(db, {
        employee_id: employee.id,
        attendance_date: dateStr,
        shift_id: shift.id,
        first_in_utc: firstInUtc,
        last_out_utc: lastOutUtc,
        total_worked_mins: 0,
        late_mins: 0,
        early_exit_mins: 0,
        overtime_mins: 0,
        status_code: 'MP'
      });
      return { skipped: false, status_code: 'MP' };
    }
    for (let i = 0; i < punches.length; i += 2) {
      const diffMs = new Date(punches[i + 1].punch_time_utc) - new Date(punches[i].punch_time_utc);
      totalWorkedMins += Math.max(0, Math.round(diffMs / 60000));
    }
  } else {
    // FIRST_IN_LAST_OUT
    const grossMins = Math.round((new Date(lastOutUtc) - new Date(firstInUtc)) / 60000);
    // Deduct fixed unpaid break only if worked longer than half-day threshold
    const breakDeduction = grossMins > (shift.half_day_min_mins || 240) ? (shift.unpaid_break_mins || 0) : 0;
    totalWorkedMins = Math.max(0, grossMins - breakDeduction);
  }

  // Late-In & Early-Exit calculation
  const rawLateMins = Math.round((new Date(firstInUtc) - shiftStartUtc) / 60000);
  const lateMins = rawLateMins > (shift.late_grace_mins || 15) ? rawLateMins : 0;

  const rawEarlyMins = Math.round((shiftEndUtc - new Date(lastOutUtc)) / 60000);
  const earlyExitMins = rawEarlyMins > (shift.early_exit_mins || 15) ? rawEarlyMins : 0;

  // Determine status code
  if (totalWorkedMins >= (shift.full_day_min_mins || 450)) {
    statusCode = 'P';
  } else if (totalWorkedMins >= (shift.half_day_min_mins || 240)) {
    statusCode = 'HD';
  } else {
    statusCode = 'A';
  }

  // Overtime detection
  const standardShiftMins = Math.round((shift.standard_hours || 8) * 60);
  const otGrace = shift.ot_grace_mins || 30;
  const maxDailyOtMins = Math.round((shift.max_daily_ot_hours || 4) * 60);
  let overtimeMins = 0;
  if (employee.ot_eligible && totalWorkedMins > standardShiftMins + otGrace) {
    overtimeMins = Math.min(totalWorkedMins - standardShiftMins, maxDailyOtMins);
    // Create/update pending OT approval record if not already approved/rejected
    const existingOt = db.prepare(`
      SELECT id, status FROM overtime_approvals WHERE employee_id = ? AND attendance_date = ?
    `).get(employee.id, dateStr);
    if (!existingOt) {
      db.prepare(`
        INSERT INTO overtime_approvals (employee_id, attendance_date, computed_ot_mins, approved_ot_mins, ot_multiplier, status)
        VALUES (?, ?, ?, 0, ?, 'PENDING')
      `).run(employee.id, dateStr, overtimeMins, company.ot_multiplier_default || 2.0);
    } else if (existingOt.status === 'PENDING') {
      db.prepare(`
        UPDATE overtime_approvals SET computed_ot_mins = ? WHERE id = ?
      `).run(overtimeMins, existingOt.id);
    }
  }

  upsertSummary(db, {
    employee_id: employee.id,
    attendance_date: dateStr,
    shift_id: shift.id,
    first_in_utc: firstInUtc,
    last_out_utc: lastOutUtc,
    total_worked_mins: totalWorkedMins,
    late_mins: lateMins,
    early_exit_mins: earlyExitMins,
    overtime_mins: overtimeMins,
    status_code: statusCode
  });

  return { skipped: false, status_code: statusCode, total_worked_mins: totalWorkedMins, overtime_mins: overtimeMins };
}

function upsertSummary(db, data) {
  db.prepare(`
    INSERT INTO attendance_daily_summaries (
      employee_id, attendance_date, shift_id, first_in_utc, last_out_utc,
      total_worked_mins, late_mins, early_exit_mins, overtime_mins, status_code
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(employee_id, attendance_date) DO UPDATE SET
      shift_id = excluded.shift_id,
      first_in_utc = excluded.first_in_utc,
      last_out_utc = excluded.last_out_utc,
      total_worked_mins = excluded.total_worked_mins,
      late_mins = excluded.late_mins,
      early_exit_mins = excluded.early_exit_mins,
      overtime_mins = excluded.overtime_mins,
      status_code = excluded.status_code
  `).run(
    data.employee_id,
    data.attendance_date,
    data.shift_id,
    data.first_in_utc,
    data.last_out_utc,
    data.total_worked_mins,
    data.late_mins,
    data.early_exit_mins,
    data.overtime_mins,
    data.status_code
  );
}

/**
 * Apply Configurable Sandwich Policy:
 * If employee is A or LWP on both the working day before and after a WO/H block,
 * reclassify intervening WO/H days as A.
 */
function applySandwichPolicy(db, employeeId, startDate, endDate) {
  const rows = db.prepare(`
    SELECT * FROM attendance_daily_summaries
    WHERE employee_id = ? AND attendance_date >= ? AND attendance_date <= ?
    ORDER BY attendance_date ASC
  `).all(employeeId, startDate, endDate);

  let reclassified = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].status_code !== 'WO' && rows[i].status_code !== 'H') continue;
    if (rows[i].locked_by_payroll_run_id) continue;

    // Find previous non-(WO/H) day
    let prevIdx = i - 1;
    while (prevIdx >= 0 && (rows[prevIdx].status_code === 'WO' || rows[prevIdx].status_code === 'H')) prevIdx--;
    // Find next non-(WO/H) day
    let nextIdx = i + 1;
    while (nextIdx < rows.length && (rows[nextIdx].status_code === 'WO' || rows[nextIdx].status_code === 'H')) nextIdx++;

    if (prevIdx >= 0 && nextIdx < rows.length) {
      const prevStatus = rows[prevIdx].status_code;
      const nextStatus = rows[nextIdx].status_code;
      if ((prevStatus === 'A' || prevStatus === 'LWP') && (nextStatus === 'A' || nextStatus === 'LWP')) {
        db.prepare(`
          UPDATE attendance_daily_summaries
          SET status_code = 'A', override_reason = 'Sandwich Policy Applied'
          WHERE id = ?
        `).run(rows[i].id);
        reclassified++;
      }
    }
  }
  return reclassified;
}

function processAttendanceRange(db, startDate, endDate, employeeIdFilter = null) {
  const company = db.prepare('SELECT * FROM companies LIMIT 1').get();
  const holidays = db.prepare('SELECT holiday_date FROM holidays WHERE holiday_date >= ? AND holiday_date <= ?').all(startDate, endDate);
  const holidaySet = new Set(holidays.map(h => h.holiday_date));

  const shiftsMap = new Map();
  for (const s of db.prepare('SELECT * FROM shifts').all()) {
    shiftsMap.set(s.id, s);
  }
  const defaultShift = shiftsMap.values().next().value;

  const employees = employeeIdFilter
    ? db.prepare('SELECT * FROM employees WHERE id = ?').all(employeeIdFilter)
    : db.prepare("SELECT * FROM employees WHERE status != 'SUSPENDED'").all();

  const dates = enumerateDates(startDate, endDate);
  let processed = 0;
  let skippedLocked = 0;
  let sandwichReclassified = 0;

  for (const emp of employees) {
    const shift = shiftsMap.get(emp.shift_id) || defaultShift;
    // Fetch approved leaves for this employee in range
    const approvedLeaves = db.prepare(`
      SELECT lr.from_date, lr.to_date, lt.code
      FROM leave_requests lr
      JOIN leave_types lt ON lt.id = lr.leave_type_id
      WHERE lr.employee_id = ? AND lr.status = 'APPROVED'
        AND lr.to_date >= ? AND lr.from_date <= ?
    `).all(emp.id, startDate, endDate);

    const approvedLeavesMap = new Map();
    for (const lr of approvedLeaves) {
      for (const d of enumerateDates(lr.from_date, lr.to_date)) {
        approvedLeavesMap.set(d, lr.code);
      }
    }

    for (const d of dates) {
      const res = processAttendanceForEmployeeDate(db, emp, shift, d, company, holidaySet, approvedLeavesMap);
      if (res.skipped && res.reason === 'LOCKED') skippedLocked++;
      else processed++;
    }

    if (company && company.sandwich_policy_enabled) {
      sandwichReclassified += applySandwichPolicy(db, emp.id, startDate, endDate);
    }
  }

  return { processed, skippedLocked, sandwichReclassified, datesCount: dates.length, employeesCount: employees.length };
}

module.exports = {
  isWeeklyOff,
  enumerateDates,
  processAttendanceForEmployeeDate,
  processAttendanceRange,
  applySandwichPolicy
};
