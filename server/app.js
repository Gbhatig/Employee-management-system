const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const cors = require('cors');
const multer = require('multer');

const { encryptAES256 } = require('./crypto');
const { logAudit } = require('./audit');
const { ingestBatch, parseAdmsAttlog, parseOfflineFile, enqueueTemplateDeletion } = require('./engines/ingestionEngine');
const { processAttendanceRange } = require('./engines/attendanceEngine');
const { getEmployeeLeaveBalances, appendLeaveTransaction, approveLeaveRequest } = require('./engines/leaveEngine');
const { runPayrollCalculation, transitionPayrollState, getMonthBounds, getQuarterlyApprovedOtHours } = require('./engines/payrollEngine');
const { generatePayslipPdfBuffer } = require('./engines/pdfGenerator');
const { generateBankPayoutCsv, generateWageRegisterCsv, generateMusterRollCsv, generateAccountingJournalCsv } = require('./engines/exportGenerator');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

function requireRoles(...allowedRoles) {
  return (req, res, next) => {
    const role = (req.headers['x-user-role'] || 'SUPER_ADMIN').toUpperCase();
    if (role === 'SUPER_ADMIN' || allowedRoles.includes(role)) {
      req.actorRole = role;
      req.actorUserId = req.headers['x-user-id'] || role.toLowerCase();
      return next();
    }
    return res.status(403).json({
      error: `Access denied for role ${role}. Required: ${allowedRoles.join(', ')}`
    });
  };
}

