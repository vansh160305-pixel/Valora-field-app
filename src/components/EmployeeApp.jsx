import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  Gauge,
  IndianRupee,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  ScanText,
  Star,
  Store,
  Target,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  apiFetch,
  captureSingleLocation,
  runBusinessCardOCR,
  uploadCompressedImage,
} from '../lib/api.js';

const EMPTY_PRODUCT = (defaultCategory = 'Irons') => ({
  category: defaultCategory,
  skuOrModel: '',
  quantity: 10,
  brandType: 'Valora Branded',
  specifications: '',
});

const INITIAL_VISIT_FORM = (defaultCat = 'Irons') => ({
  business_name: '',
  contact_person: '',
  mobile: '',
  address: '',
  region: '',
  entity_type: 'Dealer',
  gst_number: '',
  annual_turnover: '',
  years_in_industry: '',
  other_brands: '',
  brand_interest: 'High',
  rank_turnover: 4,
  rank_experience: 4,
  rank_payment_term: 4,
  rank_behaviour: 5,
  order_value_inr: '',
  business_card_media_id: null,
  ocr_raw_text: '',
  products: [EMPTY_PRODUCT(defaultCat)],
  payment_method: 'UPI',
  payment_method_custom: '',
  terms: '',
  notes: '',
  follow_up_date: '',
  visit_outcome: 'Follow-up Required',
  lead_status: 'Contacted',
  storefront_media_id: null,
  storefront_preview: '',
  inside_shop_media_id: null,
  inside_shop_preview: '',
  is_final_deal: false,
  linked_indiamart_lead_id: '',
  photo_captured_at: '',
  photo_lat: null,
  photo_lng: null,
  photo_accuracy: null,
  gps_status: 'pending',
});

