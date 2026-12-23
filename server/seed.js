const { encryptAES256 } = require('./crypto');
const { appendLeaveTransaction } = require('./engines/leaveEngine');
const { ingestPunch } = require('./engines/ingestionEngine');
const { processAttendanceRange } = require('./engines/attendanceEngine');

function seedDatabase(db) {
  const existing = db.prepare('SELECT COUNT(*) AS cnt FROM companies').get();
  if (existing && existing.cnt > 0) return false;

  // 1. Company (India 2026 Labour Codes Preset)
  const compInfo = db.prepare(`
    INSERT INTO companies (
      name, currency, timezone, payroll_divisor_default, ot_multiplier_default,
      statutory_preset, debounce_seconds, late_marks_per_half_day, sandwich_policy_enabled,
      epf_wage_ceiling, esi_wage_ceiling, esi_disability_ceiling, esi_daily_exempt_limit,
      quarterly_ot_cap_hours, wage_50_percent_rule_enabled
    ) VALUES (?, 'INR', 'Asia/Kolkata', 'FIXED_26', 2.00, 'INDIA_2026', 180, 3, 0, 25000, 21000, 25000, 176, 144, 1)
  `).run('Apex Precision Industries Pvt. Ltd.');
  const companyId = Number(compInfo.lastInsertRowid);

  // 2. Locations
  const locPune = Number(db.prepare('INSERT INTO locations (company_id, name, state_code) VALUES (?, ?, ?)').run(companyId, 'Pune Manufacturing Plant', 'MH').lastInsertRowid);
  const locBlr = Number(db.prepare('INSERT INTO locations (company_id, name, state_code) VALUES (?, ?, ?)').run(companyId, 'Bengaluru R&D Center', 'KA').lastInsertRowid);

  // 3. Departments
  const deptProd = Number(db.prepare('INSERT INTO departments (company_id, name) VALUES (?, ?)').run(companyId, 'Production Engineering').lastInsertRowid);
  const deptQa = Number(db.prepare('INSERT INTO departments (company_id, name) VALUES (?, ?)').run(companyId, 'Quality Assurance').lastInsertRowid);
  const deptHr = Number(db.prepare('INSERT INTO departments (company_id, name) VALUES (?, ?)').run(companyId, 'Human Resources').lastInsertRowid);
  const deptOps = Number(db.prepare('INSERT INTO departments (company_id, name) VALUES (?, ?)').run(companyId, 'Operations & Maintenance').lastInsertRowid);

  // 4. Shifts
  const shiftDay = Number(db.prepare(`
    INSERT INTO shifts (company_id, code, name, shift_type, start_time, end_time, crosses_midnight, unpaid_break_mins, late_grace_mins, early_exit_mins, half_day_min_mins, full_day_min_mins, standard_hours, pairing_mode)
    VALUES (?, 'DAY_STD', 'Standard Day Shift (09:00–18:00)', 'FIXED', '09:00', '18:00', 0, 60, 15, 15, 240, 450, 8.0, 'FIRST_IN_LAST_OUT')
  `).run(companyId).lastInsertRowid);

  const shiftNight = Number(db.prepare(`
    INSERT INTO shifts (company_id, code, name, shift_type, start_time, end_time, crosses_midnight, unpaid_break_mins, late_grace_mins, early_exit_mins, half_day_min_mins, full_day_min_mins, standard_hours, pairing_mode)
    VALUES (?, 'NIGHT_OVN', 'Overnight Shift (22:00–06:00)', 'OVERNIGHT', '22:00', '06:00', 1, 30, 15, 15, 240, 420, 8.0, 'FIRST_IN_LAST_OUT')
  `).run(companyId).lastInsertRowid);

  const shiftStrict = Number(db.prepare(`
    INSERT INTO shifts (company_id, code, name, shift_type, start_time, end_time, crosses_midnight, unpaid_break_mins, late_grace_mins, early_exit_mins, half_day_min_mins, full_day_min_mins, standard_hours, pairing_mode)
    VALUES (?, 'FACTORY_STRICT', 'Factory Strict Alternation (08:00–17:00)', 'FIXED', '08:00', '17:00', 0, 60, 10, 10, 240, 450, 8.0, 'STRICT_ALTERNATING')
  `).run(companyId).lastInsertRowid);

  db.prepare(`
    INSERT INTO shifts (company_id, code, name, shift_type, start_time, end_time, split_start_time, split_end_time, crosses_midnight, unpaid_break_mins, standard_hours, pairing_mode)
    VALUES (?, 'SPLIT_OPS', 'Split Shift (11:00–15:00 & 18:00–22:00)', 'SPLIT', '11:00', '22:00', '15:00', '18:00', 0, 180, 8.0, 'STRICT_ALTERNATING')
  `).run(companyId);

  // 5. Holidays (Oct - Dec 2026)
  const holidayStmt = db.prepare('INSERT INTO holidays (company_id, location_id, holiday_date, name, holiday_type) VALUES (?, ?, ?, ?, ?)');
  holidayStmt.run(companyId, locPune, '2026-10-02', 'Gandhi Jayanti', 'NATIONAL');
  holidayStmt.run(companyId, locPune, '2026-11-08', 'Diwali', 'NATIONAL');
  holidayStmt.run(companyId, locPune, '2026-12-25', 'Christmas Day', 'NATIONAL');

  // 6. Leave Types
  const ltStmt = db.prepare('INSERT INTO leave_types (company_id, code, name, is_paid, annual_limit, max_carry_forward, requires_doc_after_days) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const ltCL = Number(ltStmt.run(companyId, 'CL', 'Casual Leave', 1, 12, 0, 0).lastInsertRowid);
  const ltSL = Number(ltStmt.run(companyId, 'SL', 'Sick Leave', 1, 12, 0, 2).lastInsertRowid);
  const ltEL = Number(ltStmt.run(companyId, 'EL', 'Earned / Privilege Leave', 1, 18, 30, 0).lastInsertRowid);
  const ltCO = Number(ltStmt.run(companyId, 'CO', 'Compensatory Off', 1, 12, 0, 0).lastInsertRowid);
  ltStmt.run(companyId, 'LWP', 'Loss of Pay (Unpaid)', 0, 365, 0, 0);
  ltStmt.run(companyId, 'ML', 'Maternity Leave', 1, 182, 0, 1);
  ltStmt.run(companyId, 'PL', 'Paternity Leave', 1, 15, 0, 0);
  ltStmt.run(companyId, 'BL', 'Bereavement Leave', 1, 5, 0, 0);

  // 7. Biometric Devices
  const devStmt = db.prepare(`
    INSERT INTO biometric_devices (location_id, serial_number, name, protocol_type, ip_address, comm_port, firmware_version, timezone_offset, last_heartbeat_at, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, '+05:30', ?, 1)
  `);
  devStmt.run(locPune, 'ZK-PUNE-GATE01', 'Pune Main Gate (ZKTeco K40 Pro)', 'ADMS_PUSH', '192.168.10.21', 4370, 'Ver 6.60 ADMS', new Date().toISOString());
  devStmt.run(locPune, 'ZK-PUNE-SHOP02', 'Pune Shopfloor Bay B (eSSL X990)', 'ADMS_PUSH', '192.168.10.22', 4370, 'Ver 6.60 ADMS', new Date().toISOString());
  // Offline terminal (> 45 mins old heartbeat) to showcase health monitor
  const oldHb = new Date(Date.now() - 55 * 60 * 1000).toISOString();
  devStmt.run(locBlr, 'ZK-BLR-MAIN01', 'Bengaluru Lobby (Biomax N-BIO)', 'SDK_PULL', '10.20.4.15', 4370, 'Ver 5.12 SDK', oldHb);

  // 8. Employees
  const empStmt = db.prepare(`
    INSERT INTO employees (
      company_id, emp_code, device_user_id, full_name, work_email, mobile_contact,
      designation, cost_center, dept_id, location_id, shift_id, weekly_off_pattern,
      employment_type, pay_model, status, date_of_joining, ot_eligible,
      is_disabled_certified, alt_auth_mode, bank_account_enc, bank_account_last4,
      bank_ifsc, payment_mode, tax_id_masked, nominee_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, 'BANK_TRANSFER', ?, ?)
  `);

  // Spec Worked Example Employee: Arjun Mehta (Senior Technician)
  const empArjun = Number(empStmt.run(
    companyId, 'EMP-1001', '1001', 'Arjun Mehta', 'arjun.mehta@apexprecision.in', '+91-9820112233',
    'Senior Technician', 'CC-PROD-01', deptProd, locPune, shiftDay, 'SUN',
    'PERMANENT', 'SALARIED', '2024-04-01', 1, 0, 'FINGERPRINT',
    encryptAES256('50100456891234'), '1234', 'HDFC0000142', 'ABCDE1234F', 'Neha Mehta'
  ).lastInsertRowid);

  // ESI-applicable employee (< 21,000)
  const empPriya = Number(empStmt.run(
    companyId, 'EMP-1002', '1002', 'Priya Sharma', 'priya.sharma@apexprecision.in', '+91-9820445566',
    'QA Inspector', 'CC-QA-01', deptQa, locPune, shiftDay, 'SUN',
    'PERMANENT', 'SALARIED', '2025-01-15', 1, 0, 'FINGERPRINT',
    encryptAES256('33901234987654'), '7654', 'SBIN0004122', 'FGHIJ5678K', 'Rajesh Sharma'
  ).lastInsertRowid);

  // Fixed-Term Employee triggering 50% Wage Definition Rule
  const empRohan = Number(empStmt.run(
    companyId, 'EMP-1003', '1003', 'Rohan Deshmukh', 'rohan.d@apexprecision.in', '+91-9820778899',
    'Automation Specialist (FTE)', 'CC-PROD-02', deptProd, locBlr, shiftDay, 'SUN',
    'FIXED_TERM', 'SALARIED', '2025-06-01', 1, 0, 'FINGERPRINT',
    encryptAES256('00450155667788'), '7788', 'ICIC0000045', 'LMNOP9012Q', 'Sunita Deshmukh'
  ).lastInsertRowid);

  // Overnight Shift Employee
  const empKavita = Number(empStmt.run(
    companyId, 'EMP-1004', '1004', 'Kavita Nair', 'kavita.nair@apexprecision.in', '+91-9845112200',
    'Night Shift Supervisor', 'CC-OPS-01', deptOps, locPune, shiftNight, 'SUN',
    'PERMANENT', 'SALARIED', '2023-08-10', 1, 0, 'CARD',
    encryptAES256('918010022334455'), '4455', 'UTIB0000312', 'QRSTU3456V', 'Vikram Nair'
  ).lastInsertRowid);

  // Contractual Daily Wage Worker (Segmented ID 5000-8999)
  const empSuresh = Number(empStmt.run(
    companyId, 'EMP-5001', '5001', 'Suresh Yadav', 'suresh.y@apexprecision.in', '+91-9765001122',
    'Machine Operator', 'CC-PROD-01', deptProd, locPune, shiftStrict, 'SUN',
    'DAILY_WAGE', 'DAILY', '2026-01-10', 1, 0, 'FINGERPRINT',
    encryptAES256('20290044556611'), '6611', 'SBIN0001890', 'WXYZA7890B', 'Rekha Yadav'
  ).lastInsertRowid);

  // HR Manager
  const empMeera = Number(empStmt.run(
    companyId, 'EMP-1005', '1005', 'Meera Iyer', 'meera.iyer@apexprecision.in', '+91-9820990011',
    'HR & Compliance Manager', 'CC-HR-01', deptHr, locBlr, shiftDay, 'SUN',
    'PERMANENT', 'SALARIED', '2022-03-01', 0, 0, 'FACE',
    encryptAES256('50100998877665'), '7665', 'HDFC0000501', 'CDEFG2345H', 'Arvind Iyer'
  ).lastInsertRowid);

  // 9. Effective-Dated Salary Structures
  const salStmt = db.prepare(`
    INSERT INTO employee_salary_structures (
      employee_id, effective_from, effective_to, monthly_gross, basic_amount, da_amount,
      hra_amount, conveyance_amount, special_allowance, daily_rate, hourly_rate,
      pf_applicable, esi_applicable, pt_applicable, pt_amount, tds_monthly, advance_recovery_monthly
    ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Arjun Mehta: EXACT Spec Page 10 structure (Basic+DA = 26,000, Daily = 1,000, Hourly = 125, PT = 200, Advance = 1,000)
  salStmt.run(empArjun, '2026-04-01', 26000, 20000, 6000, 0, 0, 0, 1000, 125, 1, 1, 1, 200, 0, 1000);
  // Priya Sharma: Gross 18,500 (ESI + EPF applicable)
  salStmt.run(empPriya, '2026-04-01', 18500, 11000, 2000, 3500, 1000, 1000, 711.54, 88.94, 1, 1, 1, 200, 0, 0);
  // Rohan Deshmukh: Gross 42,000, Basic 15,000, Allowances 27,000 (> 50% -> triggers 50% Wage Rule!)
  salStmt.run(empRohan, '2026-04-01', 42000, 15000, 0, 12000, 3000, 12000, 1615.38, 201.92, 1, 1, 1, 200, 1200, 0);
  // Kavita Nair: Gross 32,000
  salStmt.run(empKavita, '2026-04-01', 32000, 20000, 4000, 6000, 2000, 0, 1230.77, 153.85, 1, 1, 1, 200, 500, 0);
  // Suresh Yadav: Daily Wage ₹850/day
  salStmt.run(empSuresh, '2026-04-01', 22100, 22100, 0, 0, 0, 0, 850, 106.25, 1, 0, 1, 200, 0, 0);
  // Meera Iyer: Gross 65,000
  salStmt.run(empMeera, '2026-04-01', 65000, 35000, 5000, 15000, 3000, 7000, 2500, 312.50, 1, 1, 1, 200, 3500, 0);

  // 10. Double-Entry Leave Opening Balances
  for (const empId of [empArjun, empPriya, empRohan, empKavita, empSuresh, empMeera]) {
    appendLeaveTransaction(db, { employeeId: empId, leaveTypeId: ltCL, transactionType: 'OPENING', units: 12, notes: 'FY 2026-27 Opening CL' });
    appendLeaveTransaction(db, { employeeId: empId, leaveTypeId: ltSL, transactionType: 'OPENING', units: 12, notes: 'FY 2026-27 Opening SL' });
    appendLeaveTransaction(db, { employeeId: empId, leaveTypeId: ltEL, transactionType: 'OPENING', units: 18, notes: 'FY 2026-27 Opening EL' });
    appendLeaveTransaction(db, { employeeId: empId, leaveTypeId: ltCO, transactionType: 'OPENING', units: 2, notes: 'Comp-Off Carry Forward' });
  }

  // 11. Seed EXACT October 2026 Attendance for Arjun Mehta (Spec Page 10):
  // Oct 2026: 31 days (Sundays: Oct 4, 11, 18, 25 = 4 WO; Holiday: Oct 2 = 1 H)
  // Working days = 26: Present (P) = 22 days, Casual Leave (CL) = 1 day (Oct 15),
  // Half-Day (HD) = 1 day (Oct 20), Absent (A) = 2 days (Oct 28, Oct 29)
  const octSundays = new Set(['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25']);
  const insertSum = db.prepare(`
    INSERT INTO attendance_daily_summaries (
      employee_id, attendance_date, shift_id, first_in_utc, last_out_utc,
      total_worked_mins, late_mins, early_exit_mins, overtime_mins, status_code
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (let day = 1; day <= 31; day++) {
    const dStr = `2026-10-${String(day).padStart(2, '0')}`;
    const isSun = octSundays.has(dStr);
    const isHol = dStr === '2026-10-02';

    // Arjun Mehta (exact spec Page 10)
    let arjunStatus = 'P';
    let arjunMins = 480;
    if (isHol) { arjunStatus = 'H'; arjunMins = 0; }
    else if (isSun) { arjunStatus = 'WO'; arjunMins = 0; }
    else if (dStr === '2026-10-15') { arjunStatus = 'CL'; arjunMins = 0; }
    else if (dStr === '2026-10-20') { arjunStatus = 'HD'; arjunMins = 260; }
    else if (dStr === '2026-10-28' || dStr === '2026-10-29') { arjunStatus = 'A'; arjunMins = 0; }

    insertSum.run(
      empArjun, dStr, shiftDay,
      arjunMins > 0 ? `${dStr}T03:30:00.000Z` : null,
      arjunMins > 0 ? `${dStr}T12:30:00.000Z` : null,
      arjunMins, 0, 0, 0, arjunStatus
    );

    // Other employees for October 2026
    for (const empId of [empPriya, empRohan, empKavita, empSuresh, empMeera]) {
      let st = isHol ? 'H' : isSun ? 'WO' : 'P';
      let mins = st === 'P' ? 480 : 0;
      if (empId === empPriya && dStr === '2026-10-12') { st = 'A'; mins = 0; }
      if (empId === empSuresh && dStr === '2026-10-22') { st = 'A'; mins = 0; }
      const sId = empId === empKavita ? shiftNight : empId === empSuresh ? shiftStrict : shiftDay;
      insertSum.run(empId, dStr, sId, mins > 0 ? `${dStr}T03:30:00.000Z` : null, mins > 0 ? `${dStr}T12:30:00.000Z` : null, mins, 0, 0, 0, st);
    }
  }

  // Record Arjun's 1 day CL availed in ledger
  appendLeaveTransaction(db, { employeeId: empArjun, leaveTypeId: ltCL, transactionType: 'AVAILED', units: 1, notes: 'Casual Leave on 2026-10-15' });

  // Arjun Mehta's 10 verified & approved Overtime hours in October 2026 (5 days × 2 hrs = 600 mins)
  const otStmt = db.prepare(`
    INSERT INTO overtime_approvals (employee_id, attendance_date, computed_ot_mins, approved_ot_mins, ot_multiplier, status, approved_at)
    VALUES (?, ?, ?, ?, 2.00, 'APPROVED', datetime('now'))
  `);
  for (const d of ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09']) {
    otStmt.run(empArjun, d, 120, 120);
  }

  // 12. Seed live December 2026 raw punches (including a double-tap and an overnight shift and a Missed Punch!)
  const decPunches = [
    // Arjun Dec 21 (normal + 2h OT)
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-PUNE-GATE01', device_user_id: '1001', punch_timestamp_utc: '2026-12-21 09:02:00', punch_state: 'CHECK_IN', verify_mode: 'FINGERPRINT' },
    // Double-tap 45 seconds later -> should be soft debounced (ignored_duplicate_tap = 1)!
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-PUNE-GATE01', device_user_id: '1001', punch_timestamp_utc: '2026-12-21 09:02:45', punch_state: 'CHECK_IN', verify_mode: 'FINGERPRINT' },
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-PUNE-GATE01', device_user_id: '1001', punch_timestamp_utc: '2026-12-21 20:05:00', punch_state: 'CHECK_OUT', verify_mode: 'FINGERPRINT' },
    // Priya Dec 21 (late arrival 09:28)
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-PUNE-SHOP02', device_user_id: '1002', punch_timestamp_utc: '2026-12-21 09:28:00', punch_state: 'CHECK_IN', verify_mode: 'FINGERPRINT' },
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-PUNE-SHOP02', device_user_id: '1002', punch_timestamp_utc: '2026-12-21 18:10:00', punch_state: 'CHECK_OUT', verify_mode: 'FINGERPRINT' },
    // Kavita Dec 21 Overnight Shift (22:02 on Dec 21 -> 06:05 on Dec 22)
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-PUNE-GATE01', device_user_id: '1004', punch_timestamp_utc: '2026-12-21 22:02:00', punch_state: 'CHECK_IN', verify_mode: 'CARD' },
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-PUNE-GATE01', device_user_id: '1004', punch_timestamp_utc: '2026-12-22 06:05:00', punch_state: 'CHECK_OUT', verify_mode: 'CARD' },
    // Rohan Dec 22 Missed Punch (Check-In only, no Check-Out)
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-BLR-MAIN01', device_user_id: '1003', punch_timestamp_utc: '2026-12-22 09:08:00', punch_state: 'CHECK_IN', verify_mode: 'FINGERPRINT' },
    // Today Dec 23 Check-ins
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-PUNE-GATE01', device_user_id: '1001', punch_timestamp_utc: '2026-12-23 08:57:00', punch_state: 'CHECK_IN', verify_mode: 'FINGERPRINT' },
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-PUNE-SHOP02', device_user_id: '1002', punch_timestamp_utc: '2026-12-23 09:04:00', punch_state: 'CHECK_IN', verify_mode: 'FINGERPRINT' },
    { source_type: 'ADMS_PUSH', device_serial_number: 'ZK-PUNE-SHOP02', device_user_id: '5001', punch_timestamp_utc: '2026-12-23 07:56:00', punch_state: 'CHECK_IN', verify_mode: 'FINGERPRINT' }
  ];

  for (const p of decPunches) {
    ingestPunch(db, p);
  }
  processAttendanceRange(db, '2026-12-21', '2026-12-23');

  // 13. Pending ESS Leave Request & Regularization Request for immediate interactive demo
  db.prepare(`
    INSERT INTO leave_requests (employee_id, leave_type_id, from_date, to_date, days_count, reason, status)
    VALUES (?, ?, '2026-12-28', '2026-12-29', 2, 'Year-end family travel', 'PENDING')
  `).run(empPriya, ltCL);

  db.prepare(`
    INSERT INTO regularization_requests (employee_id, attendance_date, proposed_in_utc, proposed_out_utc, proposed_status, reason, status)
    VALUES (?, '2026-12-22', '2026-12-22T03:38:00.000Z', '2026-12-22T12:40:00.000Z', 'P', 'Forgot to punch out at Bengaluru lobby terminal before client call', 'PENDING')
  `).run(empRohan);

  return true;
}

module.exports = { seedDatabase };