function createApp(db) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));
  app.use('/iclock', express.text({ type: '*/*', limit: '5mb' }));

  // Attach actor context on all requests
  app.use((req, _res, next) => {
    req.actorRole = (req.headers['x-user-role'] || 'SUPER_ADMIN').toUpperCase();
    req.actorUserId = req.headers['x-user-id'] || 'admin';
    next();
  });

  // =========================================================================
  // 1. ZKTECO ADMS / ICLOCK HTTP PUSH PROTOCOL (Spec Section 3)
  // =========================================================================
  app.get('/iclock/cdata', (req, res) => {
    const sn = String(req.query.SN || '').trim();
    if (sn) {
      db.prepare("UPDATE biometric_devices SET last_heartbeat_at = datetime('now') WHERE serial_number = ?").run(sn);
    }
    res.set('X-Server-Time-UTC', new Date().toISOString());
    res.type('text/plain').send(
      `GET OPTION FROM: ${sn}\nATTLOGStamp=0\nOPERLOGStamp=0\nErrorDelay=30\nDelay=10\nTransTimes=00:00;14:05\nTransInterval=1\nRealtime=1\nTimeZone=330\n`
    );
  });

  app.post('/iclock/cdata', (req, res) => {
    const sn = String(req.query.SN || 'UNKNOWN').trim();
    const table = String(req.query.table || 'ATTLOG').toUpperCase();
    const device = db.prepare('SELECT timezone_offset FROM biometric_devices WHERE serial_number = ?').get(sn);
    const tzOffset = device ? device.timezone_offset : '+05:30';

    if (table === 'ATTLOG') {
      const payloads = parseAdmsAttlog(req.body, sn, tzOffset);
      const result = ingestBatch(db, payloads);
      res.set('X-Server-Time-UTC', new Date().toISOString());
      return res.status(200).type('text/plain').send(`OK: ${result.total}`);
    }
    return res.status(200).type('text/plain').send('OK');
  });

  app.get('/iclock/getrequest', (req, res) => {
    const sn = String(req.query.SN || '').trim();
    if (!sn) return res.type('text/plain').send('OK');
    db.prepare("UPDATE biometric_devices SET last_heartbeat_at = datetime('now') WHERE serial_number = ?").run(sn);

    const cmds = db.prepare(`
      SELECT id, payload FROM device_commands
      WHERE device_serial_number = ? AND status = 'PENDING'
      ORDER BY id ASC LIMIT 10
    `).all(sn);

    if (cmds.length === 0) return res.type('text/plain').send('OK');

    const updateStmt = db.prepare("UPDATE device_commands SET status = 'SENT' WHERE id = ?");
    for (const c of cmds) updateStmt.run(c.id);

    return res.type('text/plain').send(cmds.map(c => c.payload).join('\n'));
  });

  app.post('/iclock/devicecmd', (req, res) => {
    const sn = String(req.query.SN || '').trim();
    if (sn) {
      db.prepare("UPDATE device_commands SET status = 'ACKED', acked_at = datetime('now') WHERE device_serial_number = ? AND status = 'SENT'").run(sn);
    }
    return res.type('text/plain').send('OK');
  });

  // =========================================================================
  // 2. DASHBOARD & METADATA
  // =========================================================================
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, server_time_utc: new Date().toISOString() });
  });

  app.get('/api/dashboard', (_req, res) => {
    const company = db.prepare('SELECT * FROM companies LIMIT 1').get();
    const activeEmployees = db.prepare("SELECT COUNT(*) AS cnt FROM employees WHERE status = 'ACTIVE'").get().cnt;
    const totalEmployees = db.prepare('SELECT COUNT(*) AS cnt FROM employees').get().cnt;
    const devices = db.prepare('SELECT * FROM biometric_devices').all();

    const nowMs = Date.now();
    let onlineDevices = 0;
    let offlineAlerts = 0;
    for (const d of devices) {
      const hbMs = d.last_heartbeat_at ? new Date(d.last_heartbeat_at).getTime() : 0;
      const diffMins = (nowMs - hbMs) / 60000;
      if (diffMins <= 30) onlineDevices++;
      else offlineAlerts++;
    }

    const pendingLeaves = db.prepare("SELECT COUNT(*) AS cnt FROM leave_requests WHERE status = 'PENDING'").get().cnt;
    const pendingRegs = db.prepare("SELECT COUNT(*) AS cnt FROM regularization_requests WHERE status = 'PENDING'").get().cnt;
    const pendingOt = db.prepare("SELECT COUNT(*) AS cnt FROM overtime_approvals WHERE status = 'PENDING'").get().cnt;
    const unresolvedMp = db.prepare("SELECT COUNT(*) AS cnt FROM attendance_daily_summaries WHERE status_code = 'MP'").get().cnt;
    const totalRawPunches = db.prepare('SELECT COUNT(*) AS cnt FROM raw_punch_logs').get().cnt;
    const debouncedPunches = db.prepare('SELECT COUNT(*) AS cnt FROM raw_punch_logs WHERE ignored_duplicate_tap = 1').get().cnt;
    const latestRun = db.prepare('SELECT * FROM payroll_runs ORDER BY period_year DESC, period_month DESC LIMIT 1').get();
    const recentPunches = db.prepare(`
      SELECT r.*, e.full_name, e.emp_code
      FROM raw_punch_logs r
      LEFT JOIN employees e ON e.id = r.employee_id
      ORDER BY r.id DESC LIMIT 8
    `).all();

    // Status distribution for latest attendance date
    const latestDateRow = db.prepare('SELECT MAX(attendance_date) AS d FROM attendance_daily_summaries').get();
    const latestDate = latestDateRow ? latestDateRow.d : null;
    const todayBreakdown = latestDate
      ? db.prepare(`
          SELECT status_code, COUNT(*) AS cnt
          FROM attendance_daily_summaries
          WHERE attendance_date = ?
          GROUP BY status_code
        `).all(latestDate)
      : [];

    res.json({
      company,
      kpis: {
        activeEmployees,
        totalEmployees,
        onlineDevices,
        totalDevices: devices.length,
        offlineAlerts,
        pendingLeaves,
        pendingRegs,
        pendingOt,
        unresolvedMp,
        totalRawPunches,
        debouncedPunches
      },
      latestRun,
      latestDate,
      todayBreakdown,
      recentPunches
    });
  });

  app.get('/api/meta', (_req, res) => {
    res.json({
      company: db.prepare('SELECT * FROM companies LIMIT 1').get(),
      locations: db.prepare('SELECT * FROM locations ORDER BY id ASC').all(),
      departments: db.prepare('SELECT * FROM departments ORDER BY id ASC').all(),
      shifts: db.prepare('SELECT * FROM shifts ORDER BY id ASC').all(),
      holidays: db.prepare('SELECT * FROM holidays ORDER BY holiday_date ASC').all(),
      leaveTypes: db.prepare('SELECT * FROM leave_types ORDER BY id ASC').all()
    });
  });

  app.put('/api/company', requireRoles('HR_MANAGER', 'PAYROLL_OFFICER'), (req, res) => {
    const company = db.prepare('SELECT * FROM companies LIMIT 1').get();
    const b = req.body || {};
    db.prepare(`
      UPDATE companies SET
        name = ?,
        payroll_divisor_default = ?,
        ot_multiplier_default = ?,
        debounce_seconds = ?,
        late_marks_per_half_day = ?,
        sandwich_policy_enabled = ?,
        epf_wage_ceiling = ?,
        esi_wage_ceiling = ?,
        esi_disability_ceiling = ?,
        esi_daily_exempt_limit = ?,
        quarterly_ot_cap_hours = ?,
        wage_50_percent_rule_enabled = ?
      WHERE id = ?
    `).run(
      b.name ?? company.name,
      b.payroll_divisor_default ?? company.payroll_divisor_default,
      Number(b.ot_multiplier_default ?? company.ot_multiplier_default),
      Number(b.debounce_seconds ?? company.debounce_seconds),
      Number(b.late_marks_per_half_day ?? company.late_marks_per_half_day),
      b.sandwich_policy_enabled ? 1 : 0,
      Number(b.epf_wage_ceiling ?? company.epf_wage_ceiling),
      Number(b.esi_wage_ceiling ?? company.esi_wage_ceiling),
      Number(b.esi_disability_ceiling ?? company.esi_disability_ceiling),
      Number(b.esi_daily_exempt_limit ?? company.esi_daily_exempt_limit),
      Number(b.quarterly_ot_cap_hours ?? company.quarterly_ot_cap_hours),
      b.wage_50_percent_rule_enabled !== undefined ? (b.wage_50_percent_rule_enabled ? 1 : 0) : company.wage_50_percent_rule_enabled,
      company.id
    );
    const updated = db.prepare('SELECT * FROM companies WHERE id = ?').get(company.id);
    logAudit(db, {
      actorUserId: req.actorUserId,
      actorRole: req.actorRole,
      action: 'UPDATE_COMPANY_SETTINGS',
      entityType: 'company',
      entityId: company.id,
      before: company,
      after: updated
    });
    res.json(updated);
  });

  // =========================================================================
  // 3. BIOMETRIC DEVICES & INGESTION PIPELINE
  // =========================================================================
  app.get('/api/devices', (_req, res) => {
    const devices = db.prepare(`
      SELECT bd.*, l.name AS location_name
      FROM biometric_devices bd
      LEFT JOIN locations l ON l.id = bd.location_id
      ORDER BY bd.id ASC
    `).all();
    const nowMs = Date.now();
    res.json(devices.map(d => {
      const hbMs = d.last_heartbeat_at ? new Date(d.last_heartbeat_at).getTime() : 0;
      const minutesSinceHeartbeat = hbMs ? Math.round((nowMs - hbMs) / 60000) : null;
      return {
        ...d,
        minutes_since_heartbeat: minutesSinceHeartbeat,
        health_status: minutesSinceHeartbeat !== null && minutesSinceHeartbeat <= 30 ? 'ONLINE' : 'OFFLINE_ALERT'
      };
    }));
  });

  app.post('/api/devices', requireRoles('HR_MANAGER'), (req, res) => {
    try {
      const b = req.body || {};
      const loc = db.prepare('SELECT id FROM locations LIMIT 1').get();
      const info = db.prepare(`
        INSERT INTO biometric_devices (location_id, serial_number, name, protocol_type, ip_address, comm_port, firmware_version, timezone_offset, last_heartbeat_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `).run(
        b.location_id || loc.id,
        b.serial_number,
        b.name,
        b.protocol_type || 'ADMS_PUSH',
        b.ip_address || '192.168.1.100',
        Number(b.comm_port || 4370),
        b.firmware_version || 'Ver 6.60',
        b.timezone_offset || '+05:30'
      );
      res.status(201).json(db.prepare('SELECT * FROM biometric_devices WHERE id = ?').get(info.lastInsertRowid));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/devices/:sn/heartbeat', (req, res) => {
    db.prepare("UPDATE biometric_devices SET last_heartbeat_at = datetime('now') WHERE serial_number = ?").run(req.params.sn);
    res.json({ ok: true, serial_number: req.params.sn, synced_at_utc: new Date().toISOString() });
  });

  app.get('/api/device-commands', (_req, res) => {
    res.json(db.prepare('SELECT * FROM device_commands ORDER BY id DESC LIMIT 50').all());
  });

  app.get('/api/punches', (req, res) => {
    const limit = Math.min(200, Number(req.query.limit || 100));
    const onlyActive = req.query.hide_debounced === 'true';
    const sql = `
      SELECT r.*, e.emp_code, e.full_name
      FROM raw_punch_logs r
      LEFT JOIN employees e ON e.id = r.employee_id
      ${onlyActive ? 'WHERE r.ignored_duplicate_tap = 0' : ''}
      ORDER BY r.punch_time_utc DESC, r.id DESC
      LIMIT ?
    `;
    res.json(db.prepare(sql).all(limit));
  });

  app.post('/api/ingestion/punches', (req, res) => {
    try {
      const payloads = Array.isArray(req.body) ? req.body : (req.body.punches || [req.body]);
      const result = ingestBatch(db, payloads);
      res.status(200).json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/ingestion/file', upload.single('file'), (req, res) => {
    try {
      const content = req.file ? req.file.buffer.toString('utf8') : (req.body.content || '');
      const deviceSerial = req.body.device_serial_number || 'USB-IMPORT';
      const payloads = parseOfflineFile(content, deviceSerial);
      const result = ingestBatch(db, payloads);
      res.status(200).json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // =========================================================================
  // 4. EMPLOYEE MASTER, VERSIONED SALARIES & OFFBOARDING
  // =========================================================================
  app.get('/api/employees', (_req, res) => {
    const rows = db.prepare(`
      SELECT e.*, d.name AS department_name, l.name AS location_name, s.code AS shift_code, s.name AS shift_name,
             sal.monthly_gross, sal.basic_amount, sal.da_amount, sal.hra_amount, sal.conveyance_amount,
             sal.special_allowance, sal.daily_rate, sal.hourly_rate, sal.pf_applicable, sal.esi_applicable,
             sal.pt_amount, sal.tds_monthly, sal.advance_recovery_monthly
      FROM employees e
      LEFT JOIN departments d ON d.id = e.dept_id
      LEFT JOIN locations l ON l.id = e.location_id
      LEFT JOIN shifts s ON s.id = e.shift_id
      LEFT JOIN employee_salary_structures sal ON sal.id = (
        SELECT id FROM employee_salary_structures
        WHERE employee_id = e.id AND effective_to IS NULL
        ORDER BY effective_from DESC LIMIT 1
      )
      ORDER BY e.emp_code ASC
    `).all();
    // Never expose encrypted bank ciphertext raw; expose masked last4 only
    res.json(rows.map(({ bank_account_enc, ...rest }) => ({
      ...rest,
      bank_account_masked: rest.bank_account_last4 ? `XXXXXXXX${rest.bank_account_last4}` : '—'
    })));
  });

  app.post('/api/employees', requireRoles('HR_MANAGER'), (req, res) => {
    try {
      const b = req.body || {};
      const company = db.prepare('SELECT id FROM companies LIMIT 1').get();
      const rawAcct = String(b.bank_account_number || '').trim();
      const encAcct = rawAcct ? encryptAES256(rawAcct) : null;
      const last4 = rawAcct ? rawAcct.slice(-4) : null;

      const info = db.prepare(`
        INSERT INTO employees (
          company_id, emp_code, device_user_id, full_name, work_email, mobile_contact,
          designation, cost_center, dept_id, location_id, shift_id, weekly_off_pattern,
          employment_type, pay_model, status, date_of_joining, ot_eligible,
          is_disabled_certified, alt_auth_mode, bank_account_enc, bank_account_last4,
          bank_ifsc, payment_mode, tax_id_masked, nominee_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        company.id,
        b.emp_code,
        String(b.device_user_id),
        b.full_name,
        b.work_email || '',
        b.mobile_contact || '',
        b.designation || 'Staff',
        b.cost_center || 'CC-01',
        b.dept_id || null,
        b.location_id || null,
        b.shift_id || 1,
        b.weekly_off_pattern || 'SUN',
        b.employment_type || 'PERMANENT',
        b.pay_model || 'SALARIED',
        b.date_of_joining || new Date().toISOString().slice(0, 10),
        b.ot_eligible !== undefined ? (b.ot_eligible ? 1 : 0) : 1,
        b.is_disabled_certified ? 1 : 0,
        b.alt_auth_mode || 'FINGERPRINT',
        encAcct,
        last4,
        b.bank_ifsc || '',
        b.payment_mode || 'BANK_TRANSFER',
        b.tax_id_masked || '',
        b.nominee_name || ''
      );
      const empId = Number(info.lastInsertRowid);

      // Initial effective-dated salary structure
      const monthlyGross = Number(b.monthly_gross || 25000);
      const basic = Number(b.basic_amount ?? Math.round(monthlyGross * 0.5));
      const da = Number(b.da_amount || 0);
      const hra = Number(b.hra_amount ?? Math.round(monthlyGross * 0.25));
      const conv = Number(b.conveyance_amount || 0);
      const special = Number(b.special_allowance ?? Math.max(0, monthlyGross - basic - da - hra - conv));
      const dailyRate = Number(b.daily_rate ?? (monthlyGross / 26).toFixed(2));
      const hourlyRate = Number(b.hourly_rate ?? (dailyRate / 8).toFixed(2));

      db.prepare(`
        INSERT INTO employee_salary_structures (
          employee_id, effective_from, effective_to, monthly_gross, basic_amount, da_amount,
          hra_amount, conveyance_amount, special_allowance, daily_rate, hourly_rate,
          pf_applicable, esi_applicable, pt_applicable, pt_amount, tds_monthly, advance_recovery_monthly
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(
        empId,
        b.date_of_joining || new Date().toISOString().slice(0, 10),
        monthlyGross, basic, da, hra, conv, special, dailyRate, hourlyRate,
        b.pf_applicable !== undefined ? (b.pf_applicable ? 1 : 0) : 1,
        b.esi_applicable !== undefined ? (b.esi_applicable ? 1 : 0) : 1,
        Number(b.pt_amount ?? 200),
        Number(b.tds_monthly || 0),
        Number(b.advance_recovery_monthly || 0)
      );

      // Initialize empty/standard leave balances
      const leaveTypes = db.prepare("SELECT id, code, annual_limit FROM leave_types WHERE code IN ('CL', 'SL', 'EL')").all();
      for (const lt of leaveTypes) {
        appendLeaveTransaction(db, {
          employeeId: empId,
          leaveTypeId: lt.id,
          transactionType: 'OPENING',
          units: lt.annual_limit,
          notes: 'Onboarding Opening Allocation'
        });
      }

      logAudit(db, {
        actorUserId: req.actorUserId,
        actorRole: req.actorRole,
        action: 'CREATE_EMPLOYEE',
        entityType: 'employee',
        entityId: empId,
        after: { emp_code: b.emp_code, device_user_id: b.device_user_id, full_name: b.full_name }
      });

      res.status(201).json({ id: empId, emp_code: b.emp_code });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/employees/:id/details', (req, res) => {
    try {
      const empId = Number(req.params.id);
      const empRow = db.prepare(`
        SELECT e.*, d.name AS department_name, l.name AS location_name, l.state_code AS location_state,
               s.code AS shift_code, s.name AS shift_name, s.start_time AS shift_start_time,
               s.end_time AS shift_end_time, s.standard_hours AS shift_standard_hours,
               s.crosses_midnight AS shift_crosses_midnight,
               sal.monthly_gross, sal.basic_amount, sal.da_amount, sal.hra_amount, sal.conveyance_amount,
               sal.special_allowance, sal.daily_rate, sal.hourly_rate, sal.pf_applicable, sal.esi_applicable,
               sal.pt_applicable, sal.pt_amount, sal.tds_monthly, sal.lwf_monthly,
               sal.advance_recovery_monthly, sal.loan_emi_monthly
        FROM employees e
        LEFT JOIN departments d ON d.id = e.dept_id
        LEFT JOIN locations l ON l.id = e.location_id
        LEFT JOIN shifts s ON s.id = e.shift_id
        LEFT JOIN employee_salary_structures sal ON sal.id = (
          SELECT id FROM employee_salary_structures
          WHERE employee_id = e.id AND effective_to IS NULL
          ORDER BY effective_from DESC LIMIT 1
        )
        WHERE e.id = ?
      `).get(empId);

      if (!empRow) return res.status(404).json({ error: 'Employee not found' });

      const { bank_account_enc, ...employeeSafe } = empRow;
      const employee = {
        ...employeeSafe,
        bank_account_masked: employeeSafe.bank_account_last4 ? `XXXXXXXX${employeeSafe.bank_account_last4}` : '—'
      };

      // Distinct months with attendance data for this employee (plus global fallback)
      const monthRows = db.prepare(`
        SELECT DISTINCT substr(attendance_date, 1, 7) AS ym
        FROM attendance_daily_summaries
        WHERE employee_id = ?
        ORDER BY ym DESC
      `).all(empId);

      let year = req.query.year ? Number(req.query.year) : null;
      let month = req.query.month ? Number(req.query.month) : null;

      if (!year || !month) {
        if (monthRows.length > 0) {
          const [y, m] = monthRows[0].ym.split('-').map(Number);
          year = y;
          month = m;
        } else {
          const latestGlobal = db.prepare('SELECT MAX(attendance_date) AS d FROM attendance_daily_summaries').get();
          if (latestGlobal && latestGlobal.d) {
            const [y, m] = latestGlobal.d.split('-').map(Number);
            year = y;
            month = m;
          } else {
            const now = new Date();
            year = now.getUTCFullYear();
            month = now.getUTCMonth() + 1;
          }
        }
      }

      const { startDate, endDate } = getMonthBounds(year, month);

      const attendanceRecords = db.prepare(`
        SELECT a.*, s.code AS shift_code, s.name AS shift_name
        FROM attendance_daily_summaries a
        LEFT JOIN shifts s ON s.id = a.shift_id
        WHERE a.employee_id = ? AND a.attendance_date >= ? AND a.attendance_date <= ?
        ORDER BY a.attendance_date DESC
      `).all(empId, startDate, endDate);

      const statusBreakdown = {};
      let present = 0;
      let absent = 0;
      let halfDay = 0;
      let missedPunch = 0;
      let leave = 0;
      let weeklyOff = 0;
      let holiday = 0;
      let totalWorkedMins = 0;
      let totalLateMins = 0;
      let lateCount = 0;
      let totalEarlyExitMins = 0;
      let totalOvertimeMins = 0;
      let manualOverrides = 0;

      for (const r of attendanceRecords) {
        const code = r.status_code || 'A';
        statusBreakdown[code] = (statusBreakdown[code] || 0) + 1;

        if (['P', 'OD', 'WFH'].includes(code)) present++;
        else if (code === 'A') absent++;
        else if (code === 'HD') halfDay++;
        else if (code === 'MP') missedPunch++;
        else if (['CL', 'SL', 'EL', 'CO', 'LWP'].includes(code)) leave++;
        else if (code === 'WO') weeklyOff++;
        else if (code === 'H') holiday++;

        totalWorkedMins += Number(r.total_worked_mins || 0);
        totalLateMins += Number(r.late_mins || 0);
        if (Number(r.late_mins || 0) > 0) lateCount++;
        totalEarlyExitMins += Number(r.early_exit_mins || 0);
        totalOvertimeMins += Number(r.overtime_mins || 0);
        if (r.is_manual_override) manualOverrides++;
      }

      const attendanceSummary = {
        present,
        absent,
        halfDay,
        missedPunch,
        leave,
        weeklyOff,
        holiday,
        totalTrackedDays: attendanceRecords.length,
        totalWorkedHours: Number((totalWorkedMins / 60).toFixed(2)),
        totalLateMins,
        lateCount,
        totalEarlyExitMins,
        totalOvertimeHours: Number((totalOvertimeMins / 60).toFixed(2)),
        manualOverrides,
        statusBreakdown
      };

      const leaveBalances = getEmployeeLeaveBalances(db, empId);

      const leaveRequests = db.prepare(`
        SELECT lr.*, lt.code AS leave_code, lt.name AS leave_name
        FROM leave_requests lr
        JOIN leave_types lt ON lt.id = lr.leave_type_id
        WHERE lr.employee_id = ?
        ORDER BY lr.id DESC
        LIMIT 30
      `).all(empId);

      const regularizations = db.prepare(`
        SELECT *
        FROM regularization_requests
        WHERE employee_id = ?
        ORDER BY id DESC
        LIMIT 30
      `).all(empId);

      const company = db.prepare('SELECT quarterly_ot_cap_hours FROM companies LIMIT 1').get();
      const quarterlyCapHours = company ? Number(company.quarterly_ot_cap_hours || 144) : 144;
      const qStats = getQuarterlyApprovedOtHours(db, empId, year, month);
      const overtimeRecords = db.prepare(`
        SELECT *
        FROM overtime_approvals
        WHERE employee_id = ?
        ORDER BY attendance_date DESC, id DESC
        LIMIT 30
      `).all(empId);

      const salaries = db.prepare(`
        SELECT * FROM employee_salary_structures
        WHERE employee_id = ?
        ORDER BY effective_from DESC, id DESC
      `).all(empId);

      const payslips = db.prepare(`
        SELECT p.*, pr.period_year, pr.period_month, pr.status AS run_status, pr.divisor_policy
        FROM payslips p
        JOIN payroll_runs pr ON pr.id = p.payroll_run_id
        WHERE p.employee_id = ?
        ORDER BY pr.period_year DESC, pr.period_month DESC, p.id DESC
        LIMIT 12
      `).all(empId);

      const recentPunches = db.prepare(`
        SELECT *
        FROM raw_punch_logs
        WHERE employee_id = ?
        ORDER BY punch_time_utc DESC, id DESC
        LIMIT 25
      `).all(empId);

      res.json({
        employee,
        period: {
          year,
          month,
          startDate,
          endDate,
          availableMonths: monthRows.map(r => r.ym)
        },
        attendanceSummary,
        attendanceRecords,
        leaveBalances,
        leaveRequests,
        regularizations,
        overtime: {
          records: overtimeRecords,
          quarterlyApprovedHours: qStats.hours,
          quarterlyCapHours,
          quarterLabel: `Q${qStats.quarter} ${year}`
        },
        salaries,
        payslips,
        recentPunches
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/employees/:id/salaries', (req, res) => {
    const rows = db.prepare(`
      SELECT * FROM employee_salary_structures
      WHERE employee_id = ?
      ORDER BY effective_from DESC, id DESC
    `).all(Number(req.params.id));
    res.json(rows);
  });

  app.post('/api/employees/:id/salaries', requireRoles('HR_MANAGER', 'PAYROLL_OFFICER'), (req, res) => {
    try {
      const empId = Number(req.params.id);
      const b = req.body || {};
      const effFrom = b.effective_from || new Date().toISOString().slice(0, 10);

      // Check if effFrom falls in a LOCKED payroll month
      const [yr, mo] = effFrom.split('-').map(Number);
      const lockedRun = db.prepare("SELECT id FROM payroll_runs WHERE period_year = ? AND period_month = ? AND status IN ('LOCKED', 'DISBURSED')").get(yr, mo);
      if (lockedRun) {
        return res.status(409).json({
          error: `Cannot backdate salary effective ${effFrom}: Payroll Run #${lockedRun.id} is LOCKED. Create a Payroll Adjustment / Arrears item in the next active cycle instead.`
        });
      }

      // Close previous active structure
      const prevDate = new Date(effFrom + 'T00:00:00Z');
      prevDate.setUTCDate(prevDate.getUTCDate() - 1);
      const prevEffTo = prevDate.toISOString().slice(0, 10);
      db.prepare('UPDATE employee_salary_structures SET effective_to = ? WHERE employee_id = ? AND effective_to IS NULL')
        .run(prevEffTo, empId);

      const monthlyGross = Number(b.monthly_gross);
      const dailyRate = Number(b.daily_rate ?? (monthlyGross / 26).toFixed(2));
      const hourlyRate = Number(b.hourly_rate ?? (dailyRate / 8).toFixed(2));

      const info = db.prepare(`
        INSERT INTO employee_salary_structures (
          employee_id, effective_from, effective_to, monthly_gross, basic_amount, da_amount,
          hra_amount, conveyance_amount, special_allowance, daily_rate, hourly_rate,
          pf_applicable, esi_applicable, pt_applicable, pt_amount, tds_monthly, advance_recovery_monthly
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        empId, effFrom, monthlyGross,
        Number(b.basic_amount || 0), Number(b.da_amount || 0), Number(b.hra_amount || 0),
        Number(b.conveyance_amount || 0), Number(b.special_allowance || 0),
        dailyRate, hourlyRate,
        b.pf_applicable !== undefined ? (b.pf_applicable ? 1 : 0) : 1,
        b.esi_applicable !== undefined ? (b.esi_applicable ? 1 : 0) : 1,
        b.pt_applicable !== undefined ? (b.pt_applicable ? 1 : 0) : 1,
        Number(b.pt_amount ?? 200), Number(b.tds_monthly || 0), Number(b.advance_recovery_monthly || 0)
      );

      logAudit(db, {
        actorUserId: req.actorUserId,
        actorRole: req.actorRole,
        action: 'ADD_SALARY_REVISION',
        entityType: 'employee_salary_structure',
        entityId: Number(info.lastInsertRowid),
        after: { employee_id: empId, effective_from: effFrom, monthly_gross: monthlyGross }
      });

      res.status(201).json(db.prepare('SELECT * FROM employee_salary_structures WHERE id = ?').get(info.lastInsertRowid));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/employees/:id/offboard', requireRoles('HR_MANAGER'), (req, res) => {
    try {
      const empId = Number(req.params.id);
      const emp = db.prepare('SELECT * FROM employees WHERE id = ?').get(empId);
      if (!emp) return res.status(404).json({ error: 'Employee not found' });

      const exitDate = req.body.exit_date || new Date().toISOString().slice(0, 10);
      const nextStatus = req.body.status || 'EXITED';

      db.prepare('UPDATE employees SET status = ?, exit_date = ? WHERE id = ?').run(nextStatus, exitDate, empId);

      // Dispatch automated hardware template deletion commands across all active terminals
      const queuedCommands = enqueueTemplateDeletion(db, emp, req.actorUserId);

      logAudit(db, {
        actorUserId: req.actorUserId,
        actorRole: req.actorRole,
        action: 'OFFBOARD_EMPLOYEE',
        entityType: 'employee',
        entityId: empId,
        before: { status: emp.status },
        after: { status: nextStatus, exit_date: exitDate, commands_queued: queuedCommands.length },
        reason: req.body.reason || 'Employee offboarding & hardware template purge'
      });

      res.json({ ok: true, status: nextStatus, exit_date: exitDate, queuedCommands });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // =========================================================================
  // 5. SHIFTS & HOLIDAYS
  // =========================================================================
  app.get('/api/shifts', (_req, res) => {
    res.json(db.prepare('SELECT * FROM shifts ORDER BY id ASC').all());
  });

  app.post('/api/shifts', requireRoles('HR_MANAGER'), (req, res) => {
    try {
      const company = db.prepare('SELECT id FROM companies LIMIT 1').get();
      const b = req.body || {};
      const info = db.prepare(`
        INSERT INTO shifts (
          company_id, code, name, shift_type, start_time, end_time, crosses_midnight,
          unpaid_break_mins, late_grace_mins, early_exit_mins, half_day_min_mins,
          full_day_min_mins, standard_hours, pairing_mode
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        company.id, b.code, b.name, b.shift_type || 'FIXED', b.start_time, b.end_time,
        b.crosses_midnight ? 1 : 0, Number(b.unpaid_break_mins ?? 60),
        Number(b.late_grace_mins ?? 15), Number(b.early_exit_mins ?? 15),
        Number(b.half_day_min_mins ?? 240), Number(b.full_day_min_mins ?? 450),
        Number(b.standard_hours ?? 8), b.pairing_mode || 'FIRST_IN_LAST_OUT'
      );
      res.status(201).json(db.prepare('SELECT * FROM shifts WHERE id = ?').get(info.lastInsertRowid));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/holidays', requireRoles('HR_MANAGER'), (req, res) => {
    try {
      const company = db.prepare('SELECT id FROM companies LIMIT 1').get();
      const b = req.body || {};
      const info = db.prepare(`
        INSERT INTO holidays (company_id, holiday_date, name, holiday_type)
        VALUES (?, ?, ?, ?)
      `).run(company.id, b.holiday_date, b.name, b.holiday_type || 'NATIONAL');
      res.status(201).json(db.prepare('SELECT * FROM holidays WHERE id = ?').get(info.lastInsertRowid));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // =========================================================================
  // 6. ATTENDANCE PROCESSING & REGULARIZATION
  // =========================================================================
  app.get('/api/attendance/summaries', (req, res) => {
    const year = Number(req.query.year || 2026);
    const month = Number(req.query.month || 12);
    const { startDate, endDate } = getMonthBounds(year, month);
    const empFilter = req.query.employee_id ? Number(req.query.employee_id) : null;

    const sql = `
      SELECT a.*, e.emp_code, e.full_name, s.code AS shift_code
      FROM attendance_daily_summaries a
      JOIN employees e ON e.id = a.employee_id
      LEFT JOIN shifts s ON s.id = a.shift_id
      WHERE a.attendance_date >= ? AND a.attendance_date <= ?
      ${empFilter ? 'AND a.employee_id = ?' : ''}
      ORDER BY a.attendance_date DESC, e.emp_code ASC
    `;
    const rows = empFilter ? db.prepare(sql).all(startDate, endDate, empFilter) : db.prepare(sql).all(startDate, endDate);
    res.json({ year, month, startDate, endDate, rows });
  });

  app.post('/api/attendance/process', requireRoles('HR_MANAGER', 'PAYROLL_OFFICER', 'SUPERVISOR'), (req, res) => {
    try {
      const { start_date, end_date, employee_id } = req.body || {};
      if (!start_date || !end_date) return res.status(400).json({ error: 'start_date and end_date are required' });
      const result = processAttendanceRange(db, start_date, end_date, employee_id ? Number(employee_id) : null);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/regularizations', (req, res) => {
    const empFilter = req.query.employee_id ? Number(req.query.employee_id) : null;
    const sql = `
      SELECT rr.*, e.emp_code, e.full_name
      FROM regularization_requests rr
      JOIN employees e ON e.id = rr.employee_id
      ${empFilter ? 'WHERE rr.employee_id = ?' : ''}
      ORDER BY rr.id DESC
    `;
    res.json(empFilter ? db.prepare(sql).all(empFilter) : db.prepare(sql).all());
  });

  app.post('/api/regularizations', (req, res) => {
    try {
      const b = req.body || {};
      const info = db.prepare(`
        INSERT INTO regularization_requests (employee_id, attendance_date, proposed_in_utc, proposed_out_utc, proposed_status, reason, status)
        VALUES (?, ?, ?, ?, ?, ?, 'PENDING')
      `).run(
        Number(b.employee_id), b.attendance_date,
        b.proposed_in_utc || null, b.proposed_out_utc || null,
        b.proposed_status || 'P', b.reason
      );
      res.status(201).json(db.prepare('SELECT * FROM regularization_requests WHERE id = ?').get(info.lastInsertRowid));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/regularizations/:id/decide', requireRoles('HR_MANAGER', 'SUPERVISOR'), (req, res) => {
    try {
      const reqId = Number(req.params.id);
      const decision = String(req.body.decision || 'APPROVED').toUpperCase();
      const reg = db.prepare('SELECT * FROM regularization_requests WHERE id = ?').get(reqId);
      if (!reg) return res.status(404).json({ error: 'Regularization request not found' });

      // Protect LOCKED payroll month
      const existing = db.prepare('SELECT * FROM attendance_daily_summaries WHERE employee_id = ? AND attendance_date = ?')
        .get(reg.employee_id, reg.attendance_date);
      if (existing && existing.locked_by_payroll_run_id) {
        return res.status(409).json({
          error: `Attendance for ${reg.attendance_date} is LOCKED by Payroll Run #${existing.locked_by_payroll_run_id}. Submit an Arrears Adjustment in the next cycle.`
        });
      }

      db.prepare("UPDATE regularization_requests SET status = ?, approved_at = datetime('now') WHERE id = ?").run(decision, reqId);

      if (decision === 'APPROVED') {
        const workedMins = reg.proposed_status === 'HD' ? 270 : 480;
        db.prepare(`
          INSERT INTO attendance_daily_summaries (
            employee_id, attendance_date, first_in_utc, last_out_utc, total_worked_mins,
            status_code, is_manual_override, override_reason, regularization_id
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(employee_id, attendance_date) DO UPDATE SET
            first_in_utc = COALESCE(excluded.first_in_utc, attendance_daily_summaries.first_in_utc),
            last_out_utc = COALESCE(excluded.last_out_utc, attendance_daily_summaries.last_out_utc),
            total_worked_mins = excluded.total_worked_mins,
            status_code = excluded.status_code,
            is_manual_override = 1,
            override_reason = excluded.override_reason,
            regularization_id = excluded.regularization_id
        `).run(
          reg.employee_id, reg.attendance_date, reg.proposed_in_utc, reg.proposed_out_utc,
          workedMins, reg.proposed_status || 'P', reg.reason, reqId
        );
      }

      logAudit(db, {
        actorUserId: req.actorUserId,
        actorRole: req.actorRole,
        action: `REGULARIZATION_${decision}`,
        entityType: 'regularization_request',
        entityId: reqId,
        before: existing || null,
        after: { status: decision, proposed_status: reg.proposed_status },
        reason: reg.reason
      });

      res.json({ ok: true, id: reqId, status: decision });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // =========================================================================
  // 7. DOUBLE-ENTRY LEAVE MANAGEMENT
  // =========================================================================
  app.get('/api/leaves/balances/:employeeId', (req, res) => {
    res.json(getEmployeeLeaveBalances(db, Number(req.params.employeeId)));
  });

  app.get('/api/leaves/transactions', (req, res) => {
    const empId = req.query.employee_id ? Number(req.query.employee_id) : null;
    const sql = `
      SELECT lt.*, e.emp_code, e.full_name, t.code AS leave_code, t.name AS leave_name
      FROM leave_transactions lt
      JOIN employees e ON e.id = lt.employee_id
      JOIN leave_types t ON t.id = lt.leave_type_id
      ${empId ? 'WHERE lt.employee_id = ?' : ''}
      ORDER BY lt.id DESC LIMIT 100
    `;
    res.json(empId ? db.prepare(sql).all(empId) : db.prepare(sql).all());
  });

  app.post('/api/leaves/transactions', requireRoles('HR_MANAGER'), (req, res) => {
    try {
      const b = req.body || {};
      const id = appendLeaveTransaction(db, {
        employeeId: Number(b.employee_id),
        leaveTypeId: Number(b.leave_type_id),
        transactionType: b.transaction_type || 'ACCRUAL',
        units: Number(b.units),
        notes: b.notes || ''
      });
      res.status(201).json({ id });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/leaves/requests', (req, res) => {
    const empId = req.query.employee_id ? Number(req.query.employee_id) : null;
    const sql = `
      SELECT lr.*, e.emp_code, e.full_name, lt.code AS leave_code, lt.name AS leave_name
      FROM leave_requests lr
      JOIN employees e ON e.id = lr.employee_id
      JOIN leave_types lt ON lt.id = lr.leave_type_id
      ${empId ? 'WHERE lr.employee_id = ?' : ''}
      ORDER BY lr.id DESC
    `;
    res.json(empId ? db.prepare(sql).all(empId) : db.prepare(sql).all());
  });

  app.post('/api/leaves/requests', (req, res) => {
    try {
      const b = req.body || {};
      const from = new Date(b.from_date + 'T00:00:00Z');
      const to = new Date(b.to_date + 'T00:00:00Z');
      const daysCount = Number(b.days_count || Math.max(1, Math.round((to - from) / 86400000) + 1));
      const info = db.prepare(`
        INSERT INTO leave_requests (employee_id, leave_type_id, from_date, to_date, days_count, reason, status)
        VALUES (?, ?, ?, ?, ?, ?, 'PENDING')
      `).run(Number(b.employee_id), Number(b.leave_type_id), b.from_date, b.to_date, daysCount, b.reason);
      res.status(201).json(db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(info.lastInsertRowid));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/leaves/requests/:id/decide', requireRoles('HR_MANAGER', 'SUPERVISOR'), (req, res) => {
    try {
      const reqId = Number(req.params.id);
      const decision = String(req.body.decision || 'APPROVED').toUpperCase();
      if (decision === 'REJECTED') {
        db.prepare("UPDATE leave_requests SET status = 'REJECTED', approved_at = datetime('now') WHERE id = ?").run(reqId);
        return res.json({ ok: true, status: 'REJECTED' });
      }
      const result = approveLeaveRequest(db, reqId, null, req.actorUserId, req.actorRole);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // =========================================================================
  // 8. OVERTIME APPROVALS & QUARTERLY 144H CAP MONITOR
  // =========================================================================
  app.get('/api/overtime', (_req, res) => {
    const company = db.prepare('SELECT quarterly_ot_cap_hours FROM companies LIMIT 1').get();
    const cap = company ? Number(company.quarterly_ot_cap_hours || 144) : 144;
    const rows = db.prepare(`
      SELECT oa.*, e.emp_code, e.full_name
      FROM overtime_approvals oa
      JOIN employees e ON e.id = oa.employee_id
      ORDER BY oa.attendance_date DESC, oa.id DESC
    `).all();

    res.json(rows.map(r => {
      const [y, m] = r.attendance_date.split('-').map(Number);
      const qStats = getQuarterlyApprovedOtHours(db, r.employee_id, y, m);
      return {
        ...r,
        quarterly_approved_hours: qStats.hours,
        quarter_label: `Q${qStats.quarter} ${y}`,
        quarterly_cap_hours: cap,
        cap_warning: qStats.hours + (r.computed_ot_mins / 60) > cap
      };
    }));
  });

  app.post('/api/overtime/:id/decide', requireRoles('HR_MANAGER', 'SUPERVISOR'), (req, res) => {
    try {
      const id = Number(req.params.id);
      const decision = String(req.body.decision || 'APPROVED').toUpperCase();
      const ot = db.prepare('SELECT * FROM overtime_approvals WHERE id = ?').get(id);
      if (!ot) return res.status(404).json({ error: 'Overtime record not found' });

      const company = db.prepare('SELECT quarterly_ot_cap_hours FROM companies LIMIT 1').get();
      const cap = company ? Number(company.quarterly_ot_cap_hours || 144) : 144;
      const [y, m] = ot.attendance_date.split('-').map(Number);
      const qStats = getQuarterlyApprovedOtHours(db, ot.employee_id, y, m);

      const approvedMins = decision === 'APPROVED'
        ? Number(req.body.approved_ot_mins ?? ot.computed_ot_mins)
        : 0;

      const projectedHours = qStats.hours + approvedMins / 60;
      const capExceeded = decision === 'APPROVED' && projectedHours > cap;

      db.prepare(`
        UPDATE overtime_approvals
        SET status = ?, approved_ot_mins = ?, approved_at = datetime('now')
        WHERE id = ?
      `).run(decision, approvedMins, id);

      logAudit(db, {
        actorUserId: req.actorUserId,
        actorRole: req.actorRole,
        action: `OVERTIME_${decision}`,
        entityType: 'overtime_approval',
        entityId: id,
        before: { status: ot.status, approved_ot_mins: ot.approved_ot_mins },
        after: { status: decision, approved_ot_mins: approvedMins, cap_exceeded: capExceeded }
      });

      res.json({ ok: true, status: decision, approved_ot_mins: approvedMins, cap_exceeded: capExceeded, projected_quarterly_hours: projectedHours });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // =========================================================================
  // 9. PAYROLL ENGINE, MAKER-CHECKER, LOCKING, PDF & EXPORTS
  // =========================================================================
  app.get('/api/payroll/runs', (_req, res) => {
    res.json(db.prepare('SELECT * FROM payroll_runs ORDER BY period_year DESC, period_month DESC').all());
  });

  app.post('/api/payroll/runs/calculate', requireRoles('HR_MANAGER', 'PAYROLL_OFFICER'), (req, res) => {
    try {
      const year = Number(req.body.year);
      const month = Number(req.body.month);
      const divisorPolicy = req.body.divisor_policy || null;
      const result = runPayrollCalculation(db, year, month, {
        divisorPolicy,
        actorUserId: req.actorUserId,
        actorRole: req.actorRole
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/payroll/runs/:id/transition', requireRoles('HR_MANAGER', 'PAYROLL_OFFICER'), (req, res) => {
    try {
      const runId = Number(req.params.id);
      const targetStatus = String(req.body.target_status || '').toUpperCase();
      const updated = transitionPayrollState(db, runId, targetStatus, {
        actorUserId: req.actorUserId,
        actorRole: req.actorRole,
        reason: req.body.reason || ''
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/payroll/runs/:id/payslips', (req, res) => {
    const runId = Number(req.params.id);
    const payslips = db.prepare(`
      SELECT p.*, e.emp_code, e.full_name, e.designation, e.employment_type, e.pay_model, e.bank_account_last4, e.bank_ifsc
      FROM payslips p
      JOIN employees e ON e.id = p.employee_id
      WHERE p.payroll_run_id = ?
      ORDER BY e.emp_code ASC
    `).all(runId);

    const liStmt = db.prepare('SELECT * FROM payslip_line_items WHERE payslip_id = ? ORDER BY id ASC');
    res.json(payslips.map(p => ({ ...p, line_items: liStmt.all(p.id) })));
  });

  app.get('/api/payroll/payslips/:id/pdf', async (req, res) => {
    try {
      const ps = db.prepare('SELECT * FROM payslips WHERE id = ?').get(Number(req.params.id));
      if (!ps) return res.status(404).json({ error: 'Payslip not found' });
      const run = db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(ps.payroll_run_id);
      const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(ps.employee_id);
      const company = db.prepare('SELECT * FROM companies LIMIT 1').get();
      const lineItems = db.prepare('SELECT * FROM payslip_line_items WHERE payslip_id = ? ORDER BY id ASC').all(ps.id);

      const pdfBuffer = await generatePayslipPdfBuffer({ company, run, employee, payslip: ps, lineItems });
      const filename = `Payslip_${employee.emp_code}_${run.period_year}_${String(run.period_month).padStart(2, '0')}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(pdfBuffer);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/payroll/runs/:id/export/bank-csv', requireRoles('PAYROLL_OFFICER'), (req, res) => {
    try {
      const csv = generateBankPayoutCsv(db, Number(req.params.id));
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="bank_payout_run_${req.params.id}.csv"`);
      res.send(csv);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/payroll/runs/:id/export/wage-register', (req, res) => {
    try {
      const csv = generateWageRegisterCsv(db, Number(req.params.id));
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="wage_register_run_${req.params.id}.csv"`);
      res.send(csv);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/payroll/runs/:id/export/accounting-journal', (req, res) => {
    try {
      const csv = generateAccountingJournalCsv(db, Number(req.params.id));
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="accounting_journal_run_${req.params.id}.csv"`);
      res.send(csv);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/reports/muster-roll', (req, res) => {
    const year = Number(req.query.year || 2026);
    const month = Number(req.query.month || 10);
    const csv = generateMusterRollCsv(db, year, month);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="form_a_muster_roll_${year}_${String(month).padStart(2, '0')}.csv"`);
    res.send(csv);
  });

  app.get('/api/payroll/adjustments', (_req, res) => {
    res.json(db.prepare(`
      SELECT pa.*, e.emp_code, e.full_name
      FROM payroll_adjustments pa
      JOIN employees e ON e.id = pa.employee_id
      ORDER BY pa.id DESC
    `).all());
  });

  app.post('/api/payroll/adjustments', requireRoles('HR_MANAGER', 'PAYROLL_OFFICER'), (req, res) => {
    try {
      const b = req.body || {};
      const info = db.prepare(`
        INSERT INTO payroll_adjustments (employee_id, target_year, target_month, category, component_name, amount, reason, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        Number(b.employee_id), Number(b.target_year), Number(b.target_month),
        b.category || 'EARNING', b.component_name || 'Retroactive Arrears Adjustment',
        Number(b.amount), b.reason || 'Adjustment from locked cycle', req.actorUserId
      );
      res.status(201).json(db.prepare('SELECT * FROM payroll_adjustments WHERE id = ?').get(info.lastInsertRowid));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // =========================================================================
  // 10. AUDIT LOGS & STATIC FRONTEND
  // =========================================================================
  app.get('/api/audit-logs', (_req, res) => {
    res.json(db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all());
  });

  const distDir = path.join(__dirname, '..', 'client', 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/iclock')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

module.exports = { createApp };
