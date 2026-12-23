import React, { useEffect, useState } from 'react';
import { CalendarPlus, FileCheck2, User } from 'lucide-react';
import { apiFetch } from '../api';
import { StatusBadge } from '../components/StatusBadge';

export default function EssPage() {
  const [employees, setEmployees] = useState([]);
  const [leaveTypes, setLeaveTypes] = useState([]);
  const [empId, setEmpId] = useState('');
  const [balances, setBalances] = useState([]);
  const [myLeaves, setMyLeaves] = useState([]);
  const [myRegs, setMyRegs] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [leaveForm, setLeaveForm] = useState({ leave_type_id: 1, from_date: '2026-12-30', to_date: '2026-12-30', reason: '' });
  const [regForm, setRegForm] = useState({ attendance_date: '2026-12-22', proposed_status: 'P', reason: '' });

  useEffect(() => {
    Promise.all([apiFetch('/api/employees'), apiFetch('/api/meta')]).then(([emps, meta]) => {
      setEmployees(emps);
      setLeaveTypes(meta.leaveTypes || []);
      if (emps.length > 0) setEmpId(String(emps[0].id));
      if (meta.leaveTypes?.length > 0) setLeaveForm(f => ({ ...f, leave_type_id: meta.leaveTypes[0].id }));
    });
  }, []);

  const loadEmployeeData = async (id) => {
    if (!id) return;
    const [b, lr, rr] = await Promise.all([
      apiFetch(`/api/leaves/balances/${id}`),
      apiFetch(`/api/leaves/requests?employee_id=${id}`),
      apiFetch(`/api/regularizations?employee_id=${id}`)
    ]);
    setBalances(b);
    setMyLeaves(lr);
    setMyRegs(rr);
  };

  useEffect(() => { loadEmployeeData(empId); }, [empId]);

  const submitLeave = async (e) => {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      await apiFetch('/api/leaves/requests', { method: 'POST', body: { ...leaveForm, employee_id: Number(empId) } });
      setMsg('Leave request submitted to reporting supervisor for approval.');
      setLeaveForm(f => ({ ...f, reason: '' }));
      loadEmployeeData(empId);
    } catch (error) {
      setErr(error.message);
    }
  };

  const submitReg = async (e) => {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      await apiFetch('/api/regularizations', { method: 'POST', body: { ...regForm, employee_id: Number(empId) } });
      setMsg('Missed-punch / attendance regularization request submitted to supervisor.');
      setRegForm(f => ({ ...f, reason: '' }));
      loadEmployeeData(empId);
    } catch (error) {
      setErr(error.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Employee Self-Service (ESS) Portal</h1>
          <p className="text-sm text-slate-500">View live leave balances, apply for leave, and submit missed-punch regularizations</p>
        </div>
        <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-1.5">
          <User className="w-4 h-4 text-indigo-600" />
          <select className="text-sm font-medium bg-transparent focus:outline-none" value={empId} onChange={e => setEmpId(e.target.value)}>
            {employees.map(emp => <option key={emp.id} value={emp.id}>{emp.full_name} ({emp.emp_code})</option>)}
          </select>
        </div>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">{err}</div>}

      {/* My Leave Balances */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {balances.filter(b => ['CL', 'SL', 'EL', 'CO'].includes(b.code)).map(b => (
          <div key={b.leave_type_id} className="bg-white p-4 rounded-xl border border-slate-200">
            <div className="text-xs font-bold text-indigo-600">{b.code} — {b.name}</div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{b.available_balance} <span className="text-xs font-normal text-slate-400">days</span></div>
          </div>
        ))}
      </div>

      {/* Forms Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={submitLeave} className="bg-white p-5 rounded-xl border border-slate-200 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <CalendarPlus className="w-4 h-4 text-indigo-600" /> Apply for Leave
          </h2>
          <div className="grid grid-cols-3 gap-3 text-sm">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Leave Type</label>
              <select className="w-full border rounded-lg px-2.5 py-2 text-xs" value={leaveForm.leave_type_id} onChange={e => setLeaveForm({ ...leaveForm, leave_type_id: Number(e.target.value) })}>
                {leaveTypes.map(lt => <option key={lt.id} value={lt.id}>{lt.code} — {lt.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">From Date</label>
              <input type="date" required className="w-full border rounded-lg px-2 py-2 text-xs" value={leaveForm.from_date} onChange={e => setLeaveForm({ ...leaveForm, from_date: e.target.value })} />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">To Date</label>
              <input type="date" required className="w-full border rounded-lg px-2 py-2 text-xs" value={leaveForm.to_date} onChange={e => setLeaveForm({ ...leaveForm, to_date: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Reason</label>
            <input required className="w-full border rounded-lg px-3 py-2 text-sm" placeholder="Reason for leave" value={leaveForm.reason} onChange={e => setLeaveForm({ ...leaveForm, reason: e.target.value })} />
          </div>
          <button type="submit" className="px-4 py-2 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700">
            Submit Leave Application
          </button>
        </form>

        <form onSubmit={submitReg} className="bg-white p-5 rounded-xl border border-slate-200 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-amber-600" /> Submit Missed-Punch Regularization
          </h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Attendance Date</label>
              <input type="date" required className="w-full border rounded-lg px-2.5 py-2 text-xs" value={regForm.attendance_date} onChange={e => setRegForm({ ...regForm, attendance_date: e.target.value })} />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Requested Status</label>
              <select className="w-full border rounded-lg px-2.5 py-2 text-xs" value={regForm.proposed_status} onChange={e => setRegForm({ ...regForm, proposed_status: e.target.value })}>
                <option value="P">P — Full Day Present</option>
                <option value="HD">HD — Half Day</option>
                <option value="OD">OD — On-Duty (Field Visit)</option>
                <option value="WFH">WFH — Remote Work</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Business Justification</label>
            <input required className="w-full border rounded-lg px-3 py-2 text-sm" placeholder="e.g. Forgot biometric check-out after shift" value={regForm.reason} onChange={e => setRegForm({ ...regForm, reason: e.target.value })} />
          </div>
          <button type="submit" className="px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800">
            Request Supervisor Regularization
          </button>
        </form>
      </div>

      {/* My Request History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">My Leave Requests</h3>
          <div className="space-y-2 text-xs">
            {myLeaves.length === 0 ? <p className="text-slate-400">No leave requests yet.</p> : myLeaves.map(r => (
              <div key={r.id} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50">
                <div>
                  <span className="font-semibold">{r.leave_code}</span> • {r.from_date} → {r.to_date} ({r.days_count}d)
                  <div className="text-slate-500">{r.reason}</div>
                </div>
                <StatusBadge value={r.status} />
              </div>
            ))}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">My Regularization Requests</h3>
          <div className="space-y-2 text-xs">
            {myRegs.length === 0 ? <p className="text-slate-400">No regularization requests yet.</p> : myRegs.map(r => (
              <div key={r.id} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50">
                <div>
                  <span className="font-mono font-semibold">{r.attendance_date}</span> → {r.proposed_status}
                  <div className="text-slate-500">{r.reason}</div>
                </div>
                <StatusBadge value={r.status} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
