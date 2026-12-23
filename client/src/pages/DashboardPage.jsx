import React, { useEffect, useState } from 'react';
import { Users, Cpu, AlertTriangle, Clock, ShieldCheck, IndianRupee, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api';
import { StatusBadge, fmtINR, fmtTime } from '../components/StatusBadge';

export default function DashboardPage({ onNavigate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/dashboard');
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  if (loading || !data) {
    return <div className="p-8 text-slate-500">Loading executive dashboard...</div>;
  }

  const { kpis, company, latestRun, recentPunches, todayBreakdown, latestDate } = data;

  const cards = [
    {
      label: 'Active Workforce',
      value: `${kpis.activeEmployees} / ${kpis.totalEmployees}`,
      sub: 'Segmented biometric IDs',
      icon: Users,
      tone: 'text-indigo-600 bg-indigo-50',
      nav: 'employees'
    },
    {
      label: 'Biometric Terminals',
      value: `${kpis.onlineDevices} / ${kpis.totalDevices} Online`,
      sub: kpis.offlineAlerts > 0 ? `${kpis.offlineAlerts} offline (>30m heartbeat)` : 'All edges synced',
      icon: Cpu,
      tone: kpis.offlineAlerts > 0 ? 'text-rose-600 bg-rose-50' : 'text-emerald-600 bg-emerald-50',
      nav: 'biometric'
    },
    {
      label: 'Pending Approvals',
      value: kpis.pendingLeaves + kpis.pendingRegs + kpis.pendingOt,
      sub: `${kpis.pendingLeaves} Leaves • ${kpis.pendingRegs} Regs • ${kpis.pendingOt} OT`,
      icon: Clock,
      tone: 'text-amber-600 bg-amber-50',
      nav: 'attendance'
    },
    {
      label: 'Missed Punch Exceptions',
      value: kpis.unresolvedMp,
      sub: kpis.unresolvedMp > 0 ? 'Blocks payroll lock until resolved' : 'Zero cutoff blockers',
      icon: AlertTriangle,
      tone: kpis.unresolvedMp > 0 ? 'text-red-600 bg-red-50' : 'text-emerald-600 bg-emerald-50',
      nav: 'attendance'
    }
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{company?.name}</h1>
          <p className="text-sm text-slate-500">
            Statutory Preset: <span className="font-semibold text-indigo-700">{company?.statutory_preset}</span> • Divisor: <span className="font-medium">{company?.payroll_divisor_default}</span> • EPF Cap: {fmtINR(company?.epf_wage_ceiling)} • ESI Threshold: {fmtINR(company?.esi_wage_ceiling)}
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
        >
          <RefreshCw className="w-4 h-4" /> Refresh
        </button>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {cards.map((c, idx) => (
          <button
            key={idx}
            onClick={() => onNavigate(c.nav)}
            className="text-left bg-white p-5 rounded-xl border border-slate-200 hover:border-indigo-300 hover:shadow-sm transition"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{c.label}</span>
              <div className={`p-2 rounded-lg ${c.tone}`}>
                <c.icon className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 text-2xl font-bold text-slate-900">{c.value}</div>
            <div className="mt-1 text-xs text-slate-500">{c.sub}</div>
          </button>
        ))}
      </div>

      {/* Middle Row: Attendance Snapshot + Payroll Status */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-900">Latest Attendance Snapshot ({latestDate || '—'})</h2>
            <button onClick={() => onNavigate('attendance')} className="text-xs text-indigo-600 hover:underline">View Muster</button>
          </div>
          {todayBreakdown.length === 0 ? (
            <p className="text-sm text-slate-400">No attendance summaries yet.</p>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {todayBreakdown.map(item => (
                <div key={item.status_code} className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-100">
                  <StatusBadge value={item.status_code} />
                  <span className="text-lg font-bold text-slate-900">{item.cnt}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <IndianRupee className="w-4 h-4 text-emerald-600" /> Latest Payroll Cycle
            </h2>
            <button onClick={() => onNavigate('payroll')} className="text-xs text-indigo-600 hover:underline">Open Payroll</button>
          </div>
          {latestRun ? (
            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">Period</span>
                <span className="font-semibold">{latestRun.period_year}-{String(latestRun.period_month).padStart(2, '0')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">State</span>
                <StatusBadge value={latestRun.status} />
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Gross</span>
                <span className="font-medium">{fmtINR(latestRun.total_gross)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Net Bank Transfer</span>
                <span className="font-bold text-emerald-700">{fmtINR(latestRun.total_net)}</span>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-slate-500">No payroll run executed yet. October 2026 attendance & OT data (including Arjun Mehta's worked example) is ready to calculate.</p>
              <button
                onClick={() => onNavigate('payroll')}
                className="w-full py-2 px-3 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700"
              >
                Run October 2026 Payroll
              </button>
            </div>
          )}
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-600" /> Compliance & Ingestion Health
            </h2>
          </div>
          <ul className="space-y-2.5 text-xs text-slate-600">
            <li className="flex justify-between py-1 border-b border-slate-100">
              <span>Raw Punches Ingested</span>
              <span className="font-semibold text-slate-900">{kpis.totalRawPunches}</span>
            </li>
            <li className="flex justify-between py-1 border-b border-slate-100">
              <span>Soft Double-Taps Debounced ({company?.debounce_seconds}s)</span>
              <span className="font-semibold text-amber-700">{kpis.debouncedPunches}</span>
            </li>
            <li className="flex justify-between py-1 border-b border-slate-100">
              <span>50% Wage Definition Rule (Sec 2(y))</span>
              <span className="font-semibold text-emerald-700">{company?.wage_50_percent_rule_enabled ? 'Enforced' : 'Disabled'}</span>
            </li>
            <li className="flex justify-between py-1 border-b border-slate-100">
              <span>Quarterly Statutory OT Cap</span>
              <span className="font-semibold text-slate-900">{company?.quarterly_ot_cap_hours} hrs</span>
            </li>
            <li className="flex justify-between py-1">
              <span>DPDP Biometric & Aadhaar Policy</span>
              <span className="font-semibold text-emerald-700">Template-Only / No Aadhaar</span>
            </li>
          </ul>
        </div>
      </div>

      {/* Recent Immutable Raw Punches */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Recent Biometric Punch Stream (Immutable Ledger)</h2>
          <button onClick={() => onNavigate('biometric')} className="text-xs text-indigo-600 hover:underline">Open Ingestion Console</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2.5 text-left">Timestamp</th>
                <th className="px-4 py-2.5 text-left">Employee</th>
                <th className="px-4 py-2.5 text-left">Terminal</th>
                <th className="px-4 py-2.5 text-left">Mode / State</th>
                <th className="px-4 py-2.5 text-left">Debounce</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentPunches.map(p => (
                <tr key={p.id} className={p.ignored_duplicate_tap ? 'bg-amber-50/40 text-slate-500' : ''}>
                  <td className="px-4 py-2.5 font-mono text-xs">{fmtTime(p.punch_time_utc)}</td>
                  <td className="px-4 py-2.5">
                    <span className="font-medium text-slate-900">{p.full_name || 'Unmapped'}</span>
                    <span className="ml-2 text-xs text-slate-400">PIN: {p.device_user_id}</span>
                  </td>
                  <td className="px-4 py-2.5 text-xs font-mono">{p.device_serial_number}</td>
                  <td className="px-4 py-2.5 text-xs">{p.verify_mode} • {p.punch_state}</td>
                  <td className="px-4 py-2.5">
                    {p.ignored_duplicate_tap ? (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">Ignored Double-Tap</span>
                    ) : (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">Valid Event</span>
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
