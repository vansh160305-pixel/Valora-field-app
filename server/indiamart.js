import { safeJsonParse } from './auth.js';
import { getSetting, saveSetting } from './db.js';
import { nowIST } from './time.js';

export function matchEmployeeByRegion(lead, employees) {
  const haystack = [lead.matched_region, lead.city, lead.state, lead.address]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (!haystack.trim()) return { employee: null, matchedRegion: null };

  let bestMatch = { employee: null, matchedRegion: null, score: 0 };

  for (const emp of employees) {
    if (!emp.active || emp.role !== 'employee') continue;
    const regions = Array.isArray(emp.assigned_regions)
      ? emp.assigned_regions
      : safeJsonParse(emp.assigned_regions, []);

    for (const rawRegion of regions) {
      const region = String(rawRegion || '').trim();
      if (!region) continue;
      const needle = region.toLowerCase();
      if (haystack.includes(needle)) {
        // Prefer longer/more specific region name match (e.g. "east delhi" over "delhi")
        if (needle.length > bestMatch.score) {
          bestMatch = { employee: emp, matchedRegion: region, score: needle.length };
        }
      }
    }
  }

  return { employee: bestMatch.employee, matchedRegion: bestMatch.matchedRegion };
}

function extractQuantityFromText(text) {
  if (!text) return null;
  const m = String(text).match(/(\d+(?:\.\d+)?)\s*(?:pcs|pieces|units|nos|qty|quantity|sets|cartons)?/i);
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) && val > 0 && val < 1000000 ? val : null;
}

export async function routeLeadToSales(db, lead) {
  const { rows: salesRaw } = await db.query(
    "SELECT id, name, role, department, assigned_regions, active FROM users WHERE role = 'employee' AND department = 'sales' AND active = 1",
    []
  );
  const salesEmployees = salesRaw.map((e) => ({
    ...e,
    assigned_regions: safeJsonParse(e.assigned_regions, []),
  }));
  const { employee, matchedRegion } = matchEmployeeByRegion(lead, salesEmployees);
  return {
    salesEmployee: employee,
    matchedRegion,
    unmatchedRegionAlert: !employee,
  };
}

