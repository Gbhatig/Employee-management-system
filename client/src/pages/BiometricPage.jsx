import React, { useEffect, useState } from 'react';
import { Cpu, Upload, Zap, RefreshCw, Terminal, Radio } from 'lucide-react';
import { apiFetch } from '../api';
import { StatusBadge, fmtTime } from '../components/StatusBadge';

export default function BiometricPage() {
  const [devices, setDevices] = useState([]);
  const [punches, setPunches] = useState([]);
  const [commands, setCommands] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [hideDebounced, setHideDebounced] = useState(false);
  const [simForm, setSimForm] = useState({
    device_serial_number: 'ZK-PUNE-GATE01',
    device_user_id: '1001',
    punch_timestamp_utc: '2026-12-23 18:05:00',
    punch_state: 'CHECK_OUT',
    verify_mode: 'FINGERPRINT'
  });
  const [admsRaw, setAdmsRaw] = useState('1001\t2026-12-23 18:10:00\t1\t1\t0\t0\t0\n1002\t2026-12-23 18:12:00\t1\t1\t0\t0\t0');
  const [feedback, setFeedback] = useState('');

  const load = async () => {
    const [d, p, c, e] = await Promise.all([
      apiFetch('/api/devices'),
      apiFetch(`/api/punches?hide_debounced=${hideDebounced}`),
      apiFetch('/api/device-commands'),
      apiFetch('/api/employees')
    ]);
    setDevices(d);
    setPunches(p);
    setCommands(c);
    setEmployees(e);
  };

  useEffect(() => { load(); }, [hideDebounced]);

  const sendSimulatedPunch = async (e) => {
    e.preventDefault();
    setFeedback('');
    try {
      const res = await apiFetch('/api/ingestion/punches', {
        method: 'POST',
        body: { ...simForm, source_type: 'ADMS_PUSH', terminal_timezone_offset: '+05:30' }
      });
      setFeedback(`Result: ${res.ingested} ingested, ${res.soft_debounced} soft-debounced (180s), ${res.hard_duplicates} hard-duplicate (200 OK).`);
      load();
    } catch (err) {
      setFeedback(`Error: ${err.message}`);
    }
  };

  const sendDoubleTapTest = async () => {
    setFeedback('');
    const baseTime = simForm.punch_timestamp_utc;
    // Create second punch 30 seconds later
    const dt = new Date(baseTime.replace(' ', 'T') + '+05:30');
    const dt2 = new Date(dt.getTime() + 30000);
    const pad = n => String(n).padStart(2, '0');
    const local2 = `${dt2.getFullYear()}-${pad(dt2.getMonth() + 1)}-${pad(dt2.getDate())} ${pad(dt2.getHours())}:${pad(dt2.getMinutes())}:${pad(dt2.getSeconds())}`;

    const res = await apiFetch('/api/ingestion/punches', {
      method: 'POST',
      body: [
        { ...simForm, source_type: 'ADMS_PUSH', punch_timestamp_utc: baseTime },
        { ...simForm, source_type: 'ADMS_PUSH', punch_timestamp_utc: local2 }
      ]
    });
    setFeedback(`Double-Tap Test: ${res.ingested} valid, ${res.soft_debounced} soft-debounced (ignored_duplicate_tap=true), ${res.hard_duplicates} hard-dup.`);
    load();
  };

  const sendAdmsPush = async () => {
    const res = await fetch(`/iclock/cdata?SN=${encodeURIComponent(simForm.device_serial_number)}&table=ATTLOG`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: admsRaw
    });
    const text = await res.text();
    setFeedback(`ADMS /iclock/cdata HTTP ${res.status} Response: "${text}"`);
    load();
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('device_serial_number', simForm.device_serial_number);
    const res = await apiFetch('/api/ingestion/file', { method: 'POST', body: fd });
    setFeedback(`File Import (${file.name}): ${res.ingested} ingested, ${res.soft_debounced} debounced, ${res.hard_duplicates} duplicates.`);
    load();
  };

  const pingHeartbeat = async (sn) => {
    await apiFetch(`/api/devices/${encodeURIComponent(sn)}/heartbeat`, { method: 'POST' });
    load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Biometric Terminals & Ingestion Pipeline</h1>
          <p className="text-sm text-slate-500">ZKTeco ADMS / iClock HTTP Push (<code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs">/iclock/cdata</code>), 180s Double-Tap Debouncing & Offline File Import</p>
        </div>
        <button onClick={load} className="inline-flex items-center gap-2 px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg hover:bg-slate-50">
          <RefreshCw className="w-4 h-4" /> Refresh
        </button>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900 font-medium">
          {feedback}
        </div>
      )}

      {/* Terminal Health Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {devices.map(d => (
          <div key={d.id} className="bg-white p-4 rounded-xl border border-slate-200 flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between">
              <div>
                <div className="font-semibold text-slate-900 text-sm flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-indigo-600" /> {d.name}
                </div>
                <div className="text-xs font-mono text-slate-500 mt-0.5">SN: {d.serial_number} • {d.protocol_type}</div>
              </div>
              <StatusBadge value={d.health_status} />
            </div>
            <div className="text-xs text-slate-500 space-y-1">
              <div>IP: {d.ip_address}:{d.comm_port} • FW: {d.firmware_version}</div>
              <div>Last Heartbeat: {d.minutes_since_heartbeat !== null ? `${d.minutes_since_heartbeat}m ago` : 'Never'}</div>
            </div>
            <button
              onClick={() => pingHeartbeat(d.serial_number)}
              className="w-full py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg inline-flex items-center justify-center gap-1.5"
            >
              <Radio className="w-3.5 h-3.5" /> Sync Heartbeat & NTP Clock
            </button>
          </div>
        ))}
      </div>

      {/* Simulator & ADMS Push Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={sendSimulatedPunch} className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Zap className="w-4 h-4 text-amber-500" /> Live Biometric Punch Simulator
          </h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Terminal Serial</label>
              <select
                className="w-full border border-slate-200 rounded-lg px-2.5 py-2 text-sm"
                value={simForm.device_serial_number}
                onChange={e => setSimForm({ ...simForm, device_serial_number: e.target.value })}
              >
                {devices.map(d => <option key={d.id} value={d.serial_number}>{d.serial_number}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Employee (Device PIN)</label>
              <select
                className="w-full border border-slate-200 rounded-lg px-2.5 py-2 text-sm"
                value={simForm.device_user_id}
                onChange={e => setSimForm({ ...simForm, device_user_id: e.target.value })}
              >
                {employees.map(emp => (
                  <option key={emp.id} value={emp.device_user_id}>{emp.device_user_id} — {emp.full_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Local Timestamp (+05:30)</label>
              <input
                type="text"
                className="w-full border border-slate-200 rounded-lg px-2.5 py-2 font-mono text-xs"
                value={simForm.punch_timestamp_utc}
                onChange={e => setSimForm({ ...simForm, punch_timestamp_utc: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Punch State & Verify Mode</label>
              <div className="flex gap-2">
                <select
                  className="w-1/2 border border-slate-200 rounded-lg px-2 py-2 text-xs"
                  value={simForm.punch_state}
                  onChange={e => setSimForm({ ...simForm, punch_state: e.target.value })}
                >
                  <option value="CHECK_IN">CHECK_IN</option>
                  <option value="CHECK_OUT">CHECK_OUT</option>
                  <option value="AUTO">AUTO</option>
                </select>
                <select
                  className="w-1/2 border border-slate-200 rounded-lg px-2 py-2 text-xs"
                  value={simForm.verify_mode}
                  onChange={e => setSimForm({ ...simForm, verify_mode: e.target.value })}
                >
                  <option value="FINGERPRINT">FINGERPRINT</option>
                  <option value="CARD">CARD</option>
                  <option value="FACE">FACE</option>
                  <option value="PIN">PIN</option>
                </select>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="px-4 py-2 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700">
              Ingest Single Punch
            </button>
            <button type="button" onClick={sendDoubleTapTest} className="px-4 py-2 bg-amber-50 text-amber-800 border border-amber-200 text-sm font-medium rounded-lg hover:bg-amber-100">
              Test 30s Double-Tap Debounce
            </button>
            <label className="px-4 py-2 bg-slate-100 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-200 cursor-pointer inline-flex items-center gap-1.5">
              <Upload className="w-4 h-4" /> Import .DAT/.CSV
              <input type="file" accept=".dat,.csv,.tsv,.txt" className="hidden" onChange={handleFileUpload} />
            </label>
          </div>
        </form>

        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Terminal className="w-4 h-4 text-indigo-600" /> ZKTeco ADMS / iClock Raw Payload Tester
          </h2>
          <p className="text-xs text-slate-500">
            Sends raw tab-separated <code className="bg-slate-100 px-1 rounded">PIN &lt;TAB&gt; YYYY-MM-DD HH:MM:SS &lt;TAB&gt; Status &lt;TAB&gt; Verify</code> directly to <code className="bg-slate-100 px-1 rounded">POST /iclock/cdata?table=ATTLOG</code>.
          </p>
          <textarea
            rows={4}
            className="w-full border border-slate-200 rounded-lg p-2.5 font-mono text-xs bg-slate-50"
            value={admsRaw}
            onChange={e => setAdmsRaw(e.target.value)}
          />
          <button onClick={sendAdmsPush} className="px-4 py-2 bg-slate-900 text-white text-sm font-medium rounded-lg hover:bg-slate-800">
            POST to /iclock/cdata
          </button>
        </div>
      </div>

      {/* Hardware Command Queue (Offboarding Template Purges) */}
      {commands.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 font-semibold text-sm text-slate-900">
            Terminal Hardware Command Queue (Offboarding Biometric Template Purges)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2 text-left">Device SN</th>
                  <th className="px-4 py-2 text-left">Command Type</th>
                  <th className="px-4 py-2 text-left">ADMS Payload</th>
                  <th className="px-4 py-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {commands.map(c => (
                  <tr key={c.id}>
                    <td className="px-4 py-2 font-mono">{c.device_serial_number}</td>
                    <td className="px-4 py-2 font-medium">{c.command_type}</td>
                    <td className="px-4 py-2 font-mono text-slate-600">{c.payload}</td>
                    <td className="px-4 py-2"><StatusBadge value={c.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Immutable Raw Punch Ledger */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Immutable Raw Punch Ledger ({punches.length} records)</h2>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
            <input type="checkbox" checked={hideDebounced} onChange={e => setHideDebounced(e.target.checked)} />
            Hide soft-debounced double-taps
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2.5 text-left">Punch Time</th>
                <th className="px-4 py-2.5 text-left">Employee / PIN</th>
                <th className="px-4 py-2.5 text-left">Source & Terminal</th>
                <th className="px-4 py-2.5 text-left">State / Verify</th>
                <th className="px-4 py-2.5 text-left">Filter Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {punches.map(p => (
                <tr key={p.id} className={p.ignored_duplicate_tap ? 'bg-amber-50/50 text-slate-500' : ''}>
                  <td className="px-4 py-2 font-mono text-xs">{fmtTime(p.punch_time_utc)}</td>
                  <td className="px-4 py-2">
                    <span className="font-medium text-slate-900">{p.full_name || 'Unmapped'}</span>
                    <span className="ml-2 text-xs text-slate-400">PIN {p.device_user_id}</span>
                  </td>
                  <td className="px-4 py-2 text-xs font-mono">{p.source_type} • {p.device_serial_number}</td>
                  <td className="px-4 py-2 text-xs">{p.punch_state} / {p.verify_mode}</td>
                  <td className="px-4 py-2">
                    {p.ignored_duplicate_tap ? (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">ignored_duplicate_tap = true</span>
                    ) : (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">Active</span>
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
