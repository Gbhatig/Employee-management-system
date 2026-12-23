import React, { useEffect, useState } from 'react';
import { UserPlus, ShieldAlert, History, UserX, X, Eye, Search } from 'lucide-react';
import { apiFetch } from '../api';
import { StatusBadge, fmtINR } from '../components/StatusBadge';
import EmployeeDetailModal from '../components/EmployeeDetailModal';

export default function EmployeesPage() {
  const [employees, setEmployees] = useState([]);
  const [meta, setMeta] = useState({ departments: [], locations: [], shifts: [] });
  const [showAdd, setShowAdd] = useState(false);
  const [detailEmpId, setDetailEmpId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [salaryModalEmp, setSalaryModalEmp] = useState(null);
  const [salaryHistory, setSalaryHistory] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [form, setForm] = useState({
    emp_code: 'EMP-1006',
    device_user_id: '1006',
    full_name: '',
    work_email: '',
    designation: 'Process Engineer',
    dept_id: 1,
    location_id: 1,
    shift_id: 1,
    employment_type: 'PERMANENT',
    pay_model: 'SALARIED',
    date_of_joining: '2026-12-01',
    monthly_gross: 30000,
    basic_amount: 16000,
    da_amount: 2000,
    hra_amount: 8000,
    special_allowance: 4000,
    bank_account_number: '',
    bank_ifsc: 'HDFC0000142',
    alt_auth_mode: 'FINGERPRINT'
  });

  const [revForm, setRevForm] = useState({
    effective_from: '2026-12-01',
    monthly_gross: 32000,
    basic_amount: 18000,
    da_amount: 2000,
    hra_amount: 8000,
    special_allowance: 4000,
    pt_amount: 200,
    tds_monthly: 0,
    advance_recovery_monthly: 0
  });

  const load = async () => {
    const [e, m] = await Promise.all([apiFetch('/api/employees'), apiFetch('/api/meta')]);
    setEmployees(e);
    setMeta(m);
  };

  useEffect(() => { load(); }, []);

  const createEmployee = async (e) => {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      await apiFetch('/api/employees', { method: 'POST', body: form });
      setMsg(`Onboarded ${form.full_name} (PIN ${form.device_user_id}) with AES-256 encrypted bank account & opening leave ledger.`);
      setShowAdd(false);
      load();
    } catch (error) {
      setErr(error.message);
    }
  };

  const openSalaryHistory = async (emp) => {
    setSalaryModalEmp(emp);
    const hist = await apiFetch(`/api/employees/${emp.id}/salaries`);
    setSalaryHistory(hist);
    setRevForm(prev => ({
      ...prev,
      monthly_gross: emp.monthly_gross || 26000,
      basic_amount: emp.basic_amount || 15000,
      da_amount: emp.da_amount || 0,
      hra_amount: emp.hra_amount || 0,
      special_allowance: emp.special_allowance || 0,
      pt_amount: emp.pt_amount ?? 200,
      tds_monthly: emp.tds_monthly || 0,
      advance_recovery_monthly: emp.advance_recovery_monthly || 0
    }));
  };

  const addSalaryRevision = async (e) => {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      await apiFetch(`/api/employees/${salaryModalEmp.id}/salaries`, { method: 'POST', body: revForm });
      setMsg(`Added immutable effective-dated salary revision for ${salaryModalEmp.full_name}.`);
      const hist = await apiFetch(`/api/employees/${salaryModalEmp.id}/salaries`);
      setSalaryHistory(hist);
      load();
    } catch (error) {
      setErr(error.message);
    }
  };

  const offboardEmployee = async (emp) => {
    if (!window.confirm(`Offboard ${emp.full_name} (${emp.emp_code})? This will mark profile EXITED and dispatch hardware biometric template deletion commands to all active terminals.`)) return;
    setErr(''); setMsg('');
    try {
      const res = await apiFetch(`/api/employees/${emp.id}/offboard`, {
        method: 'POST',
        body: { status: 'EXITED', exit_date: new Date().toISOString().slice(0, 10) }
      });
      setMsg(`Offboarded ${emp.full_name}. Queued ${res.queuedCommands.length} biometric template purge command(s) to terminals.`);
      load();
    } catch (error) {
      setErr(error.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Employee Master & Compensation Lifecycle</h1>
          <p className="text-sm text-slate-500">Segmented hardware PINs (Permanent 1000–4999, Contractual 5000–8999) • AES-256 Bank Encryption • DPDP Compliant (No Aadhaar)</p>
        </div>
        <button
          onClick={() => setShowAdd(true)}
          className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700"
        >
          <UserPlus className="w-4 h-4" /> Onboard Employee
        </button>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">{err}</div>}

      {/* Search & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by name, emp code, PIN, or department..."
            className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500">Status:</span>
          {['ALL', 'ACTIVE', 'NOTICE_PERIOD', 'EXITED'].map(st => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-md font-medium border transition ${
                statusFilter === st
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {st === 'ALL' ? 'All' : st.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-3 text-left">Employee</th>
                <th className="px-4 py-3 text-left">Device PIN / Auth</th>
                <th className="px-4 py-3 text-left">Dept & Shift</th>
                <th className="px-4 py-3 text-left">Type / Model</th>
                <th className="px-4 py-3 text-right">Monthly Gross</th>
                <th className="px-4 py-3 text-left">Bank (AES-256)</th>
                <th className="px-4 py-3 text-left">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {employees
                .filter(emp => {
                  if (statusFilter !== 'ALL' && emp.status !== statusFilter) return false;
                  const q = searchQuery.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    (emp.full_name || '').toLowerCase().includes(q) ||
                    (emp.emp_code || '').toLowerCase().includes(q) ||
                    String(emp.device_user_id || '').toLowerCase().includes(q) ||
                    (emp.department_name || '').toLowerCase().includes(q) ||
                    (emp.designation || '').toLowerCase().includes(q)
                  );
                })
                .map(emp => {
                const basicDa = Number(emp.basic_amount || 0) + Number(emp.da_amount || 0);
                const gross = Number(emp.monthly_gross || 0);
                const rule50 = gross > 0 && basicDa < gross * 0.5;
                return (
                  <tr key={emp.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setDetailEmpId(emp.id)}
                        className="text-left group"
                      >
                        <div className="font-semibold text-slate-900 group-hover:text-indigo-600 transition">{emp.full_name}</div>
                        <div className="text-xs text-slate-500">{emp.emp_code} • {emp.designation}</div>
                      </button>
                    </td>
                    <td className="px-4 py-3 text-xs font-mono">
                      <div className="font-semibold text-indigo-700">PIN: {emp.device_user_id}</div>
                      <div className="text-slate-500">{emp.alt_auth_mode}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="text-slate-900">{emp.department_name || '—'}</div>
                      <div className="text-slate-500">{emp.shift_code} • {emp.location_name}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-medium">{emp.employment_type}</div>
                      <div className="text-slate-500">{emp.pay_model}</div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="font-semibold text-slate-900">{fmtINR(emp.monthly_gross)}</div>
                      {rule50 && (
                        <div className="text-[11px] text-amber-700 inline-flex items-center gap-1">
                          <ShieldAlert className="w-3 h-3" /> 50% Wage Rule
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs font-mono">
                      <div>{emp.bank_account_masked}</div>
                      <div className="text-slate-400">{emp.bank_ifsc || '—'}</div>
                    </td>
                    <td className="px-4 py-3"><StatusBadge value={emp.status} /></td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        onClick={() => setDetailEmpId(emp.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 rounded-md hover:bg-emerald-100"
                        title="View employee attendance, leaves, overtime & payslips"
                      >
                        <Eye className="w-3.5 h-3.5" /> Details
                      </button>
                      <button
                        onClick={() => openSalaryHistory(emp)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 rounded-md hover:bg-indigo-100"
                      >
                        <History className="w-3.5 h-3.5" /> Salary
                      </button>
                      {emp.status === 'ACTIVE' && (
                        <button
                          onClick={() => offboardEmployee(emp)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 rounded-md hover:bg-rose-100"
                        >
                          <UserX className="w-3.5 h-3.5" /> Offboard
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Onboard Modal */}
      {showAdd && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={createEmployee} className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <h2 className="font-bold text-slate-900">Onboard New Employee</h2>
              <button type="button" onClick={() => setShowAdd(false)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Emp Code</label>
                <input required className="w-full border rounded-lg px-2.5 py-1.5" value={form.emp_code} onChange={e => setForm({ ...form, emp_code: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Device Biometric PIN (1000-4999 Perm / 5000-8999 Contract)</label>
                <input required className="w-full border rounded-lg px-2.5 py-1.5" value={form.device_user_id} onChange={e => setForm({ ...form, device_user_id: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Full Legal Name</label>
                <input required className="w-full border rounded-lg px-2.5 py-1.5" value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Designation</label>
                <input className="w-full border rounded-lg px-2.5 py-1.5" value={form.designation} onChange={e => setForm({ ...form, designation: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Employment Type</label>
                <select className="w-full border rounded-lg px-2.5 py-1.5" value={form.employment_type} onChange={e => setForm({ ...form, employment_type: e.target.value })}>
                  <option value="PERMANENT">PERMANENT</option>
                  <option value="FIXED_TERM">FIXED_TERM (1-yr Gratuity)</option>
                  <option value="DAILY_WAGE">DAILY_WAGE</option>
                  <option value="HOURLY_PIECE">HOURLY_PIECE</option>
                  <option value="CONTRACT">CONTRACT</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Pay Model</label>
                <select className="w-full border rounded-lg px-2.5 py-1.5" value={form.pay_model} onChange={e => setForm({ ...form, pay_model: e.target.value })}>
                  <option value="SALARIED">SALARIED</option>
                  <option value="DAILY">DAILY</option>
                  <option value="HOURLY">HOURLY</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Shift Policy</label>
                <select className="w-full border rounded-lg px-2.5 py-1.5" value={form.shift_id} onChange={e => setForm({ ...form, shift_id: Number(e.target.value) })}>
                  {meta.shifts.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Date of Joining</label>
                <input type="date" className="w-full border rounded-lg px-2.5 py-1.5" value={form.date_of_joining} onChange={e => setForm({ ...form, date_of_joining: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Monthly Gross (INR)</label>
                <input type="number" required className="w-full border rounded-lg px-2.5 py-1.5" value={form.monthly_gross} onChange={e => setForm({ ...form, monthly_gross: Number(e.target.value) })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Basic + DA (INR)</label>
                <input type="number" required className="w-full border rounded-lg px-2.5 py-1.5" value={form.basic_amount} onChange={e => setForm({ ...form, basic_amount: Number(e.target.value) })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Bank Account (Stored AES-256 Encrypted)</label>
                <input className="w-full border rounded-lg px-2.5 py-1.5" placeholder="e.g. 50100123456789" value={form.bank_account_number} onChange={e => setForm({ ...form, bank_account_number: e.target.value })} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Bank IFSC</label>
                <input className="w-full border rounded-lg px-2.5 py-1.5" value={form.bank_ifsc} onChange={e => setForm({ ...form, bank_ifsc: e.target.value })} />
              </div>
            </div>
            <p className="text-xs text-slate-500 bg-slate-50 p-2.5 rounded-lg">
              DPDP Privacy Notice: Aadhaar / national identity numbers are strictly prohibited and never collected. Biometric authentication stores template-only metadata on edge terminals.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 text-sm border rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg hover:bg-indigo-700">Save Employee</button>
            </div>
          </form>
        </div>
      )}

      {/* Effective-Dated Salary History Modal */}
      {salaryModalEmp && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl max-w-3xl w-full p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h2 className="font-bold text-slate-900">Effective-Dated Salary Ledger — {salaryModalEmp.full_name}</h2>
                <p className="text-xs text-slate-500">Immutable compensation history. Revisions never mutate past locked payroll periods.</p>
              </div>
              <button onClick={() => setSalaryModalEmp(null)}><X className="w-5 h-5 text-slate-400" /></button>
            </div>

            <table className="w-full text-xs border border-slate-200 rounded-lg overflow-hidden">
              <thead className="bg-slate-50 text-slate-500 uppercase">
                <tr>
                  <th className="px-3 py-2 text-left">Effective Window</th>
                  <th className="px-3 py-2 text-right">Monthly Gross</th>
                  <th className="px-3 py-2 text-right">Basic + DA</th>
                  <th className="px-3 py-2 text-right">Allowances</th>
                  <th className="px-3 py-2 text-right">Daily / Hourly</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {salaryHistory.map(s => (
                  <tr key={s.id}>
                    <td className="px-3 py-2 font-mono">{s.effective_from} → {s.effective_to || 'ACTIVE'}</td>
                    <td className="px-3 py-2 text-right font-semibold">{fmtINR(s.monthly_gross)}</td>
                    <td className="px-3 py-2 text-right">{fmtINR(Number(s.basic_amount) + Number(s.da_amount))}</td>
                    <td className="px-3 py-2 text-right">{fmtINR(Number(s.hra_amount) + Number(s.conveyance_amount) + Number(s.special_allowance))}</td>
                    <td className="px-3 py-2 text-right">{fmtINR(s.daily_rate)} / {fmtINR(s.hourly_rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <form onSubmit={addSalaryRevision} className="bg-slate-50 p-4 rounded-xl space-y-3 border border-slate-200">
              <div className="text-xs font-semibold uppercase text-slate-600">Add New Effective-Dated Revision</div>
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block mb-1 text-slate-600">Effective From</label>
                  <input type="date" className="w-full border rounded px-2 py-1.5 bg-white" value={revForm.effective_from} onChange={e => setRevForm({ ...revForm, effective_from: e.target.value })} />
                </div>
                <div>
                  <label className="block mb-1 text-slate-600">Monthly Gross</label>
                  <input type="number" className="w-full border rounded px-2 py-1.5 bg-white" value={revForm.monthly_gross} onChange={e => setRevForm({ ...revForm, monthly_gross: Number(e.target.value) })} />
                </div>
                <div>
                  <label className="block mb-1 text-slate-600">Basic</label>
                  <input type="number" className="w-full border rounded px-2 py-1.5 bg-white" value={revForm.basic_amount} onChange={e => setRevForm({ ...revForm, basic_amount: Number(e.target.value) })} />
                </div>
                <div>
                  <label className="block mb-1 text-slate-600">DA</label>
                  <input type="number" className="w-full border rounded px-2 py-1.5 bg-white" value={revForm.da_amount} onChange={e => setRevForm({ ...revForm, da_amount: Number(e.target.value) })} />
                </div>
                <div>
                  <label className="block mb-1 text-slate-600">HRA</label>
                  <input type="number" className="w-full border rounded px-2 py-1.5 bg-white" value={revForm.hra_amount} onChange={e => setRevForm({ ...revForm, hra_amount: Number(e.target.value) })} />
                </div>
                <div>
                  <label className="block mb-1 text-slate-600">Special Allowance</label>
                  <input type="number" className="w-full border rounded px-2 py-1.5 bg-white" value={revForm.special_allowance} onChange={e => setRevForm({ ...revForm, special_allowance: Number(e.target.value) })} />
                </div>
              </div>
              <button type="submit" className="px-4 py-1.5 bg-indigo-600 text-white text-xs font-medium rounded-lg hover:bg-indigo-700">
                Publish New Salary Version
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Employee 360° Detail Modal */}
      {detailEmpId && (
        <EmployeeDetailModal
          employeeId={detailEmpId}
          onClose={() => setDetailEmpId(null)}
          onOpenSalaryModal={(emp) => openSalaryHistory(emp)}
        />
      )}
    </div>
  );
}
