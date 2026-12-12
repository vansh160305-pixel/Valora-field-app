import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import ExcelJS from 'exceljs';
import { createDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';
import { parseCSVLeads, matchEmployeeByRegion } from '../server/indiamart.js';
import { enforceAttendanceCutoff } from '../server/scheduler.js';
import { getWeekBoundsIST, isScheduledWorkday } from '../server/time.js';
import { computeDealerRanking, getMonthlyTargetState, saveMonthlyTarget } from '../server/payroll.js';
import { computeRouteStats, evaluateRouteCrossCheck, haversineKm } from '../server/route.js';

process.env.DISABLE_EXTERNAL_GEOCODE = 'true';

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function req(baseUrl, path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('End-to-end RBAC, 120x target, GST surplus bonus, 2 shop photos, odometer punch-out gate & final deals', async () => {
  const db = await createDatabase({ sqlitePath: ':memory:' });
  const app = createApp(db);
  const srv = await startTestServer(app);

  try {
    const setup = await req(srv.baseUrl, '/api/auth/setup-owner', {
      method: 'POST',
      body: { name: 'Vaibhav Owner', phone: '9999900001', password: 'OwnerStrongPassword!' },
    });
    assert.equal(setup.status, 201);
    const ownerCookie = setup.cookie;

    // Onboard Sales employee with 25,000 salary -> 120x target = 30,00,000 (30 lakhs)
    const emp1Res = await req(srv.baseUrl, '/api/admin/employees', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'Rohan Delhi', phone: '9810000001', department: 'sales', assigned_regions: ['East Delhi', 'Noida'], monthly_salary: 25000 },
    });
    assert.equal(emp1Res.status, 201);
    assert.equal(emp1Res.data.employee.department, 'sales');

    // Old default password must NOT work; sales#1234 MUST work
    const wrongLogin1 = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '9810000001', password: 'valora#1234' },
    });
    assert.equal(wrongLogin1.status, 401);

    const login1 = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '9810000001', password: 'sales#1234' },
    });
    assert.equal(login1.status, 200);
    assert.equal(login1.data.user.department, 'sales');
    assert.equal(login1.data.user.monthly_salary, undefined);
    const emp1Cookie = login1.cookie;

    // IndiaMART disabled for employees; salary & admin routes blocked
    assert.equal((await req(srv.baseUrl, '/api/employee/leads', { cookie: emp1Cookie })).status, 403);
    assert.equal((await req(srv.baseUrl, '/api/admin/payroll', { cookie: emp1Cookie })).status, 403);

    const dash1 = await req(srv.baseUrl, '/api/employee/dashboard', { cookie: emp1Cookie });
    assert.equal(dash1.data.targetState.baseTarget, 3000000); // 120 * 25000 = 30 lakhs

    // Punch in with areas covered, plus manual daily-areas update
    const punchIn = await req(srv.baseUrl, '/api/employee/punch-in', {
      method: 'POST',
      cookie: emp1Cookie,
      body: { lat: 28.63, lng: 77.27, accuracy: 12, gpsStatus: 'captured', acceptConsent: true, areas_covered: 'East Delhi, Laxmi Nagar' },
    });
    assert.equal(punchIn.status, 201);
    assert.equal(punchIn.data.attendance.areas_covered, 'East Delhi, Laxmi Nagar');

    const updateAreas = await req(srv.baseUrl, '/api/employee/daily-areas', {
      method: 'PUT',
      cookie: emp1Cookie,
      body: { areas_covered: 'East Delhi, Noida Sector 18' },
    });
    assert.equal(updateAreas.status, 200);
    assert.equal(updateAreas.data.attendance.areas_covered, 'East Delhi, Noida Sector 18');

    // Punch-out MUST be blocked until both Initial & End-of-Day odometer photos are uploaded
    const blockedPunchOut = await req(srv.baseUrl, '/api/employee/punch-out', {
      method: 'POST',
      cookie: emp1Cookie,
      body: { lat: 28.63, lng: 77.27, gpsStatus: 'captured' },
    });
    assert.equal(blockedPunchOut.status, 400);

    // Upload photos for outside shop, inside shop, initial odometer & end-of-day odometer
    const up = async (kind) =>
      (await req(srv.baseUrl, '/api/media', { method: 'POST', cookie: emp1Cookie, body: { kind, mimeType: 'image/png', dataBase64: TINY_PNG } })).data.id;
    const outsideId = await up('storefront');
    const insideId = await up('inside_shop');
    const initOdoPhotoId = await up('initial_odometer');
    const finalOdoPhotoId = await up('final_odometer');

    // Visit without inside_shop_media_id must fail
    const missingInside = await req(srv.baseUrl, '/api/employee/visits', {
      method: 'POST',
      cookie: emp1Cookie,
      body: {
        business_name: 'Shop 1',
        entity_type: 'Dealer',
        gst_number: '07AAAAA0000A1Z5',
        annual_turnover: '1 Cr',
        years_in_industry: 5,
        other_brands: 'Bajaj',
        brand_interest: 'High',
        rank_turnover: 4,
        rank_experience: 4,
        rank_payment_term: 4,
        rank_behaviour: 4,
        storefront_media_id: outsideId,
      },
    });
    assert.equal(missingInside.status, 400);

    // Final deal visit with BOTH photos -> clears follow-up & marks Closed + Matured automatically
    const finalDealVisit = await req(srv.baseUrl, '/api/employee/visits', {
      method: 'POST',
      cookie: emp1Cookie,
      body: {
        business_name: 'Gupta Electricals',
        entity_type: 'Distributor',
        gst_number: '07ABCDE1234F1Z5',
        annual_turnover: '1.5 Cr',
        years_in_industry: 12,
        other_brands: 'Bajaj, Usha',
        brand_interest: 'High',
        rank_turnover: 5,
        rank_experience: 5,
        rank_payment_term: 4,
        rank_behaviour: 4,
        order_value_inr: 65000,
        is_final_deal: true,
        follow_up_date: '2026-12-20',
        products: [{ category: 'Irons', skuOrModel: 'Steam 1600W', quantity: 50, brandType: 'Valora Branded' }],
        payment_method: 'Custom',
        payment_method_custom: '40% UPI + 60% PDC',
        storefront_media_id: outsideId,
        inside_shop_media_id: insideId,
        gps_status: 'captured',
      },
    });
    assert.equal(finalDealVisit.status, 201);
    assert.equal(finalDealVisit.data.visit.deal_closed, 1);
    assert.equal(finalDealVisit.data.visit.deal_matured, 1);
    assert.equal(finalDealVisit.data.visit.follow_up_date, '');

    const matList = await req(srv.baseUrl, '/api/employee/maturity', { cookie: emp1Cookie });
    assert.equal(matList.data.entries.length, 1);
    assert.equal(matList.data.entries[0].maturity_status, 'FULLY_MATURED');
    assert.equal(matList.data.entries[0].maturity_percent, 100);

    // Start morning conveyance (initial reading + photo) -> punch-out STILL blocked
    const startTrip = await req(srv.baseUrl, '/api/employee/conveyance', {
      method: 'POST',
      cookie: emp1Cookie,
      body: { initial_odometer: 1000, initial_odometer_media_id: initOdoPhotoId, travel_mode: 'Bike / Fuel' },
    });
    assert.equal(startTrip.status, 201);
    assert.equal(startTrip.data.entry.verification_status, 'OPEN_TRIP');

    assert.equal(
      (await req(srv.baseUrl, '/api/employee/punch-out', { method: 'POST', cookie: emp1Cookie, body: { gpsStatus: 'captured' } })).status,
      400
    );

    // Complete end-of-day odometer (1040 km + photo) -> 40 km * ₹2.5 = ₹100 -> Punch-out succeeds!
    const completeTrip = await req(srv.baseUrl, `/api/employee/conveyance/${startTrip.data.entry.id}/complete`, {
      method: 'PATCH',
      cookie: emp1Cookie,
      body: { final_odometer: 1040, final_odometer_media_id: finalOdoPhotoId, route_description: 'Noida loop' },
    });
    assert.equal(completeTrip.status, 200);
    assert.equal(completeTrip.data.entry.distance_km, 40);
    assert.equal(completeTrip.data.entry.amount, 100);

    // Log shift GPS breadcrumbs while punched in
    const routePost = await req(srv.baseUrl, '/api/employee/route-points', {
      method: 'POST',
      cookie: emp1Cookie,
      body: {
        points: [
          { lat: 28.635, lng: 77.285, accuracy: 15, recorded_at: '2026-12-06T10:30:00+05:30' },
          { lat: 28.645, lng: 77.31, accuracy: 18, recorded_at: '2026-12-06T11:00:00+05:30' },
        ],
      },
    });
    assert.equal(routePost.status, 201);
    assert.equal(routePost.data.saved, 2);

    const punchOutOk = await req(srv.baseUrl, '/api/employee/punch-out', {
      method: 'POST',
      cookie: emp1Cookie,
      body: { lat: 28.63, lng: 77.27, gpsStatus: 'captured' },
    });
    assert.equal(punchOutOk.status, 200);

    // Route tracking stops automatically after Punch-Out
    const afterPunchOutRoute = await req(srv.baseUrl, '/api/employee/route-points', {
      method: 'POST',
      cookie: emp1Cookie,
      body: { lat: 28.65, lng: 77.32 },
    });
    assert.equal(afterPunchOutRoute.status, 400);

    // Admin inspects Route Map & Odometer Cross-Check
    const adminRoutes = await req(
      srv.baseUrl,
      `/api/admin/routes?employee_id=${emp1Res.data.employee.id}`,
      { cookie: ownerCookie }
    );
    assert.equal(adminRoutes.status, 200);
    assert.equal(adminRoutes.data.claimedDistanceKm, 40);
    assert.ok(adminRoutes.data.gpsDistanceKm > 0);
    assert.ok(adminRoutes.data.points.length >= 4);
    assert.equal(adminRoutes.data.crossCheck.verdict, 'MISMATCH_HIGH_ODOMETER');

    // Test exact GST Surplus Bonus formula:
    // Target = 30,00,000; Achieved = 35,00,000 => Excess = 5,00,000
    // (5,00,000 / 1.18) * 0.5 = 4,23,728.81 * 0.5 = 2,11,864
    await req(srv.baseUrl, '/api/admin/settings', {
      method: 'PUT',
      cookie: ownerCookie,
      body: { incentive_rules: { minTargetPct: 100, minAttendancePct: 0, minVisitsCount: 0, gstRatePct: 18, surplusBonusMultiplier: 0.5, flatBonusInr: 0 } },
    });
    await saveMonthlyTarget(db, emp1Res.data.employee.id, '2026-10', { achieved_sales_inr: 3500000 }, 1);
    const payrollRes = await req(srv.baseUrl, '/api/admin/payroll?month=2026-10', { cookie: ownerCookie });
    const p1 = payrollRes.data.payroll.find((p) => p.employeeId === emp1Res.data.employee.id);
    assert.equal(p1.incentive.deservesBonus, true);
    assert.equal(p1.incentive.excessSalesInr, 500000);
    assert.equal(p1.incentive.recommendedBonusInr, Math.round((500000 / 1.18) * 0.5));

    // Carryover check: +5,00,000 surplus in 2026-10 reduces 2026-11 effective target to 25,00,000
    const novState = await getMonthlyTargetState(db, emp1Res.data.employee.id, '2026-11');
    assert.equal(novState.carryoverAdjustment, -500000);
    assert.equal(novState.effectiveTarget, 2500000);

    // Excel export
    const xlsxRes = await req(srv.baseUrl, '/api/admin/reports/download?period=weekly', { cookie: ownerCookie });
    assert.equal(xlsxRes.status, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.data);
    assert.equal(wb.worksheets.length, 6);
  } finally {
    await srv.close();
    await db.close();
  }
});

