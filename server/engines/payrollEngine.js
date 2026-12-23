const Decimal = require('decimal.js');
const { sha256Hex } = require('../crypto');
const { logAudit } = require('../audit');
const { enumerateDates, isWeeklyOff } = require('./attendanceEngine');

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

function D(val) {
  return new Decimal(val || 0);
}

function getMonthBounds(year, month) {
  const mm = String(month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    startDate: `${year}-${mm}-01`,
    endDate: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
    calendarDays: lastDay
  };
}

function getQuarterBounds(year, month) {
  const qStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
  const qEndMonth = qStartMonth + 2;
  const start = `${year}-${String(qStartMonth).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(year, qEndMonth, 0)).getUTCDate();
  const end = `${year}-${String(qEndMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { start, end, quarter: Math.floor((month - 1) / 3) + 1 };
}

/**
 * Resolve effective-dated salary structure for an employee on a given period end date.
 */
function getEffectiveSalaryStructure(db, employeeId, asOfDate) {
  return db.prepare(`
    SELECT * FROM employee_salary_structures
    WHERE employee_id = ?
      AND effective_from <= ?
      AND (effective_to IS NULL OR effective_to >= ?)
    ORDER BY effective_from DESC
    LIMIT 1
  `).get(employeeId, asOfDate, asOfDate);
}

/**
 * Compute quarterly approved OT hours for an employee (144h statutory cap check).
 */
function getQuarterlyApprovedOtHours(db, employeeId, year, month) {
  const { start, end, quarter } = getQuarterBounds(year, month);
  const row = db.prepare(`
    SELECT COALESCE(SUM(approved_ot_mins), 0) AS total_mins
    FROM overtime_approvals
    WHERE employee_id = ? AND status = 'APPROVED'
      AND attendance_date >= ? AND attendance_date <= ?
  `).get(employeeId, start, end);
  return {
    quarter,
    hours: D(row ? row.total_mins : 0).div(60).toDecimalPlaces(2).toNumber()
  };
}

/**
 * Deterministic Payroll Calculation for a Single Employee (Spec Section 4.5 & 6.1)
 */
function calculateEmployeePayroll(db, employee, company, year, month, divisorPolicyOverride = null) {
  const { startDate, endDate, calendarDays } = getMonthBounds(year, month);
  const salary = getEffectiveSalaryStructure(db, employee.id, endDate);
  if (!salary) {
    throw new Error(`No effective salary structure found for ${employee.emp_code} (${employee.full_name}) as of ${endDate}`);
  }

  const shift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(employee.shift_id) || { standard_hours: 8.0 };
  const standardHours = D(shift.standard_hours || 8.0);
  const divisorPolicy = divisorPolicyOverride || company.payroll_divisor_default || 'FIXED_26';

  // Fetch attendance summaries for the month
  const summaries = db.prepare(`
    SELECT * FROM attendance_daily_summaries
    WHERE employee_id = ? AND attendance_date >= ? AND attendance_date <= ?
    ORDER BY attendance_date ASC
  `).all(employee.id, startDate, endDate);

  let presentDays = D(0);
  let halfDays = D(0);
  let paidLeaveDays = D(0);
  let unpaidLeaveDays = D(0);
  let onDutyDays = D(0);
  let wfhDays = D(0);
  let woDays = D(0);
  let holidayDays = D(0);
  let absentDays = D(0);
  let missedPunchDays = 0;
  let lateCount = 0;
  let regularWorkedMins = D(0);

  for (const s of summaries) {
    if (s.late_mins > 0) lateCount++;
    regularWorkedMins = regularWorkedMins.plus(s.total_worked_mins || 0);
    switch (s.status_code) {
      case 'P': presentDays = presentDays.plus(1); break;
      case 'HD': halfDays = halfDays.plus(1); break;
      case 'CL':
      case 'SL':
      case 'EL':
      case 'CO':
      case 'ML':
      case 'PL':
      case 'BL':
        paidLeaveDays = paidLeaveDays.plus(1);
        break;
      case 'LWP':
        unpaidLeaveDays = unpaidLeaveDays.plus(1);
        break;
      case 'OD': onDutyDays = onDutyDays.plus(1); break;
      case 'WFH': wfhDays = wfhDays.plus(1); break;
      case 'WO': woDays = woDays.plus(1); break;
      case 'H': holidayDays = holidayDays.plus(1); break;
      case 'MP':
        missedPunchDays++;
        absentDays = absentDays.plus(1);
        break;
      case 'A':
      default:
        absentDays = absentDays.plus(1);
        break;
    }
  }

  // Late-Mark Escalation: e.g. 0.5 days LOP per 3 late marks in calendar month
  const lateThreshold = Number(company.late_marks_per_half_day || 3);
  const lateEscalatedLop = lateThreshold > 0
    ? D(Math.floor(lateCount / lateThreshold)).mul('0.5')
    : D(0);

  // Paid Days & LOP Days (Spec Page 9-10)
  // Total Paid Days = P + (HD * 0.5) + Paid Leaves + OD + WFH + WO + H - Late Escalated LOP
  const totalPaidDays = Decimal.max(
    0,
    presentDays
      .plus(halfDays.mul('0.5'))
      .plus(paidLeaveDays)
      .plus(onDutyDays)
      .plus(wfhDays)
      .plus(woDays)
      .plus(holidayDays)
      .minus(lateEscalatedLop)
  );

  // LOP Days = Absent + Unpaid Leaves + (Half-Days * 0.5) + Late Escalated LOP
  const lopDays = absentDays
    .plus(unpaidLeaveDays)
    .plus(halfDays.mul('0.5'))
    .plus(lateEscalatedLop);

  // Divisor calculation
  let divisor;
  if (divisorPolicy === 'CALENDAR_DAYS') {
    divisor = D(calendarDays);
  } else if (divisorPolicy === 'FIXED_30') {
    divisor = D(30);
  } else if (divisorPolicy === 'ACTUAL_WORKDAYS') {
    const holidays = db.prepare('SELECT holiday_date FROM holidays WHERE holiday_date >= ? AND holiday_date <= ?').all(startDate, endDate);
    const holidaySet = new Set(holidays.map(h => h.holiday_date));
    let scheduledWorkdays = 0;
    for (const d of enumerateDates(startDate, endDate)) {
      if (!holidaySet.has(d) && !isWeeklyOff(d, employee.weekly_off_pattern)) scheduledWorkdays++;
    }
    divisor = D(Math.max(1, scheduledWorkdays));
  } else {
    // FIXED_26 (India 2026 Labour Codes default)
    divisor = D(26);
  }

  const monthlyGross = D(salary.monthly_gross);
  let dailyRate;
  let hourlyRate;
  let absenceDeduction = D(0);
  let earnedFixedGross = D(0);

  if (employee.pay_model === 'DAILY') {
    dailyRate = D(salary.daily_rate);
    hourlyRate = dailyRate.div(standardHours).toDecimalPlaces(2);
    earnedFixedGross = totalPaidDays.mul(dailyRate).toDecimalPlaces(2);
  } else if (employee.pay_model === 'HOURLY') {
    hourlyRate = D(salary.hourly_rate);
    dailyRate = hourlyRate.mul(standardHours).toDecimalPlaces(2);
    const regularHours = regularWorkedMins.div(60);
    earnedFixedGross = regularHours.mul(hourlyRate).toDecimalPlaces(2);
  } else {
    // SALARIED
    dailyRate = monthlyGross.div(divisor).toDecimalPlaces(2);
    hourlyRate = dailyRate.div(standardHours).toDecimalPlaces(2);
    absenceDeduction = lopDays.mul(dailyRate).toDecimalPlaces(2);
    earnedFixedGross = Decimal.max(0, monthlyGross.minus(absenceDeduction)).toDecimalPlaces(2);
  }

  // Approved Overtime Calculation (only status = 'APPROVED')
  const otRows = db.prepare(`
    SELECT approved_ot_mins, ot_multiplier
    FROM overtime_approvals
    WHERE employee_id = ? AND status = 'APPROVED'
      AND attendance_date >= ? AND attendance_date <= ?
  `).all(employee.id, startDate, endDate);

  let approvedOtHours = D(0);
  let overtimeAmount = D(0);
  for (const ot of otRows) {
    const hrs = D(ot.approved_ot_mins).div(60);
    const mult = D(ot.ot_multiplier || company.ot_multiplier_default || 2.0);
    approvedOtHours = approvedOtHours.plus(hrs);
    overtimeAmount = overtimeAmount.plus(hrs.mul(hourlyRate).mul(mult));
  }
  approvedOtHours = approvedOtHours.toDecimalPlaces(2);
  overtimeAmount = overtimeAmount.toDecimalPlaces(2);

  // Retroactive Adjustments / Arrears for this month
  const adjustments = db.prepare(`
    SELECT * FROM payroll_adjustments
    WHERE employee_id = ? AND target_year = ? AND target_month = ?
  `).all(employee.id, year, month);

  let arrearsEarnings = D(0);
  let otherAdjustmentDeductions = D(0);
  for (const adj of adjustments) {
    if (adj.category === 'EARNING') arrearsEarnings = arrearsEarnings.plus(adj.amount);
    else otherAdjustmentDeductions = otherAdjustmentDeductions.plus(adj.amount);
  }

  const grossPay = earnedFixedGross.plus(overtimeAmount).plus(arrearsEarnings).toDecimalPlaces(2);

  // ---------------------------------------------------------------------------
  // INDIA 2026 STATUTORY COMPLIANCE ENGINE (Spec Section 6.1)
  // ---------------------------------------------------------------------------
  // 1. 50% Wage Definition Rule (Sec 2(y) Code on Wages, 2019 & Sec 2(88) Social Security, 2020)
  const basicPlusDa = D(salary.basic_amount).plus(salary.da_amount || 0);
  const excludedAllowances = D(salary.hra_amount || 0)
    .plus(salary.conveyance_amount || 0)
    .plus(salary.special_allowance || 0);
  const totalStructureRemuneration = basicPlusDa.plus(excludedAllowances);

  let statutoryWageRatio = D(1);
  let wage50RuleTriggered = false;
  if (totalStructureRemuneration.gt(0)) {
    let statutoryMasterWage = basicPlusDa;
    const fiftyPercentRemuneration = totalStructureRemuneration.mul('0.5');
    if (company.wage_50_percent_rule_enabled && excludedAllowances.gt(fiftyPercentRemuneration)) {
      const excessAllowances = excludedAllowances.minus(fiftyPercentRemuneration);
      statutoryMasterWage = basicPlusDa.plus(excessAllowances);
      wage50RuleTriggered = true;
    }
    statutoryWageRatio = Decimal.min(1, statutoryMasterWage.div(totalStructureRemuneration));
  }

  // Earned PF Base excludes Overtime (per Spec Page 10)
  const earnedStatutoryWage = earnedFixedGross.mul(statutoryWageRatio).toDecimalPlaces(2);
  const epfCeiling = D(company.epf_wage_ceiling || 25000);
  const pfBase = Decimal.min(earnedStatutoryWage, epfCeiling);

  // Employee & Employer EPF / EPS / EDLI (rounded to nearest rupee per EPFO & Spec Page 10)
  let empEpf = D(0);
  let erEpf = D(0);
  let erEps = D(0);
  let erEdli = D(0);

  if (salary.pf_applicable && pfBase.gt(0)) {
    empEpf = pfBase.mul(company.pf_rate_emp || 0.12).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
    // EPS 8.33% capped at ₹2,083 on ₹25,000 ceiling
    erEps = Decimal.min(
      pfBase.mul(company.pf_rate_er_eps || 0.0833).toDecimalPlaces(0, Decimal.ROUND_HALF_UP),
      D(2083)
    );
    erEpf = pfBase.mul(company.pf_rate_er_epf || 0.0367).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
    // EDLI 0.50% capped at ₹125 on ₹25,000 ceiling
    erEdli = Decimal.min(
      pfBase.mul(company.pf_rate_er_edli || 0.005).toDecimalPlaces(0, Decimal.ROUND_HALF_UP),
      D(125)
    );
  }

  // ESI (₹21,000 ceiling, ₹25,000 for certified disability; Employee exempt if daily wage <= ₹176)
  const esiCeiling = employee.is_disabled_certified
    ? D(company.esi_disability_ceiling || 25000)
    : D(company.esi_wage_ceiling || 21000);

  let empEsi = D(0);
  let erEsi = D(0);
  let esiExemptReason = null;

  if (salary.esi_applicable && monthlyGross.lte(esiCeiling) && grossPay.gt(0)) {
    erEsi = grossPay.mul(company.esi_rate_er || 0.0325).ceil();
    if (dailyRate.lte(D(company.esi_daily_exempt_limit || 176))) {
      empEsi = D(0);
      esiExemptReason = `Exempt (Daily wage ₹${dailyRate.toFixed(2)} <= ₹${company.esi_daily_exempt_limit || 176})`;
    } else {
      empEsi = grossPay.mul(company.esi_rate_emp || 0.0075).ceil();
    }
  } else {
    esiExemptReason = `Exempt (Monthly gross ₹${monthlyGross.toFixed(2)} exceeds ₹${esiCeiling.toFixed(0)} ceiling)`;
  }

  // Professional Tax (PT), TDS, LWF
  const ptAmount = salary.pt_applicable && grossPay.gt(0) ? D(salary.pt_amount || 0).toDecimalPlaces(2) : D(0);
  const tdsAmount = D(salary.tds_monthly || 0).toDecimalPlaces(2);
  const lwfAmount = D(salary.lwf_monthly || 0).toDecimalPlaces(2);

  // Internal Recoveries
  const advanceRecovery = D(salary.advance_recovery_monthly || 0).toDecimalPlaces(2);
  const loanEmi = D(salary.loan_emi_monthly || 0).toDecimalPlaces(2);

  const totalDeductions = empEpf
    .plus(empEsi)
    .plus(ptAmount)
    .plus(tdsAmount)
    .plus(lwfAmount)
    .plus(advanceRecovery)
    .plus(loanEmi)
    .plus(otherAdjustmentDeductions)
    .toDecimalPlaces(2);

  const netPay = Decimal.max(0, grossPay.minus(totalDeductions)).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  const employerStatutoryTotal = erEpf.plus(erEps).plus(erEdli).plus(erEsi).toDecimalPlaces(2);

  // Build itemized line items
  const lineItems = [];
  lineItems.push({
    category: 'EARNING',
    component_name: 'Earned Fixed Base Gross',
    amount: earnedFixedGross.toNumber(),
    is_employer_contribution: 0,
    calculation_note: employee.pay_model === 'SALARIED'
      ? `Master ₹${monthlyGross.toFixed(2)} - ${lopDays.toFixed(1)} LOP × ₹${dailyRate.toFixed(2)}/day`
      : `${totalPaidDays.toFixed(1)} paid units × ₹${dailyRate.toFixed(2)}`
  });

  if (overtimeAmount.gt(0)) {
    lineItems.push({
      category: 'EARNING',
      component_name: 'Overtime Earnings',
      amount: overtimeAmount.toNumber(),
      is_employer_contribution: 0,
      calculation_note: `${approvedOtHours.toFixed(2)} Approved OT hrs × ₹${hourlyRate.toFixed(2)} × ${company.ot_multiplier_default || 2.0}x`
    });
  }

  for (const adj of adjustments) {
    lineItems.push({
      category: adj.category === 'EARNING' ? 'EARNING' : 'OTHER_DEDUCTION',
      component_name: adj.component_name,
      amount: D(adj.amount).toDecimalPlaces(2).toNumber(),
      is_employer_contribution: 0,
      calculation_note: `Retroactive Adjustment: ${adj.reason}`
    });
  }

  if (empEpf.gt(0)) {
    lineItems.push({
      category: 'STATUTORY_DEDUCTION',
      component_name: 'Employee EPF Contribution',
      amount: empEpf.toNumber(),
      is_employer_contribution: 0,
      calculation_note: `12% of ₹${pfBase.toFixed(2)} PF base${wage50RuleTriggered ? ' (50% Wage Rule applied)' : ''} (cap ₹${epfCeiling.toFixed(0)})`
    });
  }

  if (empEsi.gt(0)) {
    lineItems.push({
      category: 'STATUTORY_DEDUCTION',
      component_name: 'Employee ESI Contribution',
      amount: empEsi.toNumber(),
      is_employer_contribution: 0,
      calculation_note: `0.75% of ₹${grossPay.toFixed(2)}`
    });
  }

  if (ptAmount.gt(0)) {
    lineItems.push({
      category: 'STATUTORY_DEDUCTION',
      component_name: 'Professional Tax (PT)',
      amount: ptAmount.toNumber(),
      is_employer_contribution: 0,
      calculation_note: 'State slab rate'
    });
  }

  if (tdsAmount.gt(0)) {
    lineItems.push({
      category: 'STATUTORY_DEDUCTION',
      component_name: 'Income Tax (TDS)',
      amount: tdsAmount.toNumber(),
      is_employer_contribution: 0,
      calculation_note: 'Monthly TDS withholding'
    });
  }

  if (lwfAmount.gt(0)) {
    lineItems.push({
      category: 'STATUTORY_DEDUCTION',
      component_name: 'Labour Welfare Fund (LWF)',
      amount: lwfAmount.toNumber(),
      is_employer_contribution: 0,
      calculation_note: 'State LWF contribution'
    });
  }

  if (advanceRecovery.gt(0)) {
    lineItems.push({
      category: 'OTHER_DEDUCTION',
      component_name: 'Salary Advance Recovery',
      amount: advanceRecovery.toNumber(),
      is_employer_contribution: 0,
      calculation_note: 'Amortized recovery installment'
    });
  }

  if (loanEmi.gt(0)) {
    lineItems.push({
      category: 'OTHER_DEDUCTION',
      component_name: 'Loan EMI Recovery',
      amount: loanEmi.toNumber(),
      is_employer_contribution: 0,
      calculation_note: 'Monthly loan installment'
    });
  }

  // Employer CTC Breakdown
  if (erEpf.gt(0)) {
    lineItems.push({
      category: 'EMPLOYER_CONTRIBUTION',
      component_name: 'Employer EPF (3.67%)',
      amount: erEpf.toNumber(),
      is_employer_contribution: 1,
      calculation_note: `3.67% of ₹${pfBase.toFixed(2)}`
    });
  }
  if (erEps.gt(0)) {
    lineItems.push({
      category: 'EMPLOYER_CONTRIBUTION',
      component_name: 'Employer EPS (8.33%)',
      amount: erEps.toNumber(),
      is_employer_contribution: 1,
      calculation_note: `8.33% of ₹${pfBase.toFixed(2)} (capped ₹2,083)`
    });
  }
  if (erEdli.gt(0)) {
    lineItems.push({
      category: 'EMPLOYER_CONTRIBUTION',
      component_name: 'Employer EDLI (0.50%)',
      amount: erEdli.toNumber(),
      is_employer_contribution: 1,
      calculation_note: `0.50% of ₹${pfBase.toFixed(2)} (capped ₹125)`
    });
  }
  if (erEsi.gt(0)) {
    lineItems.push({
      category: 'EMPLOYER_CONTRIBUTION',
      component_name: 'Employer ESI (3.25%)',
      amount: erEsi.toNumber(),
      is_employer_contribution: 1,
      calculation_note: `3.25% of ₹${grossPay.toFixed(2)}`
    });
  }

  const snapshotPayload = JSON.stringify({
    emp_code: employee.emp_code,
    year,
    month,
    gross_pay: grossPay.toNumber(),
    total_deductions: totalDeductions.toNumber(),
    net_pay: netPay.toNumber(),
    lineItems
  });

  return {
    employee_id: employee.id,
    paid_days: totalPaidDays.toNumber(),
    lop_days: lopDays.toNumber(),
    present_days: presentDays.toNumber(),
    half_days: halfDays.toNumber(),
    leave_days: paidLeaveDays.toNumber(),
    wo_days: woDays.toNumber(),
    holiday_days: holidayDays.toNumber(),
    absent_days: absentDays.toNumber(),
    late_escalated_lop: lateEscalatedLop.toNumber(),
    missed_punch_days: missedPunchDays,
    ot_hours: approvedOtHours.toNumber(),
    daily_rate: dailyRate.toNumber(),
    hourly_rate: hourlyRate.toNumber(),
    earned_fixed_gross: earnedFixedGross.toNumber(),
    ot_amount: overtimeAmount.toNumber(),
    gross_pay: grossPay.toNumber(),
    total_deductions: totalDeductions.toNumber(),
    net_pay: netPay.toNumber(),
    employer_statutory_total: employerStatutoryTotal.toNumber(),
    pdf_snapshot_hash: sha256Hex(snapshotPayload),
    wage_50_rule_triggered: wage50RuleTriggered,
    esi_exempt_reason: esiExemptReason,
    lineItems
  };
}

/**
 * Create or Run Payroll for a Period
 */
function runPayrollCalculation(db, year, month, { divisorPolicy = null, actorUserId = 'payroll_officer', actorRole = 'PAYROLL_OFFICER' } = {}) {
  const company = db.prepare('SELECT * FROM companies LIMIT 1').get();
  const { startDate, endDate } = getMonthBounds(year, month);

  // Check if run already exists and is LOCKED/DISBURSED
  let run = db.prepare('SELECT * FROM payroll_runs WHERE company_id = ? AND period_year = ? AND period_month = ?')
    .get(company.id, year, month);

  if (run && (run.status === 'LOCKED' || run.status === 'DISBURSED')) {
    throw new Error(`Payroll run for ${year}-${String(month).padStart(2, '0')} is already ${run.status} and cannot be recalculated.`);
  }

  // Cutoff check: check for unresolved Missed Punches (MP)
  const mpCountRow = db.prepare(`
    SELECT COUNT(*) AS cnt FROM attendance_daily_summaries
    WHERE attendance_date >= ? AND attendance_date <= ? AND status_code = 'MP'
  `).get(startDate, endDate);

  if (mpCountRow && mpCountRow.cnt > 0) {
    throw new Error(`Payroll Cutoff Blocked: ${mpCountRow.cnt} unresolved Missed Punch (MP) exception(s) exist in ${year}-${String(month).padStart(2, '0')}. Resolve or regularize them first.`);
  }

  const effectiveDivisor = divisorPolicy || company.payroll_divisor_default || 'FIXED_26';

  if (!run) {
    const info = db.prepare(`
      INSERT INTO payroll_runs (company_id, period_year, period_month, divisor_policy, status)
      VALUES (?, ?, ?, ?, 'CUTOFF_RESOLVED')
    `).run(company.id, year, month, effectiveDivisor);
    run = db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(info.lastInsertRowid);
  } else {
    db.prepare('DELETE FROM payslips WHERE payroll_run_id = ?').run(run.id);
    db.prepare('UPDATE payroll_runs SET divisor_policy = ? WHERE id = ?').run(effectiveDivisor, run.id);
  }

  // Fetch all employees active during any part of the month
  const employees = db.prepare(`
    SELECT * FROM employees
    WHERE company_id = ?
      AND date_of_joining <= ?
      AND (exit_date IS NULL OR exit_date >= ?)
  `).all(company.id, endDate, startDate);

  let totalGross = D(0);
  let totalDeductions = D(0);
  let totalNet = D(0);
  let totalEmployerStatutory = D(0);
  const payslips = [];

  for (const emp of employees) {
    const calc = calculateEmployeePayroll(db, emp, company, year, month, effectiveDivisor);
    const psInfo = db.prepare(`
      INSERT INTO payslips (
        payroll_run_id, employee_id, paid_days, lop_days, present_days, half_days,
        leave_days, wo_days, holiday_days, absent_days, late_escalated_lop,
        ot_hours, daily_rate, hourly_rate, earned_fixed_gross, ot_amount,
        gross_pay, total_deductions, net_pay, employer_statutory_total, pdf_snapshot_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      run.id, calc.employee_id, calc.paid_days, calc.lop_days, calc.present_days, calc.half_days,
      calc.leave_days, calc.wo_days, calc.holiday_days, calc.absent_days, calc.late_escalated_lop,
      calc.ot_hours, calc.daily_rate, calc.hourly_rate, calc.earned_fixed_gross, calc.ot_amount,
      calc.gross_pay, calc.total_deductions, calc.net_pay, calc.employer_statutory_total, calc.pdf_snapshot_hash
    );

    const payslipId = Number(psInfo.lastInsertRowid);
    const liStmt = db.prepare(`
      INSERT INTO payslip_line_items (payslip_id, category, component_name, amount, is_employer_contribution, calculation_note)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const li of calc.lineItems) {
      liStmt.run(payslipId, li.category, li.component_name, li.amount, li.is_employer_contribution, li.calculation_note);
    }

    // Mark retroactive adjustments as applied
    db.prepare(`
      UPDATE payroll_adjustments SET applied_in_run_id = ?
      WHERE employee_id = ? AND target_year = ? AND target_month = ?
    `).run(run.id, emp.id, year, month);

    totalGross = totalGross.plus(calc.gross_pay);
    totalDeductions = totalDeductions.plus(calc.total_deductions);
    totalNet = totalNet.plus(calc.net_pay);
    totalEmployerStatutory = totalEmployerStatutory.plus(calc.employer_statutory_total);
    payslips.push({ id: payslipId, emp_code: emp.emp_code, full_name: emp.full_name, ...calc });
  }

  db.prepare(`
    UPDATE payroll_runs
    SET status = 'CALCULATION_RUN',
        total_gross = ?,
        total_deductions = ?,
        total_net = ?,
        total_employer_statutory = ?
    WHERE id = ?
  `).run(totalGross.toNumber(), totalDeductions.toNumber(), totalNet.toNumber(), totalEmployerStatutory.toNumber(), run.id);

  logAudit(db, {
    actorUserId,
    actorRole,
    action: 'PAYROLL_CALCULATION_RUN',
    entityType: 'payroll_run',
    entityId: run.id,
    after: {
      period: `${year}-${String(month).padStart(2, '0')}`,
      employees: payslips.length,
      total_gross: totalGross.toNumber(),
      total_net: totalNet.toNumber()
    }
  });

  return {
    run: db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(run.id),
    payslips
  };
}

const VALID_TRANSITIONS = {
  CALCULATION_RUN: ['MAKER_SUBMITTED'],
  MAKER_SUBMITTED: ['CHECKER_VERIFIED', 'CALCULATION_RUN'],
  CHECKER_VERIFIED: ['LOCKED', 'MAKER_SUBMITTED'],
  LOCKED: ['DISBURSED']
};

function transitionPayrollState(db, runId, targetStatus, { actorUserId = 'admin', actorRole = 'SUPER_ADMIN', reason = '' } = {}) {
  const run = db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(runId);
  if (!run) throw new Error('Payroll run not found');

  const allowed = VALID_TRANSITIONS[run.status] || [];
  if (!allowed.includes(targetStatus)) {
    throw new Error(`Invalid payroll state transition from ${run.status} to ${targetStatus}`);
  }

  const { startDate, endDate } = getMonthBounds(run.period_year, run.period_month);

  if (targetStatus === 'MAKER_SUBMITTED') {
    db.prepare('UPDATE payroll_runs SET status = ?, maker_user_id = ? WHERE id = ?')
      .run(targetStatus, actorUserId, runId);
  } else if (targetStatus === 'CHECKER_VERIFIED') {
    db.prepare('UPDATE payroll_runs SET status = ?, checker_user_id = ? WHERE id = ?')
      .run(targetStatus, actorUserId, runId);
  } else if (targetStatus === 'LOCKED') {
    // Re-verify zero MP before locking
    const mpCount = db.prepare(`
      SELECT COUNT(*) AS cnt FROM attendance_daily_summaries
      WHERE attendance_date >= ? AND attendance_date <= ? AND status_code = 'MP'
    `).get(startDate, endDate);
    if (mpCount && mpCount.cnt > 0) {
      throw new Error(`Cannot lock payroll: ${mpCount.cnt} unresolved Missed Punch (MP) record(s) remain.`);
    }

    db.prepare("UPDATE payroll_runs SET status = 'LOCKED', locked_at = datetime('now') WHERE id = ?").run(runId);
    // Freeze all attendance summaries for this month
    db.prepare(`
      UPDATE attendance_daily_summaries
      SET locked_by_payroll_run_id = ?
      WHERE attendance_date >= ? AND attendance_date <= ?
    `).run(runId, startDate, endDate);
  } else if (targetStatus === 'DISBURSED') {
    db.prepare("UPDATE payroll_runs SET status = 'DISBURSED', disbursed_at = datetime('now') WHERE id = ?").run(runId);
  } else {
    db.prepare('UPDATE payroll_runs SET status = ? WHERE id = ?').run(targetStatus, runId);
  }

  logAudit(db, {
    actorUserId,
    actorRole,
    action: `PAYROLL_${targetStatus}`,
    entityType: 'payroll_run',
    entityId: runId,
    before: { status: run.status },
    after: { status: targetStatus },
    reason
  });

  return db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(runId);
}

module.exports = {
  getMonthBounds,
  getQuarterBounds,
  getEffectiveSalaryStructure,
  getQuarterlyApprovedOtHours,
  calculateEmployeePayroll,
  runPayrollCalculation,
  transitionPayrollState
};
