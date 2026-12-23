import React, { useEffect, useState } from 'react';
import { Calculator, FileText, Download, Lock, CheckCircle, Send, PlusCircle, X } from 'lucide-react';
import { apiFetch, downloadWithAuth } from '../api';
import { StatusBadge, fmtINR } from '../components/StatusBadge';

export default function PayrollPage() {
  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(10); // Default to Oct 2026 (Arjun Mehta worked example!)
  const [divisorPolicy, setDivisorPolicy] = useState('FIXED_26');
  const [runs, setRuns] = useState([]);
  const [selectedRun, setSelectedRun] = useState(null);
  const [payslips, setPayslips] = useState([]);
  const [inspectSlip, setInspectSlip] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [showAdj, setShowAdj] = useState(false);
  const [adjForm, setAdjForm] = useState({
    employee_id: 1,
    target_year: 2026,
    target_month: 11,
    category: 'EARNING',
    component_name: 'Retroactive Arrears Adjustment',
    amount: 1500,
    reason: 'Locked-month attendance adjustment'
  });
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadRuns = async (autoSelectId = null) => {
    const [r, emps] = await Promise.all([apiFetch('/api/payroll/runs'), apiFetch('/api/employees')]);
    setRuns(r);
    setEmployees(emps);
    const target = autoSelectId ? r.find(x => x.id === autoSelectId) : (selectedRun ? r.find(x => x.id === selectedRun.id) : r[0]);
    if (target) {
      setSelectedRun(target);
      const slips = await apiFetch(`/api/payroll/runs/${target.id}/payslips`);
      setPayslips(slips);
    }
  };

  useEffect(() => { loadRuns(); }, []);

  const selectRun = async (run) => {
    setSelectedRun(run);
    const slips = await apiFetch(`/api/payroll/runs/${run.id}/payslips`);
    setPayslips(slips);
  };

  const calculatePayroll = async () => {
    setErr(''); setMsg('');
    try {
      const res = await apiFetch('/api/payroll/runs/calculate', {
        method: 'POST',
        body: { year, month, divisor_policy: divisorPolicy }
      });
      setMsg(`Calculated ${year}-${String(month).padStart(2, '0')} payroll for ${res.payslips.length} employees. Total Net Bank Transfer: ${fmtINR(res.run.total_net)}`);
      await loadRuns(res.run.id);
    } catch (e) {
      setErr(e.message);
    }
  };

  const transitionState = async (targetStatus) => {
    if (!selectedRun) return;
    setErr(''); setMsg('');
    try {
      const updated = await apiFetch(`/api/payroll/runs/${selectedRun.id}/transition`, {
        method: 'POST',
        body: { target_status: targetStatus }
      });
      setMsg(`Payroll Run #${updated.id} transitioned to ${updated.status}.`);
      await loadRuns(updated.id);
    } catch (e) {
      setErr(e.message);
    }
  };

  const createAdjustment = async (e) => {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      await apiFetch('/api/payroll/adjustments', { method: 'POST', body: adjForm });
      setMsg(`Created retroactive adjustment (${fmtINR(adjForm.amount)}) for ${adjForm.target_year}-${adjForm.target_month}.`);
      setShowAdj(false);
    } catch (error) {
      setErr(error.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Automated Payroll Engine & Maker-Checker Control</h1>
          <p className="text-sm text-slate-500">Deterministic Decimal Arithmetic • India 2026 EPF (₹25k) / ESI (₹21k) / 50% Wage Rule • Immutable Locking</p>
        </div>
        <button
          onClick={() => setShowAdj(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
        >
          <PlusCircle className="w-4 h-4 text-indigo-600" /> Add Arrears / Adjustment
        </button>
      </div>

      {msg && <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-medium">{msg}</div>}
      {err && <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-sm font-medium">{err}</div>}

      {/* Run Calculator Bar */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 flex flex-wrap items-end gap-4">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Month</label>
          <select className="border border-slate-200 rounded-lg px-3 py-2 text-sm" value={month} onChange={e => setMonth(Number(e.target.value))}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
              <option key={m} value={m}>{new Date(2026, m - 1, 1).toLocaleString('en-IN', { month: 'long' })}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Year</label>
          <select className="border border-slate-200 rounded-lg px-3 py-2 text-sm" value={year} onChange={e => setYear(Number(e.target.value))}>
            <option value={2026}>2026</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Daily Rate Divisor Policy</label>
          <select className="border border-slate-200 rounded-lg px-3 py-2 text-sm" value={divisorPolicy} onChange={e => setDivisorPolicy(e.target.value)}>
            <option value="FIXED_26">Fixed 26 Days (India 2026 Statutory Default)</option>
            <option value="FIXED_30">Fixed 30 Days</option>
            <option value="CALENDAR_DAYS">Calendar Days (28/29/30/31)</option>
            <option value="ACTUAL_WORKDAYS">Actual Scheduled Workdays</option>
          </select>
        </div>
        <button
          onClick={calculatePayroll}
          className="inline-flex items-center gap-2 px-5 py-2 bg-indigo-600 text-white text-sm font-semibold rounded-lg hover:bg-indigo-700"
        >
          <Calculator className="w-4 h-4" /> Calculate Payroll Run
        </button>
      </div>

      {/* Runs Selector + Active Run State Machine */}
      {runs.length > 0 && selectedRun && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {runs.map(r => (
              <button
                key={r.id}
                onClick={() => selectRun(r)}
                className={`px-3.5 py-2 rounded-lg text-sm font-medium border flex items-center gap-2 ${
                  selectedRun.id === r.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span>{r.period_year}-{String(r.period_month).padStart(2, '0')}</span>
                <StatusBadge value={r.status} />
              </button>
            ))}
          </div>

          {/* State Machine & Exports Card */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-base font-bold text-slate-900">
                    Payroll Cycle {selectedRun.period_year}-{String(selectedRun.period_month).padStart(2, '0')}
                  </h2>
                  <StatusBadge value={selectedRun.status} />
                  <span className="text-xs text-slate-500">Divisor: {selectedRun.divisor_policy}</span>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Gross: <strong className="text-slate-900">{fmtINR(selectedRun.total_gross)}</strong> •
                  Deductions: <strong className="text-rose-700">{fmtINR(selectedRun.total_deductions)}</strong> •
                  Net Transfer: <strong className="text-emerald-700">{fmtINR(selectedRun.total_net)}</strong> •
                  Employer CTC Overhead: <strong className="text-indigo-700">{fmtINR(selectedRun.total_employer_statutory)}</strong>
                </div>
              </div>

              {/* Maker-Checker Transition Buttons */}
              <div className="flex flex-wrap gap-2">
                {selectedRun.status === 'CALCULATION_RUN' && (
                  <button onClick={() => transitionState('MAKER_SUBMITTED')} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg hover:bg-indigo-700">
                    <Send className="w-3.5 h-3.5" /> Maker Submit for Verification
                  </button>
                )}
                {selectedRun.status === 'MAKER_SUBMITTED' && (
                  <button onClick={() => transitionState('CHECKER_VERIFIED')} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-violet-600 text-white text-xs font-semibold rounded-lg hover:bg-violet-700">
                    <CheckCircle className="w-3.5 h-3.5" /> Checker Verify Run
                  </button>
                )}
                {selectedRun.status === 'CHECKER_VERIFIED' && (
                  <button onClick={() => transitionState('LOCKED')} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 text-white text-xs font-semibold rounded-lg hover:bg-emerald-700">
                    <Lock className="w-3.5 h-3.5" /> Execute Final Payroll Lock
                  </button>
                )}
                {selectedRun.status === 'LOCKED' && (
                  <button onClick={() => transitionState('DISBURSED')} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-teal-600 text-white text-xs font-semibold rounded-lg hover:bg-teal-700">
                    Mark Disbursed
                  </button>
                )}
              </div>
            </div>

            {/* Export Suite */}
            <div className="flex flex-wrap gap-2 pt-3 border-t border-slate-100">
              <button
                onClick={() => downloadWithAuth(`/api/payroll/runs/${selectedRun.id}/export/bank-csv`, `Bank_Payout_${selectedRun.period_year}_${selectedRun.period_month}.csv`).catch(e => setErr(e.message))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" /> Bank Clearing File (HDFC/ICICI/SBI/NPCI CSV)
              </button>
              <button
                onClick={() => downloadWithAuth(`/api/payroll/runs/${selectedRun.id}/export/wage-register`, `Wage_Register_${selectedRun.period_year}_${selectedRun.period_month}.csv`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" /> Comprehensive Wage Register CSV
              </button>
              <button
                onClick={() => downloadWithAuth(`/api/payroll/runs/${selectedRun.id}/export/accounting-journal`, `Accounting_Journal_${selectedRun.period_year}_${selectedRun.period_month}.csv`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" /> Accounting Journal (Tally/ERPNext/SAP CSV)
              </button>
            </div>
          </div>

          {/* Payslips Table */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3 text-left">Employee</th>
                    <th className="px-4 py-3 text-right">Paid / LOP</th>
                    <th className="px-4 py-3 text-right">OT Hrs</th>
                    <th className="px-4 py-3 text-right">Earned Base</th>
                    <th className="px-4 py-3 text-right">Gross Pay</th>
                    <th className="px-4 py-3 text-right">Deductions</th>
                    <th className="px-4 py-3 text-right">Net Transfer</th>
                    <th className="px-4 py-3 text-right">Employer CTC</th>
                    <th className="px-4 py-3 text-right">Payslip</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payslips.map(p => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{p.full_name}</div>
                        <div className="text-xs text-slate-500">{p.emp_code} • {p.pay_model}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs">
                        <span className="text-emerald-700 font-semibold">{p.paid_days}</span> / <span className="text-rose-600">{p.lop_days}</span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs">{p.ot_hours}h</td>
                      <td className="px-4 py-3 text-right font-mono text-xs">{fmtINR(p.earned_fixed_gross)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold">{fmtINR(p.gross_pay)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-rose-700">-{fmtINR(p.total_deductions)}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700">{fmtINR(p.net_pay)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-indigo-700">{fmtINR(p.employer_statutory_total)}</td>
                      <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                        <button onClick={() => setInspectSlip(p)} className="px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 rounded hover:bg-indigo-100">
                          Breakdown
                        </button>
                        <button
                          onClick={() => downloadWithAuth(`/api/payroll/payslips/${p.id}/pdf`, `Payslip_${p.emp_code}_${selectedRun.period_year}_${selectedRun.period_month}.pdf`)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                        >
                          <FileText className="w-3.5 h-3.5" /> PDF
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

      {/* Payslip Itemized Inspector Modal */}
      {inspectSlip && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h2 className="font-bold text-slate-900">Itemized Payslip — {inspectSlip.full_name} ({inspectSlip.emp_code})</h2>
                <p className="text-xs text-slate-500">
                  Daily Rate: {fmtINR(inspectSlip.daily_rate)} • Hourly Rate: {fmtINR(inspectSlip.hourly_rate)} • Paid: {inspectSlip.paid_days}d • LOP: {inspectSlip.lop_days}d • OT: {inspectSlip.ot_hours}h
                </p>
              </div>
              <button onClick={() => setInspectSlip(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase">
                <tr>
                  <th className="px-3 py-2 text-left">Component</th>
                  <th className="px-3 py-2 text-left">Category</th>
                  <th className="px-3 py-2 text-left">Calculation Logic</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(inspectSlip.line_items || []).map(li => (
                  <tr key={li.id} className={li.is_employer_contribution ? 'bg-indigo-50/40' : ''}>
                    <td className="px-3 py-2 font-medium text-slate-900">{li.component_name}</td>
                    <td className="px-3 py-2 text-[11px] font-mono text-slate-500">{li.category}</td>
                    <td className="px-3 py-2 text-slate-600">{li.calculation_note}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">{fmtINR(li.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex items-center justify-between p-3.5 rounded-lg bg-emerald-50 border border-emerald-200">
              <span className="font-bold text-emerald-900 text-sm">Net Bank Transfer Amount</span>
              <span className="font-bold text-emerald-800 text-lg font-mono">{fmtINR(inspectSlip.net_pay)}</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 break-all">
              SHA-256 Snapshot Hash: {inspectSlip.pdf_snapshot_hash}
            </div>
          </div>
        </div>
      )}

      {/* Retroactive Adjustment Modal */}
      {showAdj && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={createAdjustment} className="bg-white rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h2 className="font-bold text-slate-900">Retroactive Arrears / Adjustment</h2>
              <button type="button" onClick={() => setShowAdj(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Employee</label>
                <select className="w-full border rounded-lg px-2.5 py-2" value={adjForm.employee_id} onChange={e => setAdjForm({ ...adjForm, employee_id: Number(e.target.value) })}>
                  {employees.map(emp => <option key={emp.id} value={emp.id}>{emp.emp_code} — {emp.full_name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Target Month</label>
                  <input type="number" min={1} max={12} className="w-full border rounded-lg px-2.5 py-2" value={adjForm.target_month} onChange={e => setAdjForm({ ...adjForm, target_month: Number(e.target.value) })} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
                  <select className="w-full border rounded-lg px-2.5 py-2" value={adjForm.category} onChange={e => setAdjForm({ ...adjForm, category: e.target.value })}>
                    <option value="EARNING">EARNING (Arrears Credit)</option>
                    <option value="OTHER_DEDUCTION">OTHER_DEDUCTION (Recovery)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Amount (INR)</label>
                <input type="number" required className="w-full border rounded-lg px-2.5 py-2" value={adjForm.amount} onChange={e => setAdjForm({ ...adjForm, amount: Number(e.target.value) })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Reason</label>
                <input required className="w-full border rounded-lg px-2.5 py-2" value={adjForm.reason} onChange={e => setAdjForm({ ...adjForm, reason: e.target.value })} />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAdj(false)} className="px-4 py-2 text-sm border rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg hover:bg-indigo-700">Save Adjustment</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
