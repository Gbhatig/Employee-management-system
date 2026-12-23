import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, AlertTriangle } from 'lucide-react';
import { apiFetch } from '../api';
import { StatusBadge } from '../components/StatusBadge';

export default function OvertimePage() {
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    setRows(await apiFetch('/api/overtime'));
  };

  useEffect(() => { load(); }, []);

  const decide = async (id, decision) => {
    setErr(''); setMsg('');
    try {
      const res = await apiFetch(`/api/overtime/${id}/decide`, { method: 'POST', body: { decision } });
      setMsg(`Overtime #${id} ${decision}.${res.cap_exceeded ? ' WARNING: Statutory 144-hour quarterly cap exceeded!' : ''}`);
      load();
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Overtime Pre-Approval & Quarterly Statutory Cap</h1>
        <p className="text-sm text-slate-500">India 2026 Labour Codes: Double-time (2.0×) compensation • Mandatory 144-hour quarterly ceiling • Unapproved OT pays ₹0</p>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">{err}</div>}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3 text-left">Employee</th>
                <th className="px-4 py-3 text-left">Date</th>
                <th className="px-4 py-3 text-right">Computed OT</th>
                <th className="px-4 py-3 text-right">Approved OT</th>
                <th className="px-4 py-3 text-center">Multiplier</th>
                <th className="px-4 py-3 text-left">Quarterly Cap (144h)</th>
                <th className="px-4 py-3 text-left">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(r => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 font-medium">{r.full_name} <span className="text-xs text-slate-400">({r.emp_code})</span></td>
                  <td className="px-4 py-2.5 font-mono text-xs">{r.attendance_date}</td>
                  <td className="px-4 py-2.5 text-right font-mono">{(r.computed_ot_mins / 60).toFixed(2)}h</td>
                  <td className="px-4 py-2.5 text-right font-mono font-semibold">{(r.approved_ot_mins / 60).toFixed(2)}h</td>
                  <td className="px-4 py-2.5 text-center font-mono text-xs">{Number(r.ot_multiplier).toFixed(1)}×</td>
                  <td className="px-4 py-2.5 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono">{r.quarterly_approved_hours}h / {r.quarterly_cap_hours}h</span>
                      <span className="text-slate-400">({r.quarter_label})</span>
                      {r.cap_warning && <AlertTriangle className="w-4 h-4 text-rose-600" title="Exceeds 144h quarterly statutory cap" />}
                    </div>
                  </td>
                  <td className="px-4 py-2.5"><StatusBadge value={r.status} /></td>
                  <td className="px-4 py-2.5 text-right space-x-2">
                    {r.status === 'PENDING' && (
                      <>
                        <button onClick={() => decide(r.id, 'APPROVED')} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-emerald-50 text-emerald-700 rounded hover:bg-emerald-100">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                        </button>
                        <button onClick={() => decide(r.id, 'REJECTED')} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-rose-50 text-rose-700 rounded hover:bg-rose-100">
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
    </div>
  );
}
