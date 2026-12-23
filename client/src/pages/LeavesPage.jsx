import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, BookOpen } from 'lucide-react';
import { apiFetch } from '../api';
import { StatusBadge } from '../components/StatusBadge';

export default function LeavesPage() {
  const [employees, setEmployees] = useState([]);
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [balances, setBalances] = useState([]);
  const [requests, setRequests] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadBase = async () => {
    const [emps, reqs, txns] = await Promise.all([
      apiFetch('/api/employees'),
      apiFetch('/api/leaves/requests'),
      apiFetch('/api/leaves/transactions')
    ]);
    setEmployees(emps);
    setRequests(reqs);
    setTransactions(txns);
    if (!selectedEmpId && emps.length > 0) {
      setSelectedEmpId(String(emps[0].id));
    }
  };

  useEffect(() => { loadBase(); }, []);

  useEffect(() => {
    if (!selectedEmpId) return;
    apiFetch(`/api/leaves/balances/${selectedEmpId}`).then(setBalances);
  }, [selectedEmpId, transactions.length]);

  const decideRequest = async (id, decision) => {
    setErr(''); setMsg('');
    try {
      await apiFetch(`/api/leaves/requests/${id}/decide`, { method: 'POST', body: { decision } });
      setMsg(`Leave request #${id} ${decision}. Double-entry ledger updated.`);
      loadBase();
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Double-Entry Leave Management</h1>
        <p className="text-sm text-slate-500">Append-only <code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs">leave_transactions</code> ledger • Statutory 30-day EL carry-forward</p>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">{err}</div>}

      {/* Employee Balance Explorer */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">Dynamic Leave Balances (Derived from Ledger)</h2>
          <select
            className="border border-slate-200 rounded-lg px-3 py-1.5 text-sm"
            value={selectedEmpId}
            onChange={e => setSelectedEmpId(e.target.value)}
          >
            {employees.map(emp => <option key={emp.id} value={emp.id}>{emp.emp_code} — {emp.full_name}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {balances.filter(b => ['CL', 'SL', 'EL', 'CO'].includes(b.code)).map(b => (
            <div key={b.leave_type_id} className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-indigo-700">{b.code}</span>
                <span className="text-xs text-slate-500">{b.name}</span>
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">{b.available_balance} <span className="text-xs font-normal text-slate-500">days</span></div>
              <div className="mt-1 text-[11px] text-slate-500">
                Open: {b.opening} • Accr: {b.accruals} • Availed: {b.availed}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Leave Requests Approval Queue */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 font-semibold text-sm text-slate-900">
          Leave Request Approval Queue
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2.5 text-left">Employee</th>
                <th className="px-4 py-2.5 text-left">Leave Type</th>
                <th className="px-4 py-2.5 text-left">Dates</th>
                <th className="px-4 py-2.5 text-right">Days</th>
                <th className="px-4 py-2.5 text-left">Reason</th>
                <th className="px-4 py-2.5 text-left">Status</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {requests.map(r => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 font-medium">{r.full_name} <span className="text-xs text-slate-400">({r.emp_code})</span></td>
                  <td className="px-4 py-2.5"><StatusBadge value={r.leave_code} /></td>
                  <td className="px-4 py-2.5 font-mono text-xs">{r.from_date} → {r.to_date}</td>
                  <td className="px-4 py-2.5 text-right font-semibold">{r.days_count}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-600">{r.reason}</td>
                  <td className="px-4 py-2.5"><StatusBadge value={r.status} /></td>
                  <td className="px-4 py-2.5 text-right space-x-2">
                    {r.status === 'PENDING' && (
                      <>
                        <button onClick={() => decideRequest(r.id, 'APPROVED')} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-emerald-50 text-emerald-700 rounded hover:bg-emerald-100">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                        </button>
                        <button onClick={() => decideRequest(r.id, 'REJECTED')} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-rose-50 text-rose-700 rounded hover:bg-rose-100">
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

      {/* Double-Entry Transactions Ledger */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 font-semibold text-sm text-slate-900 flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-indigo-600" /> Append-Only Leave Transactions Ledger
        </div>
        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase sticky top-0">
              <tr>
                <th className="px-4 py-2 text-left">Employee</th>
                <th className="px-4 py-2 text-left">Type</th>
                <th className="px-4 py-2 text-left">Transaction</th>
                <th className="px-4 py-2 text-right">Units</th>
                <th className="px-4 py-2 text-left">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transactions.map(t => (
                <tr key={t.id}>
                  <td className="px-4 py-2 font-medium">{t.full_name} ({t.emp_code})</td>
                  <td className="px-4 py-2"><StatusBadge value={t.leave_code} /></td>
                  <td className="px-4 py-2 font-mono">{t.transaction_type}</td>
                  <td className={`px-4 py-2 text-right font-mono font-bold ${t.units < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {t.units > 0 ? `+${t.units}` : t.units}
                  </td>
                  <td className="px-4 py-2 text-slate-500">{t.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
