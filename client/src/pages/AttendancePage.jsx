import React, { useEffect, useState } from 'react';
import { Play, Download, CheckCircle2, XCircle, Lock } from 'lucide-react';
import { apiFetch, downloadWithAuth } from '../api';
import { StatusBadge, fmtTime } from '../components/StatusBadge';

export default function AttendancePage() {
  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(12);
  const [summaries, setSummaries] = useState([]);
  const [regs, setRegs] = useState([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    const [att, regList] = await Promise.all([
      apiFetch(`/api/attendance/summaries?year=${year}&month=${month}`),
      apiFetch('/api/regularizations')
    ]);
    setSummaries(att.rows || []);
    setRegs(regList || []);
  };

  useEffect(() => { load(); }, [year, month]);

  const runProcessor = async () => {
    setErr(''); setMsg('');
    try {
      const mm = String(month).padStart(2, '0');
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const res = await apiFetch('/api/attendance/process', {
        method: 'POST',
        body: { start_date: `${year}-${mm}-01`, end_date: `${year}-${mm}-${String(lastDay).padStart(2, '0')}` }
      });
      setMsg(`Attendance engine processed ${res.processed} employee-days (${res.skippedLocked} locked skipped, ${res.sandwichReclassified} sandwich reclassified).`);
      load();
    } catch (e) {
      setErr(e.message);
    }
  };

  const decideReg = async (id, decision) => {
    setErr(''); setMsg('');
    try {
      await apiFetch(`/api/regularizations/${id}/decide`, { method: 'POST', body: { decision } });
      setMsg(`Regularization #${id} marked ${decision}. Daily attendance updated while raw biometric logs remain immutable.`);
      load();
    } catch (e) {
      setErr(e.message);
    }
  };

  const filtered = statusFilter === 'ALL' ? summaries : summaries.filter(s => s.status_code === statusFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Attendance Engine & Exception Regularization</h1>
          <p className="text-sm text-slate-500">First-In/Last-Out, Strict Alternation, Overnight Shift Anchoring & Missed Punch (MP) Resolution</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select className="border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white" value={month} onChange={e => setMonth(Number(e.target.value))}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
              <option key={m} value={m}>{new Date(2026, m - 1, 1).toLocaleString('en-IN', { month: 'long' })}</option>
            ))}
          </select>
          <select className="border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white" value={year} onChange={e => setYear(Number(e.target.value))}>
            <option value={2026}>2026</option>
            <option value={2025}>2025</option>
          </select>
          <button onClick={runProcessor} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700">
            <Play className="w-4 h-4" /> Process Punches
          </button>
          <button
            onClick={() => downloadWithAuth(`/api/reports/muster-roll?year=${year}&month=${month}`, `FormA_Muster_Roll_${year}_${month}.csv`)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50"
          >
            <Download className="w-4 h-4" /> Form A Muster CSV
          </button>
        </div>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">{err}</div>}

      {/* Regularization Approval Queue */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 font-semibold text-sm text-slate-900">
          Missed-Punch & Attendance Regularization Queue ({regs.filter(r => r.status === 'PENDING').length} Pending)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2.5 text-left">Employee</th>
                <th className="px-4 py-2.5 text-left">Date</th>
                <th className="px-4 py-2.5 text-left">Proposed Status</th>
                <th className="px-4 py-2.5 text-left">Justification</th>
                <th className="px-4 py-2.5 text-left">Status</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {regs.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-4 text-center text-slate-400 text-xs">No regularization requests.</td></tr>
              ) : regs.map(r => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 font-medium">{r.full_name} <span className="text-xs text-slate-400">({r.emp_code})</span></td>
                  <td className="px-4 py-2.5 font-mono text-xs">{r.attendance_date}</td>
                  <td className="px-4 py-2.5"><StatusBadge value={r.proposed_status} /></td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 max-w-xs">{r.reason}</td>
                  <td className="px-4 py-2.5"><StatusBadge value={r.status} /></td>
                  <td className="px-4 py-2.5 text-right space-x-2">
                    {r.status === 'PENDING' && (
                      <>
                        <button onClick={() => decideReg(r.id, 'APPROVED')} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-emerald-50 text-emerald-700 rounded hover:bg-emerald-100">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                        </button>
                        <button onClick={() => decideReg(r.id, 'REJECTED')} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-rose-50 text-rose-700 rounded hover:bg-rose-100">
                          <XCircle className="w-3.5 h-3.5" /> Reject
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daily Attendance Summaries */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-sm text-slate-900">Daily Attendance Ledger ({filtered.length} records)</div>
          <div className="flex flex-wrap gap-1.5">
            {['ALL', 'P', 'HD', 'A', 'MP', 'CL', 'WO', 'H'].map(code => (
              <button
                key={code}
                onClick={() => setStatusFilter(code)}
                className={`px-2.5 py-1 text-xs rounded-md font-medium ${statusFilter === code ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                {code}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase sticky top-0">
              <tr>
                <th className="px-4 py-2.5 text-left">Date</th>
                <th className="px-4 py-2.5 text-left">Employee</th>
                <th className="px-4 py-2.5 text-left">Shift</th>
                <th className="px-4 py-2.5 text-left">First In / Last Out</th>
                <th className="px-4 py-2.5 text-right">Worked</th>
                <th className="px-4 py-2.5 text-right">Late / OT</th>
                <th className="px-4 py-2.5 text-left">Status</th>
                <th className="px-4 py-2.5 text-left">Flags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.slice(0, 150).map(s => (
                <tr key={s.id} className={s.status_code === 'MP' ? 'bg-red-50/50' : ''}>
                  <td className="px-4 py-2 font-mono text-xs">{s.attendance_date}</td>
                  <td className="px-4 py-2">
                    <span className="font-medium text-slate-900">{s.full_name}</span>
                    <span className="ml-1.5 text-xs text-slate-400">{s.emp_code}</span>
                  </td>
                  <td className="px-4 py-2 text-xs font-mono text-slate-500">{s.shift_code || '—'}</td>
                  <td className="px-4 py-2 text-xs font-mono text-slate-600">
                    {s.first_in_utc ? fmtTime(s.first_in_utc) : '—'} → {s.last_out_utc ? fmtTime(s.last_out_utc) : '—'}
                  </td>
                  <td className="px-4 py-2 text-right text-xs font-mono">{(s.total_worked_mins / 60).toFixed(1)}h</td>
                  <td className="px-4 py-2 text-right text-xs font-mono">
                    {s.late_mins > 0 && <span className="text-rose-600 mr-2">+{s.late_mins}m late</span>}
                    {s.overtime_mins > 0 && <span className="text-emerald-700">+{(s.overtime_mins / 60).toFixed(1)}h OT</span>}
                    {s.late_mins === 0 && s.overtime_mins === 0 && '—'}
                  </td>
                  <td className="px-4 py-2"><StatusBadge value={s.status_code} /></td>
                  <td className="px-4 py-2 text-xs">
                    {s.locked_by_payroll_run_id ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium"><Lock className="w-3 h-3" /> Locked</span>
                    ) : s.is_manual_override ? (
                      <span className="text-indigo-600">Override</span>
                    ) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