export default function EmployeeApp({ user, onLogout }) {
  const [tab, setTab] = useState('today');
  const [dash, setDash] = useState(null);
  const [visits, setVisits] = useState([]);
  const [maturity, setMaturity] = useState([]);
  const [conveyance, setConveyance] = useState({
    entries: [],
    totals: { today: 0, week: 0, month: 0, paid: 0, pending: 0 },
  });
  const [submissions, setSubmissions] = useState([]);
  const [attendanceHistory, setAttendanceHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);
  const [popupDismissed, setPopupDismissed] = useState(false);
  const [routePointsCount, setRoutePointsCount] = useState(0);
  const [routeTrackingStatus, setRouteTrackingStatus] = useState('idle'); // idle | active | denied | paused

  // Today / Punch / Submission state
  const [consentChecked, setConsentChecked] = useState(Boolean(user.consent_accepted_at));
  const [punchBusy, setPunchBusy] = useState(false);
  const [dailyAreas, setDailyAreas] = useState('');
  const [areasBusy, setAreasBusy] = useState(false);
  const [summaryNotes, setSummaryNotes] = useState('');
  const [submittingDaily, setSubmittingDaily] = useState(false);

  // Visit Form state
  const [showVisitForm, setShowVisitForm] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(null);
  const [visitBusy, setVisitBusy] = useState(false);
  const [visitForm, setVisitForm] = useState(INITIAL_VISIT_FORM('Irons'));

  // Target Form state
  const [targetBusy, setTargetBusy] = useState(false);
  const [targetForm, setTargetForm] = useState({
    employee_custom_target_inr: '',
    achieved_sales_inr: '',
    notes: '',
  });

  // Conveyance Form state
  const [convBusy, setConvBusy] = useState(false);
  const [convForm, setConvForm] = useState({
    initial_odometer: '',
    initial_odometer_media_id: null,
    initial_odometer_preview: '',
    final_odometer: '',
    final_odometer_media_id: null,
    final_odometer_preview: '',
    travel_mode: 'Bike / Fuel',
    route_description: '',
    employee_payment_ref: '',
  });
  const [completeModal, setCompleteModal] = useState(null); // open trip entry
  const [completeForm, setCompleteForm] = useState({
    final_odometer: '',
    final_odometer_media_id: null,
    final_odometer_preview: '',
    route_description: '',
  });

  // Weekly Maturity Form state
  const [matBusy, setMatBusy] = useState(false);
  const [matForm, setMatForm] = useState({
    dealer_name: '',
    product_summary: '',
    original_qty: '',
    matured_qty: '',
    agreed_value_inr: '',
    notes: '',
  });

  // Password Change state
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '' });

  function notify(message, type = 'success') {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  }

  async function loadAll() {
    setLoading(true);
    try {
      const [d, v, m, c, s, a] = await Promise.all([
        apiFetch('/api/employee/dashboard'),
        apiFetch('/api/employee/visits'),
        apiFetch('/api/employee/maturity'),
        apiFetch('/api/employee/conveyance'),
        apiFetch('/api/employee/submissions'),
        apiFetch('/api/employee/attendance'),
      ]);
      setDash(d);
      setRoutePointsCount(d.todayRoutePointsCount || 0);
      if (d.attendance?.areas_covered) {
        setDailyAreas(d.attendance.areas_covered);
      }
      setVisits(v.visits || []);
      setMaturity(m.entries || []);
      setConveyance(c);
      setSubmissions(s.submissions || []);
      setAttendanceHistory(a.attendance || []);
      if (d.todaySubmission?.summary_notes && !summaryNotes) {
        setSummaryNotes(d.todaySubmission.summary_notes);
      }
      if (d.targetState) {
        setTargetForm({
          employee_custom_target_inr:
            d.targetState.employeeCustomTarget != null ? String(d.targetState.employeeCustomTarget) : '',
          achieved_sales_inr: String(d.targetState.achievedSales || 0),
          notes: d.targetState.notes || '',
        });
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  // Shift-only route tracking (active ONLY between Punch-In and Punch-Out when enabled)
  useEffect(() => {
    const isPunchedIn = Boolean(dash?.attendance?.punch_in_at) && !dash?.attendance?.punch_out_at;
    const enabled = Boolean(dash?.routeTrackingConfig?.enabled);
    if (!isPunchedIn || !enabled || !('geolocation' in navigator)) {
      setRouteTrackingStatus('idle');
      return;
    }

    const intervalMs = Math.max(30, Number(dash?.routeTrackingConfig?.intervalSeconds || 120)) * 1000;
    let lastSentAt = 0;

    async function flushPoint(pt) {
      const queueKey = 'valora_route_queue';
      let queue = [];
      try {
        queue = JSON.parse(localStorage.getItem(queueKey) || '[]');
      } catch {
        queue = [];
      }
      if (pt) queue.push(pt);
      if (queue.length === 0) return;

      try {
        const res = await apiFetch('/api/employee/route-points', {
          method: 'POST',
          body: JSON.stringify({ points: queue }),
        });
        localStorage.removeItem(queueKey);
        if (res?.todayRoutePointsCount != null) setRoutePointsCount(res.todayRoutePointsCount);
        setRouteTrackingStatus('active');
      } catch {
        localStorage.setItem(queueKey, JSON.stringify(queue.slice(-50)));
      }
    }

    setRouteTrackingStatus('active');
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const nowMs = Date.now();
        if (nowMs - lastSentAt < intervalMs) return;
        lastSentAt = nowMs;
        flushPoint({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          recorded_at: new Date().toISOString(),
        });
      },
      (err) => {
        setRouteTrackingStatus(err.code === 1 ? 'denied' : 'paused');
      },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 15000 }
    );

    const handleOnline = () => flushPoint(null);
    window.addEventListener('online', handleOnline);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      window.removeEventListener('online', handleOnline);
    };
  }, [dash?.attendance?.punch_in_at, dash?.attendance?.punch_out_at, dash?.routeTrackingConfig?.enabled]);

  async function handlePunchIn() {
    if (!consentChecked) {
      notify('Please accept the single-capture location notice first.', 'error');
      return;
    }
    setPunchBusy(true);
    try {
      const loc = await captureSingleLocation();
      await apiFetch('/api/employee/punch-in', {
        method: 'POST',
        body: JSON.stringify({ ...loc, areas_covered: dailyAreas, acceptConsent: true }),
      });
      notify(`Punched in (${loc.gpsStatus === 'captured' ? 'GPS captured' : 'GPS ' + loc.gpsStatus})`);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setPunchBusy(false);
    }
  }

  async function handleSaveDailyAreas(e) {
    e.preventDefault();
    setAreasBusy(true);
    try {
      await apiFetch('/api/employee/daily-areas', {
        method: 'PUT',
        body: JSON.stringify({ areas_covered: dailyAreas }),
      });
      notify('Areas / districts covered today saved!');
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setAreasBusy(false);
    }
  }

  function startVisitFromQualifiedLead(lead) {
    setVisitForm((prev) => ({
      ...INITIAL_VISIT_FORM(dash?.catalog?.products?.[0] || 'Irons'),
      business_name: lead.sender_company || lead.sender_name || '',
      contact_person: lead.sender_name || '',
      mobile: lead.sender_mobile || '',
      address: lead.address || [lead.city, lead.state].filter(Boolean).join(', '),
      region: lead.matched_region || lead.city || '',
      notes: lead.telecomm_notes || lead.query_message || '',
      linked_indiamart_lead_id: String(lead.id),
    }));
    setTab('visits');
    setShowVisitForm(true);
  }

  async function handlePunchOut() {
    setPunchBusy(true);
    try {
      const loc = await captureSingleLocation();
      await apiFetch('/api/employee/punch-out', {
        method: 'POST',
        body: JSON.stringify(loc),
      });
      notify('Punched out successfully.');
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setPunchBusy(false);
    }
  }

  async function handleDailySubmit(e) {
    e.preventDefault();
    setSubmittingDaily(true);
    try {
      const res = await apiFetch('/api/employee/submissions', {
        method: 'POST',
        body: JSON.stringify({ summary_notes: summaryNotes }),
      });
      notify(`Daily submission saved! Receipt: ${res.submission.receipt_code}`);
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSubmittingDaily(false);
    }
  }

  async function handleBusinessCardUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setOcrProgress(5);
      const [{ mediaId }, parsed] = await Promise.all([
        uploadCompressedImage(file, 'business_card'),
        runBusinessCardOCR(file, (pct) => setOcrProgress(pct)),
      ]);
      setVisitForm((prev) => ({
        ...prev,
        business_card_media_id: mediaId,
        business_name: parsed.business_name || prev.business_name,
        contact_person: parsed.contact_person || prev.contact_person,
        mobile: parsed.mobile || prev.mobile,
        address: parsed.address || prev.address,
        region: parsed.region || prev.region,
        ocr_raw_text: parsed.ocr_raw_text || '',
      }));
      notify('Business card scanned! Verify & edit extracted fields if needed.');
    } catch (err) {
      notify(`OCR/Upload error: ${err.message}`, 'error');
    } finally {
      setOcrProgress(null);
    }
  }

  async function handleStorefrontUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setVisitBusy(true);
    try {
      const [uploaded, loc] = await Promise.all([
        uploadCompressedImage(file, 'storefront'),
        captureSingleLocation(),
      ]);
      setVisitForm((prev) => ({
        ...prev,
        storefront_media_id: uploaded.mediaId,
        storefront_preview: uploaded.dataUrl,
        photo_captured_at: new Date().toISOString(),
        photo_lat: loc.lat,
        photo_lng: loc.lng,
        photo_accuracy: loc.accuracy,
        gps_status: loc.gpsStatus,
      }));
      notify(
        loc.gpsStatus === 'captured'
          ? `Storefront photo captured with GPS (±${Math.round(loc.accuracy || 0)}m)`
          : 'Storefront photo saved. GPS unavailable/denied — flagged for owner fallback review.'
      );
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setVisitBusy(false);
    }
  }

  async function handleInsideShopUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setVisitBusy(true);
    try {
      const uploaded = await uploadCompressedImage(file, 'inside_shop');
      setVisitForm((prev) => ({
        ...prev,
        inside_shop_media_id: uploaded.mediaId,
        inside_shop_preview: uploaded.dataUrl,
      }));
      notify('Inside shop / office photo attached.');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setVisitBusy(false);
    }
  }

  async function handleCreateVisit(e) {
    e.preventDefault();
    if (!visitForm.storefront_media_id) {
      notify('Outside shop (storefront) photo is mandatory.', 'error');
      return;
    }
    if (!visitForm.inside_shop_media_id) {
      notify('Inside shop / office photo is mandatory.', 'error');
      return;
    }
    setVisitBusy(true);
    try {
      await apiFetch('/api/employee/visits', {
        method: 'POST',
        body: JSON.stringify(visitForm),
      });
      notify(
        visitForm.is_final_deal || visitForm.visit_outcome === 'Order Confirmed' || visitForm.lead_status === 'Won'
          ? 'Final Deal saved, closed & marked as Matured Deal!'
          : 'Dealer visit saved!'
      );
      setShowVisitForm(false);
      setVisitForm(INITIAL_VISIT_FORM(dash?.catalog?.products?.[0] || 'Irons'));
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setVisitBusy(false);
    }
  }

  async function handleSaveTarget(e) {
    e.preventDefault();
    setTargetBusy(true);
    try {
      await apiFetch('/api/employee/target', {
        method: 'PUT',
        body: JSON.stringify({
          employee_custom_target_inr:
            targetForm.employee_custom_target_inr === '' ? null : Number(targetForm.employee_custom_target_inr),
          achieved_sales_inr: Number(targetForm.achieved_sales_inr || 0),
          notes: targetForm.notes,
        }),
      });
      notify('Monthly sales target & progress updated!');
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setTargetBusy(false);
    }
  }

  async function handleInitialOdoPhotoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setConvBusy(true);
    try {
      const uploaded = await uploadCompressedImage(file, 'initial_odometer');
      setConvForm((p) => ({ ...p, initial_odometer_media_id: uploaded.mediaId, initial_odometer_preview: uploaded.dataUrl }));
      notify('Initial odometer photo attached.');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setConvBusy(false);
    }
  }

  async function handleFinalOdoPhotoUpload(e, forModal = false) {
    const file = e.target.files?.[0];
    if (!file) return;
    setConvBusy(true);
    try {
      const uploaded = await uploadCompressedImage(file, 'final_odometer');
      if (forModal) {
        setCompleteForm((p) => ({ ...p, final_odometer_media_id: uploaded.mediaId, final_odometer_preview: uploaded.dataUrl }));
      } else {
        setConvForm((p) => ({ ...p, final_odometer_media_id: uploaded.mediaId, final_odometer_preview: uploaded.dataUrl }));
      }
      notify('End-of-day odometer photo attached.');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setConvBusy(false);
    }
  }

  async function handleAddConveyance(e) {
    e.preventDefault();
    if (!convForm.initial_odometer_media_id) {
      notify('Photo of initial odometer reading is mandatory.', 'error');
      return;
    }
    if (convForm.final_odometer !== '' && !convForm.final_odometer_media_id) {
      notify('Photo of end-of-day odometer reading is mandatory when entering final reading.', 'error');
      return;
    }
    setConvBusy(true);
    try {
      await apiFetch('/api/employee/conveyance', {
        method: 'POST',
        body: JSON.stringify({
          initial_odometer: Number(convForm.initial_odometer),
          initial_odometer_media_id: convForm.initial_odometer_media_id,
          final_odometer: convForm.final_odometer === '' ? null : Number(convForm.final_odometer),
          final_odometer_media_id: convForm.final_odometer_media_id,
          travel_mode: convForm.travel_mode,
          route_description: convForm.route_description,
          employee_payment_ref: convForm.employee_payment_ref,
        }),
      });
      notify(
        convForm.final_odometer === ''
          ? 'Morning trip started! Upload end-of-day odometer photo before punching out.'
          : 'Daily conveyance recorded with both odometer photos!'
      );
      setConvForm({
        initial_odometer: '',
        initial_odometer_media_id: null,
        initial_odometer_preview: '',
        final_odometer: '',
        final_odometer_media_id: null,
        final_odometer_preview: '',
        travel_mode: 'Bike / Fuel',
        route_description: '',
        employee_payment_ref: '',
      });
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setConvBusy(false);
    }
  }

  async function handleCompleteTrip(e) {
    e.preventDefault();
    if (!completeForm.final_odometer_media_id) {
      notify('End-of-day odometer photo is mandatory.', 'error');
      return;
    }
    setConvBusy(true);
    try {
      await apiFetch(`/api/employee/conveyance/${completeModal.id}/complete`, {
        method: 'PATCH',
        body: JSON.stringify({
          final_odometer: Number(completeForm.final_odometer),
          final_odometer_media_id: completeForm.final_odometer_media_id,
          route_description: completeForm.route_description,
        }),
      });
      notify('End-of-day odometer submitted! You are now cleared to punch out.');
      setCompleteModal(null);
      setCompleteForm({ final_odometer: '', final_odometer_media_id: null, final_odometer_preview: '', route_description: '' });
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setConvBusy(false);
    }
  }

  async function handleAddMaturity(e) {
    e.preventDefault();
    setMatBusy(true);
    try {
      await apiFetch('/api/employee/maturity', {
        method: 'POST',
        body: JSON.stringify(matForm),
      });
      notify('Weekly lead maturity registered!');
      setMatForm({
        dealer_name: '',
        product_summary: '',
        original_qty: '',
        matured_qty: '',
        agreed_value_inr: '',
        notes: '',
      });
      await loadAll();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setMatBusy(false);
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

  const productOptions = dash?.catalog?.products || ['TVs', 'Coolers', 'Washing Machines', 'Geysers', 'Irons'];
  const paymentOptions = dash?.catalog?.paymentMethods || ['Cash', 'UPI', 'NEFT / RTGS', 'Cheque', 'Credit Terms'];
  const outcomeOptions = dash?.catalog?.visitOutcomes || [
    'Order Confirmed',
    'Quotation Sent',
    'Follow-up Required',
    'Sample Requested',
    'Not Interested',
    'Other',
  ];
  const leadStatusOptions = dash?.catalog?.leadStatuses || ['New', 'Contacted', 'Qualified', 'Negotiation', 'Won', 'Lost'];

  const ratePerKm = Number(dash?.conveyanceConfig?.ratePerKm ?? 2.5);
  const initOdoNum = Number(convForm.initial_odometer);
  const finalOdoNum = Number(convForm.final_odometer);
  const computedDistanceKm =
    convForm.initial_odometer !== '' &&
    convForm.final_odometer !== '' &&
    Number.isFinite(initOdoNum) &&
    Number.isFinite(finalOdoNum) &&
    finalOdoNum >= initOdoNum
      ? Math.round((finalOdoNum - initOdoNum) * 100) / 100
      : 0;
  const computedConvAmount = Math.round(computedDistanceKm * ratePerKm * 100) / 100;

  const avgVisitRank =
    Math.round(
      ((Number(visitForm.rank_turnover) +
        Number(visitForm.rank_experience) +
        Number(visitForm.rank_payment_term) +
        Number(visitForm.rank_behaviour)) /
        4) *
        100
    ) / 100;
  const rankTier = avgVisitRank >= 4.0 ? 'Tier A' : avgVisitRank >= 2.8 ? 'Tier B' : 'Tier C';

  const maturityPreviewPct =
    Number(matForm.original_qty) > 0 && matForm.matured_qty !== ''
      ? Math.round((Number(matForm.matured_qty) / Number(matForm.original_qty)) * 1000) / 10
      : null;

  const targetState = dash?.targetState;

  return (
    <div className="min-h-screen bg-slate-50 pb-24 sm:pb-8">
      {/* 1-Week Month-End Target Shortage Popup Notification */}
      {targetState?.showReminderPopup && !popupDismissed && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border-2 border-amber-400 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="w-11 h-11 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <button
                onClick={() => setPopupDismissed(true)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Month-End Sales Target Reminder</h3>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Only <strong>{targetState.daysRemainingInMonth} day(s)</strong> remaining in{' '}
                <strong>{targetState.monthKey}</strong>! You are currently short by{' '}
                <strong className="text-rose-600">₹{targetState.remainingToTarget.toLocaleString('en-IN')}</strong>{' '}
                against your effective target of{' '}
                <strong>₹{targetState.effectiveTarget.toLocaleString('en-IN')}</strong> ({targetState.achievementPct}% achieved).
              </p>
              <p className="text-[11px] text-amber-800 bg-amber-50 rounded-xl p-2.5 mt-2.5">
                Any shortfall at month-end automatically carries forward into next month&apos;s target.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => {
                  setPopupDismissed(true);
                  setTab('targets');
                }}
                className="flex-1 py-2.5 rounded-xl bg-violet-700 text-white text-xs font-semibold"
              >
                View Target
              </button>
              <button
                onClick={() => setPopupDismissed(true)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/valora-logo.png"
              alt="Valora"
              className="w-9 h-9 rounded-xl object-contain bg-white border border-slate-100 p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="text-sm font-bold text-slate-900 truncate">{user.name}</h1>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">SALES</span>
                {user.is_demo && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">DEMO</span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                Regions: {user.assigned_regions?.length ? user.assigned_regions.join(', ') : 'Unassigned'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={loadAll}
              className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={onLogout}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>

        {/* Desktop/Tablet Navigation (IndiaMART removed) */}
        <div className="hidden sm:flex max-w-4xl mx-auto px-4 gap-1 pb-2">
          {[
            ['today', 'Today'],
            ['visits', `Visits (${visits.length})`],
            ['targets', 'Targets & Maturity'],
            ['conveyance', 'Conveyance'],
            ['receipts', 'Receipts & Profile'],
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
          <div
            className={`rounded-2xl px-4 py-3 shadow-lg text-xs font-semibold text-white ${
              toast.type === 'error' ? 'bg-rose-600' : 'bg-emerald-600'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}

      <main className="max-w-4xl mx-auto px-4 pt-4 space-y-4">
        {/* ---------------- TODAY TAB ---------------- */}
        {tab === 'today' && (
          <>
            {!user.consent_accepted_at && (
              <div className="rounded-2xl bg-violet-50 border border-violet-200 p-4 text-xs text-violet-950 space-y-2">
                <p className="font-bold flex items-center gap-1.5">
                  <Navigation className="w-4 h-4 text-violet-700" />
                  Location Privacy Notice (No Continuous Tracking)
                </p>
                <p className="text-violet-800 leading-relaxed">
                  {dash?.gpsConsentNotice ||
                    'Location is captured ONLY once at punch-in, punch-out, and storefront photo capture. No continuous background tracking is performed.'}
                </p>
                <label className="flex items-center gap-2 pt-1 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={consentChecked}
                    onChange={(e) => setConsentChecked(e.target.checked)}
                    className="w-4 h-4 rounded accent-violet-700"
                  />
                  I understand and consent to one-time location capture at punch & storefront photos.
                </label>
              </div>
            )}

            {/* Attendance Punch Card */}
            <section className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-slate-500">Today (IST) • {dash?.todayIST || '...'}</p>
                  <h2 className="text-lg font-bold text-slate-900 mt-0.5">Daily Attendance</h2>
                </div>
                {dash?.attendance ? (
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold ${
                      dash.attendance.status === 'PRESENT' || dash.attendance.status === 'CORRECTED_PRESENT'
                        ? 'bg-emerald-100 text-emerald-800'
                        : dash.attendance.status === 'LATE'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {dash.attendance.status}
                  </span>
                ) : (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-600">
                    NOT PUNCHED IN
                  </span>
                )}
              </div>

              {dash?.attendance?.punch_in_at && (
                <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 rounded-2xl p-3">
                  <div>
                    <p className="text-slate-500">Punch-In Time</p>
                    <p className="font-bold text-slate-900">{dash.attendance.punch_in_at.slice(11, 19)} IST</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      GPS: {dash.attendance.punch_in_gps_status}
                      {dash.attendance.punch_in_accuracy ? ` (±${Math.round(dash.attendance.punch_in_accuracy)}m)` : ''}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Punch-Out Time</p>
                    <p className="font-bold text-slate-900">
                      {dash.attendance.punch_out_at ? `${dash.attendance.punch_out_at.slice(11, 19)} IST` : 'Pending'}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <button
                  onClick={handlePunchIn}
                  disabled={punchBusy || Boolean(dash?.attendance?.punch_in_at)}
                  className="py-3.5 px-4 rounded-2xl bg-violet-700 hover:bg-violet-800 text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  <Clock className="w-4 h-4" />
                  {dash?.attendance?.punch_in_at ? 'Punched In' : 'Punch In'}
                </button>
                <button
                  onClick={handlePunchOut}
                  disabled={
                    punchBusy ||
                    !dash?.attendance?.punch_in_at ||
                    Boolean(dash?.attendance?.punch_out_at) ||
                    !dash?.punchOutRequirements?.ready
                  }
                  className="py-3.5 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {dash?.attendance?.punch_out_at ? 'Punched Out' : 'Punch Out'}
                </button>
              </div>
              {dash?.attendance?.punch_in_at && !dash?.attendance?.punch_out_at && !dash?.punchOutRequirements?.ready && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold">Mandatory Before Punch-Out:</p>
                    <p className="text-[11px]">
                      Initial Odometer Photo: {dash?.punchOutRequirements?.hasInitialPhoto ? '✓ Uploaded' : 'Missing'} • End-of-Day Odometer Photo: {dash?.punchOutRequirements?.hasFinalPhoto ? '✓ Uploaded' : 'Missing'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('conveyance')}
                    className="px-3 py-1.5 rounded-xl bg-amber-600 text-white font-semibold text-[11px]"
                  >
                    Upload in Conveyance
                  </button>
                </div>
              )}
              {dash?.attendance?.punch_in_at && !dash?.attendance?.punch_out_at && dash?.routeTrackingConfig?.enabled && (
                <div className="rounded-2xl bg-violet-50 border border-violet-200 px-3.5 py-2.5 text-xs text-violet-900 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-bold flex items-center gap-1.5">
                      <Navigation className="w-3.5 h-3.5 text-violet-700" />
                      Shift Route Tracking: {routeTrackingStatus === 'denied' ? 'GPS Permission Denied' : 'Active'}
                    </p>
                    <p className="text-[11px] text-violet-700">
                      {routePointsCount} GPS point(s) logged today. Keep app open while travelling for accurate path verification; stops automatically on Punch-Out.
                    </p>
                  </div>
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Scheduled cutoff: {dash?.schedule?.cutoffTime || '10:30'} IST. Scheduled workdays without punch-in are marked absent after cutoff (Sundays + 1 monthly leave allowed; owner can correct with audit reason).
              </p>

              {/* Districts / Areas Covered Today (Auto-filled from GPS + Editable) */}
              <form onSubmit={handleSaveDailyAreas} className="pt-3 border-t border-slate-100 space-y-2">
                <label className="block text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-violet-700" />
                  Districts / Areas Covering Today (Auto-detected from GPS or edit manually)
                </label>
                <div className="flex gap-2">
                  <input
                    value={dailyAreas}
                    onChange={(e) => setDailyAreas(e.target.value)}
                    placeholder="e.g. Laxmi Nagar, East Delhi, Noida Sec 18"
                    className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:bg-white"
                  />
                  <button
                    type="submit"
                    disabled={areasBusy || !dash?.attendance?.punch_in_at}
                    className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold disabled:opacity-45 shrink-0"
                  >
                    {areasBusy ? 'Saving...' : 'Save Areas'}
                  </button>
                </div>
              </form>
            </section>

            {/* Telecomm-Qualified Handed-Over Leads for Your Region */}
            {(dash?.handedOverLeads || []).length > 0 && (
              <section className="bg-white rounded-3xl border border-violet-200 shadow-sm p-5 space-y-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Qualified Leads Assigned by Telecomm ({dash.handedOverLeads.length})
                  </h2>
                  <p className="text-xs text-slate-500">Warm / matured leads matched to your region</p>
                </div>
                <div className="space-y-2.5">
                  {dash.handedOverLeads.map((l) => (
                    <div key={l.id} className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-sm text-slate-900">
                            {l.sender_company || l.sender_name}
                            {l.overall_rank_score != null ? ` (★ ${l.overall_rank_score}/5 • ${l.dealer_tier})` : ''}
                          </p>
                          <p className="text-slate-600">
                            {l.sender_name} • Region: <strong>{l.matched_region || l.city}</strong>
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 font-bold text-[10px]">
                          {l.outreach_status}
                        </span>
                      </div>
                      <p className="text-slate-700">
                        Product: <strong>{l.product_name}</strong> ({l.brand_preference || 'Valora Branded'}) • Qty: <strong>{l.requested_qty || '—'}</strong>
                        {l.pricelist_requested ? (l.pricelist_sent ? ' • Pricelist Sent ✓' : ' • Pricelist Requested') : ''}
                      </p>
                      {l.telecomm_notes && <p className="text-slate-500">Telecomm Note: {l.telecomm_notes}</p>}
                      <div className="flex flex-wrap gap-2">
                        {l.sender_mobile && (
                          <a href={`tel:${l.sender_mobile}`} className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold inline-flex items-center gap-1">
                            <Phone className="w-3.5 h-3.5" /> {l.sender_mobile}
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => startVisitFromQualifiedLead(l)}
                          className="px-3 py-1.5 rounded-xl bg-violet-700 text-white font-semibold inline-flex items-center gap-1"
                        >
                          <MapPin className="w-3.5 h-3.5" /> Log Field Visit
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Quick Stats */}
            <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-semibold text-slate-500">Today&apos;s Visits</p>
                <p className="text-2xl font-bold text-slate-900 mt-1">{dash?.todayVisits?.length || 0}</p>
              </div>
              <div
                onClick={() => setTab('targets')}
                className="bg-white rounded-2xl border border-slate-200 p-4 cursor-pointer hover:border-violet-300"
              >
                <p className="text-[11px] font-semibold text-slate-500">Monthly Target</p>
                <p className="text-xl font-bold text-violet-700 mt-1">
                  {targetState?.achievementPct ?? 0}%
                </p>
                <p className="text-[11px] text-slate-500 truncate">
                  ₹{(targetState?.achievedSales || 0).toLocaleString('en-IN')} / ₹{(targetState?.effectiveTarget || 0).toLocaleString('en-IN')}
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-semibold text-slate-500">Week Conveyance</p>
                <p className="text-2xl font-bold text-slate-900 mt-1">₹{dash?.conveyanceSummary?.week || 0}</p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-semibold text-slate-500">Month Conveyance</p>
                <p className="text-2xl font-bold text-emerald-700 mt-1">₹{dash?.conveyanceSummary?.month || 0}</p>
              </div>
            </section>

            {/* Daily Wrap-up Submission */}
            <section className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ClipboardCheck className="w-5 h-5 text-violet-700" />
                  Daily Submission & Receipt
                </h2>
                {dash?.todaySubmission && (
                  <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                    {dash.todaySubmission.receipt_code}
                  </span>
                )}
              </div>
              <form onSubmit={handleDailySubmit} className="space-y-3">
                <textarea
                  rows={2}
                  value={summaryNotes}
                  onChange={(e) => setSummaryNotes(e.target.value)}
                  placeholder="End-of-day field summary notes, blockers, key dealer feedback..."
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none focus:bg-white focus:border-violet-500"
                />
                <button
                  type="submit"
                  disabled={submittingDaily}
                  className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm"
                >
                  {submittingDaily
                    ? 'Submitting...'
                    : dash?.todaySubmission
                      ? 'Update Daily Submission Receipt'
                      : `Submit Daily Report (${dash?.todayVisits?.length || 0} Visits, ₹${dash?.conveyanceSummary?.today || 0})`}
                </button>
              </form>
            </section>
          </>
        )}

        {/* ---------------- VISITS TAB ---------------- */}
        {tab === 'visits' && (
          <>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Dealer / Distributor Visits</h2>
              <button
                onClick={() => setShowVisitForm((v) => !v)}
                className="px-4 py-2.5 rounded-2xl bg-violet-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm"
              >
                <Plus className="w-4 h-4" />
                {showVisitForm ? 'Close Form' : 'New Visit'}
              </button>
            </div>

            {showVisitForm && (
              <form onSubmit={handleCreateVisit} className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-5">
                {/* Business Card OCR */}
                <div className="rounded-2xl bg-violet-50 border border-violet-200 p-4 space-y-2.5">
                  <div>
                    <p className="text-xs font-bold text-violet-950 flex items-center gap-1.5">
                      <ScanText className="w-4 h-4 text-violet-700" />
                      Business Card Photo + Auto OCR (Optional)
                    </p>
                    <p className="text-[11px] text-violet-700">Extracts Business Name, Contact, Mobile & Region into editable fields below.</p>
                  </div>
                  <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-violet-300 text-violet-800 text-xs font-semibold cursor-pointer hover:bg-violet-100">
                    <Camera className="w-4 h-4" />
                    {ocrProgress != null ? `Scanning Card (${ocrProgress}%)...` : 'Scan / Upload Business Card'}
                    <input type="file" accept="image/*" capture="environment" onChange={handleBusinessCardUpload} className="hidden" />
                  </label>
                </div>

                {/* Editable Dealer Info */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Business / Shop Name *</label>
                    <input
                      required
                      value={visitForm.business_name}
                      onChange={(e) => setVisitForm((p) => ({ ...p, business_name: e.target.value }))}
                      placeholder="e.g. Sharma Electronics"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Dealer or Distributor *</label>
                    <select
                      required
                      value={visitForm.entity_type}
                      onChange={(e) => setVisitForm((p) => ({ ...p, entity_type: e.target.value }))}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white"
                    >
                      <option value="Dealer">Dealer</option>
                      <option value="Distributor">Distributor</option>
                      <option value="Wholesaler">Wholesaler</option>
                      <option value="Retailer">Retailer</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Contact Person</label>
                    <input
                      value={visitForm.contact_person}
                      onChange={(e) => setVisitForm((p) => ({ ...p, contact_person: e.target.value }))}
                      placeholder="Owner / Buyer name"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number</label>
                    <input
                      type="tel"
                      value={visitForm.mobile}
                      onChange={(e) => setVisitForm((p) => ({ ...p, mobile: e.target.value }))}
                      placeholder="10-digit mobile"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Region / Market</label>
                    <input
                      value={visitForm.region}
                      onChange={(e) => setVisitForm((p) => ({ ...p, region: e.target.value }))}
                      placeholder="e.g. East Delhi, Noida"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Full Address</label>
                    <input
                      value={visitForm.address}
                      onChange={(e) => setVisitForm((p) => ({ ...p, address: e.target.value }))}
                      placeholder="Shop no, market, city"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                </div>

                {/* Mandatory Dealer Business Profile */}
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                  <p className="text-xs font-bold text-slate-800">Mandatory Business & Brand Profile *</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">GST Detail / GSTIN *</label>
                      <input
                        required
                        value={visitForm.gst_number}
                        onChange={(e) => setVisitForm((p) => ({ ...p, gst_number: e.target.value }))}
                        placeholder="e.g. 07ABCDE1234F1Z5 or Unregistered"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Total Annual Turnover *</label>
                      <input
                        required
                        value={visitForm.annual_turnover}
                        onChange={(e) => setVisitForm((p) => ({ ...p, annual_turnover: e.target.value }))}
                        placeholder="e.g. ₹80 Lakhs / ₹2 Cr"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Years in Industry *</label>
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        required
                        value={visitForm.years_in_industry}
                        onChange={(e) => setVisitForm((p) => ({ ...p, years_in_industry: e.target.value }))}
                        placeholder="e.g. 8"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Interest Towards Valora Brand *</label>
                      <select
                        required
                        value={visitForm.brand_interest}
                        onChange={(e) => setVisitForm((p) => ({ ...p, brand_interest: e.target.value }))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      >
                        <option value="High">High Interest</option>
                        <option value="Medium">Medium Interest</option>
                        <option value="Low">Low Interest</option>
                        <option value="Not Interested">Not Interested</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Other Brands Working With *</label>
                    <input
                      required
                      value={visitForm.other_brands}
                      onChange={(e) => setVisitForm((p) => ({ ...p, other_brands: e.target.value }))}
                      placeholder="e.g. Bajaj, Usha, Orient, Crompton, Symphony"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                {/* Dealer / Distributor Ranking (1 to 5) */}
                <div className="rounded-2xl bg-amber-50/70 border border-amber-200 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                      <Star className="w-4 h-4 text-amber-600" />
                      Dealer / Distributor Ranking (1 = Lowest, 5 = Best)
                    </p>
                    <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-white border border-amber-300 text-amber-900">
                      Score: {avgVisitRank}/5 ({rankTier})
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {[
                      ['rank_turnover', 'Annual Turnover Rating'],
                      ['rank_experience', 'Industry Experience Rating'],
                      ['rank_payment_term', 'Payment Terms (5=All Cash, 1=Long Credit)'],
                      ['rank_behaviour', 'Behaviour Towards Employee'],
                    ].map(([field, label]) => (
                      <div key={field} className="bg-white rounded-xl border border-amber-200 p-2.5 space-y-1.5">
                        <p className="font-semibold text-slate-700">{label}</p>
                        <div className="flex gap-1.5">
                          {[1, 2, 3, 4, 5].map((score) => (
                            <button
                              key={score}
                              type="button"
                              onClick={() => setVisitForm((p) => ({ ...p, [field]: score }))}
                              className={`flex-1 py-1.5 rounded-lg font-bold transition ${
                                visitForm[field] === score
                                  ? 'bg-violet-700 text-white'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              }`}
                            >
                              {score}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Products of Interest */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-800">Products of Interest & SKU Quantity</label>
                    <button
                      type="button"
                      onClick={() =>
                        setVisitForm((p) => ({
                          ...p,
                          products: [...p.products, EMPTY_PRODUCT(productOptions[0])],
                        }))
                      }
                      className="text-xs font-semibold text-violet-700 flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Product
                    </button>
                  </div>

                  {visitForm.products.map((prod, idx) => (
                    <div key={idx} className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <select
                          value={prod.category}
                          onChange={(e) => {
                            const next = [...visitForm.products];
                            next[idx] = { ...next[idx], category: e.target.value };
                            setVisitForm((p) => ({ ...p, products: next }));
                          }}
                          className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold"
                        >
                          {productOptions.map((opt) => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>
                        <input
                          value={prod.skuOrModel}
                          onChange={(e) => {
                            const next = [...visitForm.products];
                            next[idx] = { ...next[idx], skuOrModel: e.target.value };
                            setVisitForm((p) => ({ ...p, products: next }));
                          }}
                          placeholder="SKU / Model"
                          className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs"
                        />
                        <input
                          type="number"
                          min="1"
                          value={prod.quantity}
                          onChange={(e) => {
                            const next = [...visitForm.products];
                            next[idx] = { ...next[idx], quantity: Number(e.target.value) };
                            setVisitForm((p) => ({ ...p, products: next }));
                          }}
                          placeholder="Qty"
                          className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs"
                        />
                        <select
                          value={prod.brandType}
                          onChange={(e) => {
                            const next = [...visitForm.products];
                            next[idx] = { ...next[idx], brandType: e.target.value };
                            setVisitForm((p) => ({ ...p, products: next }));
                          }}
                          className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs"
                        >
                          <option value="Valora Branded">Valora Branded</option>
                          <option value="Unbranded / Private Label">Unbranded / Private Label</option>
                        </select>
                      </div>
                      <div className="flex gap-2 items-center">
                        <input
                          value={prod.specifications}
                          onChange={(e) => {
                            const next = [...visitForm.products];
                            next[idx] = { ...next[idx], specifications: e.target.value };
                            setVisitForm((p) => ({ ...p, products: next }));
                          }}
                          placeholder="Specifications (wattage, size, soleplate, packaging...)"
                          className="flex-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs"
                        />
                        {visitForm.products.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setVisitForm((p) => ({
                                ...p,
                                products: p.products.filter((_, i) => i !== idx),
                              }))
                            }
                            className="p-2 text-rose-600 hover:bg-rose-50 rounded-lg"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Payment Method + Custom Payment Field + Order Value */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Method</label>
                    <select
                      value={visitForm.payment_method}
                      onChange={(e) => setVisitForm((p) => ({ ...p, payment_method: e.target.value }))}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white"
                    >
                      {paymentOptions.map((pm) => (
                        <option key={pm} value={pm}>{pm}</option>
                      ))}
                      <option value="Custom">Custom Payment Method</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Custom Payment Method / Details
                    </label>
                    <input
                      value={visitForm.payment_method_custom}
                      onChange={(e) => setVisitForm((p) => ({ ...p, payment_method_custom: e.target.value }))}
                      placeholder="e.g. All cash / 30% advance + PDC"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Order / Deal Value (₹)</label>
                    <input
                      type="number"
                      min="0"
                      value={visitForm.order_value_inr}
                      onChange={(e) => setVisitForm((p) => ({ ...p, order_value_inr: e.target.value }))}
                      placeholder="e.g. 45000"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                </div>

                {/* Commercials & Outcome */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                  <label className="flex items-center gap-2 text-xs font-bold text-emerald-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(
                        visitForm.is_final_deal ||
                          visitForm.visit_outcome === 'Order Confirmed' ||
                          visitForm.lead_status === 'Won'
                      )}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setVisitForm((p) => ({
                          ...p,
                          is_final_deal: checked,
                          visit_outcome: checked ? 'Order Confirmed' : 'Follow-up Required',
                          lead_status: checked ? 'Won' : 'Contacted',
                          follow_up_date: checked ? '' : p.follow_up_date,
                        }));
                      }}
                      className="w-4 h-4 rounded accent-emerald-600"
                    />
                    Final Deal Confirmed (closes follow-up &amp; marks Closed + Matured Deal immediately)
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Visit Outcome</label>
                      <select
                        value={visitForm.visit_outcome}
                        onChange={(e) => {
                          const val = e.target.value;
                          const final = val === 'Order Confirmed';
                          setVisitForm((p) => ({
                            ...p,
                            visit_outcome: val,
                            is_final_deal: final || p.lead_status === 'Won',
                            lead_status: final ? 'Won' : p.lead_status,
                            follow_up_date: final ? '' : p.follow_up_date,
                          }));
                        }}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white"
                      >
                        {outcomeOptions.map((o) => (
                          <option key={o} value={o}>{o}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Lead Status</label>
                      <select
                        value={visitForm.lead_status}
                        onChange={(e) => {
                          const val = e.target.value;
                          const final = val === 'Won';
                          setVisitForm((p) => ({
                            ...p,
                            lead_status: val,
                            is_final_deal: final || p.visit_outcome === 'Order Confirmed',
                            visit_outcome: final ? 'Order Confirmed' : p.visit_outcome,
                            follow_up_date: final ? '' : p.follow_up_date,
                          }));
                        }}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white"
                      >
                        {leadStatusOptions.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    {visitForm.is_final_deal ||
                    visitForm.visit_outcome === 'Order Confirmed' ||
                    visitForm.lead_status === 'Won' ? (
                      <div className="rounded-xl bg-emerald-100 border border-emerald-300 px-3 py-2.5 text-xs font-bold text-emerald-900 flex items-center">
                        Closed &amp; Matured Deal — No follow-up needed ✓
                      </div>
                    ) : (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Follow-Up Date</label>
                        <input
                          type="date"
                          value={visitForm.follow_up_date}
                          onChange={(e) => setVisitForm((p) => ({ ...p, follow_up_date: e.target.value }))}
                          className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white"
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    value={visitForm.terms}
                    onChange={(e) => setVisitForm((p) => ({ ...p, terms: e.target.value }))}
                    placeholder="Delivery / Discount / Warranty terms"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                  <input
                    value={visitForm.notes}
                    onChange={(e) => setVisitForm((p) => ({ ...p, notes: e.target.value }))}
                    placeholder="Visit notes"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                </div>

                {/* Mandatory 2 Shop Photos: Outside Shop + Inside Shop/Office */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-2xl border-2 border-dashed border-violet-300 bg-violet-50/50 p-4 space-y-2.5">
                    <div>
                      <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <Store className="w-4 h-4 text-violet-700" />
                        1. Outside Shop Photo (Geotagged) *
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Captures storefront + GPS coordinates &amp; timestamp.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-700 text-white text-xs font-semibold cursor-pointer hover:bg-violet-800">
                      <Camera className="w-4 h-4" />
                      {visitForm.storefront_media_id ? 'Retake Outside Photo' : 'Capture Outside Shop'}
                      <input type="file" accept="image/*" capture="environment" onChange={handleStorefrontUpload} className="hidden" />
                    </label>
                    {visitForm.storefront_preview && (
                      <div className="flex items-center gap-3 pt-1">
                        <img src={visitForm.storefront_preview} alt="Outside shop" className="w-16 h-16 rounded-xl object-cover border border-slate-200" />
                        <div className="text-[11px] text-slate-700 space-y-0.5">
                          <p className="font-semibold">
                            GPS: {visitForm.gps_status === 'captured' ? 'Captured ✓' : `${visitForm.gps_status} (Review)`}
                          </p>
                          {visitForm.photo_lat != null && (
                            <p>{visitForm.photo_lat.toFixed(4)}, {visitForm.photo_lng.toFixed(4)}</p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border-2 border-dashed border-violet-300 bg-violet-50/50 p-4 space-y-2.5">
                    <div>
                      <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <Camera className="w-4 h-4 text-violet-700" />
                        2. Inside Shop / Office Photo *
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Mandatory interior photo of the shop or office.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold cursor-pointer hover:bg-slate-800">
                      <Camera className="w-4 h-4" />
                      {visitForm.inside_shop_media_id ? 'Retake Inside Photo' : 'Capture Inside Shop'}
                      <input type="file" accept="image/*" capture="environment" onChange={handleInsideShopUpload} className="hidden" />
                    </label>
                    {visitForm.inside_shop_preview && (
                      <div className="flex items-center gap-3 pt-1">
                        <img src={visitForm.inside_shop_preview} alt="Inside shop" className="w-16 h-16 rounded-xl object-cover border border-slate-200" />
                        <p className="text-[11px] font-semibold text-emerald-700">Inside photo attached ✓</p>
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={visitBusy}
                  className="w-full py-3.5 rounded-2xl bg-violet-700 hover:bg-violet-800 text-white font-semibold text-sm disabled:opacity-50"
                >
                  {visitBusy ? 'Saving Visit...' : 'Save Dealer Visit'}
                </button>
              </form>
            )}

            {/* Existing Visits List */}
            <div className="space-y-3">
              {visits.length === 0 ? (
                <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center text-sm text-slate-500">
                  No dealer visits logged yet. Tap &quot;New Visit&quot; to record your first storefront visit.
                </div>
              ) : (
                visits.map((v) => (
                  <div key={v.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-slate-900 text-sm">{v.business_name}</h3>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-violet-100 text-violet-800 font-bold">
                            {v.entity_type || 'Dealer'}
                          </span>
                          {v.overall_rank_score != null && (
                            <span className="text-[10px] px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                              ★ {v.overall_rank_score}/5 ({v.dealer_tier})
                            </span>
                          )}
                          {v.deal_closed ? (
                            <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                              CLOSED &amp; MATURED
                            </span>
                          ) : null}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {v.contact_person || 'No contact'} • {v.mobile || 'No phone'} • GST: {v.gst_number || '—'} • {v.years_in_industry ?? '—'} yrs
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Turnover: {v.annual_turnover || '—'} • Brands: {v.other_brands || '—'} • Valora Interest: {v.brand_interest || '—'}
                        </p>
                      </div>
                      <span
                        className={`text-[10px] px-2.5 py-1 rounded-full font-bold shrink-0 ${
                          v.gps_verification_status === 'VERIFIED' || v.gps_verification_status === 'OWNER_APPROVED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : v.gps_verification_status === 'NEEDS_REVIEW'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {v.gps_verification_status}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(v.products || []).map((p, i) => (
                        <span key={i} className="text-[11px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded-lg">
                          {p.category} × {p.quantity} ({p.brandType})
                        </span>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-1 border-t border-slate-100">
                      <span>Outcome: <strong>{v.visit_outcome}</strong> ({v.lead_status})</span>
                      <span>Pay: {[v.payment_method, v.payment_method_custom].filter(Boolean).join(' — ')}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {/* ---------------- TARGETS & WEEKLY MATURITY TAB ---------------- */}
        {tab === 'targets' && (
          <>
            <section className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Award className="w-5 h-5 text-violet-700" />
                    Monthly Sales Target ({targetState?.monthKey || '...'})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Surplus above target reduces next month&apos;s target; shortfall carries forward into next month.
                  </p>
                </div>
                <span className="text-xs font-bold px-3 py-1 rounded-full bg-violet-100 text-violet-800">
                  {targetState?.achievementPct ?? 0}% Done
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3">
                  <p className="text-slate-500">Base Target</p>
                  <p className="text-base font-bold text-slate-900">₹{(targetState?.baseTarget || 0).toLocaleString('en-IN')}</p>
                </div>
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3">
                  <p className="text-slate-500">Prev Carryover</p>
                  <p className={`text-base font-bold ${(targetState?.carryoverAdjustment || 0) <= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                    {(targetState?.carryoverAdjustment || 0) > 0 ? `+₹${targetState.carryoverAdjustment.toLocaleString('en-IN')}` : `-₹${Math.abs(targetState?.carryoverAdjustment || 0).toLocaleString('en-IN')}`}
                  </p>
                </div>
                <div className="rounded-2xl bg-violet-50 border border-violet-200 p-3">
                  <p className="text-violet-700 font-semibold">Effective Target</p>
                  <p className="text-base font-bold text-violet-900">₹{(targetState?.effectiveTarget || 0).toLocaleString('en-IN')}</p>
                </div>
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3">
                  <p className="text-emerald-700 font-semibold">Achieved Sales</p>
                  <p className="text-base font-bold text-emerald-900">₹{(targetState?.achievedSales || 0).toLocaleString('en-IN')}</p>
                </div>
              </div>

              <div className="w-full h-3 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-violet-700 transition-all"
                  style={{ width: `${Math.min(100, targetState?.achievementPct || 0)}%` }}
                />
              </div>

              <form onSubmit={handleSaveTarget} className="space-y-3 pt-2 border-t border-slate-100">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Set / Adjust Your Target (₹) (Optional)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={targetForm.employee_custom_target_inr}
                      onChange={(e) => setTargetForm((p) => ({ ...p, employee_custom_target_inr: e.target.value }))}
                      placeholder={`Auto-assigned: ₹${targetState?.baseTarget || 0}`}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Achieved Sales This Month (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={targetForm.achieved_sales_inr}
                      onChange={(e) => setTargetForm((p) => ({ ...p, achieved_sales_inr: e.target.value }))}
                      placeholder="e.g. 185000"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                </div>
                <input
                  value={targetForm.notes}
                  onChange={(e) => setTargetForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Monthly target notes / pipeline plan"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                />
                <button
                  type="submit"
                  disabled={targetBusy}
                  className="w-full py-3 rounded-2xl bg-violet-700 hover:bg-violet-800 text-white font-semibold text-sm"
                >
                  {targetBusy ? 'Saving...' : 'Save Target & Sales Progress'}
                </button>
              </form>
            </section>

            {/* Weekly Lead Maturity Analysis */}
            <section className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Target className="w-5 h-5 text-violet-700" />
                  Weekly Deal / Order Maturity Analysis
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Register weekly how much of an inquiry/order matured (e.g., 100 requested → dealer agreed to 50 or 100).
                </p>
              </div>

              <form onSubmit={handleAddMaturity} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    required
                    value={matForm.dealer_name}
                    onChange={(e) => setMatForm((p) => ({ ...p, dealer_name: e.target.value }))}
                    placeholder="Dealer / Distributor Name *"
                    className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                  <input
                    required
                    value={matForm.product_summary}
                    onChange={(e) => setMatForm((p) => ({ ...p, product_summary: e.target.value }))}
                    placeholder="Product / Model *"
                    className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Inquiry Qty *</label>
                    <input
                      type="number"
                      min="1"
                      required
                      value={matForm.original_qty}
                      onChange={(e) => setMatForm((p) => ({ ...p, original_qty: e.target.value }))}
                      placeholder="100"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Matured Qty *</label>
                    <input
                      type="number"
                      min="0"
                      required
                      value={matForm.matured_qty}
                      onChange={(e) => setMatForm((p) => ({ ...p, matured_qty: e.target.value }))}
                      placeholder="50"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Deal Value (₹)</label>
                    <input
                      type="number"
                      min="0"
                      value={matForm.agreed_value_inr}
                      onChange={(e) => setMatForm((p) => ({ ...p, agreed_value_inr: e.target.value }))}
                      placeholder="42500"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                    />
                  </div>
                </div>

                {maturityPreviewPct != null && (
                  <div className="rounded-xl bg-violet-50 border border-violet-200 px-3.5 py-2 text-xs font-semibold text-violet-900 flex items-center justify-between">
                    <span>Calculated Maturity Rate:</span>
                    <span>{maturityPreviewPct}% ({matForm.matured_qty} / {matForm.original_qty} units)</span>
                  </div>
                )}

                <input
                  value={matForm.notes}
                  onChange={(e) => setMatForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Why partial/full? (e.g. trial batch of 50 first, credit limit)"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                />

                <button
                  type="submit"
                  disabled={matBusy}
                  className="w-full py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm"
                >
                  {matBusy ? 'Saving...' : 'Register Weekly Maturity'}
                </button>
              </form>

              {maturity.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <p className="text-xs font-bold text-slate-700">Your Weekly Maturity History</p>
                  {maturity.map((m) => (
                    <div key={m.id} className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">{m.dealer_name} — {m.product_summary}</p>
                        <p className="text-slate-500">Week {m.week_start_date} to {m.week_end_date} • {m.notes}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-bold text-violet-700">{m.matured_qty} / {m.original_qty} ({m.maturity_percent}%)</p>
                        <p className="text-[10px] font-semibold text-slate-500">{m.maturity_status}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {/* ---------------- CONVEYANCE TAB ---------------- */}
        {tab === 'conveyance' && (
          <>
            <section className="grid grid-cols-3 gap-2.5">
              <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
                <p className="text-[11px] font-semibold text-slate-500">Today</p>
                <p className="text-lg font-bold text-slate-900">₹{conveyance.totals.today}</p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
                <p className="text-[11px] font-semibold text-slate-500">This Week</p>
                <p className="text-lg font-bold text-violet-700">₹{conveyance.totals.week}</p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
                <p className="text-[11px] font-semibold text-slate-500">This Month</p>
                <p className="text-lg font-bold text-emerald-700">₹{conveyance.totals.month}</p>
              </div>
            </section>

            <form onSubmit={handleAddConveyance} className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Gauge className="w-5 h-5 text-violet-700" />
                  Daily Transport Charge (₹{ratePerKm}/km)
                </h2>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-violet-100 text-violet-800">
                  Fixed Rate: ₹{ratePerKm}/km
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">1. Initial Odometer (km) &amp; Photo *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    required
                    value={convForm.initial_odometer}
                    onChange={(e) => setConvForm((p) => ({ ...p, initial_odometer: e.target.value }))}
                    placeholder="e.g. 14520"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                  />
                  <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-violet-700 text-white text-xs font-semibold cursor-pointer">
                    <Camera className="w-4 h-4" />
                    {convForm.initial_odometer_media_id ? 'Initial Photo Uploaded ✓' : 'Capture Initial Reading Photo *'}
                    <input type="file" accept="image/*" capture="environment" onChange={handleInitialOdoPhotoUpload} className="hidden" />
                  </label>
                </div>

                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">2. End-of-Day Odometer &amp; Photo (Optional now, Mandatory before Punch-Out)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    value={convForm.final_odometer}
                    onChange={(e) => setConvForm((p) => ({ ...p, final_odometer: e.target.value }))}
                    placeholder="Leave blank if starting morning trip"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                  />
                  <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold cursor-pointer">
                    <Camera className="w-4 h-4" />
                    {convForm.final_odometer_media_id ? 'End-of-Day Photo Uploaded ✓' : 'Capture End-of-Day Photo'}
                    <input type="file" accept="image/*" capture="environment" onChange={(e) => handleFinalOdoPhotoUpload(e, false)} className="hidden" />
                  </label>
                </div>
              </div>

              <div className="rounded-2xl bg-violet-50 border border-violet-200 px-4 py-2.5 flex items-center justify-between text-xs">
                <span className="text-violet-900 font-semibold">
                  Distance: <strong>{computedDistanceKm} km</strong> × ₹{ratePerKm}/km
                </span>
                <span className="text-base font-bold text-violet-800">₹{computedConvAmount}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Travel Mode</label>
                  <select
                    value={convForm.travel_mode}
                    onChange={(e) => setConvForm((p) => ({ ...p, travel_mode: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white"
                  >
                    <option>Bike / Fuel</option>
                    <option>Scooter</option>
                    <option>Car</option>
                    <option>Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">UPI / Bill Ref (Optional)</label>
                  <input
                    value={convForm.employee_payment_ref}
                    onChange={(e) => setConvForm((p) => ({ ...p, employee_payment_ref: e.target.value }))}
                    placeholder="Payment / voucher ref"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                  />
                </div>
              </div>

              <input
                value={convForm.route_description}
                onChange={(e) => setConvForm((p) => ({ ...p, route_description: e.target.value }))}
                placeholder="Route covered (e.g. Laxmi Nagar -> Noida Sec 18)"
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
              />

              <button
                type="submit"
                disabled={convBusy}
                className="w-full py-3 rounded-2xl bg-violet-700 hover:bg-violet-800 text-white font-semibold text-sm"
              >
                {convBusy
                  ? 'Saving...'
                  : convForm.final_odometer === ''
                    ? 'Start Morning Trip (Upload End-of-Day Later)'
                    : `Submit Complete Trip Claim (₹${computedConvAmount})`}
              </button>
            </form>

            <div className="space-y-2.5">
              {conveyance.entries.map((c) => (
                <div key={c.id} className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-slate-900 text-sm">
                      {c.verification_status === 'OPEN_TRIP'
                        ? `Morning Trip Started • Initial Odo: ${c.initial_odometer}`
                        : `₹${c.amount} • ${c.distance_km != null ? `${c.distance_km} km @ ₹${c.rate_per_km_applied || ratePerKm}/km` : c.travel_mode}`}
                    </p>
                    <p className="text-xs text-slate-500">
                      {c.entry_date}
                      {c.initial_odometer != null && c.final_odometer != null ? ` • Odo: ${c.initial_odometer} → ${c.final_odometer}` : ''}
                      {c.route_description ? ` • ${c.route_description}` : ''}
                    </p>
                    {c.owner_payment_ref && (
                      <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">
                        Paid Ref: {c.owner_payment_ref} ({c.owner_payment_mode})
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {c.verification_status === 'OPEN_TRIP' && (
                      <button
                        onClick={() => {
                          setCompleteModal(c);
                          setCompleteForm({
                            final_odometer: '',
                            final_odometer_media_id: null,
                            final_odometer_preview: '',
                            route_description: c.route_description || '',
                          });
                        }}
                        className="px-3 py-1.5 rounded-xl bg-violet-700 text-white text-[11px] font-semibold"
                      >
                        Upload End-of-Day Photo
                      </button>
                    )}
                    <span
                      className={`text-[10px] px-2.5 py-1 rounded-full font-bold ${
                        c.verification_status === 'PAID'
                          ? 'bg-emerald-100 text-emerald-800'
                          : c.verification_status === 'VERIFIED'
                            ? 'bg-blue-100 text-blue-800'
                            : c.verification_status === 'REJECTED'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {c.verification_status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* ---------------- RECEIPTS & PROFILE TAB ---------------- */}
        {tab === 'receipts' && (
          <>
            <section className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Receipt className="w-5 h-5 text-violet-700" />
                Daily Submission Receipts
              </h2>
              {submissions.length === 0 ? (
                <p className="text-xs text-slate-500">No daily submissions yet.</p>
              ) : (
                <div className="space-y-2">
                  {submissions.map((s) => (
                    <div key={s.id} className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 text-xs flex items-center justify-between">
                      <div>
                        <p className="font-mono font-bold text-violet-700">{s.receipt_code}</p>
                        <p className="text-slate-600 mt-0.5">{s.submission_date} • {s.visit_count} visits • ₹{s.conveyance_total} conveyance</p>
                        {s.summary_notes && <p className="text-slate-500 mt-0.5">{s.summary_notes}</p>}
                      </div>
                      <FileCheck2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    </div>
                  ))}
                </div>
              )}
            </section>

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

      {/* End-of-Day Odometer Completion Modal */}
      {completeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleCompleteTrip} className="bg-white rounded-3xl max-w-md w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Upload End-of-Day Odometer</h3>
              <button type="button" onClick={() => setCompleteModal(null)}><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-slate-500">
              Initial Odometer: <strong>{completeModal.initial_odometer} km</strong> • Rate: ₹{ratePerKm}/km
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">End-of-Day Odometer Reading (km) *</label>
              <input
                type="number"
                step="0.1"
                required
                min={completeModal.initial_odometer}
                value={completeForm.final_odometer}
                onChange={(e) => setCompleteForm((p) => ({ ...p, final_odometer: e.target.value }))}
                placeholder={`>= ${completeModal.initial_odometer}`}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
              />
            </div>
            <input
              value={completeForm.route_description}
              onChange={(e) => setCompleteForm((p) => ({ ...p, route_description: e.target.value }))}
              placeholder="Route covered today"
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
            />
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold cursor-pointer">
              <Camera className="w-4 h-4" />
              {completeForm.final_odometer_media_id ? 'End-of-Day Photo Uploaded ✓' : 'Capture End-of-Day Reading Photo *'}
              <input type="file" accept="image/*" capture="environment" onChange={(e) => handleFinalOdoPhotoUpload(e, true)} className="hidden" />
            </label>
            <button type="submit" disabled={convBusy} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-semibold text-sm">
              {convBusy ? 'Saving...' : 'Complete Trip & Unlock Punch-Out'}
            </button>
          </form>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 pb-safe">
        <div className="grid grid-cols-5">
          {[
            ['today', 'Today', Clock],
            ['visits', 'Visits', Store],
            ['targets', 'Targets', Target],
            ['conveyance', 'Travel ₹', IndianRupee],
            ['receipts', 'Receipts', Receipt],
          ].map(([key, label, Icon]) => {
            const active = tab === key;
            return (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`py-2.5 flex flex-col items-center gap-1 text-[10px] font-semibold ${
                  active ? 'text-violet-700' : 'text-slate-500'
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? 'text-violet-700' : 'text-slate-400'}`} />
                {label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
