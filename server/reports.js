import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import nodemailer from 'nodemailer';
import { safeJsonParse } from './auth.js';
import { getAllSettings } from './db.js';
import { getMonthBoundsIST, getWeekBoundsIST, nowIST, todayIST } from './time.js';

export function resolvePeriodRange(period = 'daily', customStart, customEnd) {
  const today = todayIST();
  if (period === 'custom' && customStart && customEnd) {
    return { start: customStart, end: customEnd, period: 'custom' };
  }
  if (period === 'weekly') {
    return { ...getWeekBoundsIST(today), period: 'weekly' };
  }
  if (period === 'monthly') {
    return { ...getMonthBoundsIST(today), period: 'monthly' };
  }
  return { start: today, end: today, period: 'daily' };
}

export async function gatherAnalyticsDataset(db, startDate, endDate) {
  const { rows: employeesRaw } = await db.query(
    "SELECT id, name, phone, COALESCE(department, 'sales') AS department, assigned_regions, active, is_demo, created_at FROM users WHERE role = 'employee' ORDER BY name ASC",
    []
  );
  const employees = employeesRaw.map((e) => ({
    ...e,
    assigned_regions: safeJsonParse(e.assigned_regions, []),
  }));

  const { rows: attendance } = await db.query(
    `SELECT a.*, u.name AS employee_name, u.phone AS employee_phone, COALESCE(u.department, 'sales') AS department
     FROM attendance_logs a
     JOIN users u ON u.id = a.user_id
     WHERE a.work_date >= ? AND a.work_date <= ?
     ORDER BY a.work_date DESC, u.name ASC`,
    [startDate, endDate]
  );

  const { rows: auditLogs } = await db.query(
    `SELECT l.*, emp.name AS employee_name, adm.name AS changed_by_name, a.work_date
     FROM attendance_audit_logs l
     JOIN attendance_logs a ON a.id = l.attendance_id
     JOIN users emp ON emp.id = l.employee_id
     JOIN users adm ON adm.id = l.changed_by_user_id
     WHERE a.work_date >= ? AND a.work_date <= ?
     ORDER BY l.created_at DESC`,
    [startDate, endDate]
  );

  const { rows: visitsRaw } = await db.query(
    `SELECT v.*, u.name AS employee_name, u.phone AS employee_phone
     FROM dealer_visits v
     JOIN users u ON u.id = v.user_id
     WHERE v.visit_date >= ? AND v.visit_date <= ?
     ORDER BY v.created_at DESC`,
    [startDate, endDate]
  );
  const visits = visitsRaw.map((v) => ({
    ...v,
    products: safeJsonParse(v.products_json, []),
  }));

  const { rows: conveyance } = await db.query(
    `SELECT c.*, u.name AS employee_name, u.phone AS employee_phone, ver.name AS verified_by_name
     FROM conveyance_entries c
     JOIN users u ON u.id = c.user_id
     LEFT JOIN users ver ON ver.id = c.verified_by_user_id
     WHERE c.entry_date >= ? AND c.entry_date <= ?
     ORDER BY c.entry_date DESC, c.created_at DESC`,
    [startDate, endDate]
  );

  const { rows: leads } = await db.query(
    `SELECT l.*, u.name AS assigned_employee_name, tc.name AS assigned_telecomm_name, sl.name AS assigned_sales_name
     FROM indiamart_leads l
     LEFT JOIN users u ON u.id = l.assigned_employee_id
     LEFT JOIN users tc ON tc.id = l.assigned_telecomm_id
     LEFT JOIN users sl ON sl.id = l.assigned_sales_id
     ORDER BY l.created_at DESC`,
    []
  );

  const { rows: maturities } = await db.query(
    `SELECT m.*, u.name AS employee_name
     FROM weekly_lead_maturity m
     JOIN users u ON u.id = m.user_id
     WHERE m.week_end_date >= ? AND m.week_start_date <= ?
     ORDER BY m.week_start_date DESC, m.created_at DESC`,
    [startDate, endDate]
  );

  const { rows: submissions } = await db.query(
    `SELECT s.*, u.name AS employee_name
     FROM daily_submissions s
     JOIN users u ON u.id = s.user_id
     WHERE s.submission_date >= ? AND s.submission_date <= ?
     ORDER BY s.submission_date DESC`,
    [startDate, endDate]
  );

  // Per-employee performance rollups
  const perEmployee = employees.map((emp) => {
    const empAtt = attendance.filter((a) => a.user_id === emp.id);
    const presentDays = empAtt.filter((a) => ['PRESENT', 'LATE', 'CORRECTED_PRESENT'].includes(a.status)).length;
    const lateDays = empAtt.filter((a) => a.status === 'LATE').length;
    const absentDays = empAtt.filter((a) => a.status === 'ABSENT').length;

    const empVisits = visits.filter((v) => v.user_id === emp.id);
    const uniqueDealers = new Set(empVisits.map((v) => `${(v.business_name || '').toLowerCase()}|${v.mobile || ''}`)).size;
    const ordersConfirmed = empVisits.filter((v) => v.visit_outcome === 'Order Confirmed' || v.lead_status === 'Won').length;
    const gpsReviewPending = empVisits.filter((v) => v.gps_verification_status === 'NEEDS_REVIEW').length;

    const empLeads = leads.filter((l) =>
      emp.department === 'telecomm'
        ? l.assigned_telecomm_id === emp.id
        : l.assigned_sales_id === emp.id || l.assigned_employee_id === emp.id
    );
    const leadsReachedOut = empLeads.filter((l) => l.outreach_status !== 'NEW').length;
    const leadsExecuted = empLeads.filter((l) => l.outreach_status === 'EXECUTED').length;

    const empMaturity = maturities.filter((m) => m.user_id === emp.id);
    const origQty = empMaturity.reduce((s, m) => s + Number(m.original_qty || 0), 0);
    const maturedQty = empMaturity.reduce((s, m) => s + Number(m.matured_qty || 0), 0);
    const maturedValue = empMaturity.reduce((s, m) => s + Number(m.agreed_value_inr || 0), 0);

    const empConv = conveyance.filter((c) => c.user_id === emp.id);
    const convClaimed = empConv.reduce((s, c) => s + Number(c.amount || 0), 0);
    const convPaidOrVerified = empConv
      .filter((c) => c.verification_status === 'PAID' || c.verification_status === 'VERIFIED')
      .reduce((s, c) => s + Number(c.amount || 0), 0);

    return {
      id: emp.id,
      name: emp.name,
      phone: emp.phone,
      assigned_regions: emp.assigned_regions,
      active: Boolean(emp.active),
      is_demo: Boolean(emp.is_demo),
      presentDays,
      lateDays,
      absentDays,
      visitCount: empVisits.length,
      uniqueDealers,
      ordersConfirmed,
      conversionRate: empVisits.length ? Math.round((ordersConfirmed / empVisits.length) * 100) : 0,
      gpsReviewPending,
      leadsAssigned: empLeads.length,
      leadsReachedOut,
      leadsExecuted,
      leadExecutionRate: empLeads.length ? Math.round((leadsExecuted / empLeads.length) * 100) : 0,
      maturityOriginalQty: origQty,
      maturityMaturedQty: maturedQty,
      maturityRate: origQty > 0 ? Math.round((maturedQty / origQty) * 100) : 0,
      maturedValueInr: maturedValue,
      conveyanceClaimedInr: convClaimed,
      conveyanceApprovedInr: convPaidOrVerified,
    };
  });

  const totals = {
    activeEmployees: employees.filter((e) => e.active).length,
    totalVisits: visits.length,
    uniqueLeadsVisited: new Set(visits.map((v) => `${(v.business_name || '').toLowerCase()}|${v.mobile || ''}`)).size,
    ordersConfirmed: visits.filter((v) => v.visit_outcome === 'Order Confirmed' || v.lead_status === 'Won').length,
    gpsFallbackNeedsReview: visits.filter((v) => v.gps_verification_status === 'NEEDS_REVIEW').length,
    indiamartAssigned: leads.filter((l) => l.assigned_employee_id).length,
    indiamartUnassigned: leads.filter((l) => !l.assigned_employee_id).length,
    indiamartReachedOut: leads.filter((l) => l.outreach_status !== 'NEW').length,
    indiamartExecuted: leads.filter((l) => l.outreach_status === 'EXECUTED').length,
    maturityOriginalQty: perEmployee.reduce((s, e) => s + e.maturityOriginalQty, 0),
    maturityMaturedQty: perEmployee.reduce((s, e) => s + e.maturityMaturedQty, 0),
    maturedValueInr: perEmployee.reduce((s, e) => s + e.maturedValueInr, 0),
    conveyanceTotalInr: conveyance.reduce((s, c) => s + Number(c.amount || 0), 0),
    conveyancePendingInr: conveyance
      .filter((c) => c.verification_status === 'PENDING')
      .reduce((s, c) => s + Number(c.amount || 0), 0),
    conveyancePaidInr: conveyance
      .filter((c) => c.verification_status === 'PAID')
      .reduce((s, c) => s + Number(c.amount || 0), 0),
  };
  totals.overallMaturityRate =
    totals.maturityOriginalQty > 0 ? Math.round((totals.maturityMaturedQty / totals.maturityOriginalQty) * 100) : 0;

  return {
    range: { startDate, endDate },
    totals,
    perEmployee,
    attendance,
    auditLogs,
    visits,
    conveyance,
    leads,
    maturities,
    submissions,
  };
}

