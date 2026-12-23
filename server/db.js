const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');

function createDatabase(dbPath) {
  const targetPath = dbPath || path.join(DATA_DIR, 'biopay.db');
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  return db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      currency TEXT DEFAULT 'INR',
      timezone TEXT DEFAULT 'Asia/Kolkata',
      payroll_divisor_default TEXT DEFAULT 'FIXED_26',
      ot_multiplier_default REAL DEFAULT 2.00,
      statutory_preset TEXT DEFAULT 'INDIA_2026',
      debounce_seconds INTEGER DEFAULT 180,
      late_marks_per_half_day INTEGER DEFAULT 3,
      sandwich_policy_enabled INTEGER DEFAULT 0,
      epf_wage_ceiling REAL DEFAULT 25000.00,
      esi_wage_ceiling REAL DEFAULT 21000.00,
      esi_disability_ceiling REAL DEFAULT 25000.00,
      esi_daily_exempt_limit REAL DEFAULT 176.00,
      quarterly_ot_cap_hours REAL DEFAULT 144.00,
      wage_50_percent_rule_enabled INTEGER DEFAULT 1,
      pf_rate_emp REAL DEFAULT 0.12,
      pf_rate_er_epf REAL DEFAULT 0.0367,
      pf_rate_er_eps REAL DEFAULT 0.0833,
      pf_rate_er_edli REAL DEFAULT 0.005,
      esi_rate_emp REAL DEFAULT 0.0075,
      esi_rate_er REAL DEFAULT 0.0325,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      name TEXT NOT NULL,
      state_code TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      shift_type TEXT DEFAULT 'FIXED',
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      split_start_time TEXT,
      split_end_time TEXT,
      crosses_midnight INTEGER DEFAULT 0,
      unpaid_break_mins INTEGER DEFAULT 60,
      late_grace_mins INTEGER DEFAULT 15,
      early_exit_mins INTEGER DEFAULT 15,
      half_day_min_mins INTEGER DEFAULT 240,
      full_day_min_mins INTEGER DEFAULT 450,
      capture_before_mins INTEGER DEFAULT 120,
      capture_after_mins INTEGER DEFAULT 240,
      ot_grace_mins INTEGER DEFAULT 30,
      max_daily_ot_hours REAL DEFAULT 4.0,
      standard_hours REAL DEFAULT 8.0,
      pairing_mode TEXT DEFAULT 'FIRST_IN_LAST_OUT'
    );

    CREATE TABLE IF NOT EXISTS holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      location_id INTEGER REFERENCES locations(id),
      holiday_date TEXT NOT NULL,
      name TEXT NOT NULL,
      holiday_type TEXT DEFAULT 'NATIONAL',
      UNIQUE(company_id, holiday_date)
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      emp_code TEXT NOT NULL UNIQUE,
      device_user_id TEXT NOT NULL,
      full_name TEXT NOT NULL,
      work_email TEXT,
      mobile_contact TEXT,
      designation TEXT DEFAULT 'Staff',
      cost_center TEXT DEFAULT 'CC-01',
      dept_id INTEGER REFERENCES departments(id),
      location_id INTEGER REFERENCES locations(id),
      manager_id INTEGER REFERENCES employees(id),
      shift_id INTEGER REFERENCES shifts(id),
      weekly_off_pattern TEXT DEFAULT 'SUN',
      employment_type TEXT NOT NULL DEFAULT 'PERMANENT',
      pay_model TEXT NOT NULL DEFAULT 'SALARIED',
      status TEXT DEFAULT 'ACTIVE',
      date_of_joining TEXT NOT NULL,
      probation_end_date TEXT,
      exit_date TEXT,
      ot_eligible INTEGER DEFAULT 1,
      attendance_exempt INTEGER DEFAULT 0,
      is_disabled_certified INTEGER DEFAULT 0,
      alt_auth_mode TEXT DEFAULT 'FINGERPRINT',
      bank_account_enc TEXT,
      bank_account_last4 TEXT,
      bank_ifsc TEXT,
      payment_mode TEXT DEFAULT 'BANK_TRANSFER',
      tax_id_masked TEXT,
      nominee_name TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(company_id, device_user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_emp_lookup ON employees(company_id, emp_code, status);

    CREATE TABLE IF NOT EXISTS employee_salary_structures (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      monthly_gross REAL NOT NULL,
      basic_amount REAL NOT NULL,
      da_amount REAL DEFAULT 0.00,
      hra_amount REAL DEFAULT 0.00,
      conveyance_amount REAL DEFAULT 0.00,
      special_allowance REAL DEFAULT 0.00,
      daily_rate REAL NOT NULL,
      hourly_rate REAL NOT NULL,
      pf_applicable INTEGER DEFAULT 1,
      esi_applicable INTEGER DEFAULT 1,
      pt_applicable INTEGER DEFAULT 1,
      pt_amount REAL DEFAULT 200.00,
      tds_monthly REAL DEFAULT 0.00,
      lwf_monthly REAL DEFAULT 0.00,
      advance_recovery_monthly REAL DEFAULT 0.00,
      loan_emi_monthly REAL DEFAULT 0.00,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_salary_history ON employee_salary_structures(employee_id, effective_from, effective_to);

    CREATE TABLE IF NOT EXISTS biometric_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      location_id INTEGER NOT NULL REFERENCES locations(id),
      serial_number TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      protocol_type TEXT NOT NULL DEFAULT 'ADMS_PUSH',
      ip_address TEXT,
      comm_port INTEGER DEFAULT 4370,
      firmware_version TEXT DEFAULT 'Ver 6.60',
      timezone_offset TEXT DEFAULT '+05:30',
      last_heartbeat_at TEXT,
      is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS device_commands (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_serial_number TEXT NOT NULL,
      command_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      created_at TEXT DEFAULT (datetime('now')),
      acked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS raw_punch_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_type TEXT DEFAULT 'ADMS_PUSH',
      device_serial_number TEXT NOT NULL,
      source_log_id TEXT,
      device_user_id TEXT NOT NULL,
      employee_id INTEGER REFERENCES employees(id),
      punch_time_utc TEXT NOT NULL,
      device_timezone TEXT DEFAULT '+05:30',
      punch_state TEXT DEFAULT 'AUTO',
      verify_mode TEXT DEFAULT 'FINGERPRINT',
      ignored_duplicate_tap INTEGER DEFAULT 0,
      raw_payload_json TEXT,
      ingested_at TEXT DEFAULT (datetime('now')),
      UNIQUE(device_serial_number, device_user_id, punch_time_utc)
    );
    CREATE INDEX IF NOT EXISTS idx_raw_punch_processing ON raw_punch_logs(employee_id, punch_time_utc);

    CREATE TABLE IF NOT EXISTS attendance_daily_summaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      attendance_date TEXT NOT NULL,
      shift_id INTEGER REFERENCES shifts(id),
      first_in_utc TEXT,
      last_out_utc TEXT,
      total_worked_mins INTEGER DEFAULT 0,
      late_mins INTEGER DEFAULT 0,
      early_exit_mins INTEGER DEFAULT 0,
      overtime_mins INTEGER DEFAULT 0,
      status_code TEXT NOT NULL,
      is_manual_override INTEGER DEFAULT 0,
      override_reason TEXT,
      regularization_id INTEGER,
      locked_by_payroll_run_id INTEGER,
      UNIQUE(employee_id, attendance_date)
    );
    CREATE INDEX IF NOT EXISTS idx_daily_summary_date ON attendance_daily_summaries(attendance_date, status_code);

    CREATE TABLE IF NOT EXISTS regularization_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      attendance_date TEXT NOT NULL,
      proposed_in_utc TEXT,
      proposed_out_utc TEXT,
      proposed_status TEXT DEFAULT 'P',
      reason TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      approver_id INTEGER REFERENCES employees(id),
      approved_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS leave_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      is_paid INTEGER DEFAULT 1,
      annual_limit REAL DEFAULT 12.0,
      max_carry_forward REAL DEFAULT 30.0,
      requires_doc_after_days INTEGER DEFAULT 0,
      UNIQUE(company_id, code)
    );

    CREATE TABLE IF NOT EXISTS leave_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      leave_type_id INTEGER NOT NULL REFERENCES leave_types(id),
      transaction_type TEXT NOT NULL,
      units REAL NOT NULL,
      reference_id INTEGER,
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS leave_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      leave_type_id INTEGER NOT NULL REFERENCES leave_types(id),
      from_date TEXT NOT NULL,
      to_date TEXT NOT NULL,
      days_count REAL NOT NULL,
      reason TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      approver_id INTEGER REFERENCES employees(id),
      approved_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS overtime_approvals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      attendance_date TEXT NOT NULL,
      computed_ot_mins INTEGER NOT NULL,
      approved_ot_mins INTEGER NOT NULL DEFAULT 0,
      ot_multiplier REAL DEFAULT 2.00,
      employee_consent INTEGER DEFAULT 1,
      status TEXT DEFAULT 'PENDING',
      approver_id INTEGER REFERENCES employees(id),
      approved_at TEXT,
      UNIQUE(employee_id, attendance_date)
    );

    CREATE TABLE IF NOT EXISTS payroll_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      target_year INTEGER NOT NULL,
      target_month INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT 'EARNING',
      component_name TEXT NOT NULL,
      amount REAL NOT NULL,
      reason TEXT NOT NULL,
      created_by TEXT DEFAULT 'HR_ADMIN',
      applied_in_run_id INTEGER,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payroll_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      period_year INTEGER NOT NULL,
      period_month INTEGER NOT NULL,
      divisor_policy TEXT DEFAULT 'FIXED_26',
      status TEXT DEFAULT 'DRAFT_OPEN',
      total_gross REAL DEFAULT 0.00,
      total_deductions REAL DEFAULT 0.00,
      total_net REAL DEFAULT 0.00,
      total_employer_statutory REAL DEFAULT 0.00,
      maker_user_id TEXT,
      checker_user_id TEXT,
      locked_at TEXT,
      disbursed_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(company_id, period_year, period_month)
    );

    CREATE TABLE IF NOT EXISTS payslips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payroll_run_id INTEGER NOT NULL REFERENCES payroll_runs(id),
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      paid_days REAL NOT NULL,
      lop_days REAL NOT NULL,
      present_days REAL DEFAULT 0,
      half_days REAL DEFAULT 0,
      leave_days REAL DEFAULT 0,
      wo_days REAL DEFAULT 0,
      holiday_days REAL DEFAULT 0,
      absent_days REAL DEFAULT 0,
      late_escalated_lop REAL DEFAULT 0,
      ot_hours REAL NOT NULL DEFAULT 0,
      daily_rate REAL NOT NULL,
      hourly_rate REAL NOT NULL,
      earned_fixed_gross REAL DEFAULT 0,
      ot_amount REAL DEFAULT 0,
      gross_pay REAL NOT NULL,
      total_deductions REAL NOT NULL,
      net_pay REAL NOT NULL,
      employer_statutory_total REAL DEFAULT 0,
      pdf_snapshot_hash TEXT,
      UNIQUE(payroll_run_id, employee_id)
    );

    CREATE TABLE IF NOT EXISTS payslip_line_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payslip_id INTEGER NOT NULL REFERENCES payslips(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      component_name TEXT NOT NULL,
      amount REAL NOT NULL,
      is_employer_contribution INTEGER DEFAULT 0,
      calculation_note TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id TEXT DEFAULT 'system',
      actor_role TEXT DEFAULT 'SUPER_ADMIN',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      before_json TEXT,
      after_json TEXT,
      reason TEXT,
      ip_address TEXT DEFAULT '127.0.0.1',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_logs(entity_type, entity_id);
  `);
}

module.exports = { createDatabase };
