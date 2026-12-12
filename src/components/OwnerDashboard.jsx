import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Check,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  FileSpreadsheet,
  IndianRupee,
  LogOut,
  Mail,
  MapPin,
  Navigation,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sparkles,
  Store,
  Upload,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import RouteMapView from './RouteMapView.jsx';

export default function OwnerDashboard({ user, onLogout }) {
  const [tab, setTab] = useState('overview');
  const [period, setPeriod] = useState('weekly');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [overview, setOverview] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [defaultSalesPw, setDefaultSalesPw] = useState('sales#1234');
  const [defaultTelecommPw, setDefaultTelecommPw] = useState('telecomm#1234');
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);
  const [previewMediaUrl, setPreviewMediaUrl] = useState(null);

  // Onboarding form
  const [newEmp, setNewEmp] = useState({ name: '', phone: '', department: 'sales', assigned_regions: '', monthly_salary: '', password: '' });
  const [empBusy, setEmpBusy] = useState(false);

  // Payroll, Targets & Incentives (Admin-only)
  const [payrollMonth, setPayrollMonth] = useState(() => {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' });
    return fmt.format(new Date());
  });
  const [payrollData, setPayrollData] = useState(null);
  const [targetModal, setTargetModal] = useState(null); // { employeeId, employeeName, ...targetState }
  const [targetEditForm, setTargetEditForm] = useState({
    admin_override_target_inr: '',
    achieved_sales_inr: '',
    carryover_adjustment_inr: '',
    notes: '',
  });
  const [incentiveModal, setIncentiveModal] = useState(null); // { employeeId, employeeName, incentive }
  const [incentiveEditForm, setIncentiveEditForm] = useState({
    status: 'APPROVED',
    approved_bonus_inr: '',
    admin_note: '',
  });

  // Admin Edit Visit / Edit Conveyance modals
  const [visitEditModal, setVisitEditModal] = useState(null);
  const [convEditModal, setConvEditModal] = useState(null);

  // Route Map & Cross-Check state
  const [routeEmployeeId, setRouteEmployeeId] = useState('');
  const [routeDate, setRouteDate] = useState(() => {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
    return fmt.format(new Date());
  });
  const [routeData, setRouteData] = useState(null);
  const [routeLoading, setRouteLoading] = useState(false);

  // Attendance Override form
  const [overrideForm, setOverrideForm] = useState({
    employee_id: '',
    work_date: '',
    new_status: 'CORRECTED_PRESENT',
    evidence_note: '',
  });

  // Conveyance verification modal state
  const [payModal, setPayModal] = useState(null); // { id, amount, employee_name }
  const [payForm, setPayForm] = useState({
    verification_status: 'PAID',
    owner_payment_ref: '',
    owner_payment_mode: 'UPI',
    verification_note: '',
  });

  // IndiaMART & JustDial Import / Manual Lead
  const [csvText, setCsvText] = useState('');
  const [csvSource, setCsvSource] = useState('csv_import');
  const [manualLead, setManualLead] = useState({
    sender_name: '',
    sender_company: '',
    sender_mobile: '',
    city: '',
    state: '',
    product_name: 'Electric Irons',
    requested_qty: 100,
    query_message: '',
  });

  // Settings form state
  const [settingsForm, setSettingsForm] = useState(null);

  function notify(message, type = 'success') {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  }

  async function loadAll() {
    setLoading(true);
    try {
      const qs =
        period === 'custom' && customStart && customEnd
          ? `period=custom&start=${encodeURIComponent(customStart)}&end=${encodeURIComponent(customEnd)}`
          : `period=${period}`;
      const [ovRes, empsRes, stRes, prRes] = await Promise.allSettled([
        apiFetch(`/api/admin/overview?${qs}`),
        apiFetch('/api/admin/employees'),
        apiFetch('/api/admin/settings'),
        apiFetch(`/api/admin/payroll?month=${encodeURIComponent(payrollMonth)}`),
      ]);
      if (ovRes.status === 'fulfilled') {
        setOverview(ovRes.value);
        if (!overrideForm.work_date && ovRes.value.range?.endDate) {
          setOverrideForm((p) => ({ ...p, work_date: ovRes.value.range.endDate }));
        }
      }
      if (empsRes.status === 'fulfilled') {
        const list = empsRes.value.employees || [];
        setEmployees(list);
        setDefaultSalesPw(empsRes.value.defaultSalesPassword || empsRes.value.defaultEmployeePassword || 'sales#1234');
        setDefaultTelecommPw(empsRes.value.defaultTelecommPassword || 'telecomm#1234');
        if (!routeEmployeeId && list.length > 0) {
          setRouteEmployeeId(String(list[0].id));
        }
      }
      if (stRes.status === 'fulfilled') {
        setSettings(stRes.value);
        setSettingsForm(structuredClone(stRes.value));
      }
      if (prRes.status === 'fulfilled') {
        setPayrollData(prRes.value);
      }
      const firstErr = [ovRes, empsRes, stRes, prRes].find((r) => r.status === 'rejected');
      if (firstErr) {
        notify(firstErr.reason?.message || 'Some data failed to load. Try restarting the server.', 'error');
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, [period, payrollMonth]);

  async function loadRouteData(empId = routeEmployeeId, dt = routeDate) {
    if (!empId) return;
    setRouteLoading(true);
    try {
      const res = await apiFetch(
        `/api/admin/routes?employee_id=${encodeURIComponent(empId)}&date=${encodeURIComponent(dt)}`
      );
      setRouteData(res);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setRouteLoading(false);
    }
  }

  useEffect(() => {
    if (tab === 'routes' && routeEmployeeId) {
      loadRouteData(routeEmployeeId, routeDate);
    }
  }, [tab, routeEmployeeId, routeDate]);

  async function handleOnboardEmployee(e) {
    e.preventDefault();
    setEmpBusy(true);
    try {
      const dept = newEmp.department === 'telecomm' ? 'telecomm' : 'sales';
      const fallbackPw = dept === 'telecomm' ? defaultTelecommPw : defaultSalesPw;
      const res = await apiFetch('/api/admin/employees', {
        method: 'POST',
        body: JSON.stringify({
          name: newEmp.name,
          phone: newEmp.phone,
          department: dept,
          assigned_regions: newEmp.assigned_regions,
          monthly_salary: Number(newEmp.monthly_salary || 0),
          password: newEmp.password || fallbackPw,
        }),
      });
      notify(
        `Employee ${res.employee.name} onboarded (${dept.toUpperCase()})!${
          res.newlyMatchedLeads ? ` Auto-assigned ${res.newlyMatchedLeads} matching lead(s).` : ''
        }`
      );
      setNewEmp({ name: '', phone: '', department: 'sales', assigned_regions: '', monthly_salary: '', password: '' });
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setEmpBusy(false);
    }
  }

  async function handleSwitchDepartment(emp) {
    const nextDept = emp.department === 'telecomm' ? 'sales' : 'telecomm';
    if (!window.confirm(`Switch ${emp.name} from ${(emp.department || 'sales').toUpperCase()} to ${nextDept.toUpperCase()} department?`)) {
      return;
    }
    try {
      await apiFetch(`/api/admin/employees/${emp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ department: nextDept }),
      });
      notify(`${emp.name} moved to ${nextDept.toUpperCase()} department.`);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleEditSalary(emp) {
    const val = window.prompt(`Monthly salary (₹) for ${emp.name} (Admin-only):`, String(emp.monthly_salary || 0));
    if (val == null) return;
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) {
      notify('Enter a valid non-negative salary amount.', 'error');
      return;
    }
    try {
      await apiFetch(`/api/admin/employees/${emp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ monthly_salary: num }),
      });
      notify(`Salary updated to ₹${num.toLocaleString('en-IN')} for ${emp.name}.`);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleAdminSaveTarget(e) {
    e.preventDefault();
    try {
      await apiFetch(`/api/admin/targets/${targetModal.employeeId}`, {
        method: 'PUT',
        body: JSON.stringify({
          month_key: payrollMonth,
          admin_override_target_inr:
            targetEditForm.admin_override_target_inr === '' ? null : Number(targetEditForm.admin_override_target_inr),
          achieved_sales_inr: Number(targetEditForm.achieved_sales_inr || 0),
          carryover_adjustment_inr: Number(targetEditForm.carryover_adjustment_inr || 0),
          notes: targetEditForm.notes,
        }),
      });
      notify(`Target updated for ${targetModal.employeeName}.`);
      setTargetModal(null);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleAdminSaveIncentive(e) {
    e.preventDefault();
    try {
      await apiFetch(`/api/admin/incentives/${incentiveModal.employeeId}`, {
        method: 'PUT',
        body: JSON.stringify({
          month_key: payrollMonth,
          status: incentiveEditForm.status,
          approved_bonus_inr: Number(incentiveEditForm.approved_bonus_inr || 0),
          admin_note: incentiveEditForm.admin_note,
        }),
      });
      notify(`Bonus status saved for ${incentiveModal.employeeName}.`);
      setIncentiveModal(null);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleAdminSaveVisit(e) {
    e.preventDefault();
    try {
      await apiFetch(`/api/admin/visits/${visitEditModal.id}`, {
        method: 'PATCH',
        body: JSON.stringify(visitEditModal),
      });
      notify('Dealer visit updated by Admin.');
      setVisitEditModal(null);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleAdminSaveConveyance(e) {
    e.preventDefault();
    try {
      await apiFetch(`/api/admin/conveyance/${convEditModal.id}`, {
        method: 'PATCH',
        body: JSON.stringify(convEditModal),
      });
      notify('Conveyance record updated by Admin.');
      setConvEditModal(null);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleToggleEmployee(emp) {
    try {
      await apiFetch(`/api/admin/employees/${emp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !emp.active }),
      });
      notify(`${emp.name} ${emp.active ? 'deactivated' : 'activated'}.`);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleEditRegions(emp) {
    const updated = window.prompt(
      `Edit assigned regions for ${emp.name} (comma-separated):`,
      (emp.assigned_regions || []).join(', ')
    );
    if (updated == null) return;
    try {
      await apiFetch(`/api/admin/employees/${emp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ assigned_regions: updated }),
      });
      notify('Regions updated.');
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleResetPassword(emp) {
    const pw = window.prompt(`Enter new password for ${emp.name}:`, defaultEmpPw);
    if (!pw) return;
    try {
      await apiFetch(`/api/admin/employees/${emp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ resetPassword: pw }),
      });
      notify(`Password reset for ${emp.name}.`);
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleAttendanceOverride(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/attendance/override', {
        method: 'POST',
        body: JSON.stringify(overrideForm),
      });
      notify('Attendance corrected and logged in audit trail.');
      setOverrideForm((p) => ({ ...p, evidence_note: '' }));
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleRunCutoff() {
    try {
      const res = await apiFetch('/api/admin/attendance/run-cutoff', { method: 'POST', body: JSON.stringify({}) });
      notify(`Cutoff check complete: ${res.markedAbsent} marked absent.`);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleGpsReview(visitId, gps_verification_status) {
    const gps_review_note = window.prompt(`Review note for ${gps_verification_status}:`, '') ?? '';
    try {
      await apiFetch(`/api/admin/visits/${visitId}/gps-review`, {
        method: 'PATCH',
        body: JSON.stringify({ gps_verification_status, gps_review_note }),
      });
      notify(`Visit GPS marked ${gps_verification_status}.`);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleConveyanceVerify(e) {
    e.preventDefault();
    try {
      await apiFetch(`/api/admin/conveyance/${payModal.id}/verify`, {
        method: 'PATCH',
        body: JSON.stringify(payForm),
      });
      notify(`Conveyance marked ${payForm.verification_status}.`);
      setPayModal(null);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleImportCSV(e) {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/admin/leads/import', {
        method: 'POST',
        body: JSON.stringify({ csvText, source: csvSource }),
      });
      notify(`Imported ${res.inserted} leads (${res.autoAssigned} routed to Telecomm).`);
      setCsvText('');
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleAddManualLead(e) {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/admin/leads/import', {
        method: 'POST',
        body: JSON.stringify({ ...manualLead, source: 'manual' }),
      });
      notify(`Lead added! Auto-assigned: ${res.autoAssigned}`);
      setManualLead({
        sender_name: '',
        sender_company: '',
        sender_mobile: '',
        city: '',
        state: '',
        product_name: 'Electric Irons',
        requested_qty: 100,
        query_message: '',
      });
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleAssignLead(leadId, assigned_employee_id) {
    try {
      await apiFetch(`/api/admin/leads/${leadId}/assign`, {
        method: 'PATCH',
        body: JSON.stringify({ assigned_employee_id: assigned_employee_id || null }),
      });
      notify('Lead assignment updated.');
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function handleDownloadExcel() {
    const qs =
      period === 'custom' && customStart && customEnd
        ? `period=custom&start=${encodeURIComponent(customStart)}&end=${encodeURIComponent(customEnd)}`
        : `period=${period}`;
    window.open(`/api/admin/reports/download?${qs}`, '_blank');
  }

  async function handleEmailReportNow() {
    try {
      const res = await apiFetch('/api/admin/reports/email-now', {
        method: 'POST',
        body: JSON.stringify({ period, start: customStart, end: customEnd }),
      });
      if (res.sent) {
        notify(`Excel report emailed to ${res.recipient}!`);
      } else {
        notify(`${res.reason}${res.backupPath ? ` (Local backup saved: ${res.backupPath})` : ''}`, 'error');
      }
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(settingsForm),
      });
      notify('Settings saved!');
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  const navItems = [
    ['overview', 'Overview', BarChart3],
    ['employees', 'Employees', Users],
    ['payroll', 'Payroll & Incentives', Wallet],
    ['routes', 'Route Map & GPS', Navigation],
    ['attendance', 'Attendance & GPS', ClipboardList],
    ['visits', 'Visits & Conveyance', Store],
    ['leads', 'IndiaMART & Maturity', Sparkles],
    ['settings', 'Settings & Reports', Settings],
  ];

  const totals = overview?.totals || {};
  const perEmployee = overview?.perEmployee || [];

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col lg:flex-row">
      {/* Sidebar (Desktop) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 bg-slate-900 text-white p-4 shrink-0">
        <div className="flex items-center gap-3 px-2 py-3 border-b border-slate-800 mb-4">
          <img src="/valora-logo.png" alt="Valora" className="w-10 h-10 rounded-xl bg-white p-1 object-contain" />
          <div className="min-w-0">
            <p className="font-bold text-sm truncate">Valora Owner</p>
            <p className="text-[11px] text-slate-400 truncate">Vaibhav Electronics</p>
          </div>
        </div>

        <nav className="space-y-1 flex-1">
          {navItems.map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition ${
                tab === key ? 'bg-violet-600 text-white' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </nav>

        <button
          onClick={onLogout}
          className="mt-4 flex items-center gap-2 px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
        >
          <LogOut className="w-4 h-4" />
          Sign Out ({user.phone})
        </button>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Mobile/Desktop Header */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img src="/valora-logo.png" alt="Valora" className="w-8 h-8 rounded-lg lg:hidden object-contain border border-slate-100" />
            <div>
              <h1 className="text-base font-bold text-slate-900">Owner Admin Dashboard</h1>
              <p className="text-[11px] text-slate-500">
                Period: {overview?.range?.startDate} to {overview?.range?.endDate} (IST)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold"
            >
              <option value="daily">Today (Daily)</option>
              <option value="weekly">This Week</option>
              <option value="monthly">This Month</option>
              <option value="custom">Custom Range</option>
            </select>

            {period === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1 text-xs" />
                <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1 text-xs" />
                <button onClick={loadAll} className="px-2.5 py-1 rounded-lg bg-violet-700 text-white text-xs font-semibold">Go</button>
              </div>
            )}

            <button
              onClick={handleDownloadExcel}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              .xlsx
            </button>
            <button
              onClick={handleEmailReportNow}
              className="px-3 py-1.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5" />
              Email Report
            </button>
            <button onClick={loadAll} className="p-2 rounded-xl border border-slate-200 text-slate-600">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={onLogout} className="lg:hidden p-2 rounded-xl bg-slate-100 text-slate-700">
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Mobile Nav Pills */}
        <div className="lg:hidden bg-white border-b border-slate-200 px-3 py-2 flex gap-1.5 overflow-x-auto">
          {navItems.map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap ${
                tab === key ? 'bg-violet-700 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Toast */}
        {toast && (
          <div className="fixed bottom-4 right-4 z-50 max-w-sm">
            <div className={`rounded-2xl px-4 py-3 shadow-xl text-xs font-semibold text-white ${toast.type === 'error' ? 'bg-rose-600' : 'bg-emerald-600'}`}>
              {toast.message}
            </div>
          </div>
        )}

        <main className="p-4 sm:p-6 space-y-5 max-w-7xl w-full mx-auto">
          {/* ---------------- OVERVIEW TAB ---------------- */}
          {tab === 'overview' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold text-slate-500">Active Employees</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1">{totals.activeEmployees || 0}</p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold text-slate-500">Dealer Visits</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1">{totals.totalVisits || 0}</p>
                  <p className="text-[11px] text-slate-500">{totals.uniqueLeadsVisited || 0} unique dealers</p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold text-slate-500">Orders Confirmed</p>
                  <p className="text-2xl font-bold text-emerald-700 mt-1">{totals.ordersConfirmed || 0}</p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold text-slate-500">IndiaMART Funnel</p>
                  <p className="text-xl font-bold text-violet-700 mt-1">
                    {totals.indiamartExecuted || 0} / {totals.indiamartAssigned || 0}
                  </p>
                  <p className="text-[11px] text-slate-500">{totals.indiamartReachedOut || 0} reached out</p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold text-slate-500">Weekly Maturity</p>
                  <p className="text-2xl font-bold text-violet-700 mt-1">{totals.overallMaturityRate || 0}%</p>
                  <p className="text-[11px] text-slate-500">
                    {totals.maturityMaturedQty || 0} / {totals.maturityOriginalQty || 0} qty
                  </p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-[11px] font-semibold text-slate-500">Conveyance</p>
                  <p className="text-xl font-bold text-slate-900 mt-1">₹{totals.conveyanceTotalInr || 0}</p>
                  <p className="text-[11px] text-amber-600">Pending: ₹{totals.conveyancePendingInr || 0}</p>
                </div>
              </div>

              {(totals.gpsFallbackNeedsReview > 0 || totals.indiamartUnassigned > 0 || (overview?.unmatchedRegionAlertsCount || 0) > 0) && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      Attention: {totals.gpsFallbackNeedsReview || 0} storefront GPS fallback photo(s) pending review,{' '}
                      {totals.indiamartUnassigned || 0} unassigned lead(s)
                      {(overview?.unmatchedRegionAlertsCount || 0) > 0 && (
                        <> • <strong className="text-rose-700">{overview.unmatchedRegionAlertsCount} Telecomm-qualified lead(s) have NO Sales employee in that region</strong></>
                      )}
                      .
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => setTab('attendance')} className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-semibold">Review GPS</button>
                    <button onClick={() => setTab('leads')} className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-semibold">Assign Leads</button>
                  </div>
                </div>
              )}

              {/* Per-Employee Performance Table */}
              <section className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                  <h2 className="font-bold text-slate-900 text-sm">Employee Performance Scorecard</h2>
                  <span className="text-xs text-slate-500">{perEmployee.length} employees</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3">Employee</th>
                        <th className="px-4 py-3">Regions</th>
                        <th className="px-4 py-3">Attendance (P/L/A)</th>
                        <th className="px-4 py-3">Visits (Won)</th>
                        <th className="px-4 py-3">IndiaMART (Asg/Out/Exec)</th>
                        <th className="px-4 py-3">Maturity</th>
                        <th className="px-4 py-3">Conveyance (Claim/Paid)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {perEmployee.map((e) => (
                        <tr key={e.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-semibold text-slate-900">
                            {e.name} {e.is_demo && <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">DEMO</span>}
                            <div className="text-[11px] text-slate-500 font-normal">{e.phone}</div>
                          </td>
                          <td className="px-4 py-3 text-slate-600">{e.assigned_regions.join(', ') || '—'}</td>
                          <td className="px-4 py-3">
                            <span className="text-emerald-700 font-bold">{e.presentDays}</span> /{' '}
                            <span className="text-amber-600 font-bold">{e.lateDays}</span> /{' '}
                            <span className="text-rose-600 font-bold">{e.absentDays}</span>
                          </td>
                          <td className="px-4 py-3">
                            <strong>{e.visitCount}</strong> ({e.ordersConfirmed} won • {e.conversionRate}%)
                          </td>
                          <td className="px-4 py-3">
                            {e.leadsAssigned} / {e.leadsReachedOut} / <strong className="text-violet-700">{e.leadsExecuted}</strong> ({e.leadExecutionRate}%)
                          </td>
                          <td className="px-4 py-3">
                            <strong>{e.maturityRate}%</strong> ({e.maturityMaturedQty}/{e.maturityOriginalQty})
                          </td>
                          <td className="px-4 py-3">
                            ₹{e.conveyanceClaimedInr} / <span className="text-emerald-700 font-semibold">₹{e.conveyanceApprovedInr}</span>
                          </td>
                        </tr>
                      ))}
                      {perEmployee.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                            No employees onboarded yet. Go to "Employees" tab to add your field team.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {/* ---------------- EMPLOYEES & ONBOARDING TAB ---------------- */}
          {tab === 'employees' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <form onSubmit={handleOnboardEmployee} className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3.5 h-fit">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <UserPlus className="w-5 h-5 text-violet-700" />
                  Onboard New Employee
                </h2>
                <p className="text-xs text-slate-500">
                  Creates an independent live employee profile immediately while all other profiles keep running.
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                  <input
                    required
                    value={newEmp.name}
                    onChange={(e) => setNewEmp((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Rohan Kumar"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number (Login ID) *</label>
                  <input
                    type="tel"
                    required
                    value={newEmp.phone}
                    onChange={(e) => setNewEmp((p) => ({ ...p, phone: e.target.value }))}
                    placeholder="10-digit mobile number"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Department *</label>
                  <select
                    value={newEmp.department}
                    onChange={(e) => setNewEmp((p) => ({ ...p, department: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white font-semibold"
                  >
                    <option value="sales">Sales Department (Field Visits & Closing)</option>
                    <option value="telecomm">Telecomm Department (IndiaMART & JustDial Calling)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {newEmp.department === 'telecomm'
                      ? 'Service Regions (Optional — Telecomm receives all leads)'
                      : 'Assigned Regions (for Auto-Allotment after Telecomm Handoff)'}
                  </label>
                  <input
                    value={newEmp.assigned_regions}
                    onChange={(e) => setNewEmp((p) => ({ ...p, assigned_regions: e.target.value }))}
                    placeholder="e.g. East Delhi, Noida, Ghaziabad"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Monthly Salary (₹) — Admin Only</label>
                  <input
                    type="number"
                    min="0"
                    value={newEmp.monthly_salary}
                    onChange={(e) => setNewEmp((p) => ({ ...p, monthly_salary: e.target.value }))}
                    placeholder="e.g. 20000"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Initial Password</label>
                  <input
                    value={newEmp.password}
                    onChange={(e) => setNewEmp((p) => ({ ...p, password: e.target.value }))}
                    placeholder={`Leave blank for default (${newEmp.department === 'telecomm' ? defaultTelecommPw : defaultSalesPw})`}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={empBusy}
                  className="w-full py-3 rounded-2xl bg-violet-700 hover:bg-violet-800 text-white font-semibold text-sm"
                >
                  {empBusy ? 'Creating Profile...' : 'Onboard Employee'}
                </button>
              </form>

              <div className="lg:col-span-2 bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Active & Inactive Employee Profiles ({employees.length})</h2>
                <div className="space-y-2.5">
                  {employees.map((emp) => (
                    <div key={emp.id} className="rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 text-sm">{emp.name}</span>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${emp.department === 'telecomm' ? 'bg-indigo-100 text-indigo-800' : 'bg-sky-100 text-sky-800'}`}>
                            {(emp.department || 'sales').toUpperCase()}
                          </span>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${emp.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                            {emp.active ? 'ACTIVE' : 'INACTIVE'}
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-violet-100 text-violet-800 font-bold">
                            Salary: ₹{(emp.monthly_salary || 0).toLocaleString('en-IN')}
                          </span>
                          {emp.is_demo && <span className="text-[10px] px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">DEMO</span>}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Login Phone: <strong>{emp.phone}</strong> • Regions: {emp.assigned_regions?.join(', ') || 'None'}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button onClick={() => handleSwitchDepartment(emp)} className="px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-semibold hover:bg-indigo-100">
                          Switch Dept
                        </button>
                        <button onClick={() => handleEditSalary(emp)} className="px-3 py-1.5 rounded-xl bg-violet-50 text-violet-700 border border-violet-200 text-xs font-semibold hover:bg-violet-100">
                          Edit Salary
                        </button>
                        <button onClick={() => handleEditRegions(emp)} className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold hover:bg-slate-50">
                          Edit Regions
                        </button>
                        <button onClick={() => handleResetPassword(emp)} className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold hover:bg-slate-50">
                          Reset Password
                        </button>
                        <button
                          onClick={() => handleToggleEmployee(emp)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
                            emp.active ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          {emp.active ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </div>
                  ))}
                  {employees.length === 0 && <p className="text-sm text-slate-500">No employees onboarded yet.</p>}
                </div>
              </div>
            </div>
          )}

          {/* ---------------- PAYROLL, TARGETS & INCENTIVES TAB (ADMIN-ONLY) ---------------- */}
          {tab === 'payroll' && (
            <div className="space-y-5">
              <div className="bg-white rounded-3xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Wallet className="w-5 h-5 text-violet-700" />
                    Admin-Only Salary, Leave Deductions, Targets & Monthly Incentives
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Sundays are normal paid offs + {payrollData?.payrollTargetsConfig?.paidMonthlyLeaves ?? 1} additional paid leave per month. Excess leaves auto-deduct salary.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-slate-600">Month:</label>
                  <input
                    type="month"
                    value={payrollMonth}
                    onChange={(e) => setPayrollMonth(e.target.value)}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  />
                </div>
              </div>

              {/* Leave-Adjusted Salary Table */}
              <section className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100">
                  <h3 className="font-bold text-slate-900 text-sm">Monthly Salary & Auto Leave Deduction</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-3">Employee</th>
                        <th className="px-4 py-3">Base Salary</th>
                        <th className="px-4 py-3">Sundays (Paid) / Workdays</th>
                        <th className="px-4 py-3">Leaves Taken (Allowed)</th>
                        <th className="px-4 py-3">Excess Leaves</th>
                        <th className="px-4 py-3">Auto Deduction</th>
                        <th className="px-4 py-3">Net Salary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(payrollData?.payroll || []).map((p) => (
                        <tr key={p.employeeId}>
                          <td className="px-4 py-3 font-semibold text-slate-900">
                            {p.employeeName}
                            <div className="text-[10px] text-slate-400 font-normal">{p.phone}</div>
                          </td>
                          <td className="px-4 py-3 font-semibold">₹{p.monthlySalaryInr.toLocaleString('en-IN')}</td>
                          <td className="px-4 py-3">{p.sundaysCount} Sun / {p.scheduledWorkingDays} Workdays</td>
                          <td className="px-4 py-3">{p.leavesOrAbsences} ({p.paidLeaveAllowance} free)</td>
                          <td className="px-4 py-3 font-bold text-rose-600">{p.excessLeaves}</td>
                          <td className="px-4 py-3 text-rose-600 font-semibold">-₹{p.leaveDeductionInr.toLocaleString('en-IN')}</td>
                          <td className="px-4 py-3 font-bold text-emerald-700">₹{p.netSalaryInr.toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Sales Targets & Monthly Incentive Eligibility */}
              <section className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100">
                  <h3 className="font-bold text-slate-900 text-sm">Monthly Sales Targets (with Carryover) & Bonus Eligibility</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-3">Employee</th>
                        <th className="px-4 py-3">Base Target / Carryover</th>
                        <th className="px-4 py-3">Effective Target</th>
                        <th className="px-4 py-3">Achieved (%)</th>
                        <th className="px-4 py-3">Performance Criteria</th>
                        <th className="px-4 py-3">Bonus Verdict</th>
                        <th className="px-4 py-3">Admin Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(payrollData?.payroll || []).map((p) => {
                        const t = p.targetState;
                        const inc = p.incentive;
                        return (
                          <tr key={p.employeeId}>
                            <td className="px-4 py-3 font-semibold">{p.employeeName}</td>
                            <td className="px-4 py-3">
                              ₹{t.baseTarget.toLocaleString('en-IN')}
                              <div className={`text-[10px] font-semibold ${t.carryoverAdjustment <= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                                Carryover: {t.carryoverAdjustment > 0 ? `+₹${t.carryoverAdjustment.toLocaleString('en-IN')}` : `-₹${Math.abs(t.carryoverAdjustment).toLocaleString('en-IN')}`}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-bold text-violet-700">₹{t.effectiveTarget.toLocaleString('en-IN')}</td>
                            <td className="px-4 py-3">
                              <strong>₹{t.achievedSales.toLocaleString('en-IN')}</strong> ({t.achievementPct}%)
                            </td>
                            <td className="px-4 py-3 space-y-0.5 text-[11px]">
                              <div className={inc.criteria.targetMet ? 'text-emerald-700' : 'text-rose-600'}>
                                Target: {inc.criteria.targetMet ? '✓' : '✗'} ({t.achievementPct}%)
                              </div>
                              <div className={inc.criteria.attendanceMet ? 'text-emerald-700' : 'text-rose-600'}>
                                Attendance: {inc.criteria.attendanceMet ? '✓' : '✗'} ({p.attendancePct}%)
                              </div>
                              <div className={inc.criteria.visitsMet ? 'text-emerald-700' : 'text-rose-600'}>
                                Visits: {inc.criteria.visitsMet ? '✓' : '✗'} ({p.visitsCount})
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  inc.deservesBonus ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                                }`}
                              >
                                {inc.deservesBonus ? 'DESERVES BONUS' : 'NOT ELIGIBLE'}
                              </span>
                              <div className="text-[11px] font-semibold mt-1">
                                Rec: ₹{inc.recommendedBonusInr.toLocaleString('en-IN')} • {inc.status}
                              </div>
                              {inc.excessSalesInr > 0 && (
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  Excess ₹{inc.excessSalesInr.toLocaleString('en-IN')} ÷ {inc.gstDivisor} = ₹{Math.round(inc.excessWithoutGstInr).toLocaleString('en-IN')} × {inc.surplusBonusMultiplier}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 space-y-1">
                              <button
                                onClick={() => {
                                  setTargetModal({ employeeId: p.employeeId, employeeName: p.employeeName });
                                  setTargetEditForm({
                                    admin_override_target_inr: t.adminOverrideTarget ?? t.baseTarget,
                                    achieved_sales_inr: t.achievedSales,
                                    carryover_adjustment_inr: t.carryoverAdjustment,
                                    notes: t.notes || '',
                                  });
                                }}
                                className="block w-full px-2.5 py-1 rounded-lg border border-slate-200 font-semibold hover:bg-slate-50"
                              >
                                Edit Target
                              </button>
                              <button
                                onClick={() => {
                                  setIncentiveModal({ employeeId: p.employeeId, employeeName: p.employeeName, incentive: inc });
                                  setIncentiveEditForm({
                                    status: inc.status === 'INELIGIBLE' && inc.deservesBonus ? 'APPROVED' : inc.status,
                                    approved_bonus_inr: inc.approvedBonusInr ?? inc.recommendedBonusInr,
                                    admin_note: inc.adminNote || '',
                                  });
                                }}
                                className="block w-full px-2.5 py-1 rounded-lg bg-violet-700 text-white font-semibold"
                              >
                                Decide Bonus
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {/* ---------------- ROUTE MAP & ODOMETER CROSS-CHECK TAB ---------------- */}
          {tab === 'routes' && (
            <div className="space-y-5">
              <div className="bg-white rounded-3xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Navigation className="w-5 h-5 text-violet-700" />
                    Shift Route Map &amp; Odometer Cross-Check
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Compares GPS shift breadcrumbs + visit pins against claimed odometer distance. (Note: browsers pause GPS when screen is locked.)
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={routeEmployeeId}
                    onChange={(e) => setRouteEmployeeId(e.target.value)}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold bg-white"
                  >
                    <option value="">Select Employee</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>{e.name} ({e.phone})</option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={routeDate}
                    onChange={(e) => setRouteDate(e.target.value)}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  />
                  <button
                    onClick={() => loadRouteData()}
                    className="px-3 py-2 rounded-xl bg-violet-700 text-white text-xs font-semibold"
                  >
                    {routeLoading ? 'Loading...' : 'Refresh Route'}
                  </button>
                </div>
              </div>

              {/* Cross-Check Summary Cards */}
              {routeData && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="bg-white rounded-2xl border border-slate-200 p-4">
                      <p className="text-[11px] font-semibold text-slate-500">Claimed Odometer</p>
                      <p className="text-2xl font-bold text-slate-900 mt-1">{routeData.claimedDistanceKm || 0} km</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-4">
                      <p className="text-[11px] font-semibold text-slate-500">GPS Path Distance</p>
                      <p className="text-2xl font-bold text-violet-700 mt-1">{routeData.gpsDistanceKm || 0} km</p>
                      <p className="text-[11px] text-slate-500">{routeData.points?.length || 0} GPS points</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-4">
                      <p className="text-[11px] font-semibold text-slate-500">Difference</p>
                      <p className="text-2xl font-bold text-slate-900 mt-1">
                        {routeData.crossCheck ? `${routeData.crossCheck.diffKm} km` : '—'}
                      </p>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-4">
                      <p className="text-[11px] font-semibold text-slate-500">Cross-Check Verdict</p>
                      <p
                        className={`text-sm font-bold mt-1.5 ${
                          routeData.crossCheck?.verdict === 'MATCHED'
                            ? 'text-emerald-700'
                            : routeData.crossCheck?.verdict === 'MISMATCH_HIGH_ODOMETER'
                              ? 'text-rose-600'
                              : 'text-amber-600'
                        }`}
                      >
                        {routeData.crossCheck?.verdict || '—'}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">{routeData.crossCheck?.note}</p>
                    </div>
                  </div>

                  {/* Interactive Leaflet Map */}
                  <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-bold text-slate-900 text-sm">Tracked Route Map</h3>
                      <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" /> Punch-In</span>
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" /> Shift Breadcrumb</span>
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-violet-600 inline-block" /> Dealer Visit</span>
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-slate-900 inline-block" /> Punch-Out</span>
                      </div>
                    </div>
                    <RouteMapView points={routeData.points || []} />
                  </section>

                  {/* Chronological Waypoint Log */}
                  {(routeData.points || []).length > 0 && (
                    <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-2">
                      <h3 className="font-bold text-slate-900 text-sm">Chronological GPS Timeline ({routeData.points.length})</h3>
                      <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 text-xs">
                        {routeData.points.map((pt, i) => (
                          <div key={i} className="py-2 flex items-center justify-between gap-2">
                            <span>
                              <strong>#{i + 1} {pt.label || pt.source}</strong>{' '}
                              <span className="text-slate-500">({pt.source})</span>
                            </span>
                            <span className="text-slate-600 font-mono text-[11px]">
                              {pt.lat.toFixed(5)}, {pt.lng.toFixed(5)} • {pt.recorded_at ? String(pt.recorded_at).slice(11, 19) : ''} IST
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          )}

          {/* ---------------- ATTENDANCE & GPS REVIEW TAB ---------------- */}
          {tab === 'attendance' && (
            <div className="space-y-5">
              {/* GPS Fallback Queue */}
              <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <MapPin className="w-5 h-5 text-amber-600" />
                  Storefront Photo GPS Fallback Review Queue
                </h2>
                {(overview?.visits || []).filter((v) => v.gps_verification_status === 'NEEDS_REVIEW').length === 0 ? (
                  <p className="text-xs text-slate-500">No storefront photos pending GPS fallback review.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {(overview?.visits || [])
                      .filter((v) => v.gps_verification_status === 'NEEDS_REVIEW')
                      .map((v) => (
                        <div key={v.id} className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 flex gap-3">
                          <img
                            src={`/api/media/${v.storefront_media_id}`}
                            alt="Storefront"
                            onClick={() => setPreviewMediaUrl(`/api/media/${v.storefront_media_id}`)}
                            className="w-20 h-20 rounded-xl object-cover cursor-pointer border border-slate-200 shrink-0"
                          />
                          <div className="flex-1 text-xs space-y-1">
                            <p className="font-bold text-slate-900">{v.business_name}</p>
                            <p className="text-slate-600">{v.employee_name} • {v.visit_date} • GPS: {v.gps_status}</p>
                            <div className="flex gap-2 pt-1.5">
                              <button
                                onClick={() => handleGpsReview(v.id, 'OWNER_APPROVED')}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
                              >
                                Approve
                              </button>
                              <button
                                onClick={() => handleGpsReview(v.id, 'OWNER_REJECTED')}
                                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </section>

              {/* Owner Attendance Override */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <form onSubmit={handleAttendanceOverride} className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3 h-fit">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold text-slate-900">Owner Attendance Correction</h2>
                    <button type="button" onClick={handleRunCutoff} className="text-[11px] font-semibold text-violet-700 underline">
                      Run Cutoff Check
                    </button>
                  </div>
                  <select
                    required
                    value={overrideForm.employee_id}
                    onChange={(e) => setOverrideForm((p) => ({ ...p, employee_id: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white"
                  >
                    <option value="">Select Employee *</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>{e.name} ({e.phone})</option>
                    ))}
                  </select>
                  <input
                    type="date"
                    required
                    value={overrideForm.work_date}
                    onChange={(e) => setOverrideForm((p) => ({ ...p, work_date: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                  <select
                    value={overrideForm.new_status}
                    onChange={(e) => setOverrideForm((p) => ({ ...p, new_status: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white"
                  >
                    <option value="CORRECTED_PRESENT">CORRECTED_PRESENT</option>
                    <option value="PRESENT">PRESENT</option>
                    <option value="LATE">LATE</option>
                    <option value="LEAVE">LEAVE (Monthly Leave)</option>
                    <option value="ABSENT">ABSENT</option>
                  </select>
                  <textarea
                    required
                    rows={2}
                    value={overrideForm.evidence_note}
                    onChange={(e) => setOverrideForm((p) => ({ ...p, evidence_note: e.target.value }))}
                    placeholder="Mandatory evidence of work (e.g. field call log, dealer confirmation)..."
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                  <button type="submit" className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold">
                    Apply Audited Correction
                  </button>
                </form>

                <div className="lg:col-span-2 bg-white rounded-3xl border border-slate-200 p-5 space-y-4">
                  <h2 className="text-base font-bold text-slate-900">Attendance Logs & Audit History</h2>
                  <div className="overflow-x-auto max-h-64">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">Employee</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Punch In / Out</th>
                          <th className="px-3 py-2">Areas Covering</th>
                          <th className="px-3 py-2">Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(overview?.attendance || []).map((a) => (
                          <tr key={a.id}>
                            <td className="px-3 py-2 font-semibold">{a.work_date}</td>
                            <td className="px-3 py-2">
                              {a.employee_name}{' '}
                              <span className="text-[10px] text-slate-400 uppercase">({a.department || 'sales'})</span>
                            </td>
                            <td className="px-3 py-2 font-bold">{a.status}</td>
                            <td className="px-3 py-2">{a.punch_in_at ? a.punch_in_at.slice(11, 16) : '--'} / {a.punch_out_at ? a.punch_out_at.slice(11, 16) : '--'}</td>
                            <td className="px-3 py-2 text-slate-700">{a.areas_covered || '—'}</td>
                            <td className="px-3 py-2 text-slate-500">{a.notes}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {(overview?.auditLogs || []).length > 0 && (
                    <div className="pt-3 border-t border-slate-100 space-y-1.5">
                      <p className="text-xs font-bold text-slate-700">Audit Trail</p>
                      {overview.auditLogs.map((l) => (
                        <div key={l.id} className="text-[11px] bg-slate-50 rounded-xl px-3 py-2 flex justify-between gap-2">
                          <span>
                            <strong>{l.employee_name}</strong> ({l.work_date}): {l.old_status} → <strong>{l.new_status}</strong> • Evidence: {l.evidence_note}
                          </span>
                          <span className="text-slate-400 shrink-0">{l.created_at.slice(0, 16)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ---------------- VISITS & CONVEYANCE TAB ---------------- */}
          {tab === 'visits' && (
            <div className="space-y-5">
              {/* Conveyance Verification */}
              <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <IndianRupee className="w-5 h-5 text-violet-700" />
                  Conveyance Claims & Payment Verification
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Employee</th>
                        <th className="px-3 py-2">Odometer & Distance</th>
                        <th className="px-3 py-2">Amount</th>
                        <th className="px-3 py-2">Mode & Route</th>
                        <th className="px-3 py-2">Receipt / Ref</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(overview?.conveyance || []).map((c) => (
                        <tr key={c.id}>
                          <td className="px-3 py-2.5">{c.entry_date}</td>
                          <td className="px-3 py-2.5 font-semibold">{c.employee_name}</td>
                          <td className="px-3 py-2.5">
                            {c.initial_odometer != null ? `${c.initial_odometer} → ${c.final_odometer}` : '—'}
                            <div className="text-[10px] text-slate-500">
                              {c.distance_km != null ? `${c.distance_km} km @ ₹${c.rate_per_km_applied ?? 2.5}/km` : ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-bold">₹{c.amount}</td>
                          <td className="px-3 py-2.5">{c.travel_mode} • {c.route_description}</td>
                          <td className="px-3 py-2.5 space-y-1">
                            {c.employee_payment_ref && <div>Ref: {c.employee_payment_ref}</div>}
                            <div className="flex flex-wrap gap-1.5">
                              {c.initial_odometer_media_id && (
                                <button
                                  onClick={() => setPreviewMediaUrl(`/api/media/${c.initial_odometer_media_id}`)}
                                  className="text-violet-700 underline font-semibold"
                                >
                                  Init Odo Photo
                                </button>
                              )}
                              {c.final_odometer_media_id && (
                                <button
                                  onClick={() => setPreviewMediaUrl(`/api/media/${c.final_odometer_media_id}`)}
                                  className="text-emerald-700 underline font-semibold"
                                >
                                  End Odo Photo
                                </button>
                              )}
                              {c.receipt_media_id && (
                                <button
                                  onClick={() => setPreviewMediaUrl(`/api/media/${c.receipt_media_id}`)}
                                  className="text-slate-700 underline font-semibold"
                                >
                                  Receipt
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="font-bold">{c.verification_status}</span>
                            {c.owner_payment_ref && <div className="text-[10px] text-emerald-700">Ref: {c.owner_payment_ref}</div>}
                          </td>
                          <td className="px-3 py-2.5 flex gap-1.5">
                            <button
                              onClick={() => setConvEditModal({ ...c })}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 font-semibold hover:bg-slate-50"
                            >
                              Edit
                            </button>
                            <button
                              onClick={() => {
                                setPayModal(c);
                                setPayForm({
                                  verification_status: 'PAID',
                                  owner_payment_ref: c.owner_payment_ref || '',
                                  owner_payment_mode: c.owner_payment_mode || 'UPI',
                                  verification_note: c.verification_note || '',
                                });
                              }}
                              className="px-2.5 py-1 rounded-lg bg-violet-700 text-white font-semibold"
                            >
                              Verify / Pay
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Dealer Visits */}
              <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Dealer / Distributor Visits ({(overview?.visits || []).length})</h2>
                <div className="space-y-3">
                  {(overview?.visits || []).map((v) => (
                    <div key={v.id} className="rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row gap-4 justify-between">
                      <div className="space-y-1.5 text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-slate-900">{v.business_name}</span>
                          <span className="px-2 py-0.5 rounded bg-violet-100 text-violet-800 font-bold">{v.entity_type || 'Dealer'}</span>
                          {v.overall_rank_score != null && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                              ★ {v.overall_rank_score}/5 ({v.dealer_tier})
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">{v.employee_name}</span>
                          {v.deal_closed ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                              CLOSED &amp; MATURED
                            </span>
                          ) : null}
                          {v.is_demo ? <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">DEMO</span> : null}
                        </div>
                        <p className="text-slate-600">
                          {v.contact_person} • {v.mobile} • {v.region} ({v.address})
                        </p>
                        <p className="text-slate-600">
                          GST: <strong>{v.gst_number || '—'}</strong> • Turnover: <strong>{v.annual_turnover || '—'}</strong> • Exp: <strong>{v.years_in_industry ?? '—'} yrs</strong> • Brands: <strong>{v.other_brands || '—'}</strong> • Valora Interest: <strong>{v.brand_interest || '—'}</strong>
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {(v.products || []).map((p, idx) => (
                            <span key={idx} className="bg-violet-50 text-violet-900 border border-violet-200 px-2 py-0.5 rounded-lg">
                              {p.category} {p.skuOrModel ? `(${p.skuOrModel})` : ''}: <strong>{p.quantity}</strong> [{p.brandType}]
                            </span>
                          ))}
                        </div>
                        <p className="text-slate-700">
                          Payment: <strong>{[v.payment_method, v.payment_method_custom].filter(Boolean).join(' — ') || '—'}</strong> • Order Value: <strong>₹{v.order_value_inr || 0}</strong> • Outcome: <strong>{v.visit_outcome}</strong> ({v.lead_status})
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        <button
                          onClick={() => setVisitEditModal({ ...v })}
                          className="px-3 py-1.5 rounded-xl border border-violet-300 bg-violet-50 text-violet-800 text-xs font-semibold flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Edit
                        </button>
                        {v.business_card_media_id && (
                          <button
                            onClick={() => setPreviewMediaUrl(`/api/media/${v.business_card_media_id}`)}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold"
                          >
                            Card Photo
                          </button>
                        )}
                        <button
                          onClick={() => setPreviewMediaUrl(`/api/media/${v.storefront_media_id}`)}
                          className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold"
                        >
                          Outside Shop ({v.gps_verification_status})
                        </button>
                        {v.inside_shop_media_id && (
                          <button
                            onClick={() => setPreviewMediaUrl(`/api/media/${v.inside_shop_media_id}`)}
                            className="px-3 py-1.5 rounded-xl bg-violet-700 text-white text-xs font-semibold"
                          >
                            Inside Shop
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* ---------------- INDIAMART, JUSTDIAL & TELECOMM PIPELINE TAB ---------------- */}
          {tab === 'leads' && (
            <div className="space-y-5">
              {(overview?.unmatchedRegionAlertsCount || 0) > 0 && (
                <section className="rounded-3xl bg-rose-50 border border-rose-200 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-rose-900">
                    <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                    Region Coverage Alert: {overview.unmatchedRegionAlertsCount} Warm/Matured Lead(s) Have NO Matching Sales Employee!
                  </div>
                  <p className="text-xs text-rose-800">
                    Telecomm qualified these leads and attempted Sales handoff, but no active Sales employee covers their region. Assign a Sales employee manually below or update employee regions in the Employees tab.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(overview?.unmatchedRegionLeads || []).map((ul) => (
                      <span key={ul.id} className="text-[11px] px-2.5 py-1 rounded-xl bg-white border border-rose-200 text-rose-900 font-semibold">
                        {ul.sender_company || ul.sender_name} — {ul.customer_region || ul.city || 'Unknown Region'} ({ul.product_name})
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {/* CSV / Manual Lead Report Entry */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">IndiaMART &amp; JustDial Lead Reporting</h2>
                    <p className="text-xs text-slate-600 mt-1">
                      Telecomm staff access IndiaMART &amp; JustDial directly and punch call reports into their portal. You can also bulk-paste a CSV export below if needed.
                    </p>
                  </div>

                  <form onSubmit={handleImportCSV} className="pt-2 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-bold text-slate-700">Paste IndiaMART / JustDial CSV Export</label>
                      <select
                        value={csvSource}
                        onChange={(e) => setCsvSource(e.target.value)}
                        className="rounded-lg border border-slate-200 px-2 py-1 text-xs bg-white font-semibold"
                      >
                        <option value="indiamart_csv">IndiaMART CSV</option>
                        <option value="justdial_csv">JustDial CSV</option>
                      </select>
                    </div>
                    <textarea
                      rows={4}
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      placeholder="sender_name,sender_company,sender_mobile,city,state,product_name,requested_qty,query_message"
                      className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-mono"
                    />
                    <button type="submit" disabled={!csvText.trim()} className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold disabled:opacity-40">
                      Import CSV to Telecomm Queue
                    </button>
                  </form>
                </section>

                <form onSubmit={handleAddManualLead} className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                  <h2 className="text-base font-bold text-slate-900">Add Lead Manually (Routes to Telecomm First)</h2>
                  <div className="grid grid-cols-2 gap-2.5">
                    <input required value={manualLead.sender_company} onChange={(e) => setManualLead((p) => ({ ...p, sender_company: e.target.value }))} placeholder="Company / Dealer *" className="rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                    <input value={manualLead.sender_name} onChange={(e) => setManualLead((p) => ({ ...p, sender_name: e.target.value }))} placeholder="Contact Name" className="rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                    <input required value={manualLead.sender_mobile} onChange={(e) => setManualLead((p) => ({ ...p, sender_mobile: e.target.value }))} placeholder="Mobile *" className="rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                    <input required value={manualLead.city} onChange={(e) => setManualLead((p) => ({ ...p, city: e.target.value }))} placeholder="City / Region *" className="rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                    <input required value={manualLead.product_name} onChange={(e) => setManualLead((p) => ({ ...p, product_name: e.target.value }))} placeholder="Product *" className="rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                    <input type="number" value={manualLead.requested_qty} onChange={(e) => setManualLead((p) => ({ ...p, requested_qty: Number(e.target.value) }))} placeholder="Qty" className="rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                  </div>
                  <input value={manualLead.query_message} onChange={(e) => setManualLead((p) => ({ ...p, query_message: e.target.value }))} placeholder="Requirement details" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                  <button type="submit" className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold">
                    Add Lead to Telecomm Queue
                  </button>
                </form>
              </div>

              {/* Leads Table */}
              <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">IndiaMART &amp; JustDial Leads Funnel ({(overview?.leads || []).length})</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2">Company / Contact</th>
                        <th className="px-3 py-2">Region</th>
                        <th className="px-3 py-2">Product / Brand / Qty</th>
                        <th className="px-3 py-2">Telecomm</th>
                        <th className="px-3 py-2">Sales Assignee</th>
                        <th className="px-3 py-2">Pipeline / Handoff</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(overview?.leads || []).map((l) => (
                        <tr key={l.id} className={l.handoff_status === 'UNMATCHED_REGION_ALERT' ? 'bg-rose-50/60' : ''}>
                          <td className="px-3 py-2.5">
                            <strong>{l.sender_company || l.sender_name}</strong> ({l.sender_mobile})
                            <div className="text-[10px] text-slate-400 uppercase">{l.source}</div>
                          </td>
                          <td className="px-3 py-2.5">{l.customer_region || l.matched_region || l.city || '—'}</td>
                          <td className="px-3 py-2.5">
                            <div>{l.product_name} {l.requested_qty ? `(${l.requested_qty})` : ''}</div>
                            <div className="text-[10px] text-slate-500">
                              {l.brand_preference ? `Pref: ${l.brand_preference}` : ''}
                              {l.telecomm_rating ? ` • Rating: ${l.telecomm_rating}/5` : ''}
                              {l.pricelist_requested ? ' • Pricelist' : ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">{l.assigned_telecomm_name || 'Telecomm Pool'}</td>
                          <td className="px-3 py-2.5">
                            <select
                              value={l.assigned_sales_id || l.assigned_employee_id || ''}
                              onChange={(e) => handleAssignLead(l.id, e.target.value)}
                              className="rounded-lg border border-slate-200 px-2 py-1 text-xs bg-white"
                            >
                              <option value="">-- Unassigned --</option>
                              {employees.map((emp) => (
                                <option key={emp.id} value={emp.id}>
                                  {emp.name} ({(emp.department || 'sales').toUpperCase()})
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className={`font-bold ${l.handoff_status === 'UNMATCHED_REGION_ALERT' ? 'text-rose-700' : 'text-violet-700'}`}>
                              {l.handoff_status || l.outreach_status}
                            </div>
                            <div className="text-[10px] text-slate-500">{l.outreach_status}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Weekly Maturity Table */}
              <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Weekly Lead Maturity Analysis ({(overview?.maturities || []).length})</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2">Week</th>
                        <th className="px-3 py-2">Employee</th>
                        <th className="px-3 py-2">Dealer & Product</th>
                        <th className="px-3 py-2">Agreed / Requested Qty</th>
                        <th className="px-3 py-2">Maturity %</th>
                        <th className="px-3 py-2">Value (₹)</th>
                        <th className="px-3 py-2">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(overview?.maturities || []).map((m) => (
                        <tr key={m.id}>
                          <td className="px-3 py-2">{m.week_start_date}</td>
                          <td className="px-3 py-2 font-semibold">{m.employee_name}</td>
                          <td className="px-3 py-2">{m.dealer_name} — {m.product_summary}</td>
                          <td className="px-3 py-2 font-bold">{m.matured_qty} / {m.original_qty}</td>
                          <td className="px-3 py-2 font-bold text-violet-700">{m.maturity_percent}% ({m.maturity_status})</td>
                          <td className="px-3 py-2">₹{m.agreed_value_inr || 0}</td>
                          <td className="px-3 py-2 text-slate-500">{m.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {/* ---------------- SETTINGS & REPORTS TAB ---------------- */}
          {tab === 'settings' && settingsForm && (
            <form onSubmit={handleSaveSettings} className="space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                  <h2 className="text-base font-bold text-slate-900">India / Asia_Kolkata Schedule & Catalog</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Attendance Cutoff (IST)</label>
                      <input
                        type="time"
                        value={settingsForm.schedule.cutoffTime}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, schedule: { ...p.schedule, cutoffTime: e.target.value } }))}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Default Sales Password</label>
                      <input
                        value={settingsForm.security_privacy.defaultSalesPassword || settingsForm.security_privacy.defaultEmployeePassword || 'sales#1234'}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            security_privacy: { ...p.security_privacy, defaultSalesPassword: e.target.value, defaultEmployeePassword: e.target.value },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Default Telecomm Password</label>
                      <input
                        value={settingsForm.security_privacy.defaultTelecommPassword || 'telecomm#1234'}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            security_privacy: { ...p.security_privacy, defaultTelecommPassword: e.target.value },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Product Categories (comma-separated)</label>
                    <input
                      value={(settingsForm.catalog.products || []).join(', ')}
                      onChange={(e) =>
                        setSettingsForm((p) => ({
                          ...p,
                          catalog: {
                            ...p.catalog,
                            products: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                          },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Holiday Dates (YYYY-MM-DD, comma-separated)</label>
                    <input
                      value={(settingsForm.schedule.holidays || []).join(', ')}
                      onChange={(e) =>
                        setSettingsForm((p) => ({
                          ...p,
                          schedule: {
                            ...p.schedule,
                            holidays: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                          },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                </section>

                <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                  <h2 className="text-base font-bold text-slate-900">Scheduled Excel Report Email (SMTP)</h2>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Owner Report Email</label>
                      <input
                        type="email"
                        value={settingsForm.reports.recipientEmail}
                        onChange={(e) =>
                          setSettingsForm((p) => ({ ...p, reports: { ...p.reports, recipientEmail: e.target.value } }))
                        }
                        placeholder="owner@company.com"
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Report Frequency</label>
                      <select
                        value={settingsForm.reports.frequency}
                        onChange={(e) =>
                          setSettingsForm((p) => ({ ...p, reports: { ...p.reports, frequency: e.target.value } }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly (Sunday)</option>
                        <option value="monthly">Monthly (1st)</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      value={settingsForm.smtp.host}
                      onChange={(e) => setSettingsForm((p) => ({ ...p, smtp: { ...p.smtp, host: e.target.value } }))}
                      placeholder="SMTP Host"
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                    <input
                      value={settingsForm.smtp.user}
                      onChange={(e) => setSettingsForm((p) => ({ ...p, smtp: { ...p.smtp, user: e.target.value } }))}
                      placeholder="SMTP User"
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                    <input
                      type="password"
                      value={settingsForm.smtp.pass}
                      onChange={(e) => setSettingsForm((p) => ({ ...p, smtp: { ...p.smtp, pass: e.target.value } }))}
                      placeholder="SMTP Password"
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(settingsForm.reports.autoEmailEnabled)}
                      onChange={(e) =>
                        setSettingsForm((p) => ({ ...p, reports: { ...p.reports, autoEmailEnabled: e.target.checked } }))
                      }
                    />
                    Enable scheduled automatic .xlsx email delivery (requires valid SMTP settings)
                  </label>
                </section>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                  <h2 className="text-base font-bold text-slate-900">Conveyance Rate, Leave & Target Rules</h2>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Transport Rate (₹/km)</label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={settingsForm.conveyance?.ratePerKm ?? 2.5}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            conveyance: { ...(p.conveyance || {}), ratePerKm: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Paid Monthly Leaves (besides Sundays)</label>
                      <input
                        type="number"
                        min="0"
                        value={settingsForm.payroll_targets?.paidMonthlyLeaves ?? 1}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            payroll_targets: { ...(p.payroll_targets || {}), paidMonthlyLeaves: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Target Salary Multiplier</label>
                      <input
                        type="number"
                        min="1"
                        value={settingsForm.payroll_targets?.targetSalaryMultiplier ?? 120}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            payroll_targets: { ...(p.payroll_targets || {}), targetSalaryMultiplier: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                      <p className="text-[10px] text-slate-400 mt-0.5">Default 120× (e.g. ₹25,000 salary = ₹30,00,000 target)</p>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Month-End Reminder (Days Before End)</label>
                      <input
                        type="number"
                        min="1"
                        max="15"
                        value={settingsForm.payroll_targets?.monthEndReminderDays ?? 7}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            payroll_targets: { ...(p.payroll_targets || {}), monthEndReminderDays: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                </section>

                <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                  <h2 className="text-base font-bold text-slate-900">Monthly Incentive / Bonus Structure</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Min Target %</label>
                      <input
                        type="number"
                        value={settingsForm.incentive_rules?.minTargetPct ?? 100}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            incentive_rules: { ...(p.incentive_rules || {}), minTargetPct: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Min Attendance %</label>
                      <input
                        type="number"
                        value={settingsForm.incentive_rules?.minAttendancePct ?? 85}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            incentive_rules: { ...(p.incentive_rules || {}), minAttendancePct: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Min Visits / Month</label>
                      <input
                        type="number"
                        value={settingsForm.incentive_rules?.minVisitsCount ?? 15}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            incentive_rules: { ...(p.incentive_rules || {}), minVisitsCount: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">GST Rate (%)</label>
                      <input
                        type="number"
                        step="0.1"
                        value={settingsForm.incentive_rules?.gstRatePct ?? 18}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            incentive_rules: { ...(p.incentive_rules || {}), gstRatePct: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Surplus Bonus Multiplier</label>
                      <input
                        type="number"
                        step="0.05"
                        value={settingsForm.incentive_rules?.surplusBonusMultiplier ?? 0.5}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            incentive_rules: { ...(p.incentive_rules || {}), surplusBonusMultiplier: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                      <p className="text-[10px] text-slate-400 mt-0.5">(Excess ÷ 1.18) × 0.5</p>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Flat Bonus (₹)</label>
                      <input
                        type="number"
                        value={settingsForm.incentive_rules?.flatBonusInr ?? 0}
                        onChange={(e) =>
                          setSettingsForm((p) => ({
                            ...p,
                            incentive_rules: { ...(p.incentive_rules || {}), flatBonusInr: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                </section>
              </div>

              <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Shift Route Tracking &amp; Odometer Cross-Check</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={Boolean(settingsForm.route_tracking?.enabled ?? true)}
                      onChange={(e) =>
                        setSettingsForm((p) => ({
                          ...p,
                          route_tracking: { ...(p.route_tracking || {}), enabled: e.target.checked },
                        }))
                      }
                    />
                    Enable Shift Route Tracking (Punch-In to Punch-Out only)
                  </label>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">GPS Interval (seconds)</label>
                    <input
                      type="number"
                      min="30"
                      value={settingsForm.route_tracking?.intervalSeconds ?? 120}
                      onChange={(e) =>
                        setSettingsForm((p) => ({
                          ...p,
                          route_tracking: { ...(p.route_tracking || {}), intervalSeconds: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Mismatch Flag Threshold (%)</label>
                    <input
                      type="number"
                      min="5"
                      max="100"
                      value={settingsForm.route_tracking?.mismatchThresholdPct ?? 35}
                      onChange={(e) =>
                        setSettingsForm((p) => ({
                          ...p,
                          route_tracking: { ...(p.route_tracking || {}), mismatchThresholdPct: Number(e.target.value) },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              </section>

              <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Telecomm In-App Telephony Bridge</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Calling Mode</label>
                    <select
                      value={settingsForm.telephony?.mode || 'device_dialer'}
                      onChange={(e) =>
                        setSettingsForm((p) => ({ ...p, telephony: { ...(p.telephony || {}), mode: e.target.value } }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                    >
                      <option value="device_dialer">Device Dialer + In-App Call Timer (Default)</option>
                      <option value="exotel">Exotel Cloud Click-to-Call</option>
                      <option value="custom_webhook">Custom Telephony Webhook</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Exotel SID / Caller ID</label>
                    <input
                      value={settingsForm.telephony?.exotelSid || ''}
                      onChange={(e) =>
                        setSettingsForm((p) => ({ ...p, telephony: { ...(p.telephony || {}), exotelSid: e.target.value } }))
                      }
                      placeholder="Exotel Account SID (if Exotel)"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Custom Bridge URL / ExoPhone</label>
                    <input
                      value={settingsForm.telephony?.exotelCallerId || settingsForm.telephony?.customWebhookUrl || ''}
                      onChange={(e) =>
                        setSettingsForm((p) => ({
                          ...p,
                          telephony: {
                            ...(p.telephony || {}),
                            exotelCallerId: e.target.value,
                            customWebhookUrl: e.target.value,
                          },
                        }))
                      }
                      placeholder="Caller ID or webhook URL"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              </section>

              <button type="submit" className="px-6 py-3 rounded-2xl bg-violet-700 hover:bg-violet-800 text-white font-semibold text-sm">
                Save All Settings
              </button>
            </form>
          )}
        </main>
      </div>

      {/* Conveyance Payment Verification Modal */}
      {payModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleConveyanceVerify} className="bg-white rounded-3xl max-w-md w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Verify Conveyance — ₹{payModal.amount}</h3>
              <button type="button" onClick={() => setPayModal(null)}><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-slate-500">{payModal.employee_name} • {payModal.entry_date}</p>
            <select
              value={payForm.verification_status}
              onChange={(e) => setPayForm((p) => ({ ...p, verification_status: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white"
            >
              <option value="PAID">PAID (Payment Done)</option>
              <option value="VERIFIED">VERIFIED (Approved)</option>
              <option value="REJECTED">REJECTED</option>
            </select>
            <input
              value={payForm.owner_payment_mode}
              onChange={(e) => setPayForm((p) => ({ ...p, owner_payment_mode: e.target.value }))}
              placeholder="Payment Mode (UPI / NEFT / Cash)"
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
            />
            <input
              value={payForm.owner_payment_ref}
              onChange={(e) => setPayForm((p) => ({ ...p, owner_payment_ref: e.target.value }))}
              placeholder="Payment Reference / UTR / Voucher #"
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
            />
            <input
              value={payForm.verification_note}
              onChange={(e) => setPayForm((p) => ({ ...p, verification_note: e.target.value }))}
              placeholder="Verification note"
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
            />
            <button type="submit" className="w-full py-3 rounded-xl bg-emerald-600 text-white font-semibold text-sm">
              Save Verification
            </button>
          </form>
        </div>
      )}

      {/* Target Override Modal */}
      {targetModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleAdminSaveTarget} className="bg-white rounded-3xl max-w-md w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Edit Target — {targetModal.employeeName}</h3>
              <button type="button" onClick={() => setTargetModal(null)}><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Base / Override Target (₹)</label>
              <input
                type="number"
                value={targetEditForm.admin_override_target_inr}
                onChange={(e) => setTargetEditForm((p) => ({ ...p, admin_override_target_inr: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Carryover Adjustment (₹) (- deducts surplus, + adds shortfall)</label>
              <input
                type="number"
                value={targetEditForm.carryover_adjustment_inr}
                onChange={(e) => setTargetEditForm((p) => ({ ...p, carryover_adjustment_inr: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Achieved Sales (₹)</label>
              <input
                type="number"
                value={targetEditForm.achieved_sales_inr}
                onChange={(e) => setTargetEditForm((p) => ({ ...p, achieved_sales_inr: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <input
              value={targetEditForm.notes}
              onChange={(e) => setTargetEditForm((p) => ({ ...p, notes: e.target.value }))}
              placeholder="Admin notes"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <button type="submit" className="w-full py-3 rounded-xl bg-violet-700 text-white font-semibold text-sm">
              Save Target Override
            </button>
          </form>
        </div>
      )}

      {/* Incentive Decision Modal */}
      {incentiveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleAdminSaveIncentive} className="bg-white rounded-3xl max-w-md w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Bonus Decision — {incentiveModal.employeeName}</h3>
              <button type="button" onClick={() => setIncentiveModal(null)}><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-slate-600">
              System Recommendation: <strong>{incentiveModal.incentive.deservesBonus ? 'DESERVES BONUS' : 'NOT ELIGIBLE'}</strong> (₹{incentiveModal.incentive.recommendedBonusInr})
            </p>
            <select
              value={incentiveEditForm.status}
              onChange={(e) => setIncentiveEditForm((p) => ({ ...p, status: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white"
            >
              <option value="APPROVED">APPROVED</option>
              <option value="PAID">PAID</option>
              <option value="HOLD">HOLD</option>
              <option value="INELIGIBLE">INELIGIBLE</option>
            </select>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Approved Bonus Amount (₹)</label>
              <input
                type="number"
                min="0"
                value={incentiveEditForm.approved_bonus_inr}
                onChange={(e) => setIncentiveEditForm((p) => ({ ...p, approved_bonus_inr: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <input
              value={incentiveEditForm.admin_note}
              onChange={(e) => setIncentiveEditForm((p) => ({ ...p, admin_note: e.target.value }))}
              placeholder="Admin remarks"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
            <button type="submit" className="w-full py-3 rounded-xl bg-emerald-600 text-white font-semibold text-sm">
              Save Bonus Decision
            </button>
          </form>
        </div>
      )}

      {/* Admin Edit Visit Modal */}
      {visitEditModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <form onSubmit={handleAdminSaveVisit} className="bg-white rounded-3xl max-w-lg w-full p-5 space-y-3 shadow-2xl my-8">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Edit Dealer Visit #{visitEditModal.id}</h3>
              <button type="button" onClick={() => setVisitEditModal(null)}><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <input value={visitEditModal.business_name || ''} onChange={(e) => setVisitEditModal((p) => ({ ...p, business_name: e.target.value }))} placeholder="Business Name" className="rounded-xl border border-slate-200 px-3 py-2" />
              <select value={visitEditModal.entity_type || 'Dealer'} onChange={(e) => setVisitEditModal((p) => ({ ...p, entity_type: e.target.value }))} className="rounded-xl border border-slate-200 px-3 py-2 bg-white">
                <option value="Dealer">Dealer</option>
                <option value="Distributor">Distributor</option>
                <option value="Wholesaler">Wholesaler</option>
                <option value="Retailer">Retailer</option>
              </select>
              <input value={visitEditModal.gst_number || ''} onChange={(e) => setVisitEditModal((p) => ({ ...p, gst_number: e.target.value }))} placeholder="GST Detail" className="rounded-xl border border-slate-200 px-3 py-2" />
              <input value={visitEditModal.annual_turnover || ''} onChange={(e) => setVisitEditModal((p) => ({ ...p, annual_turnover: e.target.value }))} placeholder="Annual Turnover" className="rounded-xl border border-slate-200 px-3 py-2" />
              <input type="number" value={visitEditModal.years_in_industry ?? ''} onChange={(e) => setVisitEditModal((p) => ({ ...p, years_in_industry: e.target.value }))} placeholder="Years in Industry" className="rounded-xl border border-slate-200 px-3 py-2" />
              <select value={visitEditModal.brand_interest || 'Medium'} onChange={(e) => setVisitEditModal((p) => ({ ...p, brand_interest: e.target.value }))} className="rounded-xl border border-slate-200 px-3 py-2 bg-white">
                <option value="High">High Interest</option>
                <option value="Medium">Medium Interest</option>
                <option value="Low">Low Interest</option>
                <option value="Not Interested">Not Interested</option>
              </select>
              <input value={visitEditModal.other_brands || ''} onChange={(e) => setVisitEditModal((p) => ({ ...p, other_brands: e.target.value }))} placeholder="Other Brands" className="col-span-2 rounded-xl border border-slate-200 px-3 py-2" />
              <input type="number" value={visitEditModal.order_value_inr ?? 0} onChange={(e) => setVisitEditModal((p) => ({ ...p, order_value_inr: e.target.value }))} placeholder="Order Value (₹)" className="rounded-xl border border-slate-200 px-3 py-2" />
              <input value={visitEditModal.visit_outcome || ''} onChange={(e) => setVisitEditModal((p) => ({ ...p, visit_outcome: e.target.value }))} placeholder="Visit Outcome" className="rounded-xl border border-slate-200 px-3 py-2" />
              <input type="number" min="1" max="5" value={visitEditModal.rank_turnover ?? 4} onChange={(e) => setVisitEditModal((p) => ({ ...p, rank_turnover: e.target.value }))} placeholder="Rank Turnover (1-5)" className="rounded-xl border border-slate-200 px-3 py-2" />
              <input type="number" min="1" max="5" value={visitEditModal.rank_experience ?? 4} onChange={(e) => setVisitEditModal((p) => ({ ...p, rank_experience: e.target.value }))} placeholder="Rank Exp (1-5)" className="rounded-xl border border-slate-200 px-3 py-2" />
              <input type="number" min="1" max="5" value={visitEditModal.rank_payment_term ?? 4} onChange={(e) => setVisitEditModal((p) => ({ ...p, rank_payment_term: e.target.value }))} placeholder="Rank Pay Term (1-5)" className="rounded-xl border border-slate-200 px-3 py-2" />
              <input type="number" min="1" max="5" value={visitEditModal.rank_behaviour ?? 4} onChange={(e) => setVisitEditModal((p) => ({ ...p, rank_behaviour: e.target.value }))} placeholder="Rank Behaviour (1-5)" className="rounded-xl border border-slate-200 px-3 py-2" />
            </div>
            <button type="submit" className="w-full py-3 rounded-xl bg-violet-700 text-white font-semibold text-sm">
              Save Visit Changes
            </button>
          </form>
        </div>
      )}

      {/* Admin Edit Conveyance Modal */}
      {convEditModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleAdminSaveConveyance} className="bg-white rounded-3xl max-w-md w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Edit Conveyance #{convEditModal.id}</h3>
              <button type="button" onClick={() => setConvEditModal(null)}><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block font-semibold mb-1">Initial Odometer</label>
                <input type="number" step="0.1" value={convEditModal.initial_odometer ?? ''} onChange={(e) => setConvEditModal((p) => ({ ...p, initial_odometer: e.target.value }))} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Final Odometer</label>
                <input type="number" step="0.1" value={convEditModal.final_odometer ?? ''} onChange={(e) => setConvEditModal((p) => ({ ...p, final_odometer: e.target.value }))} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Rate (₹/km)</label>
                <input type="number" step="0.1" value={convEditModal.rate_per_km_applied ?? 2.5} onChange={(e) => setConvEditModal((p) => ({ ...p, rate_per_km_applied: e.target.value }))} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </div>
              <div>
                <label className="block font-semibold mb-1">Travel Mode</label>
                <input value={convEditModal.travel_mode || ''} onChange={(e) => setConvEditModal((p) => ({ ...p, travel_mode: e.target.value }))} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </div>
            </div>
            <input value={convEditModal.route_description || ''} onChange={(e) => setConvEditModal((p) => ({ ...p, route_description: e.target.value }))} placeholder="Route" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            <button type="submit" className="w-full py-3 rounded-xl bg-violet-700 text-white font-semibold text-sm">
              Recalculate & Save
            </button>
          </form>
        </div>
      )}

      {/* Media Preview Modal */}
      {previewMediaUrl && (
        <div onClick={() => setPreviewMediaUrl(null)} className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-3xl p-3 max-w-lg w-full space-y-2">
            <div className="flex justify-end">
              <button onClick={() => setPreviewMediaUrl(null)} className="p-1 rounded-lg hover:bg-slate-100"><X className="w-5 h-5" /></button>
            </div>
            <img src={previewMediaUrl} alt="Captured Media" className="w-full max-h-[75vh] object-contain rounded-2xl" />
          </div>
        </div>
      )}
    </div>
  );
}