test('Region matching priority, dealer ranking helper, route Haversine cross-check & cutoff absence enforcement', async () => {
  assert.ok(haversineKm(28.6139, 77.209, 28.5355, 77.391) > 15);
  const routeStats = computeRouteStats([
    { lat: 28.6139, lng: 77.209, source: 'punch_in', recorded_at: '2026-12-06T09:00:00Z' },
    { lat: 28.61395, lng: 77.20905, source: 'shift_watch', recorded_at: '2026-12-06T09:05:00Z' }, // <25m jitter filtered
    { lat: 28.5355, lng: 77.391, source: 'visit', recorded_at: '2026-12-06T10:00:00Z' },
    { lat: 28.6139, lng: 77.209, source: 'punch_out', recorded_at: '2026-12-06T18:00:00Z' },
  ]);
  assert.equal(routeStats.filteredPoints.length, 3);
  assert.ok(routeStats.gpsDistanceKm > 35);
  const cc = evaluateRouteCrossCheck({ gpsDistanceKm: routeStats.gpsDistanceKm, claimedDistanceKm: 40, pointCount: 3 });
  assert.equal(cc.verdict, 'MATCHED');

  const rank = computeDealerRanking({ rank_turnover: 5, rank_experience: 4, rank_payment_term: 5, rank_behaviour: 4 });
  assert.equal(rank.overall_rank_score, 4.5);
  assert.equal(rank.dealer_tier, 'Tier A');

  const employees = [
    { id: 1, role: 'employee', active: 1, assigned_regions: ['Delhi'] },
    { id: 2, role: 'employee', active: 1, assigned_regions: ['East Delhi', 'Noida'] },
  ];
  const matched = matchEmployeeByRegion({ city: 'Laxmi Nagar, East Delhi', state: 'Delhi' }, employees);
  assert.equal(matched.employee?.id, 2);
  assert.equal(matched.matchedRegion, 'East Delhi');

  const parsed = parseCSVLeads('sender_name,sender_company,city,requested_qty\n"Amit","Sunrise",Noida,100');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].requested_qty, 100);

  const wb = getWeekBoundsIST('2026-12-05');
  assert.deepEqual(wb, { start: '2026-11-30', end: '2026-12-06' });
  assert.equal(isScheduledWorkday('2026-01-26', { workDays: [1, 2, 3, 4, 5, 6], holidays: ['2026-01-26'] }), false);

  const db = await createDatabase({ sqlitePath: ':memory:' });
  try {
    await db.insert(
      `INSERT INTO users (name, phone, role, password_hash, assigned_regions, active, is_demo, created_at, updated_at)
       VALUES ('Test Emp', '9800000001', 'employee', 'x:y', '["Delhi"]', 1, 0, '2026-12-01', '2026-12-01')`,
      []
    );
    const res = await enforceAttendanceCutoff(db, '2026-12-04');
    assert.equal(res.markedAbsent, 1);
  } finally {
    await db.close();
  }
});

