import React, { useState } from 'react';
import {
  LayoutDashboard, Cpu, Users, CalendarCheck, Briefcase,
  Clock, IndianRupee, UserCircle, Settings, ShieldCheck
} from 'lucide-react';
import { setAuthContext } from './api';
import DashboardPage from './pages/DashboardPage';
import BiometricPage from './pages/BiometricPage';
import EmployeesPage from './pages/EmployeesPage';
import AttendancePage from './pages/AttendancePage';
import LeavesPage from './pages/LeavesPage';
import OvertimePage from './pages/OvertimePage';
import PayrollPage from './pages/PayrollPage';
import EssPage from './pages/EssPage';
import SettingsAuditPage from './pages/SettingsAuditPage';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Executive Dashboard', icon: LayoutDashboard },
  { id: 'biometric', label: 'Biometric & Ingestion', icon: Cpu },
  { id: 'employees', label: 'Employee Master', icon: Users },
  { id: 'attendance', label: 'Attendance & Exceptions', icon: CalendarCheck },
  { id: 'leaves', label: 'Leave Ledger', icon: Briefcase },
  { id: 'overtime', label: 'Overtime & 144h Cap', icon: Clock },
  { id: 'payroll', label: 'Payroll & Exports', icon: IndianRupee },
  { id: 'ess', label: 'Employee Self-Service', icon: UserCircle },
  { id: 'settings', label: 'Compliance & Audit', icon: Settings }
];

const ROLES = [
  { value: 'SUPER_ADMIN', label: 'Super Admin (Full Access)' },
  { value: 'HR_MANAGER', label: 'HR Manager (Maker / Master)' },
  { value: 'PAYROLL_OFFICER', label: 'Payroll Officer (Checker / Bank)' },
  { value: 'SUPERVISOR', label: 'Supervisor (Approvals)' },
  { value: 'EMPLOYEE', label: 'Employee (ESS Only)' }
];

export default function App() {
  const [page, setPage] = useState('dashboard');
  const [role, setRole] = useState('SUPER_ADMIN');

  const handleRoleChange = (newRole) => {
    setRole(newRole);
    setAuthContext(newRole, newRole.toLowerCase());
    if (newRole === 'EMPLOYEE') setPage('ess');
  };

  const renderPage = () => {
    switch (page) {
      case 'dashboard': return <DashboardPage onNavigate={setPage} />;
      case 'biometric': return <BiometricPage />;
      case 'employees': return <EmployeesPage />;
      case 'attendance': return <AttendancePage />;
      case 'leaves': return <LeavesPage />;
      case 'overtime': return <OvertimePage />;
      case 'payroll': return <PayrollPage />;
      case 'ess': return <EssPage />;
      case 'settings': return <SettingsAuditPage />;
      default: return <DashboardPage onNavigate={setPage} />;
    }
  };

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Sidebar */}
      <aside className="w-64 bg-slate-900 text-slate-200 flex flex-col shrink-0">
        <div className="p-5 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white font-bold">
              BP
            </div>
            <div>
              <div className="font-bold text-white text-sm tracking-tight">BioPay HRMS</div>
              <div className="text-[11px] text-slate-400">India 2026 Labour Codes</div>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map(item => {
            const active = page === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setPage(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 text-[11px] text-slate-400 space-y-1">
          <div className="flex items-center gap-1.5 text-emerald-400 font-medium">
            <ShieldCheck className="w-3.5 h-3.5" /> AES-256 & DPDP Ready
          </div>
          <div>EPF ₹25,000 • ESI ₹21,000</div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between shrink-0">
          <div className="text-xs font-medium text-slate-500">
            5-Layer Biometric Attendance → Shift Engine → Double-Entry Leave → Deterministic Payroll
          </div>
          <div className="flex items-center gap-2.5">
            <span className="text-xs text-slate-500">RBAC Role:</span>
            <select
              className="text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1.5 focus:outline-none"
              value={role}
              onChange={e => handleRoleChange(e.target.value)}
            >
              {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
        </header>

        <main className="flex-1 p-6 overflow-y-auto">
          <div className="max-w-7xl mx-auto">
            {renderPage()}
          </div>
        </main>
      </div>
    </div>
  );
}
