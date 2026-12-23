import React, { useEffect, useState } from 'react';
import { Save, Shield, Clock } from 'lucide-react';
import { apiFetch } from '../api';

export default function SettingsAuditPage() {
  const [company, setCompany] = useState(null);
  const [shifts, setShifts] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    const [meta, logs] = await Promise.all([apiFetch('/api/meta'), apiFetch('/api/audit-logs')]);
    setCompany(meta.company);
    setShifts(meta.shifts || []);
    setAuditLogs(logs || []);
  };

  useEffect(() => { load(); }, []);

  const saveSettings = async (e) => {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      const updated = await apiFetch('/api/company', { method: 'PUT', body: company });
      setCompany(updated);
      setMsg('Statutory rules & company policy saved and recorded in immutable audit log.');
      load();
    } catch (error) {
      setErr(error.message);
    }
  };

  if (!company) return <div className="p-6 text-slate-500">Loading settings...</div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Statutory Rules Engine, Shifts & Immutable Audit Trail</h1>
        <p className="text-sm text-slate-500">Configure India 2026 Labour Codes preset (Notification S.O. 5109(E) EPF ₹25,000, ESI ₹21,000, 50% Wage Rule, Sandwich Policy)</p>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">{err}</div>}

      <form onSubmit={saveSettings} className="bg-white p-6 rounded-xl border border-slate-200 space-y-5">
        <div className="flex items-center justify-between border-b pb-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Shield className="w-4 h-4 text-indigo-600" /> Statutory & Attendance Rules Configuration
          </h2>
          <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg hover:bg-indigo-700">
            <Save className="w-3.5 h-3.5" /> Save Rules
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Default Divisor Policy</label>
            <select className="w-full border rounded-lg px-3 py-2" value={company.payroll_divisor_default} onChange={e => setCompany({ ...company, payroll_divisor_default: e.target.value })}>
              <option value="FIXED_26">FIXED_26 (India Statutory)</option>
              <option value="FIXED_30">FIXED_30</option>
              <option value="CALENDAR_DAYS">CALENDAR_DAYS</option>
              <option value="ACTUAL_WORKDAYS">ACTUAL_WORKDAYS</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">EPF Wage Ceiling (INR)</label>
            <input type="number" className="w-full border rounded-lg px-3 py-2" value={company.epf_wage_ceiling} onChange={e => setCompany({ ...company, epf_wage_ceiling: Number(e.target.value) })} />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">ESI Wage Ceiling (INR)</label>
            <input type="number" className="w-full border rounded-lg px-3 py-2" value={company.esi_wage_ceiling} onChange={e => setCompany({ ...company, esi_wage_ceiling: Number(e.target.value) })} />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Double-Tap Debounce (Seconds)</label>
            <input type="number" className="w-full border rounded-lg px-3 py-2" value={company.debounce_seconds} onChange={e => setCompany({ ...company, debounce_seconds: Number(e.target.value) })} />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Late Marks per 0.5 Day LOP</label>
            <input type="number" className="w-full border rounded-lg px-3 py-2" value={company.late_marks_per_half_day} onChange={e => setCompany({ ...company, late_marks_per_half_day: Number(e.target.value) })} />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Quarterly Statutory OT Cap (Hours)</label>
            <input type="number" className="w-full border rounded-lg px-3 py-2" value={company.quarterly_ot_cap_hours} onChange={e => setCompany({ ...company, quarterly_ot_cap_hours: Number(e.target.value) })} />
          </div>
        </div>

        <div className="flex flex-wrap gap-6 pt-2 text-sm">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(company.wage_50_percent_rule_enabled)}
              onChange={e => setCompany({ ...company, wage_50_percent_rule_enabled: e.target.checked ? 1 : 0 })}
            />
            <span>Enforce 50% Wage Definition Rule (Sec 2(y) Code on Wages 2019)</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(company.sandwich_policy_enabled)}
              onChange={e => setCompany({ ...company, sandwich_policy_enabled: e.target.checked ? 1 : 0 })}
            />
            <span>Enable Sandwich Policy (Absent before & after WO/H converts WO/H to LOP)</span>
          </label>
        </div>
      </form>

      {/* Configured Shifts */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 font-semibold text-sm text-slate-900 flex items-center gap-2">
          <Clock className="w-4 h-4 text-indigo-600" /> Configured Shifts & Pairing Modes
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2 text-left">Code</th>
                <th className="px-4 py-2 text-left">Shift Name</th>
                <th className="px-4 py-2 text-left">Window</th>
                <th className="px-4 py-2 text-left">Pairing Mode</th>
                <th className="px-4 py-2 text-right">Break / Grace</th>
                <th className="px-4 py-2 text-right">Min Half / Full</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shifts.map(s => (
                <tr key={s.id}>
                  <td className="px-4 py-2 font-mono font-semibold text-indigo-700">{s.code}</td>
                  <td className="px-4 py-2 font-medium">{s.name}</td>
                  <td className="px-4 py-2 font-mono">{s.start_time} – {s.end_time} {s.crosses_midnight ? '(Overnight)' : ''}</td>
                  <td className="px-4 py-2 font-mono">{s.pairing_mode}</td>
                  <td className="px-4 py-2 text-right">{s.unpaid_break_mins}m / {s.late_grace_mins}m</td>
                  <td className="px-4 py-2 text-right">{s.half_day_min_mins}m / {s.full_day_min_mins}m</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Immutable Audit Log */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 font-semibold text-sm text-slate-900">
          Immutable System Audit Log (Before/After State Diffs)
        </div>
        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase sticky top-0">
              <tr>
                <th className="px-4 py-2 text-left">Timestamp</th>
                <th className="px-4 py-2 text-left">Actor / Role</th>
                <th className="px-4 py-2 text-left">Action</th>
                <th className="px-4 py-2 text-left">Entity</th>
                <th className="px-4 py-2 text-left">After Snapshot / Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-4 text-center text-slate-400">No audit events recorded yet.</td></tr>
              ) : auditLogs.map(a => (
                <tr key={a.id}>
                  <td className="px-4 py-2 font-mono text-slate-500 whitespace-nowrap">{a.created_at}</td>
                  <td className="px-4 py-2 font-medium">{a.actor_user_id} <span className="text-slate-400">({a.actor_role})</span></td>
                  <td className="px-4 py-2 font-mono text-indigo-700">{a.action}</td>
                  <td className="px-4 py-2 font-mono">{a.entity_type}#{a.entity_id}</td>
                  <td className="px-4 py-2 font-mono text-[11px] text-slate-600 max-w-md truncate">{a.after_json || a.reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