test('Telecomm department workflow: JustDial/IndiaMART webhooks, in-app calling, follow-ups, Sales handoff & unmatched region alert', async () => {
  const db = await createDatabase({ sqlitePath: ':memory:' });
  const app = createApp(db);
  const srv = await startTestServer(app);

  try {
    const setup = await req(srv.baseUrl, '/api/auth/setup-owner', {
      method: 'POST',
      body: { name: 'Vaibhav Owner', phone: '9999900002', password: 'OwnerStrongPassword!' },
    });
    const ownerCookie = setup.cookie;

    // Onboard 1 Sales employee (Noida / East Delhi) and 1 Telecomm employee
    const salesRes = await req(srv.baseUrl, '/api/admin/employees', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'Suresh Sales', phone: '9820000001', department: 'sales', assigned_regions: ['Noida', 'East Delhi'], monthly_salary: 20000 },
    });
    assert.equal(salesRes.status, 201);

    const teleRes = await req(srv.baseUrl, '/api/admin/employees', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'Tanya Telecomm', phone: '9820000002', department: 'telecomm', assigned_regions: ['Pan India'], monthly_salary: 18000 },
    });
    assert.equal(teleRes.status, 201);
    assert.equal(teleRes.data.employee.department, 'telecomm');

    const salesLogin = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '9820000001', password: 'sales#1234' },
    });
    assert.equal(salesLogin.status, 200);
    const salesCookie = salesLogin.cookie;

    const teleLogin = await req(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { phone: '9820000002', password: 'telecomm#1234' },
    });
    assert.equal(teleLogin.status, 200);
    assert.equal(teleLogin.data.user.department, 'telecomm');
    const teleCookie = teleLogin.cookie;

    // Telecomm attendance: punch in and punch out WITHOUT odometer photos (allowed for Telecomm)
    const tcIn = await req(srv.baseUrl, '/api/employee/punch-in', {
      method: 'POST',
      cookie: teleCookie,
      body: { lat: 28.61, lng: 77.21, gpsStatus: 'captured', acceptConsent: true },
    });
    assert.equal(tcIn.status, 201);
    const tcOut = await req(srv.baseUrl, '/api/employee/punch-out', {
      method: 'POST',
      cookie: teleCookie,
      body: { lat: 28.61, lng: 77.21, gpsStatus: 'captured' },
    });
    assert.equal(tcOut.status, 200);

    // IndiaMART & JustDial API/webhook endpoints must be removed (404)
    assert.equal((await req(srv.baseUrl, '/api/webhooks/justdial', { method: 'POST', body: {} })).status, 404);
    assert.equal((await req(srv.baseUrl, '/api/webhooks/indiamart', { method: 'POST', body: {} })).status, 404);
    assert.equal((await req(srv.baseUrl, '/api/admin/leads/sync', { method: 'POST', cookie: ownerCookie, body: {} })).status, 404);

    // Telecomm directly punches in a JustDial call report (Noida -> auto-hands over to Suresh Sales!)
    const jdReport = await req(srv.baseUrl, '/api/telecomm/leads', {
      method: 'POST',
      cookie: teleCookie,
      body: {
        source: 'justdial',
        sender_name: 'Karan Trader',
        sender_company: 'Karan Electricals',
        sender_mobile: '9899112233',
        matched_region: 'Noida',
        product_name: 'Coolers',
        brand_preference: 'Valora Branded',
        requested_qty: 80,
        followup_requested: true,
        followup_days: 7,
        pricelist_requested: true,
        rank_turnover: 4,
        rank_experience: 4,
        rank_payment_term: 5,
        rank_behaviour: 5,
        warmth: 'HOT_MATURE',
        telecomm_notes: 'Called on JustDial, ready for Sales visit in Noida',
        call_duration_seconds: 120,
        handover_to_sales: true,
      },
    });
    assert.equal(jdReport.status, 201);
    assert.equal(jdReport.data.lead.source, 'justdial');
    assert.equal(jdReport.data.lead.handoff_status, 'ASSIGNED_TO_SALES');
    assert.equal(jdReport.data.lead.assigned_sales_id, salesRes.data.employee.id);
    const noidaLead = jdReport.data.lead;

    // Telecomm punches in an IndiaMART call report for follow-up in 4 days (Pune)
    const imReport = await req(srv.baseUrl, '/api/telecomm/leads', {
      method: 'POST',
      cookie: teleCookie,
      body: {
        source: 'indiamart',
        sender_name: 'Meera Distributors',
        sender_company: 'Meera Appliances',
        sender_mobile: '9766112233',
        matched_region: 'Pune',
        product_name: 'Geysers',
        brand_preference: 'OEM / Private Label',
        requested_qty: 150,
        followup_requested: true,
        followup_days: 4,
        pricelist_requested: true,
        pricelist_sent: true,
        rank_turnover: 5,
        rank_experience: 4,
        rank_payment_term: 4,
        rank_behaviour: 5,
        warmth: 'WARM',
        telecomm_notes: 'Asked for OEM pricelist and callback in 4 days',
        handover_to_sales: false,
      },
    });
    assert.equal(imReport.status, 201);
    const puneLead = imReport.data.lead;

    // Telecomm queue sees both reported leads
    const tcLeadsRes = await req(srv.baseUrl, '/api/telecomm/leads', { cookie: teleCookie });
    assert.equal(tcLeadsRes.status, 200);
    assert.equal(tcLeadsRes.data.leads.length, 2);

    // Telecomm initiates an in-app follow-up call on Pune lead
    const callRes = await req(srv.baseUrl, `/api/telecomm/leads/${puneLead.id}/call`, {
      method: 'POST',
      cookie: teleCookie,
      body: { duration_seconds: 95, outcome: 'CONNECTED', notes: 'Follow-up call on OEM pricing' },
    });
    assert.equal(callRes.status, 201);
    assert.equal(callRes.data.mode, 'device_dialer');
    assert.ok(callRes.data.callLogId > 0);

    const tcDash2 = await req(srv.baseUrl, '/api/telecomm/dashboard', { cookie: teleCookie });
    assert.equal(tcDash2.status, 200);
    assert.ok(tcDash2.data.followUpsDue.some((f) => f.id === puneLead.id));

    // Sales employee sees ONLY Noida qualified lead on /api/employee/qualified-leads
    const salesQualified = await req(srv.baseUrl, '/api/employee/qualified-leads', { cookie: salesCookie });
    assert.equal(salesQualified.status, 200);
    assert.equal(salesQualified.data.leads.length, 1);
    assert.equal(salesQualified.data.leads[0].id, noidaLead.id);
    assert.equal(salesQualified.data.leads[0].brand_preference, 'Valora Branded');

    // Now qualify & hand over Pune lead -> no Sales employee covers Pune -> UNMATCHED_REGION_ALERT for Admin!
    const handoffPune = await req(srv.baseUrl, `/api/telecomm/leads/${puneLead.id}/qualify`, {
      method: 'POST',
      cookie: teleCookie,
      body: {
        sender_name: 'Meera Distributors',
        matched_region: 'Pune',
        product_name: 'Geysers',
        brand_preference: 'OEM / Private Label',
        requested_qty: 150,
        rank_turnover: 5,
        rank_experience: 4,
        rank_payment_term: 4,
        rank_behaviour: 5,
        warmth: 'WARM',
        handover_to_sales: true,
      },
    });
    assert.equal(handoffPune.status, 200);
    assert.equal(handoffPune.data.lead.handoff_status, 'UNMATCHED_REGION_ALERT');
    assert.equal(handoffPune.data.unmatchedRegionAlert, true);

    const adminOv = await req(srv.baseUrl, '/api/admin/overview?period=weekly', { cookie: ownerCookie });
    assert.equal(adminOv.status, 200);
    assert.equal(adminOv.data.unmatchedRegionAlertsCount, 1);
    assert.equal(adminOv.data.unmatchedRegionLeads[0].id, puneLead.id);
  } finally {
    await srv.close();
    await db.close();
  }
});
