import React, { useEffect, useState } from 'react';
import {
  X, Calendar, UserCheck, UserX, Clock, AlertTriangle, Briefcase,
  FileText, Fingerprint, CreditCard, ShieldAlert, Download, CheckCircle2,
  CalendarDays, Timer
} from 'lucide-react';
import { apiFetch, downloadWithAuth } from '../api';
import { StatusBadge, fmtINR, fmtTime } from './StatusBadge';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const STATUS_FILTER_GROUPS = [
  { key: 'ALL', label: 'All Days' },
  { key: 'PRESENT', label: 'Present', codes: ['P', 'OD', 'WFH'] },
  { key: 'ABSENT', label: 'Absent', codes: ['A'] },
  { key: 'HALF_DAY', label: 'Half Day', codes: ['HD'] },
  { key: 'MISSED', label: 'Missed Punch', codes: ['MP'] },
  { key: 'LEAVE', label: 'Leave', codes: ['CL', 'SL', 'EL', 'CO', 'LWP'] },
  { key: 'OFF', label: 'WO / Holiday', codes: ['WO', 'H'] }
];

function fmtMins(mins) {
  const m = Number(mins || 0);
  if (m <= 0) return '—';
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h > 0 ? `${h}h ${r}m` : `${r}m`;
}

export default function EmployeeDetailModal({ employeeId, onClose, onOpenSalaryModal }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [activeTab, setActiveTab] = useState('attendance');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedYear, setSelectedYear] = useState(null);
  const [selectedMonth, setSelectedMonth] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);

  const loadDetails = async (yr = null, mo = null) => {
    setLoading(true);
    setErr('');
    try {
      const qs = yr && mo ? `?year=${yr}&month=${mo}` : '';
      const res = await apiFetch(`/api/employees/${employeeId}/details${qs}`);
      setData(res);
      setSelectedYear(res.period.year);
      setSelectedMonth(res.period.month);
    } catch (error) {
      setErr(error.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (employeeId) {
      setActiveTab('attendance');
      setStatusFilter('ALL');
      loadDetails();
    }
  }, [employeeId]);

  const handlePeriodChange = (yr, mo) => {
    setSelectedYear(yr);
    setSelectedMonth(mo);
    loadDetails(yr, mo);
  };

  const handleDownloadPayslip = async (ps) => {
    setDownloadingId(ps.id);
    try {
      const filename = `Payslip_${data.employee.emp_code}_${ps.period_year}_${String(ps.period_month).padStart(2, '0')}.pdf`;
      await downloadWithAuth(`/api/payroll/payslips/${ps.id}/pdf`, filename);
    } catch (error) {
      setErr(error.message);
    } finally {
      setDownloadingId(null);
    }
  };

  if (!employeeId) return null;

  const emp = data?.employee;
  const att = data?.attendanceSummary;
  const period = data?.period;

  const filteredRecords = (data?.attendanceRecords || []).filter(r => {
    if (statusFilter === 'ALL') return true;
    const grp = STATUS_FILTER_GROUPS.find(g => g.key === statusFilter);
    return grp ? grp.codes.includes(r.status_code) : true;
  });

  const basicDa = Number(emp?.basic_amount || 0) + Number(emp?.da_amount || 0);
  const gross = Number(emp?.monthly_gross || 0);
  const rule50Flag = gross > 0 && basicDa < gross * 0.5;

  const otPct = data?.overtime
    ? Math.min(100, Math.round((data.overtime.quarterlyApprovedHours / (data.overtime.quarterlyCapHours || 144)) * 100))
    : 0;

  return (
    <div className="fixed inset-0 bg-slate-900/55 flex items-center justify-center p-3 sm:p-5 z-50">
      <div className="bg-white rounded-2xl max-w-6xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        {/* Top Header */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            {emp ? (
              <>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-lg font-bold text-slate-900 truncate">{emp.full_name}</h2>
                  <span className="text-xs font-mono px-2 py-0.5 bg-slate-200/80 text-slate-700 rounded">{emp.emp_code}</span>
                  <StatusBadge value={emp.status} />
                  {rule50Flag && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                      <ShieldAlert className="w-3 h-3" /> 50% Wage Rule Alert
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {emp.designation} • {emp.department_name || 'No Dept'} • {emp.location_name || 'No Location'} • Shift: {emp.shift_code || '—'} ({emp.shift_start_time || '—'}–{emp.shift_end_time || '—'}) • Biometric PIN: <span className="font-mono font-semibold text-indigo-700">{emp.device_user_id}</span>
                </p>
              </>
            ) : (
              <h2 className="text-lg font-bold text-slate-900">Employee 360° Details</h2>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {selectedYear && selectedMonth && (
              <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs">
                <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                <select
                  aria-label="Month"
                  className="bg-transparent font-medium text-slate-700 focus:outline-none"
                  value={selectedMonth}
                  onChange={e => handlePeriodChange(selectedYear, Number(e.target.value))}
                >
                  {MONTH_NAMES.map((name, idx) => (
                    <option key={name} value={idx + 1}>{name}</option>
                  ))}
                </select>
                <select
                  aria-label="Year"
                  className="bg-transparent font-medium text-slate-700 focus:outline-none"
                  value={selectedYear}
                  onChange={e => handlePeriodChange(Number(e.target.value), selectedMonth)}
                >
                  {[2024, 2025, 2026, 2027].map(y => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">{err}</div>}

          {loading && !data ? (
            <div className="py-16 text-center text-sm text-slate-500">Loading employee details...</div>
          ) : data && (
            <>
              {/* Quick Attendance & Hours KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <div className="text-[11px] font-medium text-emerald-700 flex items-center gap-1"><UserCheck className="w-3.5 h-3.5" /> Present</div>
                  <div className="mt-1 text-xl font-bold text-emerald-900">{att.present}</div>
                </div>
                <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
                  <div className="text-[11px] font-medium text-rose-700 flex items-center gap-1"><UserX className="w-3.5 h-3.5" /> Absent</div>
                  <div className="mt-1 text-xl font-bold text-rose-900">{att.absent}</div>
                </div>
                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                  <div className="text-[11px] font-medium text-amber-700">Half Day</div>
                  <div className="mt-1 text-xl font-bold text-amber-900">{att.halfDay}</div>
                </div>
                <div className="p-3 rounded-xl bg-red-50/80 border border-red-200">
                  <div className="text-[11px] font-medium text-red-700 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Missed</div>
                  <div className="mt-1 text-xl font-bold text-red-900">{att.missedPunch}</div>
                </div>
                <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200">
                  <div className="text-[11px] font-medium text-sky-700">Leaves</div>
                  <div className="mt-1 text-xl font-bold text-sky-900">{att.leave}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-medium text-slate-600">WO / Hol</div>
                  <div className="mt-1 text-xl font-bold text-slate-800">{att.weeklyOff + att.holiday}</div>
                </div>
                <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200">
                  <div className="text-[11px] font-medium text-indigo-700 flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> Worked</div>
                  <div className="mt-1 text-xl font-bold text-indigo-900">{att.totalWorkedHours}h</div>
                </div>
                <div className="p-3 rounded-xl bg-orange-50/70 border border-orange-200">
                  <div className="text-[11px] font-medium text-orange-700">Late / OT</div>
                  <div className="mt-1 text-sm font-bold text-orange-900 leading-tight">
                    {att.lateCount} late<br />
                    <span className="text-xs font-semibold text-indigo-700">{att.totalOvertimeHours}h OT</span>
                  </div>
                </div>
              </div>

              {/* Quick Period Jump Chips if other months have data */}
              {period.availableMonths.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-slate-500">Recorded months:</span>
                  {period.availableMonths.map(ym => {
                    const [y, m] = ym.split('-').map(Number);
                    const isCurrent = y === selectedYear && m === selectedMonth;
                    return (
                      <button
                        key={ym}
                        onClick={() => handlePeriodChange(y, m)}
                        className={`px-2 py-0.5 rounded-md font-mono border transition ${
                          isCurrent
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {ym}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Navigation Tabs */}
              <div className="border-b border-slate-200 flex flex-wrap gap-1">
                {[
                  { id: 'attendance', label: 'Attendance & Daily Log', icon: CalendarDays, count: data.attendanceRecords.length },
                  { id: 'profile', label: 'Profile & Statutory', icon: Briefcase },
                  { id: 'leaves', label: 'Leaves & Regularizations', icon: FileText, count: data.leaveRequests.length + data.regularizations.length },
                  { id: 'overtime', label: 'Overtime & Punches', icon: Fingerprint, count: data.recentPunches.length },
                  { id: 'payroll', label: 'Salary & Payslips', icon: CreditCard, count: data.payslips.length }
                ].map(tab => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition ${
                        active
                          ? 'border-indigo-600 text-indigo-700'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {tab.label}
                      {tab.count !== undefined && (
                        <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${active ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'}`}>
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* TAB 1: ATTENDANCE & DAILY LOG */}
              {activeTab === 'attendance' && (
                <div className="space-y-4">
                  {/* Status Filter Pills */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap gap-1.5">
                      {STATUS_FILTER_GROUPS.map(g => (
                        <button
                          key={g.key}
                          onClick={() => setStatusFilter(g.key)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition ${
                            statusFilter === g.key
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                    <div className="text-xs text-slate-500">
                      Showing <span className="font-semibold text-slate-800">{filteredRecords.length}</span> of {data.attendanceRecords.length} day(s) in {MONTH_NAMES[selectedMonth - 1]} {selectedYear}
                    </div>
                  </div>

                  {/* Exact Status Breakdown Badges */}
                  {Object.keys(att.statusBreakdown).length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-xs">
                      <span className="text-slate-500 font-medium">Code Breakdown:</span>
                      {Object.entries(att.statusBreakdown).map(([code, cnt]) => (
                        <span key={code} className="inline-flex items-center gap-1">
                          <StatusBadge value={code} />
                          <span className="font-semibold text-slate-700">×{cnt}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Daily Attendance Table */}
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-slate-500 uppercase">
                          <tr>
                            <th className="px-3 py-2.5 text-left">Date</th>
                            <th className="px-3 py-2.5 text-left">Status</th>
                            <th className="px-3 py-2.5 text-left">First In</th>
                            <th className="px-3 py-2.5 text-left">Last Out</th>
                            <th className="px-3 py-2.5 text-right">Worked</th>
                            <th className="px-3 py-2.5 text-right">Late</th>
                            <th className="px-3 py-2.5 text-right">Early Exit</th>
                            <th className="px-3 py-2.5 text-right">OT</th>
                            <th className="px-3 py-2.5 text-left">Notes / Lock</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredRecords.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                                No attendance records found for this filter in {MONTH_NAMES[selectedMonth - 1]} {selectedYear}.
                              </td>
                            </tr>
                          ) : filteredRecords.map(r => (
                            <tr key={r.id} className="hover:bg-slate-50/80">
                              <td className="px-3 py-2 font-mono font-medium text-slate-800">{r.attendance_date}</td>
                              <td className="px-3 py-2"><StatusBadge value={r.status_code} /></td>
                              <td className="px-3 py-2 font-mono text-slate-600">{fmtTime(r.first_in_utc)}</td>
                              <td className="px-3 py-2 font-mono text-slate-600">{fmtTime(r.last_out_utc)}</td>
                              <td className="px-3 py-2 text-right font-medium text-slate-800">{fmtMins(r.total_worked_mins)}</td>
                              <td className="px-3 py-2 text-right text-amber-700">{r.late_mins > 0 ? `${r.late_mins}m` : '—'}</td>
                              <td className="px-3 py-2 text-right text-amber-700">{r.early_exit_mins > 0 ? `${r.early_exit_mins}m` : '—'}</td>
                              <td className="px-3 py-2 text-right text-indigo-700 font-medium">{r.overtime_mins > 0 ? fmtMins(r.overtime_mins) : '—'}</td>
                              <td className="px-3 py-2 text-slate-500">
                                {r.is_manual_override ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 mr-1">
                                    Manual: {r.override_reason || 'Override'}
                                  </span>
                                ) : null}
                                {r.locked_by_payroll_run_id ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                    Locked Run #{r.locked_by_payroll_run_id}
                                  </span>
                                ) : (!r.is_manual_override ? '—' : null)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: PROFILE & STATUTORY */}
              {activeTab === 'profile' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                    <h3 className="text-sm font-semibold text-slate-900 border-b pb-2">Employment & Schedule</h3>
                    <div className="grid grid-cols-2 gap-y-2 gap-x-4">
                      <div className="text-slate-500">Employee Code</div><div className="font-mono font-semibold text-slate-900">{emp.emp_code}</div>
                      <div className="text-slate-500">Work Email</div><div className="text-slate-900">{emp.work_email || '—'}</div>
                      <div className="text-slate-500">Mobile Contact</div><div className="text-slate-900">{emp.mobile_contact || '—'}</div>
                      <div className="text-slate-500">Department</div><div className="text-slate-900">{emp.department_name || '—'}</div>
                      <div className="text-slate-500">Location / State</div><div className="text-slate-900">{emp.location_name || '—'} {emp.location_state ? `(${emp.location_state})` : ''}</div>
                      <div className="text-slate-500">Cost Center</div><div className="font-mono text-slate-900">{emp.cost_center || '—'}</div>
                      <div className="text-slate-500">Employment Type</div><div className="font-medium text-slate-900">{emp.employment_type}</div>
                      <div className="text-slate-500">Pay Model</div><div className="font-medium text-slate-900">{emp.pay_model}</div>
                      <div className="text-slate-500">Date of Joining</div><div className="font-mono text-slate-900">{emp.date_of_joining}</div>
                      <div className="text-slate-500">Exit Date</div><div className="font-mono text-slate-900">{emp.exit_date || '—'}</div>
                      <div className="text-slate-500">Assigned Shift</div><div className="text-slate-900">{emp.shift_name || '—'} ({emp.shift_start_time}–{emp.shift_end_time})</div>
                      <div className="text-slate-500">Weekly Off Pattern</div><div className="font-mono text-slate-900">{emp.weekly_off_pattern || 'SUN'}</div>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                    <h3 className="text-sm font-semibold text-slate-900 border-b pb-2">Biometric, Banking & Statutory</h3>
                    <div className="grid grid-cols-2 gap-y-2 gap-x-4">
                      <div className="text-slate-500">Biometric PIN</div><div className="font-mono font-semibold text-indigo-700">{emp.device_user_id}</div>
                      <div className="text-slate-500">Auth Mode</div><div className="text-slate-900">{emp.alt_auth_mode}</div>
                      <div className="text-slate-500">OT Eligible</div><div className="text-slate-900">{emp.ot_eligible ? 'Yes (2x Statutory)' : 'No'}</div>
                      <div className="text-slate-500">Disability Certified (ESI)</div><div className="text-slate-900">{emp.is_disabled_certified ? 'Yes (₹25k ESI ceiling)' : 'No'}</div>
                      <div className="text-slate-500">Bank Account (AES-256)</div><div className="font-mono text-slate-900">{emp.bank_account_masked}</div>
                      <div className="text-slate-500">Bank IFSC</div><div className="font-mono text-slate-900">{emp.bank_ifsc || '—'}</div>
                      <div className="text-slate-500">Payment Mode</div><div className="text-slate-900">{emp.payment_mode || 'BANK_TRANSFER'}</div>
                      <div className="text-slate-500">Tax ID (Masked)</div><div className="font-mono text-slate-900">{emp.tax_id_masked || '—'}</div>
                      <div className="text-slate-500">Nominee</div><div className="text-slate-900">{emp.nominee_name || '—'}</div>
                      <div className="text-slate-500">Statutory Flags</div>
                      <div className="flex flex-wrap gap-1">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${emp.pf_applicable ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500'}`}>PF {emp.pf_applicable ? 'ON' : 'OFF'}</span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${emp.esi_applicable ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500'}`}>ESI {emp.esi_applicable ? 'ON' : 'OFF'}</span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${emp.pt_applicable ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500'}`}>PT {fmtINR(emp.pt_amount)}</span>
                      </div>
                      <div className="text-slate-500">50% Wage Code Check</div>
                      <div>
                        {rule50Flag ? (
                          <span className="text-amber-700 font-semibold">Basic+DA &lt; 50% of Gross</span>
                        ) : (
                          <span className="text-emerald-700 font-semibold inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Compliant</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: LEAVES & REGULARIZATIONS */}
              {activeTab === 'leaves' && (
                <div className="space-y-5">
                  <div>
                    <h3 className="text-xs font-semibold uppercase text-slate-500 mb-2.5">Live Double-Entry Leave Balances</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
                      {data.leaveBalances.map(b => (
                        <div key={b.leave_type_id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/50">
                          <div className="text-xs font-bold text-indigo-700">{b.code}</div>
                          <div className="text-[11px] text-slate-500 truncate">{b.name}</div>
                          <div className="mt-1.5 text-xl font-bold text-slate-900">
                            {b.available_balance} <span className="text-[11px] font-normal text-slate-400">days</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="border border-slate-200 rounded-xl p-4">
                      <h3 className="text-sm font-semibold text-slate-900 mb-3">Leave Requests ({data.leaveRequests.length})</h3>
                      <div className="space-y-2 text-xs">
                        {data.leaveRequests.length === 0 ? (
                          <p className="text-slate-400">No leave requests recorded.</p>
                        ) : data.leaveRequests.map(r => (
                          <div key={r.id} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                            <div>
                              <span className="font-semibold text-slate-900">{r.leave_code}</span> • <span className="font-mono">{r.from_date} → {r.to_date}</span> ({r.days_count}d)
                              <div className="text-slate-500 mt-0.5">{r.reason}</div>
                            </div>
                            <StatusBadge value={r.status} />
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-xl p-4">
                      <h3 className="text-sm font-semibold text-slate-900 mb-3">Missed-Punch Regularizations ({data.regularizations.length})</h3>
                      <div className="space-y-2 text-xs">
                        {data.regularizations.length === 0 ? (
                          <p className="text-slate-400">No regularization requests recorded.</p>
                        ) : data.regularizations.map(r => (
                          <div key={r.id} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                            <div>
                              <span className="font-mono font-semibold text-slate-900">{r.attendance_date}</span> → <StatusBadge value={r.proposed_status} />
                              <div className="text-slate-500 mt-0.5">{r.reason}</div>
                            </div>
                            <StatusBadge value={r.status} />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: OVERTIME & BIOMETRIC PUNCHES */}
              {activeTab === 'overtime' && (
                <div className="space-y-5">
                  <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                        <Timer className="w-4 h-4 text-indigo-600" />
                        Statutory Quarterly OT Cap ({data.overtime.quarterLabel})
                      </span>
                      <span className="font-mono font-semibold text-slate-900">
                        {data.overtime.quarterlyApprovedHours}h / {data.overtime.quarterlyCapHours}h ({otPct}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${otPct >= 90 ? 'bg-rose-500' : otPct >= 70 ? 'bg-amber-500' : 'bg-indigo-600'}`}
                        style={{ width: `${otPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                        Overtime Approvals ({data.overtime.records.length})
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50/60 text-slate-500 uppercase">
                            <tr>
                              <th className="px-3 py-2 text-left">Date</th>
                              <th className="px-3 py-2 text-right">Computed</th>
                              <th className="px-3 py-2 text-right">Approved</th>
                              <th className="px-3 py-2 text-left">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {data.overtime.records.length === 0 ? (
                              <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-400">No overtime records.</td></tr>
                            ) : data.overtime.records.map(o => (
                              <tr key={o.id}>
                                <td className="px-3 py-2 font-mono">{o.attendance_date}</td>
                                <td className="px-3 py-2 text-right">{fmtMins(o.computed_ot_mins)}</td>
                                <td className="px-3 py-2 text-right font-semibold">{fmtMins(o.approved_ot_mins)}</td>
                                <td className="px-3 py-2"><StatusBadge value={o.status} /></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                        Recent Biometric Punches ({data.recentPunches.length})
                      </div>
                      <div className="overflow-x-auto max-h-72 overflow-y-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50/60 text-slate-500 uppercase sticky top-0">
                            <tr>
                              <th className="px-3 py-2 text-left">Punch Time</th>
                              <th className="px-3 py-2 text-left">Device</th>
                              <th className="px-3 py-2 text-left">Mode / State</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {data.recentPunches.length === 0 ? (
                              <tr><td colSpan={3} className="px-3 py-6 text-center text-slate-400">No raw biometric punches recorded.</td></tr>
                            ) : data.recentPunches.map(p => (
                              <tr key={p.id} className={p.ignored_duplicate_tap ? 'bg-amber-50/40 text-slate-400' : ''}>
                                <td className="px-3 py-2 font-mono">{fmtTime(p.punch_time_utc)}</td>
                                <td className="px-3 py-2 font-mono">{p.device_serial_number}</td>
                                <td className="px-3 py-2">
                                  {p.verify_mode} • {p.punch_state}
                                  {p.ignored_duplicate_tap ? (
                                    <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">Debounced</span>
                                  ) : null}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 5: SALARY & PAYSLIPS */}
              {activeTab === 'payroll' && (
                <div className="space-y-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900">Current Compensation & Version History</h3>
                    {onOpenSalaryModal && (
                      <button
                        onClick={() => { onClose(); onOpenSalaryModal(emp); }}
                        className="px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100"
                      >
                        Manage Salary Revisions
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                    <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/50">
                      <div className="text-slate-500">Monthly Gross</div>
                      <div className="mt-1 text-base font-bold text-slate-900">{fmtINR(emp.monthly_gross)}</div>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200">
                      <div className="text-slate-500">Basic + DA</div>
                      <div className="mt-1 text-base font-bold text-slate-900">{fmtINR(basicDa)}</div>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200">
                      <div className="text-slate-500">HRA + Allowances</div>
                      <div className="mt-1 text-base font-bold text-slate-900">
                        {fmtINR(Number(emp.hra_amount || 0) + Number(emp.conveyance_amount || 0) + Number(emp.special_allowance || 0))}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200">
                      <div className="text-slate-500">Daily / Hourly Rate</div>
                      <div className="mt-1 text-sm font-bold text-slate-900">{fmtINR(emp.daily_rate)} / {fmtINR(emp.hourly_rate)}</div>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200">
                      <div className="text-slate-500">TDS / Advance</div>
                      <div className="mt-1 text-sm font-bold text-slate-900">{fmtINR(emp.tds_monthly)} / {fmtINR(emp.advance_recovery_monthly)}</div>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                      Payslip History ({data.payslips.length})
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50/60 text-slate-500 uppercase">
                          <tr>
                            <th className="px-3 py-2 text-left">Period</th>
                            <th className="px-3 py-2 text-left">Run Status</th>
                            <th className="px-3 py-2 text-right">Payable / LOP</th>
                            <th className="px-3 py-2 text-right">Gross</th>
                            <th className="px-3 py-2 text-right">OT Pay</th>
                            <th className="px-3 py-2 text-right">Deductions</th>
                            <th className="px-3 py-2 text-right">Net Pay</th>
                            <th className="px-3 py-2 text-right">PDF</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.payslips.length === 0 ? (
                            <tr><td colSpan={8} className="px-4 py-6 text-center text-slate-400">No payslips generated yet.</td></tr>
                          ) : data.payslips.map(ps => (
                            <tr key={ps.id} className="hover:bg-slate-50/80">
                              <td className="px-3 py-2 font-mono font-semibold">{MONTH_NAMES[(ps.period_month || 1) - 1]} {ps.period_year}</td>
                              <td className="px-3 py-2"><StatusBadge value={ps.run_status} /></td>
                              <td className="px-3 py-2 text-right">{ps.paid_days}d / <span className="text-rose-600">{ps.lop_days}d</span></td>
                              <td className="px-3 py-2 text-right">{fmtINR(ps.gross_pay)}</td>
                              <td className="px-3 py-2 text-right text-indigo-700">{fmtINR(ps.ot_amount)}</td>
                              <td className="px-3 py-2 text-right text-rose-700">{fmtINR(ps.total_deductions)}</td>
                              <td className="px-3 py-2 text-right font-bold text-slate-900">{fmtINR(ps.net_pay)}</td>
                              <td className="px-3 py-2 text-right">
                                <button
                                  onClick={() => handleDownloadPayslip(ps)}
                                  disabled={downloadingId === ps.id}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-indigo-700 bg-indigo-50 rounded hover:bg-indigo-100 disabled:opacity-50"
                                >
                                  <Download className="w-3 h-3" /> {downloadingId === ps.id ? '...' : 'PDF'}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
