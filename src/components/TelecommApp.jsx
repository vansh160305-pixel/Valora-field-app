import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Headphones,
  LogOut,
  Navigation,
  Phone,
  PhoneCall,
  Plus,
  RefreshCw,
  Send,
  Star,
  User,
  X,
} from 'lucide-react';
import { apiFetch, captureSingleLocation } from '../lib/api.js';

export default function TelecommApp({ user, onLogout }) {
  const [tab, setTab] = useState('today');
  const [dash, setDash] = useState(null);
  const [leads, setLeads] = useState([]);
  const [attendanceHistory, setAttendanceHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);
  const [leadFilter, setLeadFilter] = useState('ALL'); // ALL | PENDING | FOLLOW_UP | HANDED

  // Attendance
  const [consentChecked, setConsentChecked] = useState(Boolean(user.consent_accepted_at));
  const [punchBusy, setPunchBusy] = useState(false);

  // Active Call + Qualification Modal (supports both new lead report punch-in and existing lead update)
  const [activeLead, setActiveLead] = useState(null);
  const [callSeconds, setCallSeconds] = useState(0);
  const [callRunning, setCallRunning] = useState(false);
  const [qualBusy, setQualBusy] = useState(false);
  const [qualForm, setQualForm] = useState({
    source: 'indiamart',
    sender_name: '',
    sender_company: '',
    sender_mobile: '',
    matched_region: '',
    product_name: '',
    brand_preference: 'Valora Branded',
    requested_qty: '',
    followup_requested: false,
    followup_days: 7,
    pricelist_requested: false,
    pricelist_sent: false,
    warmth: 'WARM',
    rank_turnover: 4,
    rank_experience: 4,
    rank_payment_term: 4,
    rank_behaviour: 5,
    telecomm_notes: '',
  });

  // Password change
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '' });

  function notify(message, type = 'success') {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  }

  async function loadAll() {
    setLoading(true);
    try {
      const [d, l, a] = await Promise.all([
        apiFetch('/api/telecomm/dashboard'),
        apiFetch('/api/telecomm/leads'),
        apiFetch('/api/employee/attendance'),
      ]);
      setDash(d);
      setLeads(l.leads || []);
      setAttendanceHistory(a.attendance || []);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (!callRunning) return;
    const t = setInterval(() => setCallSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [callRunning]);

  async function handlePunchIn() {
    if (!consentChecked) {
      notify('Please accept the location notice first.', 'error');
      return;
    }
    setPunchBusy(true);
    try {
      const loc = await captureSingleLocation();
      await apiFetch('/api/employee/punch-in', {
        method: 'POST',
        body: JSON.stringify({ ...loc, acceptConsent: true }),
      });
      notify('Punched in!');
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setPunchBusy(false);
    }
  }

  async function handlePunchOut() {
    setPunchBusy(true);
    try {
      const loc = await captureSingleLocation();
      await apiFetch('/api/employee/punch-out', {
        method: 'POST',
        body: JSON.stringify(loc),
      });
      notify('Punched out!');
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setPunchBusy(false);
    }
  }

  function openNewReportModal(defaultSource = 'indiamart') {
    setActiveLead({ isNew: true, source: defaultSource });
    setQualForm({
      source: defaultSource,
      sender_name: '',
      sender_company: '',
      sender_mobile: '',
      matched_region: '',
      product_name: dash?.catalog?.products?.[0] || '',
      brand_preference: 'Valora Branded',
      requested_qty: '',
      followup_requested: false,
      followup_days: 7,
      pricelist_requested: false,
      pricelist_sent: false,
      warmth: 'WARM',
      rank_turnover: 4,
      rank_experience: 4,
      rank_payment_term: 4,
      rank_behaviour: 5,
      telecomm_notes: '',
    });
    setCallSeconds(0);
    setCallRunning(false);
  }

  function openLeadModal(lead, autoDial = false) {
    setActiveLead(lead);
    setQualForm({
      source: lead.source || 'indiamart',
      sender_name: lead.sender_name || '',
      sender_company: lead.sender_company || '',
      sender_mobile: lead.sender_mobile || '',
      matched_region: lead.matched_region || lead.city || '',
      product_name: lead.product_name || '',
      brand_preference: lead.brand_preference || 'Valora Branded',
      requested_qty: lead.requested_qty != null ? String(lead.requested_qty) : '',
      followup_requested: Boolean(lead.followup_requested),
      followup_days: lead.followup_days || 7,
      pricelist_requested: Boolean(lead.pricelist_requested),
      pricelist_sent: Boolean(lead.pricelist_sent),
      warmth: lead.warmth && lead.warmth !== 'NEW' ? lead.warmth : 'WARM',
      rank_turnover: lead.rank_turnover || 4,
      rank_experience: lead.rank_experience || 4,
      rank_payment_term: lead.rank_payment_term || 4,
      rank_behaviour: lead.rank_behaviour || 5,
      telecomm_notes: lead.telecomm_notes || '',
    });
    setCallSeconds(0);
    setCallRunning(autoDial);
    if (autoDial) {
      triggerInAppCall(lead);
    }
  }

  async function triggerInAppCall(lead) {
    if (lead?.isNew) {
      const clean = String(qualForm.sender_mobile || '').replace(/\D/g, '');
      if (!clean) {
        notify('Enter the customer mobile number first to dial.', 'error');
        return;
      }
      setCallRunning(true);
      window.location.href = `tel:+91${clean.slice(-10)}`;
      return;
    }
    try {
      const res = await apiFetch(`/api/telecomm/leads/${lead.id}/call`, {
        method: 'POST',
        body: JSON.stringify({ phone: lead.sender_mobile }),
      });
      setCallRunning(true);
      if (res.mode === 'exotel_bridged' || res.mode === 'webhook_bridged') {
        notify(`Cloud call initiated to ${lead.sender_mobile}! Answer your phone to connect.`);
      } else if (res.dialUri) {
        notify(`Call logged & dialing ${lead.sender_mobile}...`);
        window.location.href = res.dialUri;
      }
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function handleSaveQualification(handoverToSales) {
    if (!activeLead) return;
    setQualBusy(true);
    try {
      const isNew = Boolean(activeLead.isNew);
      const endpoint = isNew ? '/api/telecomm/leads' : `/api/telecomm/leads/${activeLead.id}/qualify`;
      const res = await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          ...qualForm,
          call_duration_seconds: callSeconds,
          handover_to_sales: handoverToSales,
        }),
      });
      setCallRunning(false);
      if (handoverToSales) {
        if (res.unmatchedRegionAlert) {
          notify(
            `Report saved & qualified, but NO Sales employee covers "${qualForm.matched_region}". Admin has been alerted!`,
            'error'
          );
        } else {
          notify(`Lead reported & handed over to Sales employee: ${res.assignedSalesName}!`);
        }
      } else {
        notify(isNew ? 'IndiaMART / JustDial call report punched in!' : 'Call outcome & follow-up saved!');
      }
      setActiveLead(null);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setQualBusy(false);
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(pwForm),
      });
      notify('Password updated successfully.');
      setPwForm({ currentPassword: '', newPassword: '' });
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  const filteredLeads = leads.filter((l) => {
    if (leadFilter === 'PENDING') return l.handoff_status === 'PENDING_CALL';
    if (leadFilter === 'FOLLOW_UP') return l.followup_requested && ['TELECOMM', 'FOLLOW_UP'].includes(l.lead_stage);
    if (leadFilter === 'HANDED') return l.lead_stage === 'HANDED_TO_SALES';
    return true;
  });

  const avgRank =
    Math.round(
      ((Number(qualForm.rank_turnover) +
        Number(qualForm.rank_experience) +
        Number(qualForm.rank_payment_term) +
        Number(qualForm.rank_behaviour)) /
        4) *
        100
    ) / 100;
  const rankTier = avgRank >= 4.0 ? 'Tier A' : avgRank >= 2.8 ? 'Tier B' : 'Tier C';

  const formatTimer = (sec) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-24 sm:pb-8">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/valora-logo.png" alt="Valora" className="w-9 h-9 rounded-xl object-contain bg-white border border-slate-100 p-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="text-sm font-bold text-slate-900 truncate">{user.name}</h1>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 font-bold">TELECOMM</span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                IndiaMART &amp; JustDial Reporting Desk • {dash?.telephonyMode === 'exotel' ? 'Cloud Calling' : 'In-App Dialer'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button onClick={loadAll} className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={onLogout} className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold">
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>

        <div className="hidden sm:flex max-w-5xl mx-auto px-4 gap-1 pb-2">
          {[
            ['today', 'Dashboard & Follow-ups'],
            ['leads', `All Leads (${leads.length})`],
            ['profile', 'Attendance & Profile'],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                tab === key ? 'bg-violet-700 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div className="fixed top-16 inset-x-4 z-50 max-w-md mx-auto">
          <div className={`rounded-2xl px-4 py-3 shadow-lg text-xs font-semibold text-white ${toast.type === 'error' ? 'bg-rose-600' : 'bg-emerald-600'}`}>
            {toast.message}
          </div>
        </div>
      )}

      <main className="max-w-5xl mx-auto px-4 pt-4 space-y-4">
        {/* ---------------- TODAY & FOLLOW-UPS TAB ---------------- */}
        {tab === 'today' && (
          <>
            {!user.consent_accepted_at && (
              <div className="rounded-2xl bg-violet-50 border border-violet-200 p-4 text-xs text-violet-950 space-y-2">
                <p className="font-bold flex items-center gap-1.5">
                  <Navigation className="w-4 h-4 text-violet-700" />
                  Attendance Location Notice
                </p>
                <p className="text-violet-800">{dash?.gpsConsentNotice}</p>
                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input type="checkbox" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} className="w-4 h-4 accent-violet-700" />
                  I consent to attendance location capture at punch-in / punch-out.
                </label>
              </div>
            )}

            {/* Attendance Card */}
            <section className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-slate-500">Today (IST) • {dash?.todayIST || '...'}</p>
                  <h2 className="text-lg font-bold text-slate-900">Telecomm Attendance</h2>
                </div>
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-800">
                  {dash?.attendance?.status || 'NOT PUNCHED IN'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  onClick={handlePunchIn}
                  disabled={punchBusy || Boolean(dash?.attendance?.punch_in_at)}
                  className="py-3.5 px-4 rounded-2xl bg-violet-700 hover:bg-violet-800 text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  <Clock className="w-4 h-4" />
                  {dash?.attendance?.punch_in_at ? `In (${dash.attendance.punch_in_at.slice(11, 16)})` : 'Punch In'}
                </button>
                <button
                  onClick={handlePunchOut}
                  disabled={punchBusy || !dash?.attendance?.punch_in_at || Boolean(dash?.attendance?.punch_out_at)}
                  className="py-3.5 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {dash?.attendance?.punch_out_at ? `Out (${dash.attendance.punch_out_at.slice(11, 16)})` : 'Punch Out'}
                </button>
              </div>
            </section>

            {/* Punch In Lead Report Banner */}
            <section className="rounded-3xl bg-gradient-to-r from-violet-700 to-indigo-700 text-white p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold">Punch In IndiaMART / JustDial Call Report</h2>
                <p className="text-xs text-violet-100 mt-0.5">
                  Log every IndiaMART or JustDial lead you call — capture customer rating, Brand/OEM/Plain preference, follow-up days, or hand over to Sales by region.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => openNewReportModal('indiamart')}
                  className="px-4 py-2.5 rounded-2xl bg-white text-violet-800 hover:bg-violet-50 text-xs font-bold flex items-center gap-1.5 shadow-sm"
                >
                  <Plus className="w-4 h-4" /> Report IndiaMART Lead
                </button>
                <button
                  onClick={() => openNewReportModal('justdial')}
                  className="px-4 py-2.5 rounded-2xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
                >
                  <Plus className="w-4 h-4" /> Report JustDial Lead
                </button>
              </div>
            </section>

            {/* KPIs */}
            <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 cursor-pointer" onClick={() => { setLeadFilter('PENDING'); setTab('leads'); }}>
                <p className="text-[11px] font-semibold text-slate-500">Pending First Call</p>
                <p className="text-2xl font-bold text-amber-600 mt-1">{dash?.summary?.pendingCall || 0}</p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-semibold text-slate-500">Due Today / Overdue</p>
                <p className="text-2xl font-bold text-rose-600 mt-1">{dash?.summary?.followUpsDueTodayOrOverdue || 0}</p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-semibold text-slate-500">Calls Logged Today</p>
                <p className="text-2xl font-bold text-violet-700 mt-1">{dash?.summary?.callsToday || 0}</p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-semibold text-slate-500">Handed to Sales</p>
                <p className="text-2xl font-bold text-emerald-700 mt-1">{dash?.summary?.handedOver || 0}</p>
              </div>
            </section>

            {/* Weekly / Scheduled Follow-Up Dashboard */}
            <section className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <CalendarClock className="w-5 h-5 text-violet-700" />
                    Interested Leads — Weekly &amp; Scheduled Follow-Ups ({(dash?.followUpsDue || []).length})
                  </h2>
                  <p className="text-xs text-slate-500">Leads requiring follow-up after the customer-requested days</p>
                </div>
              </div>

              {(dash?.followUpsDue || []).length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No follow-ups scheduled yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {dash.followUpsDue.map((l) => {
                    const isOverdueOrToday = !l.next_followup_date || l.next_followup_date <= dash.todayIST;
                    return (
                      <div key={l.id} className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${isOverdueOrToday ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200'}`}>
                        <div className="space-y-1 text-xs">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-slate-900">{l.sender_company || l.sender_name || 'Customer'}</span>
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold uppercase text-[10px]">{l.source}</span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isOverdueOrToday ? 'bg-rose-100 text-rose-800' : 'bg-violet-100 text-violet-800'}`}>
                              Follow-up: {l.next_followup_date || 'Due'} ({l.followup_days || 7}d)
                            </span>
                            {l.pricelist_requested ? <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-bold">Pricelist Req</span> : null}
                          </div>
                          <p className="text-slate-600">
                            {l.sender_name} • {l.matched_region || l.city} • Product: <strong>{l.product_name}</strong> ({l.brand_preference || 'TBD'}, Qty: {l.requested_qty || '—'})
                          </p>
                          {l.telecomm_notes && <p className="text-slate-500">{l.telecomm_notes}</p>}
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={() => openLeadModal(l, true)}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5"
                          >
                            <PhoneCall className="w-3.5 h-3.5" /> Call Now
                          </button>
                          <button
                            onClick={() => openLeadModal(l, false)}
                            className="px-3.5 py-2 rounded-xl bg-violet-700 text-white text-xs font-semibold"
                          >
                            Qualify / Handoff
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {/* ---------------- ALL LEADS TAB ---------------- */}
        {tab === 'leads' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-slate-900">Reported Leads Queue</h2>
                <button
                  onClick={() => openNewReportModal('indiamart')}
                  className="px-3 py-1.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Punch In Lead Report
                </button>
              </div>
              <div className="flex gap-1.5 flex-wrap">
                {[
                  ['ALL', 'All'],
                  ['PENDING', 'Pending Call'],
                  ['FOLLOW_UP', 'Follow-Ups'],
                  ['HANDED', 'Handed to Sales'],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    onClick={() => setLeadFilter(k)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
                      leadFilter === k ? 'bg-violet-700 text-white' : 'bg-white border border-slate-200 text-slate-700'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              {filteredLeads.length === 0 ? (
                <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center text-sm text-slate-500">
                  No leads reported in this filter yet. Click &ldquo;Punch In Lead Report&rdquo; above after speaking with an IndiaMART or JustDial lead.
                </div>
              ) : (
                filteredLeads.map((l) => (
                  <div key={l.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-slate-900 text-sm">{l.sender_company || l.sender_name || 'Lead Inquiry'}</h3>
                          <span className={`text-[10px] px-2 py-0.5 rounded font-bold uppercase ${l.source?.includes('justdial') ? 'bg-orange-100 text-orange-800' : 'bg-blue-100 text-blue-800'}`}>
                            {l.source}
                          </span>
                          {l.overall_rank_score != null && (
                            <span className="text-[10px] px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                              ★ {l.overall_rank_score}/5 ({l.dealer_tier})
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {l.sender_name} • {l.sender_mobile} • Region: <strong className="text-violet-700">{l.matched_region || l.city || 'Unspecified'}</strong>
                        </p>
                      </div>
                      <span
                        className={`text-[10px] px-2.5 py-1 rounded-full font-bold ${
                          l.handoff_status === 'ASSIGNED_TO_SALES'
                            ? 'bg-emerald-100 text-emerald-800'
                            : l.handoff_status === 'UNMATCHED_REGION_ALERT'
                              ? 'bg-rose-100 text-rose-800'
                              : l.handoff_status === 'FOLLOW_UP'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {l.handoff_status}
                      </span>
                    </div>

                    <div className="rounded-xl bg-slate-50 p-3 text-xs space-y-1">
                      <p>
                        <strong>Product:</strong> {l.product_name || 'General'} {l.requested_qty ? `• Qty: ${l.requested_qty}` : ''}{' '}
                        {l.brand_preference ? `• Type: ${l.brand_preference}` : ''}
                      </p>
                      {l.query_message && <p className="text-slate-600">{l.query_message}</p>}
                      {l.assigned_sales_name && (
                        <p className="text-emerald-700 font-semibold">Assigned Sales Rep: {l.assigned_sales_name}</p>
                      )}
                      {l.handoff_status === 'UNMATCHED_REGION_ALERT' && (
                        <p className="text-rose-600 font-semibold flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5" /> No Sales rep covers this region — Admin notified.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 items-center">
                      {l.sender_mobile && (
                        <button
                          onClick={() => openLeadModal(l, true)}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                        >
                          <Phone className="w-3.5 h-3.5" /> Call in App ({l.call_count || 0})
                        </button>
                      )}
                      <button
                        onClick={() => openLeadModal(l, false)}
                        className="px-3.5 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold"
                      >
                        Log Call / Qualify &amp; Hand Over
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {/* ---------------- PROFILE & ATTENDANCE TAB ---------------- */}
        {tab === 'profile' && (
          <>
            <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900">Attendance History</h2>
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {attendanceHistory.map((a) => (
                  <div key={a.id} className="flex items-center justify-between text-xs py-2 border-b border-slate-100">
                    <span className="font-semibold text-slate-800">{a.work_date}</span>
                    <span className="text-slate-500">{a.punch_in_at ? a.punch_in_at.slice(11, 16) : '--'}</span>
                    <span className="font-bold text-slate-700">{a.status}</span>
                  </div>
                ))}
              </div>
            </section>

            <form onSubmit={handleChangePassword} className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <User className="w-5 h-5 text-violet-700" />
                Change Password
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="password"
                  required
                  value={pwForm.currentPassword}
                  onChange={(e) => setPwForm((p) => ({ ...p, currentPassword: e.target.value }))}
                  placeholder="Current password"
                  className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                />
                <input
                  type="password"
                  required
                  value={pwForm.newPassword}
                  onChange={(e) => setPwForm((p) => ({ ...p, newPassword: e.target.value }))}
                  placeholder="New password (min 6 chars)"
                  className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                />
              </div>
              <button type="submit" className="px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold">
                Update Password
              </button>
            </form>
          </>
        )}
      </main>

      {/* Active Call & Qualification Modal */}
      {activeLead && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-xl w-full p-5 space-y-4 shadow-2xl my-8">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  {activeLead.isNew
                    ? 'Punch In IndiaMART / JustDial Call Report'
                    : activeLead.sender_company || activeLead.sender_name}
                </h3>
                <p className="text-xs text-slate-500">
                  {activeLead.isNew
                    ? 'Enter the lead details from your IndiaMART / JustDial call'
                    : `${activeLead.sender_mobile} • Source: ${activeLead.source}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {callRunning && (
                  <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-mono font-bold">
                    CALL {formatTimer(callSeconds)}
                  </span>
                )}
                <button onClick={() => triggerInAppCall(activeLead)} className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1">
                  <PhoneCall className="w-3.5 h-3.5" /> Dial
                </button>
                <button onClick={() => { setCallRunning(false); setActiveLead(null); }} className="p-1 rounded-lg hover:bg-slate-100">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {activeLead.isNew && (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Lead Source *</label>
                    <select
                      value={qualForm.source}
                      onChange={(e) => setQualForm((p) => ({ ...p, source: e.target.value }))}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white font-semibold"
                    >
                      <option value="indiamart">IndiaMART</option>
                      <option value="justdial">JustDial</option>
                      <option value="direct">Direct / Other Inquiry</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Customer Mobile Number *</label>
                    <input
                      type="tel"
                      required
                      value={qualForm.sender_mobile}
                      onChange={(e) => setQualForm((p) => ({ ...p, sender_mobile: e.target.value }))}
                      placeholder="10-digit mobile"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    />
                  </div>
                </>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Customer Name</label>
                <input value={qualForm.sender_name} onChange={(e) => setQualForm((p) => ({ ...p, sender_name: e.target.value }))} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Company / Shop Name</label>
                <input value={qualForm.sender_company} onChange={(e) => setQualForm((p) => ({ ...p, sender_company: e.target.value }))} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Region of Customer *</label>
                <input required value={qualForm.matched_region} onChange={(e) => setQualForm((p) => ({ ...p, matched_region: e.target.value }))} placeholder="e.g. East Delhi, Noida" className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Product Interested *</label>
                <input required value={qualForm.product_name} onChange={(e) => setQualForm((p) => ({ ...p, product_name: e.target.value }))} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Brand / OEM / Plain Preference</label>
                <select value={qualForm.brand_preference} onChange={(e) => setQualForm((p) => ({ ...p, brand_preference: e.target.value }))} className="w-full rounded-xl border border-slate-200 px-3 py-2 bg-white">
                  <option value="Valora Branded">Valora Branded</option>
                  <option value="OEM / Private Label">OEM / Private Label</option>
                  <option value="Plain / Unbranded">Plain / Unbranded</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Quantity Demanded</label>
                <input type="number" min="0" value={qualForm.requested_qty} onChange={(e) => setQualForm((p) => ({ ...p, requested_qty: e.target.value }))} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </div>
            </div>

            {/* Follow-up & Pricelist */}
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-center">
                <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                  <input type="checkbox" checked={qualForm.followup_requested} onChange={(e) => setQualForm((p) => ({ ...p, followup_requested: e.target.checked }))} />
                  Follow-up Requested
                </label>
                {qualForm.followup_requested && (
                  <div>
                    <input
                      type="number"
                      min="1"
                      value={qualForm.followup_days}
                      onChange={(e) => setQualForm((p) => ({ ...p, followup_days: Number(e.target.value) }))}
                      placeholder="Days (e.g. 7)"
                      className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5"
                    />
                  </div>
                )}
                <select value={qualForm.warmth} onChange={(e) => setQualForm((p) => ({ ...p, warmth: e.target.value }))} className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-semibold">
                  <option value="HOT_MATURE">Hot / Ready to Mature</option>
                  <option value="WARM">Warm / Interested</option>
                  <option value="FOLLOW_UP">Weekly / Scheduled Follow-Up</option>
                  <option value="COLD">Cold</option>
                  <option value="NOT_INTERESTED">Not Interested</option>
                </select>
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                  <input type="checkbox" checked={qualForm.pricelist_requested} onChange={(e) => setQualForm((p) => ({ ...p, pricelist_requested: e.target.checked }))} />
                  Requested Pricelist
                </label>
                <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                  <input type="checkbox" checked={qualForm.pricelist_sent} onChange={(e) => setQualForm((p) => ({ ...p, pricelist_sent: e.target.checked }))} />
                  Pricelist Sent
                </label>
              </div>
            </div>

            {/* 4-Criteria Customer Rating */}
            <div className="rounded-2xl bg-amber-50/70 border border-amber-200 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-amber-950 flex items-center gap-1">
                  <Star className="w-4 h-4 text-amber-600" /> Customer Rating (1–5)
                </span>
                <span className="font-bold px-2 py-0.5 rounded bg-white border border-amber-300">
                  {avgRank}/5 ({rankTier})
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  ['rank_turnover', 'Turnover'],
                  ['rank_experience', 'Experience'],
                  ['rank_payment_term', 'Payment Term'],
                  ['rank_behaviour', 'Behaviour'],
                ].map(([field, lbl]) => (
                  <div key={field} className="bg-white rounded-xl border border-amber-200 p-2">
                    <p className="font-semibold text-[11px] text-slate-700 mb-1">{lbl}</p>
                    <div className="flex gap-1">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setQualForm((p) => ({ ...p, [field]: s }))}
                          className={`flex-1 py-1 rounded text-[11px] font-bold ${qualForm[field] === s ? 'bg-violet-700 text-white' : 'bg-slate-100 text-slate-700'}`}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <textarea
              rows={2}
              value={qualForm.telecomm_notes}
              onChange={(e) => setQualForm((p) => ({ ...p, telecomm_notes: e.target.value }))}
              placeholder="Call summary & details to pass to Sales department..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={qualBusy}
                onClick={() => handleSaveQualification(false)}
                className="py-3 rounded-2xl bg-slate-900 text-white text-xs font-semibold"
              >
                {qualBusy ? 'Saving...' : 'Save Call / Follow-Up'}
              </button>
              <button
                type="button"
                disabled={qualBusy}
                onClick={() => handleSaveQualification(true)}
                className="py-3 rounded-2xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Send className="w-4 h-4" />
                {qualBusy ? 'Routing...' : 'Hand Over to Sales (By Region)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Nav */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 pb-safe">
        <div className="grid grid-cols-3">
          {[
            ['today', 'Follow-ups', CalendarClock],
            ['leads', 'Leads & Call', Headphones],
            ['profile', 'Profile', User],
          ].map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`py-2.5 flex flex-col items-center gap-1 text-[10px] font-semibold ${tab === key ? 'text-violet-700' : 'text-slate-500'}`}
            >
              <Icon className="w-5 h-5" />
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
