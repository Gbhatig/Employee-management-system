import React from 'react';

const COLOR_MAP = {
  P: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  HD: 'bg-amber-50 text-amber-700 border-amber-200',
  A: 'bg-rose-50 text-rose-700 border-rose-200',
  MP: 'bg-red-100 text-red-800 border-red-300 font-semibold',
  CL: 'bg-sky-50 text-sky-700 border-sky-200',
  SL: 'bg-sky-50 text-sky-700 border-sky-200',
  EL: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  CO: 'bg-teal-50 text-teal-700 border-teal-200',
  WO: 'bg-slate-100 text-slate-600 border-slate-200',
  H: 'bg-purple-50 text-purple-700 border-purple-200',
  OD: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  WFH: 'bg-blue-50 text-blue-700 border-blue-200',
  ONLINE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  OFFLINE_ALERT: 'bg-rose-50 text-rose-700 border-rose-200',
  ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  NOTICE_PERIOD: 'bg-amber-50 text-amber-700 border-amber-200',
  EXITED: 'bg-slate-200 text-slate-700 border-slate-300',
  PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  CALCULATION_RUN: 'bg-blue-50 text-blue-700 border-blue-200',
  MAKER_SUBMITTED: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  CHECKER_VERIFIED: 'bg-violet-50 text-violet-700 border-violet-200',
  LOCKED: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  DISBURSED: 'bg-teal-100 text-teal-800 border-teal-300'
};

export function StatusBadge({ value }) {
  const cls = COLOR_MAP[value] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full border ${cls}`}>
      {value}
    </span>
  );
}

export function fmtINR(n) {
  return '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  });
}
