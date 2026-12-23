const assert = require('node:assert/strict');
const { createDatabase } = require('../server/db');
const { seedDatabase } = require('../server/seed');
const { ingestPunch, ingestBatch, parseAdmsAttlog, enqueueTemplateDeletion } = require('../server/engines/ingestionEngine');
const { processAttendanceRange } = require('../server/engines/attendanceEngine');
const { getEmployeeLeaveBalances, approveLeaveRequest } = require('../server/engines/leaveEngine');
const { runPayrollCalculation, transitionPayrollState, getQuarterlyApprovedOtHours } = require('../server/engines/payrollEngine');
const { generatePayslipPdfBuffer } = require('../server/engines/pdfGenerator');
const { generateBankPayoutCsv, generateAccountingJournalCsv, generateMusterRollCsv } = require('../server/engines/exportGenerator');

async function runQA() {
  const db = createDatabase(':memory:');
  seedDatabase(db);
  let passed = 0;

  function test(name, fn) {
    try {
      fn();
      console.log(`  [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`  [FAIL] ${name}: ${err.message}`);
      throw err;
    }
  }

  console.log('\n=== BioPay HRMS Automated QA Suite (Spec Section 4, 6 & Page 23 Checklist) ===\n');

  // 1. Worked Numerical Example (Spec Pages 9-10: Arjun Mehta — October 2026)
  test('1. Worked Example (Arjun Mehta Oct 2026): Exact Net Pay ₹21,980 & Employer Overhead ₹2,938', () => {
    const res = runPayrollCalculation(db, 2026, 10, { divisorPolicy: 'FIXED_26' });
    const arjun = res.payslips.find(p => p.emp_code === 'EMP-1001');
    assert.ok(arjun, 'Arjun Mehta payslip must exist');
    assert.equal(arjun.paid_days, 28.5, 'Paid days = 22 + 1 + 0.5 + 4 + 1 = 28.5');
    assert.equal(arjun.lop_days, 2.5, 'LOP days = 2.0 (Absent) + 0.5 (HD) = 2.5');
    assert.equal(arjun.daily_rate, 1000, 'Daily rate = 26000 / 26 = 1000');
    assert.equal(arjun.hourly_rate, 125, 'Hourly rate = 1000 / 8 = 125');
    assert.equal(arjun.earned_fixed_gross, 23500, 'Earned Fixed Base = 26000 - 2500 = 23500');
    assert.equal(arjun.ot_hours, 10, 'Approved OT = 10 hours');
    assert.equal(arjun.ot_amount, 2500, 'OT Earnings = 10 * 125 * 2.0 = 2500');
    assert.equal(arjun.gross_pay, 26000, 'Total Gross = 23500 + 2500 = 26000');
    assert.equal(arjun.total_deductions, 4020, 'Total Deductions = 2820 (EPF) + 0 (ESI) + 200 (PT) + 1000 (Adv) = 4020');
    assert.equal(arjun.net_pay, 21980, 'Net Bank Transfer = 26000 - 4020 = 21980');
    assert.equal(arjun.employer_statutory_total, 2938, 'Employer Overhead = 862 (EPF) + 1958 (EPS) + 118 (EDLI) = 2938');
  });

  // 2. India 2026 50% Wage Definition Rule (Rohan Deshmukh)
  test('2. India 2026 50% Wage Definition Rule (Sec 2(y) Code on Wages)', () => {
    const run = db.prepare('SELECT id FROM payroll_runs WHERE period_year = 2026 AND period_month = 10').get();
    const rohan = db.prepare(`
      SELECT p.* FROM payslips p JOIN employees e ON e.id = p.employee_id
      WHERE p.payroll_run_id = ? AND e.emp_code = 'EMP-1003'
    `).get(run.id);
    const epfItem = db.prepare(`
      SELECT * FROM payslip_line_items WHERE payslip_id = ? AND component_name = 'Employee EPF Contribution'
    `).get(rohan.id);
    // Rohan Gross = 42000, Basic = 15000 (< 50%), so statutory wage expands to 21000 -> 12% of 21000 = 2520
    assert.equal(epfItem.amount, 2520, '50% rule must expand PF base from 15000 to 21000 -> EPF = 2520');
  });

  // 3. Double-Tap Debouncing (180s window) & Hard Deduplication
  test('3. Double-Tap Debouncing (180s) & Hard Ingestion Deduplication', () => {
    const p1 = ingestPunch(db, {
      device_serial_number: 'ZK-PUNE-GATE01',
      device_user_id: '1002',
      punch_timestamp_utc: '2026-12-24 09:00:00'
    });
    assert.equal(p1.status, 'INGESTED');

    // Exact same punch -> hard duplicate (no new row)
    const pDup = ingestPunch(db, {
      device_serial_number: 'ZK-PUNE-GATE01',
      device_user_id: '1002',
      punch_timestamp_utc: '2026-12-24 09:00:00'
    });
    assert.equal(pDup.status, 'DUPLICATE_HARD');

    // 45 seconds later -> soft debounced (persisted with ignored_duplicate_tap = true)
    const pSoft = ingestPunch(db, {
      device_serial_number: 'ZK-PUNE-GATE01',
      device_user_id: '1002',
      punch_timestamp_utc: '2026-12-24 09:00:45'
    });
    assert.equal(pSoft.status, 'SOFT_DEBOUNCED');
    assert.equal(pSoft.ignored_duplicate_tap, true);
  });

  // 4. ZKTeco ADMS / iClock Payload Parsing & Offline Burst Sync
  test('4. ZKTeco ADMS / iClock ATTLOG Parsing & Offline Burst Recovery', () => {
    const rawBody = '1002\t2026-12-24 18:05:00\t1\t1\t0\t0\t0\n1001\t2026-12-24 09:01:00\t0\t1\t0\t0\t0';
    const parsed = parseAdmsAttlog(rawBody, 'ZK-PUNE-GATE01', '+05:30');
    assert.equal(parsed.length, 2);
    const batch = ingestBatch(db, parsed);
    assert.equal(batch.ingested, 2);
  });

  // 5. Overnight Shift Processing (22:00 to 06:00 anchored to start business date)
  test('5. Overnight Shift Processing (22:00–06:00 Anchored to Start Date)', () => {
    const kavita = db.prepare("SELECT id FROM employees WHERE emp_code = 'EMP-1004'").get();
    const sum = db.prepare("SELECT * FROM attendance_daily_summaries WHERE employee_id = ? AND attendance_date = '2026-12-21'").get(kavita.id);
    assert.equal(sum.status_code, 'P', 'Overnight shift Dec 21 22:02 -> Dec 22 06:05 must anchor to Dec 21 as Present');
    assert.ok(sum.total_worked_mins >= 420, `Worked mins (${sum.total_worked_mins}) must meet overnight full-day threshold`);
  });

  // 6. Unpaired Punch (MP) Detection & Payroll Cutoff Blocking
  test('6. Unpaired Punch (MP) Halts Payroll Lock Sequence', () => {
    // Rohan has a single Check-In on 2026-12-22 -> MP
    const rohan = db.prepare("SELECT id FROM employees WHERE emp_code = 'EMP-1003'").get();
    const mpRow = db.prepare("SELECT status_code FROM attendance_daily_summaries WHERE employee_id = ? AND attendance_date = '2026-12-22'").get(rohan.id);
    assert.equal(mpRow.status_code, 'MP');
    assert.throws(
      () => runPayrollCalculation(db, 2026, 12),
      /Payroll Cutoff Blocked.*Missed Punch/,
      'Unresolved MP must block December 2026 payroll run'
    );
  });

  // 7. Double-Entry Leave Accounting
  test('7. Double-Entry Leave Ledger & Approval', () => {
    const priya = db.prepare("SELECT id FROM employees WHERE emp_code = 'EMP-1002'").get();
    const beforeBal = getEmployeeLeaveBalances(db, priya.id).find(b => b.code === 'CL').available_balance;
    const req = db.prepare("SELECT id FROM leave_requests WHERE employee_id = ? AND status = 'PENDING'").get(priya.id);
    approveLeaveRequest(db, req.id);
    const afterBal = getEmployeeLeaveBalances(db, priya.id).find(b => b.code === 'CL').available_balance;
    assert.equal(afterBal, beforeBal - 2, 'Approving 2-day CL must decrement derived ledger balance by 2');
  });

  // 8. Maker-Checker State Machine & Locked State Protection
  test('8. Maker-Checker State Machine & Locked State Protection', () => {
    const run = db.prepare('SELECT * FROM payroll_runs WHERE period_year = 2026 AND period_month = 10').get();
    transitionPayrollState(db, run.id, 'MAKER_SUBMITTED', { actorUserId: 'hr_maker' });
    transitionPayrollState(db, run.id, 'CHECKER_VERIFIED', { actorUserId: 'payroll_checker' });
    const locked = transitionPayrollState(db, run.id, 'LOCKED', { actorUserId: 'payroll_checker' });
    assert.equal(locked.status, 'LOCKED');

    // Verify attendance rows are locked and recalculation is rejected
    assert.throws(() => runPayrollCalculation(db, 2026, 10), /already LOCKED/);
    const procRes = processAttendanceRange(db, '2026-10-01', '2026-10-05');
    assert.ok(procRes.skippedLocked > 0, 'Locked attendance records must be skipped by attendance processor');
  });

  // 9. Offboarding Hardware Template Clean-Up
  test('9. Offboarding Enqueues Automated Terminal Template Deletion', () => {
    const emp = db.prepare("SELECT * FROM employees WHERE emp_code = 'EMP-5001'").get();
    const cmds = enqueueTemplateDeletion(db, emp, 'hr_admin');
    assert.equal(cmds.length, 3, 'Must enqueue DELETE_USER_TEMPLATE command for all 3 active terminals');
    assert.ok(cmds[0].payload.includes('DATA DELETE USERINFO PIN=5001'));
  });

  // 10. Decimal Precision & Export Integrity (PDF + Bank CSV + Journal CSV + Muster Roll)
  test('10. Decimal Precision Invariant & Bank/Journal/Muster CSV Exports', () => {
    const run = db.prepare('SELECT * FROM payroll_runs WHERE period_year = 2026 AND period_month = 10').get();
    const payslips = db.prepare('SELECT * FROM payslips WHERE payroll_run_id = ?').all(run.id);
    for (const ps of payslips) {
      assert.equal(Math.round(ps.gross_pay - ps.total_deductions), ps.net_pay, `Zero-variance check for payslip #${ps.id}`);
    }
    const bankCsv = generateBankPayoutCsv(db, run.id);
    assert.ok(bankCsv.includes('50100456891234,HDFC0000142,Arjun Mehta,21980.00'), 'Decrypted AES-256 bank payout line must match Arjun Mehta');
    const journalCsv = generateAccountingJournalCsv(db, run.id);
    assert.ok(journalCsv.includes('Salary & Wages Expense'));
    const musterCsv = generateMusterRollCsv(db, 2026, 10);
    assert.ok(musterCsv.includes('EMP-1001,Arjun Mehta'));
  });

  // Async PDF test
  const run = db.prepare('SELECT * FROM payroll_runs WHERE period_year = 2026 AND period_month = 10').get();
  const ps = db.prepare('SELECT * FROM payslips WHERE payroll_run_id = ? LIMIT 1').get(run.id);
  const emp = db.prepare('SELECT * FROM employees WHERE id = ?').get(ps.employee_id);
  const comp = db.prepare('SELECT * FROM companies LIMIT 1').get();
  const items = db.prepare('SELECT * FROM payslip_line_items WHERE payslip_id = ?').all(ps.id);
  const pdfBuf = await generatePayslipPdfBuffer({ company: comp, run, employee: emp, payslip: ps, lineItems: items });
  assert.ok(pdfBuf.subarray(0, 5).toString() === '%PDF-', 'Generated payslip must be a valid PDF binary');
  console.log(`  [PASS] 11. PDF Payslip Generation (${pdfBuf.length} bytes, valid %PDF header)`);
  passed++;

  // Quarterly OT Cap check
  const qStats = getQuarterlyApprovedOtHours(db, 1, 2026, 10);
  assert.equal(qStats.hours, 10);
  console.log(`  [PASS] 12. Quarterly Statutory OT Cap Tracker (Q${qStats.quarter}: ${qStats.hours}h / 144h)`);
  passed++;

  console.log(`\nALL ${passed}/${passed} QA CHECKS PASSED WITH ZERO ERRORS!\n`);
}

runQA().catch(err => {
  console.error(err);
  process.exit(1);
});
