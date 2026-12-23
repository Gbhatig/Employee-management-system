const { decryptAES256 } = require('../crypto');
const { getMonthBounds } = require('./payrollEngine');

function csvEscape(val) {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Corporate Banking Disbursement File (Spec Section 4.6):
 * Beneficiary Account Number | IFSC Code | Beneficiary Full Name | Net Amount | Transaction Narration
 */
function generateBankPayoutCsv(db, runId) {
  const run = db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(runId);
  if (!run) throw new Error('Payroll run not found');

  const rows = db.prepare(`
    SELECT p.net_pay, e.full_name, e.emp_code, e.bank_account_enc, e.bank_ifsc, e.payment_mode
    FROM payslips p
    JOIN employees e ON e.id = p.employee_id
    WHERE p.payroll_run_id = ? AND p.net_pay > 0
    ORDER BY e.emp_code ASC
  `).all(runId);

  const periodTag = `${run.period_year}-${String(run.period_month).padStart(2, '0')}`;
  const header = 'Beneficiary Account Number,IFSC Code,Beneficiary Full Name,Net Amount,Transaction Narration';
  const lines = [header];

  for (const r of rows) {
    const acct = decryptAES256(r.bank_account_enc) || 'MISSING_ACCOUNT';
    const narration = `SAL ${periodTag} ${r.emp_code}`;
    lines.push([
      csvEscape(acct),
      csvEscape(r.bank_ifsc || ''),
      csvEscape(r.full_name),
      csvEscape(Number(r.net_pay).toFixed(2)),
      csvEscape(narration)
    ].join(','));
  }
  return lines.join('\n');
}

/**
 * Comprehensive Monthly Wage Register CSV (Spec Section 4.6)
 */
function generateWageRegisterCsv(db, runId) {
  const rows = db.prepare(`
    SELECT p.*, e.emp_code, e.full_name, e.designation, e.employment_type, e.pay_model, d.name AS department
    FROM payslips p
    JOIN employees e ON e.id = p.employee_id
    LEFT JOIN departments d ON d.id = e.dept_id
    WHERE p.payroll_run_id = ?
    ORDER BY e.emp_code ASC
  `).all(runId);

  const header = [
    'Emp Code', 'Full Name', 'Department', 'Employment Type', 'Pay Model',
    'Paid Days', 'LOP Days', 'Present', 'Half-Day', 'Leave', 'WO', 'Holiday', 'Absent',
    'OT Hours', 'Daily Rate', 'Earned Fixed Gross', 'OT Amount', 'Total Gross',
    'Total Deductions', 'Net Pay', 'Employer Statutory Overhead'
  ].join(',');

  const lines = [header];
  for (const r of rows) {
    lines.push([
      r.emp_code, r.full_name, r.department || '', r.employment_type, r.pay_model,
      r.paid_days, r.lop_days, r.present_days, r.half_days, r.leave_days, r.wo_days, r.holiday_days, r.absent_days,
      r.ot_hours, r.daily_rate, r.earned_fixed_gross, r.ot_amount, r.gross_pay,
      r.total_deductions, r.net_pay, r.employer_statutory_total
    ].map(csvEscape).join(','));
  }
  return lines.join('\n');
}

/**
 * Form A Compliant Monthly Attendance Muster Roll CSV (Spec Section 4.6)
 */
function generateMusterRollCsv(db, year, month) {
  const { startDate, endDate, calendarDays } = getMonthBounds(year, month);
  const employees = db.prepare('SELECT id, emp_code, full_name, designation FROM employees ORDER BY emp_code ASC').all();
  const summaries = db.prepare(`
    SELECT employee_id, attendance_date, status_code
    FROM attendance_daily_summaries
    WHERE attendance_date >= ? AND attendance_date <= ?
  `).all(startDate, endDate);

  const map = new Map();
  for (const s of summaries) {
    map.set(`${s.employee_id}:${s.attendance_date}`, s.status_code);
  }

  const dayHeaders = [];
  for (let d = 1; d <= calendarDays; d++) dayHeaders.push(`D${String(d).padStart(2, '0')}`);

  const lines = [['Emp Code', 'Full Name', 'Designation', ...dayHeaders].map(csvEscape).join(',')];
  const mm = String(month).padStart(2, '0');

  for (const emp of employees) {
    const cells = [emp.emp_code, emp.full_name, emp.designation || ''];
    for (let d = 1; d <= calendarDays; d++) {
      const dateStr = `${year}-${mm}-${String(d).padStart(2, '0')}`;
      cells.push(map.get(`${emp.id}:${dateStr}`) || '-');
    }
    lines.push(cells.map(csvEscape).join(','));
  }
  return lines.join('\n');
}

/**
 * Accounting Journal Export CSV (Tally / ERPNext / Zoho Books / SAP GL Format)
 */
function generateAccountingJournalCsv(db, runId) {
  const run = db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(runId);
  if (!run) throw new Error('Payroll run not found');
  const period = `${run.period_year}-${String(run.period_month).padStart(2, '0')}`;

  const totals = db.prepare(`
    SELECT
      component_name,
      category,
      is_employer_contribution,
      ROUND(SUM(amount), 2) AS total_amount
    FROM payslip_line_items li
    JOIN payslips p ON p.id = li.payslip_id
    WHERE p.payroll_run_id = ?
    GROUP BY component_name, category, is_employer_contribution
  `).all(runId);

  const lines = ['Journal Date,Period,Account Code,Account Name,Debit (INR),Credit (INR),Narration'];
  const jDate = `${period}-28`;

  // Debit: Salary & Wages Expense (Total Gross)
  lines.push([jDate, period, '5100-SAL', 'Salary & Wages Expense', Number(run.total_gross).toFixed(2), '0.00', `Payroll Gross Expense ${period}`].map(csvEscape).join(','));

  // Debit: Employer Statutory Overhead Expense
  if (Number(run.total_employer_statutory) > 0) {
    lines.push([jDate, period, '5110-STAT', 'Employer Statutory Contribution Expense', Number(run.total_employer_statutory).toFixed(2), '0.00', `Employer EPF/EPS/EDLI/ESI ${period}`].map(csvEscape).join(','));
  }

  // Credits: Statutory & Other Deduction Liabilities + Employer Contribution Payables
  for (const t of totals) {
    if (t.category === 'STATUTORY_DEDUCTION' || t.category === 'OTHER_DEDUCTION' || t.is_employer_contribution === 1) {
      const acctCode = t.is_employer_contribution ? '2110-ER-STAT' : t.category === 'STATUTORY_DEDUCTION' ? '2100-STAT' : '2200-RECV';
      lines.push([jDate, period, acctCode, `${t.component_name} Payable`, '0.00', Number(t.total_amount).toFixed(2), `${t.component_name} ${period}`].map(csvEscape).join(','));
    }
  }

  // Credit: Bank Clearing Account (Total Net Pay)
  lines.push([jDate, period, '1010-BANK', 'Salary Bank Clearing Account', '0.00', Number(run.total_net).toFixed(2), `Net Salary Disbursement ${period}`].map(csvEscape).join(','));

  return lines.join('\n');
}

module.exports = {
  generateBankPayoutCsv,
  generateWageRegisterCsv,
  generateMusterRollCsv,
  generateAccountingJournalCsv
};