function styleHeaderRow(row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5B21B6' } };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = 24;
}

export async function generateExcelReportBuffer(db, startDate, endDate, periodLabel = 'custom') {
  const data = await gatherAnalyticsDataset(db, startDate, endDate);
  const settings = await getAllSettings(db);
  const wb = new ExcelJS.Workbook();
  wb.creator = `${settings.org_profile.companyName} / ${settings.org_profile.brandName}`;
  wb.created = new Date();

  // Tab 1: Executive Summary
  const s1 = wb.addWorksheet('Executive Summary');
  s1.columns = [
    { header: 'Metric', key: 'metric', width: 38 },
    { header: 'Value', key: 'value', width: 32 },
  ];
  styleHeaderRow(s1.getRow(1));
  const summaryRows = [
    ['Company / Brand', `${settings.org_profile.companyName} / ${settings.org_profile.brandName}`],
    ['Report Period', `${periodLabel.toUpperCase()} (${startDate} to ${endDate})`],
    ['Generated At (IST)', nowIST()],
    ['Active Field Employees', data.totals.activeEmployees],
    ['Total Dealer/Distributor Visits', data.totals.totalVisits],
    ['Unique Dealers Visited', data.totals.uniqueLeadsVisited],
    ['Orders Confirmed / Won', data.totals.ordersConfirmed],
    ['GPS Fallback Photos Pending Review', data.totals.gpsFallbackNeedsReview],
    ['IndiaMART Leads Assigned', data.totals.indiamartAssigned],
    ['IndiaMART Leads Reached Out', data.totals.indiamartReachedOut],
    ['IndiaMART Leads Executed', data.totals.indiamartExecuted],
    ['Weekly Maturity: Original Requested Qty', data.totals.maturityOriginalQty],
    ['Weekly Maturity: Agreed/Matured Qty', data.totals.maturityMaturedQty],
    ['Weekly Maturity Rate (%)', `${data.totals.overallMaturityRate}%`],
    ['Matured Deal Value (INR)', data.totals.maturedValueInr],
    ['Total Conveyance Claimed (INR)', data.totals.conveyanceTotalInr],
    ['Conveyance Pending Verification (INR)', data.totals.conveyancePendingInr],
    ['Conveyance Paid (INR)', data.totals.conveyancePaidInr],
  ];
  summaryRows.forEach(([metric, value]) => s1.addRow({ metric, value }));

  // Tab 2: Employee Performance
  const s2 = wb.addWorksheet('Employee Performance');
  s2.columns = [
    { header: 'Employee', key: 'name', width: 22 },
    { header: 'Department', key: 'department', width: 14 },
    { header: 'Phone', key: 'phone', width: 15 },
    { header: 'Assigned Regions', key: 'regions', width: 26 },
    { header: 'Present Days', key: 'presentDays', width: 13 },
    { header: 'Late Days', key: 'lateDays', width: 11 },
    { header: 'Absent Days', key: 'absentDays', width: 12 },
    { header: 'Visits', key: 'visitCount', width: 10 },
    { header: 'Orders Won', key: 'ordersConfirmed', width: 12 },
    { header: 'Conversion %', key: 'conversionRate', width: 13 },
    { header: 'IM Assigned', key: 'leadsAssigned', width: 12 },
    { header: 'IM Reached Out', key: 'leadsReachedOut', width: 15 },
    { header: 'IM Executed', key: 'leadsExecuted', width: 13 },
    { header: 'Maturity Orig Qty', key: 'maturityOriginalQty', width: 16 },
    { header: 'Maturity Agreed Qty', key: 'maturityMaturedQty', width: 17 },
    { header: 'Maturity %', key: 'maturityRate', width: 12 },
    { header: 'Conveyance Claimed (INR)', key: 'conveyanceClaimedInr', width: 22 },
    { header: 'Conveyance Approved/Paid (INR)', key: 'conveyanceApprovedInr', width: 26 },
  ];
  styleHeaderRow(s2.getRow(1));
  for (const e of data.perEmployee) {
    s2.addRow({
      ...e,
      regions: e.assigned_regions.join(', '),
      conversionRate: `${e.conversionRate}%`,
      maturityRate: `${e.maturityRate}%`,
    });
  }

  // Tab 3: Attendance & Audit
  const s3 = wb.addWorksheet('Attendance & Audit');
  s3.columns = [
    { header: 'Date (IST)', key: 'work_date', width: 14 },
    { header: 'Employee', key: 'employee_name', width: 22 },
    { header: 'Department', key: 'department', width: 13 },
    { header: 'Phone', key: 'employee_phone', width: 15 },
    { header: 'Status', key: 'status', width: 18 },
    { header: 'Areas Covering', key: 'areas_covered', width: 28 },
    { header: 'Punch-In At', key: 'punch_in_at', width: 26 },
    { header: 'Punch-In GPS', key: 'punch_in_gps_status', width: 15 },
    { header: 'Punch-Out At', key: 'punch_out_at', width: 26 },
    { header: 'Notes', key: 'notes', width: 32 },
  ];
  styleHeaderRow(s3.getRow(1));
  for (const a of data.attendance) s3.addRow(a);
  if (data.auditLogs.length) {
    s3.addRow({});
    const hdr = s3.addRow({ work_date: 'AUDIT HISTORY', employee_name: 'Changed By', status: 'Old -> New', punch_in_at: 'Evidence Note', punch_in_gps_status: 'Timestamp' });
    hdr.font = { bold: true };
    for (const l of data.auditLogs) {
      s3.addRow({
        work_date: `${l.work_date} (${l.employee_name})`,
        employee_name: l.changed_by_name,
        status: `${l.old_status} -> ${l.new_status}`,
        punch_in_at: l.evidence_note,
        punch_in_gps_status: l.created_at,
      });
    }
  }

  // Tab 4: Dealer Visits
  const s4 = wb.addWorksheet('Dealer Visits');
  s4.columns = [
    { header: 'Visit Date', key: 'visit_date', width: 13 },
    { header: 'Employee', key: 'employee_name', width: 20 },
    { header: 'Business Name', key: 'business_name', width: 26 },
    { header: 'Type', key: 'entity_type', width: 14 },
    { header: 'GSTIN / GST', key: 'gst_number', width: 18 },
    { header: 'Annual Turnover', key: 'annual_turnover', width: 16 },
    { header: 'Years in Industry', key: 'years_in_industry', width: 16 },
    { header: 'Other Brands', key: 'other_brands', width: 24 },
    { header: 'Valora Interest', key: 'brand_interest', width: 14 },
    { header: 'Dealer Rank / Tier', key: 'rank_summary', width: 18 },
    { header: 'Contact Person', key: 'contact_person', width: 20 },
    { header: 'Mobile', key: 'mobile', width: 15 },
    { header: 'Region', key: 'region', width: 18 },
    { header: 'Address', key: 'address', width: 32 },
    { header: 'Products / Qty / Brand', key: 'products_text', width: 42 },
    { header: 'Payment Method', key: 'payment_summary', width: 28 },
    { header: 'Order Value (INR)', key: 'order_value_inr', width: 16 },
    { header: 'Outcome', key: 'visit_outcome', width: 18 },
    { header: 'Lead Status', key: 'lead_status', width: 14 },
    { header: 'Follow-up Date', key: 'follow_up_date', width: 14 },
    { header: 'Storefront GPS Status', key: 'gps_verification_status', width: 20 },
    { header: 'Coordinates', key: 'coords', width: 22 },
  ];
  styleHeaderRow(s4.getRow(1));
  for (const v of data.visits) {
    const productsText = (v.products || [])
      .map((p) => `${p.category}${p.skuOrModel ? ` (${p.skuOrModel})` : ''}: ${p.quantity || 0} [${p.brandType || 'Valora'}]`)
      .join('; ');
    const paymentSummary = [v.payment_method, v.payment_method_custom].filter(Boolean).join(' — ');
    const rankSummary = v.overall_rank_score != null ? `${v.overall_rank_score}/5 (${v.dealer_tier || ''})` : '';
    s4.addRow({
      ...v,
      rank_summary: rankSummary,
      products_text: productsText,
      payment_summary: paymentSummary,
      coords: v.photo_lat != null ? `${v.photo_lat.toFixed(5)}, ${v.photo_lng.toFixed(5)} (±${Math.round(v.photo_accuracy || 0)}m)` : v.gps_status,
    });
  }

  // Tab 5: IndiaMART & Weekly Maturity
  const s5 = wb.addWorksheet('IndiaMART & Maturity');
  s5.columns = [
    { header: 'Record Type', key: 'record_type', width: 18 },
    { header: 'Employee', key: 'employee', width: 20 },
    { header: 'Company / Dealer', key: 'company', width: 26 },
    { header: 'Mobile / Region', key: 'contact_region', width: 26 },
    { header: 'Product', key: 'product', width: 26 },
    { header: 'Orig Qty', key: 'orig_qty', width: 11 },
    { header: 'Matured Qty', key: 'matured_qty', width: 12 },
    { header: 'Maturity %', key: 'maturity_pct', width: 12 },
    { header: 'Status', key: 'status', width: 18 },
    { header: 'Notes / Window', key: 'notes', width: 34 },
  ];
  styleHeaderRow(s5.getRow(1));
  for (const l of data.leads) {
    const ownerLabel = [
      l.assigned_telecomm_name ? `TC: ${l.assigned_telecomm_name}` : null,
      l.assigned_sales_name ? `Sales: ${l.assigned_sales_name}` : l.assigned_employee_name,
    ].filter(Boolean).join(' | ') || 'Unassigned';
    s5.addRow({
      record_type: `Lead (${l.source})`,
      employee: ownerLabel,
      company: l.sender_company || l.sender_name,
      contact_region: `${l.sender_mobile || ''} | ${l.customer_region || l.matched_region || l.city || ''}`,
      product: `${l.product_name || ''}${l.brand_preference ? ` [${l.brand_preference}]` : ''}`,
      orig_qty: l.requested_qty ?? '',
      matured_qty: '',
      maturity_pct: l.telecomm_rating ? `Rating: ${l.telecomm_rating}/5` : '',
      status: `${l.handoff_status || l.outreach_status} (${l.outreach_status})`,
      notes: [l.telecomm_notes, l.outreach_notes || l.query_message].filter(Boolean).join(' — '),
    });
  }
  for (const m of data.maturities) {
    s5.addRow({
      record_type: 'Weekly Maturity',
      employee: m.employee_name,
      company: m.dealer_name,
      contact_region: `${m.week_start_date} to ${m.week_end_date}`,
      product: m.product_summary,
      orig_qty: m.original_qty,
      matured_qty: m.matured_qty,
      maturity_pct: `${m.maturity_percent}%`,
      status: m.maturity_status,
      notes: m.notes,
    });
  }

  // Tab 6: Conveyance & Payouts
  const s6 = wb.addWorksheet('Conveyance & Payouts');
  s6.columns = [
    { header: 'Date (IST)', key: 'entry_date', width: 14 },
    { header: 'Employee', key: 'employee_name', width: 22 },
    { header: 'Initial Odometer', key: 'initial_odometer', width: 16 },
    { header: 'Final Odometer', key: 'final_odometer', width: 16 },
    { header: 'Distance (km)', key: 'distance_km', width: 14 },
    { header: 'Rate (INR/km)', key: 'rate_per_km_applied', width: 14 },
    { header: 'Amount (INR)', key: 'amount', width: 14 },
    { header: 'Mode', key: 'travel_mode', width: 14 },
    { header: 'Route / Details', key: 'route_description', width: 30 },
    { header: 'Employee Ref', key: 'employee_payment_ref', width: 20 },
    { header: 'Verification Status', key: 'verification_status', width: 18 },
    { header: 'Owner Payment Ref', key: 'owner_payment_ref', width: 22 },
    { header: 'Payment Mode', key: 'owner_payment_mode', width: 16 },
    { header: 'Verified At', key: 'verified_at', width: 24 },
  ];
  styleHeaderRow(s6.getRow(1));
  for (const c of data.conveyance) s6.addRow(c);

  const buffer = await wb.xlsx.writeBuffer();
  return { buffer: Buffer.from(buffer), data };
}