export async function upsertIndiaMARTLeads(db, rawLeads, source = 'manual') {
  const { rows: telecommRaw } = await db.query(
    "SELECT id, name, role, department, assigned_regions, active FROM users WHERE role = 'employee' AND department = 'telecomm' AND active = 1",
    []
  );
  const telecommEmployees = telecommRaw.map((e) => ({
    ...e,
    assigned_regions: safeJsonParse(e.assigned_regions, []),
  }));

  const now = nowIST();
  let inserted = 0;
  let updated = 0;
  let autoAssigned = 0;

  for (const item of rawLeads) {
    const extId = String(
      item.UNIQUE_QUERY_ID ||
        item.external_query_id ||
        item.query_id ||
        item.leadid ||
        item.lead_id ||
        `${source}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    ).trim();

    const normalized = {
      external_query_id: extId,
      source: item.source || source,
      sender_name: item.SENDER_NAME || item.sender_name || item.name || item.contact_person || '',
      sender_company: item.SENDER_COMPANY || item.sender_company || item.company || item.business_name || '',
      sender_mobile: item.SENDER_MOBILE || item.sender_mobile || item.mobile || item.phone || '',
      sender_email: item.SENDER_EMAIL || item.sender_email || item.email || '',
      city: item.SENDER_CITY || item.city || item.area || item.brancharea || '',
      state: item.SENDER_STATE || item.state || '',
      address: item.SENDER_ADDRESS || item.address || item.area || '',
      matched_region: item.matched_region || item.region || item.area || '',
      product_name: item.QUERY_PRODUCT_NAME || item.product_name || item.product || item.category || '',
      requested_qty:
        Number(
          item.requested_qty ||
            item.qty ||
            extractQuantityFromText(item.QUERY_MESSAGE || item.query_message || item.requirement || item.message) ||
            0
        ) || null,
      query_message: item.QUERY_MESSAGE || item.query_message || item.requirement || item.message || '',
      query_time: item.QUERY_TIME || item.query_time || item.lead_date || item.date || now,
      is_demo: item.is_demo ? 1 : 0,
    };

    const { employee: teleEmp, matchedRegion } = matchEmployeeByRegion(normalized, telecommEmployees);
    if (matchedRegion) normalized.matched_region = matchedRegion;
    else if (!normalized.matched_region) {
      normalized.matched_region = [normalized.city, normalized.state].filter(Boolean).join(', ');
    }

    const existing = await db.get('SELECT id, assigned_telecomm_id, assigned_employee_id FROM indiamart_leads WHERE external_query_id = ?', [extId]);

    if (existing) {
      const teleId = existing.assigned_telecomm_id || teleEmp?.id || null;
      await db.run(
        `UPDATE indiamart_leads
         SET sender_name = ?, sender_company = ?, sender_mobile = ?, sender_email = ?,
             city = ?, state = ?, address = ?, matched_region = ?, product_name = ?,
             requested_qty = COALESCE(?, requested_qty), query_message = ?, query_time = ?,
             assigned_telecomm_id = ?, updated_at = ?
         WHERE id = ?`,
        [
          normalized.sender_name,
          normalized.sender_company,
          normalized.sender_mobile,
          normalized.sender_email,
          normalized.city,
          normalized.state,
          normalized.address,
          normalized.matched_region,
          normalized.product_name,
          normalized.requested_qty,
          normalized.query_message,
          normalized.query_time,
          teleId,
          now,
          existing.id,
        ]
      );
      updated += 1;
    } else {
      const teleId = item.assigned_telecomm_id ?? teleEmp?.id ?? null;
      if (teleId) autoAssigned += 1;
      await db.insert(
        `INSERT INTO indiamart_leads
         (external_query_id, source, sender_name, sender_company, sender_mobile, sender_email,
          city, state, address, matched_region, product_name, requested_qty, query_message, query_time,
          lead_stage, assigned_telecomm_id, handoff_status, outreach_status, is_demo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TELECOMM', ?, 'PENDING_CALL', 'NEW', ?, ?, ?)`,
        [
          normalized.external_query_id,
          normalized.source,
          normalized.sender_name,
          normalized.sender_company,
          normalized.sender_mobile,
          normalized.sender_email,
          normalized.city,
          normalized.state,
          normalized.address,
          normalized.matched_region,
          normalized.product_name,
          normalized.requested_qty,
          normalized.query_message,
          normalized.query_time,
          teleId,
          normalized.is_demo,
          now,
          now,
        ]
      );
      inserted += 1;
    }
  }

  return { inserted, updated, autoAssigned, totalProcessed: rawLeads.length };
}

export function parseCSVLeads(csvText) {
  const lines = String(csvText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitRow = (line) => {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    rows.push({
      external_query_id: obj.unique_query_id || obj.query_id || obj.lead_id || obj.leadid || undefined,
      sender_name: obj.sender_name || obj.contact_name || obj.contact_person || obj.name || '',
      sender_company: obj.sender_company || obj.company || obj.business_name || '',
      sender_mobile: obj.sender_mobile || obj.mobile || obj.phone || '',
      sender_email: obj.sender_email || obj.email || '',
      city: obj.sender_city || obj.city || obj.area || obj.brancharea || '',
      state: obj.sender_state || obj.state || '',
      address: obj.sender_address || obj.address || obj.location || obj.area || '',
      matched_region: obj.region || obj.matched_region || obj.area || obj.brancharea || '',
      product_name: obj.query_product_name || obj.product_name || obj.product || obj.category || '',
      requested_qty: Number(obj.requested_qty || obj.qty || obj.quantity || 0) || null,
      query_message: obj.query_message || obj.message || obj.requirements || obj.requirement || '',
      query_time: obj.query_time || obj.date || obj.lead_date || '',
    });
  }
  return rows;
}