export function saveReportBackup(buffer, filename, backupDir = './backups') {
  const dir = path.resolve(backupDir);
  fs.mkdirSync(dir, { recursive: true });
  const fullPath = path.join(dir, filename);
  fs.writeFileSync(fullPath, buffer);
  return fullPath;
}

export async function sendScheduledReportEmail(db, buffer, filename, range, totals) {
  const smtp = await getAllSettings(db).then((s) => s.smtp);
  const reports = await getAllSettings(db).then((s) => s.reports);

  if (!reports?.recipientEmail || !smtp?.host || !smtp?.user || !smtp?.pass) {
    return {
      sent: false,
      status: 'not_configured',
      reason: 'SMTP server credentials or owner recipient email are not configured.',
    };
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: Number(smtp.port || 587),
    secure: Boolean(smtp.secure),
    auth: { user: smtp.user, pass: smtp.pass },
  });

  await transporter.sendMail({
    from: smtp.fromEmail || smtp.user,
    to: reports.recipientEmail,
    subject: `Valora Field Report (${range.startDate} to ${range.endDate})`,
    text: [
      `Vaibhav Electronics and Trading Company / Valora — Automated Field Sales Report`,
      `Period: ${range.startDate} to ${range.endDate}`,
      `Visits: ${totals.totalVisits} | Orders Won: ${totals.ordersConfirmed}`,
      `IndiaMART Leads Executed: ${totals.indiamartExecuted} / ${totals.indiamartAssigned}`,
      `Weekly Maturity: ${totals.maturityMaturedQty} / ${totals.maturityOriginalQty} (${totals.overallMaturityRate}%)`,
      `Conveyance Total: INR ${totals.conveyanceTotalInr} (Pending: INR ${totals.conveyancePendingInr})`,
    ].join('\n'),
    attachments: [{ filename, content: buffer }],
  });

  return { sent: true, status: 'sent', recipient: reports.recipientEmail };
}
