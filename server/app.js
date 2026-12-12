import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import {
  clearSessionCookie,
  createAuthMiddleware,
  hashPassword,
  normalizePhone,
  requireAuth,
  requireOwner,
  safeJsonParse,
  setSessionCookie,
  signToken,
  verifyPassword,
} from './auth.js';
import { getAllSettings, getSetting, saveSetting } from './db.js';
import { parseCSVLeads, routeLeadToSales, upsertIndiaMARTLeads } from './indiamart.js';
import {
  gatherAnalyticsDataset,
  generateExcelReportBuffer,
  resolvePeriodRange,
  saveReportBackup,
  sendScheduledReportEmail,
} from './reports.js';
import {
  computeDealerRanking,
  computeEmployeePayrollAndIncentive,
  getMonthlyTargetState,
  saveMonthlyTarget,
} from './payroll.js';
import { enforceAttendanceCutoff } from './scheduler.js';
import { computeRouteStats, evaluateRouteCrossCheck } from './route.js';
import { addDays, getMonthBoundsIST, getMonthKeyIST, getWeekBoundsIST, isPastCutoffIST, isScheduledWorkday, nowIST, todayIST } from './time.js';

async function reverseGeocodeArea(lat, lng) {
  if (lat == null || lng == null || process.env.DISABLE_EXTERNAL_GEOCODE === 'true') return '';
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2200);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'ValoraFieldApp/1.0' },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return '';
    const data = await resp.json();
    const a = data?.address || {};
    const parts = [a.suburb || a.neighbourhood || a.town || a.village, a.city_district || a.state_district || a.city, a.state]
      .filter(Boolean);
    return [...new Set(parts)].join(', ');
  } catch {
    return '';
  }
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024 } });

function maskSecret(val) {
  if (!val) return '';
  if (val.length <= 4) return '****';
  return `${'*'.repeat(Math.min(12, val.length - 4))}${val.slice(-4)}`;
}

export function createApp(db) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(createAuthMiddleware(db));

  // Healthcheck
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, db: db.dialect, timeIST: nowIST() });
  });

  // ---------------- AUTH ----------------
  app.get('/api/auth/status', async (req, res, next) => {
    try {
      const owner = await db.get("SELECT id FROM users WHERE role = 'owner' LIMIT 1", []);
      const settings = await getAllSettings(db);
      res.json({
        needsOwnerSetup: !owner,
        user: req.user,
        orgProfile: settings.org_profile,
        gpsConsentNotice: settings.security_privacy?.gpsConsentNotice,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/setup-owner', async (req, res, next) => {
    try {
      const existingOwner = await db.get("SELECT id FROM users WHERE role = 'owner' LIMIT 1", []);
      if (existingOwner) {
        return res.status(409).json({ error: 'Owner account already exists. Please log in.' });
      }
      const name = String(req.body.name || 'Owner Admin').trim();
      const phone = normalizePhone(req.body.phone);
      const password = String(req.body.password || '');
      if (phone.length < 10) {
        return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters.' });
      }
      const now = nowIST();
      const { id } = await db.insert(
        `INSERT INTO users (name, phone, role, password_hash, assigned_regions, active, is_demo, created_at, updated_at)
         VALUES (?, ?, 'owner', ?, '[]', 1, 0, ?, ?)`,
        [name, phone, hashPassword(password), now, now]
      );
      const token = signToken({ uid: id, role: 'owner' });
      setSessionCookie(res, token);
      const user = await db.get(
        'SELECT id, name, phone, role, assigned_regions, active, consent_accepted_at, is_demo FROM users WHERE id = ?',
        [id]
      );
      res.status(201).json({ user: { ...user, assigned_regions: [] } });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const phone = normalizePhone(req.body.phone);
      const password = String(req.body.password || '');
      if (!phone || !password) {
        return res.status(400).json({ error: 'Phone number and password are required.' });
      }
      const user = await db.get('SELECT * FROM users WHERE phone = ?', [phone]);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ error: 'Invalid phone number or password.' });
      }
      if (!user.active) {
        return res.status(403).json({ error: 'Account is deactivated. Contact Owner/Admin.' });
      }
      const privacy = await getSetting(db, 'security_privacy');
      const ttlDays = Number(privacy?.sessionDays || 7);
      const token = signToken({ uid: user.id, role: user.role }, ttlDays);
      setSessionCookie(res, token, ttlDays);
      res.json({
        user: {
          id: user.id,
          name: user.name,
          phone: user.phone,
          role: user.role,
          department: user.department || 'sales',
          assigned_regions: safeJsonParse(user.assigned_regions, []),
          active: Boolean(user.active),
          consent_accepted_at: user.consent_accepted_at,
          is_demo: Boolean(user.is_demo),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.post('/api/auth/accept-consent', requireAuth, async (req, res, next) => {
    try {
      const now = nowIST();
      await db.run('UPDATE users SET consent_accepted_at = ?, updated_at = ? WHERE id = ?', [now, now, req.user.id]);
      res.json({ ok: true, consent_accepted_at: now });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/change-password', requireAuth, async (req, res, next) => {
    try {
      const currentPassword = String(req.body.currentPassword || '');
      const newPassword = String(req.body.newPassword || '');
      if (newPassword.length < 6) {
        return res.status(400).json({ error: 'New password must be at least 6 characters.' });
      }
      const user = await db.get('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
      if (!verifyPassword(currentPassword, user.password_hash)) {
        return res.status(400).json({ error: 'Current password is incorrect.' });
      }
      await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [
        hashPassword(newPassword),
        nowIST(),
        req.user.id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ---------------- MEDIA ----------------
  app.post('/api/media', requireAuth, upload.single('file'), async (req, res, next) => {
    try {
      const kind = String(req.body.kind || 'storefront');
      let mimeType = req.body.mimeType || 'image/jpeg';
      let base64 = req.body.dataBase64 || '';

      if (req.file) {
        mimeType = req.file.mimetype || 'image/jpeg';
        base64 = req.file.buffer.toString('base64');
      } else if (base64.startsWith('data:')) {
        const match = base64.match(/^data:([^;]+);base64,(.+)$/);
        if (match) {
          mimeType = match[1];
          base64 = match[2];
        }
      }

      if (!base64) {
        return res.status(400).json({ error: 'Image data is required.' });
      }

      const sizeBytes = Buffer.byteLength(base64, 'base64');
      if (sizeBytes > 6 * 1024 * 1024) {
        return res.status(413).json({ error: 'Image exceeds 6 MB limit.' });
      }

      const { id } = await db.insert(
        `INSERT INTO media_files (owner_user_id, kind, mime_type, data_base64, size_bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [req.user.id, kind, mimeType, base64, sizeBytes, nowIST()]
      );
      res.status(201).json({ id, kind, mimeType, sizeBytes });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/media/:id', requireAuth, async (req, res, next) => {
    try {
      const media = await db.get('SELECT * FROM media_files WHERE id = ?', [Number(req.params.id)]);
      if (!media) return res.status(404).json({ error: 'Media not found.' });
      if (req.user.role !== 'owner' && media.owner_user_id !== req.user.id) {
        return res.status(403).json({ error: 'Forbidden.' });
      }
      const buf = Buffer.from(media.data_base64, 'base64');
      res.setHeader('Content-Type', media.mime_type);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.send(buf);
    } catch (err) {
      next(err);
    }
  });

  // ---------------- EMPLOYEE WORKFLOW ----------------
  app.get('/api/employee/dashboard', requireAuth, async (req, res, next) => {
    try {
      const today = todayIST();
      const week = getWeekBoundsIST(today);
      const month = getMonthBoundsIST(today);
      const settings = await getAllSettings(db);

      const attendance = await db.get(
        'SELECT * FROM attendance_logs WHERE user_id = ? AND work_date = ?',
        [req.user.id, today]
      );
      const { rows: todayVisitsRaw } = await db.query(
        'SELECT * FROM dealer_visits WHERE user_id = ? AND visit_date = ? ORDER BY created_at DESC',
        [req.user.id, today]
      );
      const todayVisits = todayVisitsRaw.map((v) => ({ ...v, products: safeJsonParse(v.products_json, []) }));

      const { rows: allConv } = await db.query(
        'SELECT * FROM conveyance_entries WHERE user_id = ? AND entry_date >= ? AND entry_date <= ? ORDER BY entry_date DESC, created_at DESC',
        [req.user.id, month.start < week.start ? month.start : week.start, today > month.end ? today : month.end]
      );
      const todayConveyance = allConv
        .filter((c) => c.entry_date === today)
        .reduce((s, c) => s + Number(c.amount || 0), 0);
      const weekConveyance = allConv
        .filter((c) => c.entry_date >= week.start && c.entry_date <= week.end)
        .reduce((s, c) => s + Number(c.amount || 0), 0);
      const monthConveyance = allConv
        .filter((c) => c.entry_date >= month.start && c.entry_date <= month.end)
        .reduce((s, c) => s + Number(c.amount || 0), 0);

      const { rows: weekMaturity } = await db.query(
        'SELECT * FROM weekly_lead_maturity WHERE user_id = ? AND week_start_date = ? ORDER BY created_at DESC',
        [req.user.id, week.start]
      );

      const todaySubmission = await db.get(
        'SELECT * FROM daily_submissions WHERE user_id = ? AND submission_date = ?',
        [req.user.id, today]
      );

      const targetState = await getMonthlyTargetState(db, req.user.id, getMonthKeyIST(today));
      const todayConvEntries = allConv.filter((c) => c.entry_date === today);
      const punchOutRequirements = {
        ready: todayConvEntries.some((c) => c.initial_odometer_media_id && c.final_odometer_media_id),
        hasInitialPhoto: todayConvEntries.some((c) => Boolean(c.initial_odometer_media_id)),
        hasFinalPhoto: todayConvEntries.some((c) => Boolean(c.final_odometer_media_id)),
      };
      const routeCountRow = await db.get(
        'SELECT COUNT(*) AS cnt FROM location_breadcrumbs WHERE user_id = ? AND work_date = ?',
        [req.user.id, today]
      );
      const { rows: handedOverLeads } = await db.query(
        "SELECT * FROM indiamart_leads WHERE assigned_sales_id = ? AND lead_stage = 'HANDED_TO_SALES' ORDER BY handed_over_at DESC, created_at DESC",
        [req.user.id]
      );

      res.json({
        todayIST: today,
        weekBounds: week,
        monthBounds: month,
        isWorkday: isScheduledWorkday(today, settings.schedule),
        schedule: settings.schedule,
        catalog: settings.catalog,
        conveyanceConfig: settings.conveyance,
        routeTrackingConfig: settings.route_tracking,
        todayRoutePointsCount: Number(routeCountRow?.cnt || 0),
        gpsConsentNotice: settings.security_privacy?.gpsConsentNotice,
        attendance,
        todayVisits,
        handedOverLeads,
        conveyanceSummary: {
          today: todayConveyance,
          week: weekConveyance,
          month: monthConveyance,
        },
        punchOutRequirements,
        targetState,
        weekMaturity,
        todaySubmission,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/employee/punch-in', requireAuth, async (req, res, next) => {
    try {
      const today = todayIST();
      const now = nowIST();
      const schedule = await getSetting(db, 'schedule');
      const existing = await db.get(
        'SELECT * FROM attendance_logs WHERE user_id = ? AND work_date = ?',
        [req.user.id, today]
      );
      if (existing && existing.punch_in_at) {
        return res.status(409).json({ error: 'Already punched in today.', attendance: existing });
      }

      if (req.body.acceptConsent && !req.user.consent_accepted_at) {
        await db.run('UPDATE users SET consent_accepted_at = ?, updated_at = ? WHERE id = ?', [now, now, req.user.id]);
      }

      const late = isPastCutoffIST(schedule?.cutoffTime || '10:30');
      const status = late ? 'LATE' : 'PRESENT';
      const lat = req.body.lat != null ? Number(req.body.lat) : null;
      const lng = req.body.lng != null ? Number(req.body.lng) : null;
      const accuracy = req.body.accuracy != null ? Number(req.body.accuracy) : null;
      const gpsStatus = req.body.gpsStatus || (lat != null && lng != null ? 'captured' : 'unavailable');
      const notes = req.body.notes ? String(req.body.notes) : null;
      let areasCovered = req.body.areas_covered ? String(req.body.areas_covered).trim() : '';
      if (!areasCovered && lat != null && lng != null && req.user.department === 'sales') {
        areasCovered = await reverseGeocodeArea(lat, lng);
      }

      if (existing) {
        await db.run(
          `UPDATE attendance_logs
           SET status = ?, punch_in_at = ?, punch_in_lat = ?, punch_in_lng = ?, punch_in_accuracy = ?, punch_in_gps_status = ?, areas_covered = COALESCE(NULLIF(?, ''), areas_covered), notes = COALESCE(?, notes), updated_at = ?
           WHERE id = ?`,
          [status, now, lat, lng, accuracy, gpsStatus, areasCovered, notes, now, existing.id]
        );
      } else {
        await db.insert(
          `INSERT INTO attendance_logs
           (user_id, work_date, status, punch_in_at, punch_in_lat, punch_in_lng, punch_in_accuracy, punch_in_gps_status, areas_covered, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [req.user.id, today, status, now, lat, lng, accuracy, gpsStatus, areasCovered || null, notes, now, now]
        );
      }

      const updated = await db.get('SELECT * FROM attendance_logs WHERE user_id = ? AND work_date = ?', [
        req.user.id,
        today,
      ]);
      if (lat != null && lng != null) {
        await db.insert(
          `INSERT INTO location_breadcrumbs (user_id, work_date, lat, lng, accuracy, source, label, recorded_at)
           VALUES (?, ?, ?, ?, ?, 'punch_in', 'Punch-In', ?)`,
          [req.user.id, today, lat, lng, accuracy, now]
        );
      }
      res.status(201).json({ attendance: updated });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/employee/daily-areas', requireAuth, async (req, res, next) => {
    try {
      const today = todayIST();
      const areas = String(req.body.areas_covered || '').trim();
      const existing = await db.get('SELECT * FROM attendance_logs WHERE user_id = ? AND work_date = ?', [
        req.user.id,
        today,
      ]);
      if (!existing) {
        return res.status(400).json({ error: 'Please Punch In first before updating today’s areas covered.' });
      }
      await db.run('UPDATE attendance_logs SET areas_covered = ?, updated_at = ? WHERE id = ?', [
        areas,
        nowIST(),
        existing.id,
      ]);
      const updated = await db.get('SELECT * FROM attendance_logs WHERE id = ?', [existing.id]);
      res.json({ attendance: updated });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/employee/punch-out', requireAuth, async (req, res, next) => {
    try {
      const today = todayIST();
      const now = nowIST();
      const existing = await db.get(
        'SELECT * FROM attendance_logs WHERE user_id = ? AND work_date = ?',
        [req.user.id, today]
      );
      if (!existing || !existing.punch_in_at) {
        return res.status(400).json({ error: 'Cannot punch out before punching in.' });
      }
      if ((req.user.department || 'sales') === 'sales') {
        const completedConv = await db.get(
          'SELECT id FROM conveyance_entries WHERE user_id = ? AND entry_date = ? AND initial_odometer_media_id IS NOT NULL AND final_odometer_media_id IS NOT NULL LIMIT 1',
          [req.user.id, today]
        );
        if (!completedConv) {
          return res.status(400).json({
            error: 'Cannot punch out: upload today’s initial odometer photo and end-of-day odometer photo in Conveyance first.',
          });
        }
      }
      const lat = req.body.lat != null ? Number(req.body.lat) : null;
      const lng = req.body.lng != null ? Number(req.body.lng) : null;
      const accuracy = req.body.accuracy != null ? Number(req.body.accuracy) : null;
      const gpsStatus = req.body.gpsStatus || (lat != null && lng != null ? 'captured' : 'unavailable');

      await db.run(
        `UPDATE attendance_logs
         SET punch_out_at = ?, punch_out_lat = ?, punch_out_lng = ?, punch_out_accuracy = ?, punch_out_gps_status = ?, updated_at = ?
         WHERE id = ?`,
        [now, lat, lng, accuracy, gpsStatus, now, existing.id]
      );
      const updated = await db.get('SELECT * FROM attendance_logs WHERE id = ?', [existing.id]);
      if (lat != null && lng != null) {
        await db.insert(
          `INSERT INTO location_breadcrumbs (user_id, work_date, lat, lng, accuracy, source, label, recorded_at)
           VALUES (?, ?, ?, ?, ?, 'punch_out', 'Punch-Out', ?)`,
          [req.user.id, today, lat, lng, accuracy, now]
        );
      }
      res.json({ attendance: updated });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/employee/attendance', requireAuth, async (req, res, next) => {
    try {
      const { rows } = await db.query(
        'SELECT * FROM attendance_logs WHERE user_id = ? ORDER BY work_date DESC LIMIT 60',
        [req.user.id]
      );
      res.json({ attendance: rows });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/employee/visits', requireAuth, async (req, res, next) => {
    try {
      const { date } = req.query;
      let sql = 'SELECT * FROM dealer_visits WHERE user_id = ?';
      const params = [req.user.id];
      if (date) {
        sql += ' AND visit_date = ?';
        params.push(String(date));
      }
      sql += ' ORDER BY created_at DESC LIMIT 100';
      const { rows } = await db.query(sql, params);
      res.json({ visits: rows.map((v) => ({ ...v, products: safeJsonParse(v.products_json, []) })) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/employee/visits', requireAuth, async (req, res, next) => {
    try {
      const b = req.body;
      const businessName = String(b.business_name || '').trim();
      if (!businessName) return res.status(400).json({ error: 'Business name is required.' });
      if (!b.storefront_media_id) {
        return res.status(400).json({ error: 'Outside shop (storefront) geotagged photo is mandatory.' });
      }
      if (!b.inside_shop_media_id) {
        return res.status(400).json({ error: 'Inside shop / office photo is mandatory.' });
      }

      const entityType = String(b.entity_type || '').trim();
      const gstNumber = String(b.gst_number || '').trim();
      const annualTurnover = String(b.annual_turnover || '').trim();
      const yearsInIndustry = Number(b.years_in_industry);
      const otherBrands = String(b.other_brands || '').trim();
      const brandInterest = String(b.brand_interest || '').trim();

      if (!entityType || !gstNumber || !annualTurnover || !Number.isFinite(yearsInIndustry) || yearsInIndustry < 0 || !otherBrands || !brandInterest) {
        return res.status(400).json({
          error: 'Entity type (Dealer/Distributor), GST detail, annual turnover, years in industry, other brands, and Valora brand interest are required.',
        });
      }

      const rankTurnover = Number(b.rank_turnover);
      const rankExperience = Number(b.rank_experience);
      const rankPaymentTerm = Number(b.rank_payment_term);
      const rankBehaviour = Number(b.rank_behaviour);
      if (
        ![rankTurnover, rankExperience, rankPaymentTerm, rankBehaviour].every(
          (r) => Number.isFinite(r) && r >= 1 && r <= 5
        )
      ) {
        return res.status(400).json({
          error: 'Please rank the dealer/distributor (1 to 5) on turnover, experience, payment terms, and behaviour.',
        });
      }
      const { overall_rank_score, dealer_tier } = computeDealerRanking({
        rank_turnover: rankTurnover,
        rank_experience: rankExperience,
        rank_payment_term: rankPaymentTerm,
        rank_behaviour: rankBehaviour,
      });

      const gpsStatus = b.gps_status || (b.photo_lat != null && b.photo_lng != null ? 'captured' : 'denied');
      const gpsVerificationStatus = gpsStatus === 'captured' ? 'VERIFIED' : 'NEEDS_REVIEW';
      const visitDate = b.visit_date || todayIST();
      const now = nowIST();
      const products = Array.isArray(b.products) ? b.products : [];
      const isFinalDeal = Boolean(b.is_final_deal || b.visit_outcome === 'Order Confirmed' || b.lead_status === 'Won');
      const finalOutcome = isFinalDeal ? 'Order Confirmed' : b.visit_outcome || 'Follow-up Required';
      const finalLeadStatus = isFinalDeal ? 'Won' : b.lead_status || 'Contacted';
      const finalFollowUp = isFinalDeal ? '' : b.follow_up_date || '';
      const orderValue = Number(b.order_value_inr || 0);

      const { id } = await db.insert(
        `INSERT INTO dealer_visits
         (user_id, visit_date, business_name, contact_person, mobile, address, region,
          entity_type, gst_number, annual_turnover, years_in_industry, other_brands, brand_interest,
          rank_turnover, rank_experience, rank_payment_term, rank_behaviour, overall_rank_score, dealer_tier,
          order_value_inr, business_card_media_id, inside_shop_media_id, deal_closed, deal_matured,
          ocr_raw_text, products_json, payment_method, payment_method_custom,
          terms, notes, follow_up_date, visit_outcome, lead_status,
          storefront_media_id, photo_captured_at, photo_lat, photo_lng, photo_accuracy,
          gps_status, gps_verification_status, linked_indiamart_lead_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user.id,
          visitDate,
          businessName,
          b.contact_person || '',
          b.mobile || '',
          b.address || '',
          b.region || '',
          entityType,
          gstNumber,
          annualTurnover,
          yearsInIndustry,
          otherBrands,
          brandInterest,
          rankTurnover,
          rankExperience,
          rankPaymentTerm,
          rankBehaviour,
          overall_rank_score,
          dealer_tier,
          orderValue,
          b.business_card_media_id || null,
          Number(b.inside_shop_media_id),
          isFinalDeal ? 1 : 0,
          isFinalDeal ? 1 : 0,
          b.ocr_raw_text || '',
          JSON.stringify(products),
          b.payment_method || '',
          b.payment_method_custom || '',
          b.terms || '',
          b.notes || '',
          finalFollowUp,
          finalOutcome,
          finalLeadStatus,
          Number(b.storefront_media_id),
          b.photo_captured_at || now,
          b.photo_lat != null ? Number(b.photo_lat) : null,
          b.photo_lng != null ? Number(b.photo_lng) : null,
          b.photo_accuracy != null ? Number(b.photo_accuracy) : null,
          gpsStatus,
          gpsVerificationStatus,
          b.linked_indiamart_lead_id ? Number(b.linked_indiamart_lead_id) : null,
          now,
        ]
      );

      if (b.linked_indiamart_lead_id) {
        const qLead = await db.get('SELECT * FROM indiamart_leads WHERE id = ? AND assigned_sales_id = ?', [
          Number(b.linked_indiamart_lead_id),
          req.user.id,
        ]);
        if (qLead) {
          const nextStatus = isFinalDeal ? 'EXECUTED' : 'VISIT_DONE';
          await db.run(
            `UPDATE indiamart_leads
             SET outreach_status = ?, executed_at = CASE WHEN ? = 'EXECUTED' THEN ? ELSE executed_at END, updated_at = ?
             WHERE id = ?`,
            [nextStatus, nextStatus, now, now, qLead.id]
          );
        }
      }

      // Final Deal: automatically close follow-up and record as Matured Deal (100%)
      if (isFinalDeal) {
        const week = getWeekBoundsIST(visitDate);
        const totalQty = products.reduce((s, p) => s + Number(p.quantity || 0), 0) || 1;
        const productSummary =
          products.map((p) => `${p.category}${p.skuOrModel ? ` (${p.skuOrModel})` : ''}`).join(', ') || 'Valora Order';
        await db.insert(
          `INSERT INTO weekly_lead_maturity
           (user_id, week_start_date, week_end_date, dealer_visit_id, dealer_name, product_summary,
            original_qty, matured_qty, maturity_percent, agreed_value_inr, maturity_status, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 100, ?, 'FULLY_MATURED', ?, ?, ?)`,
          [
            req.user.id,
            week.start,
            week.end,
            id,
            businessName,
            productSummary,
            totalQty,
            totalQty,
            orderValue,
            'Closed & matured automatically from Final Deal visit (no weekly follow-up needed).',
            now,
            now,
          ]
        );
      }

      if (b.photo_lat != null && b.photo_lng != null) {
        await db.insert(
          `INSERT INTO location_breadcrumbs (user_id, work_date, lat, lng, accuracy, source, label, recorded_at)
           VALUES (?, ?, ?, ?, ?, 'visit', ?, ?)`,
          [req.user.id, visitDate, Number(b.photo_lat), Number(b.photo_lng), b.photo_accuracy != null ? Number(b.photo_accuracy) : null, businessName, now]
        );
      }

      const created = await db.get('SELECT * FROM dealer_visits WHERE id = ?', [id]);
      res.status(201).json({ visit: { ...created, products: safeJsonParse(created.products_json, []) } });
    } catch (err) {
      next(err);
    }
  });

  // Conveyance
  app.get('/api/employee/conveyance', requireAuth, async (req, res, next) => {
    try {
      const today = todayIST();
      const week = getWeekBoundsIST(today);
      const month = getMonthBoundsIST(today);
      const { rows } = await db.query(
        'SELECT * FROM conveyance_entries WHERE user_id = ? ORDER BY entry_date DESC, created_at DESC LIMIT 120',
        [req.user.id]
      );
      const sum = (list) => list.reduce((s, x) => s + Number(x.amount || 0), 0);
      res.json({
        entries: rows,
        totals: {
          today: sum(rows.filter((r) => r.entry_date === today)),
          week: sum(rows.filter((r) => r.entry_date >= week.start && r.entry_date <= week.end)),
          month: sum(rows.filter((r) => r.entry_date >= month.start && r.entry_date <= month.end)),
          paid: sum(rows.filter((r) => r.verification_status === 'PAID')),
          pending: sum(rows.filter((r) => r.verification_status === 'PENDING')),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/employee/conveyance', requireAuth, async (req, res, next) => {
    try {
      const convCfg = await getSetting(db, 'conveyance');
      const ratePerKm = Number(convCfg?.ratePerKm ?? 2.5);
      const initialOdo = Number(req.body.initial_odometer);
      if (!Number.isFinite(initialOdo) || initialOdo < 0 || req.body.initial_odometer === '' || req.body.initial_odometer == null) {
        return res.status(400).json({ error: 'Initial odometer reading is mandatory.' });
      }
      if (!req.body.initial_odometer_media_id) {
        return res.status(400).json({ error: 'Photo of initial odometer reading is mandatory.' });
      }

      const finalOdo =
        req.body.final_odometer !== '' && req.body.final_odometer != null
          ? Number(req.body.final_odometer)
          : null;

      let distanceKm = 0;
      let status = 'OPEN_TRIP';
      let amount = 0;
      let finalOdoMediaId = req.body.final_odometer_media_id ? Number(req.body.final_odometer_media_id) : null;

      if (finalOdo != null) {
        if (!Number.isFinite(finalOdo) || finalOdo < initialOdo) {
          return res.status(400).json({ error: 'End-of-day odometer reading must be greater than or equal to initial reading.' });
        }
        if (!finalOdoMediaId) {
          return res.status(400).json({ error: 'Photo of end-of-day odometer reading is mandatory.' });
        }
        distanceKm = Math.round((finalOdo - initialOdo) * 100) / 100;
        if (distanceKm <= 0) {
          return res.status(400).json({ error: 'Distance travelled must be greater than 0 km.' });
        }
        amount = Math.round(distanceKm * ratePerKm * 100) / 100;
        status = 'PENDING';
      }

      const entryDate = req.body.entry_date || todayIST();
      const now = nowIST();
      const { id } = await db.insert(
        `INSERT INTO conveyance_entries
         (user_id, entry_date, amount, travel_mode, route_description, receipt_media_id, employee_payment_ref,
          initial_odometer, final_odometer, distance_km, rate_per_km_applied,
          initial_odometer_media_id, final_odometer_media_id, verification_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user.id,
          entryDate,
          amount,
          req.body.travel_mode || 'Bike / Fuel',
          req.body.route_description || '',
          req.body.receipt_media_id ? Number(req.body.receipt_media_id) : null,
          req.body.employee_payment_ref || '',
          initialOdo,
          finalOdo,
          distanceKm,
          ratePerKm,
          Number(req.body.initial_odometer_media_id),
          finalOdoMediaId,
          status,
          now,
          now,
        ]
      );
      const created = await db.get('SELECT * FROM conveyance_entries WHERE id = ?', [id]);
      res.status(201).json({ entry: created });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/employee/conveyance/:id/complete', requireAuth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await db.get('SELECT * FROM conveyance_entries WHERE id = ? AND user_id = ?', [id, req.user.id]);
      if (!existing) return res.status(404).json({ error: 'Conveyance entry not found.' });

      const finalOdo = Number(req.body.final_odometer);
      if (!Number.isFinite(finalOdo) || finalOdo < Number(existing.initial_odometer || 0)) {
        return res.status(400).json({ error: 'End-of-day odometer reading must be >= initial odometer reading.' });
      }
      if (!req.body.final_odometer_media_id) {
        return res.status(400).json({ error: 'Photo of end-of-day odometer reading is mandatory.' });
      }
      const convCfg = await getSetting(db, 'conveyance');
      const ratePerKm = Number(existing.rate_per_km_applied ?? convCfg?.ratePerKm ?? 2.5);
      const distanceKm = Math.round((finalOdo - Number(existing.initial_odometer || 0)) * 100) / 100;
      if (distanceKm <= 0) {
        return res.status(400).json({ error: 'Distance travelled must be greater than 0 km.' });
      }
      const amount = Math.round(distanceKm * ratePerKm * 100) / 100;
      await db.run(
        `UPDATE conveyance_entries
         SET final_odometer = ?, distance_km = ?, rate_per_km_applied = ?, amount = ?,
             final_odometer_media_id = ?, route_description = COALESCE(?, route_description),
             verification_status = 'PENDING', updated_at = ?
         WHERE id = ?`,
        [
          finalOdo,
          distanceKm,
          ratePerKm,
          amount,
          Number(req.body.final_odometer_media_id),
          req.body.route_description || null,
          nowIST(),
          id,
        ]
      );
      const updated = await db.get('SELECT * FROM conveyance_entries WHERE id = ?', [id]);
      res.json({ entry: updated });
    } catch (err) {
      next(err);
    }
  });

  // Shift-Only Route Breadcrumbs (Active ONLY between Punch-In and Punch-Out)
  app.post('/api/employee/route-points', requireAuth, async (req, res, next) => {
    try {
      const routeCfg = await getSetting(db, 'route_tracking');
      if (!routeCfg?.enabled) {
        return res.status(403).json({ error: 'Shift route tracking is currently disabled by Admin.' });
      }
      const today = todayIST();
      const att = await db.get(
        'SELECT punch_in_at, punch_out_at FROM attendance_logs WHERE user_id = ? AND work_date = ?',
        [req.user.id, today]
      );
      if (!att || !att.punch_in_at) {
        return res.status(400).json({ error: 'Route tracking is active only after Punch-In.' });
      }
      if (att.punch_out_at) {
        return res.status(400).json({ error: 'Route tracking stops automatically after Punch-Out.' });
      }

      const rawList = Array.isArray(req.body.points) ? req.body.points : [req.body];
      let saved = 0;
      for (const pt of rawList.slice(0, 50)) {
        const lat = Number(pt.lat);
        const lng = Number(pt.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        await db.insert(
          `INSERT INTO location_breadcrumbs (user_id, work_date, lat, lng, accuracy, source, label, recorded_at)
           VALUES (?, ?, ?, ?, ?, 'shift_watch', ?, ?)`,
          [
            req.user.id,
            today,
            lat,
            lng,
            pt.accuracy != null ? Number(pt.accuracy) : null,
            pt.label || 'Shift GPS',
            pt.recorded_at || nowIST(),
          ]
        );
        saved += 1;
      }
      const countRow = await db.get(
        'SELECT COUNT(*) AS cnt FROM location_breadcrumbs WHERE user_id = ? AND work_date = ?',
        [req.user.id, today]
      );
      res.status(201).json({ saved, todayRoutePointsCount: Number(countRow?.cnt || 0) });
    } catch (err) {
      next(err);
    }
  });

  // Daily Submission & Receipts
  app.get('/api/employee/submissions', requireAuth, async (req, res, next) => {
    try {
      const { rows } = await db.query(
        'SELECT * FROM daily_submissions WHERE user_id = ? ORDER BY submission_date DESC LIMIT 60',
        [req.user.id]
      );
      res.json({ submissions: rows });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/employee/submissions', requireAuth, async (req, res, next) => {
    try {
      const subDate = req.body.submission_date || todayIST();
      const now = nowIST();
      const { rows: visits } = await db.query(
        'SELECT id FROM dealer_visits WHERE user_id = ? AND visit_date = ?',
        [req.user.id, subDate]
      );
      const { rows: conv } = await db.query(
        'SELECT amount FROM conveyance_entries WHERE user_id = ? AND entry_date = ?',
        [req.user.id, subDate]
      );
      const convTotal = conv.reduce((s, c) => s + Number(c.amount || 0), 0);
      const visitIds = visits.map((v) => v.id);

      const existing = await db.get(
        'SELECT * FROM daily_submissions WHERE user_id = ? AND submission_date = ?',
        [req.user.id, subDate]
      );

      if (existing) {
        await db.run(
          `UPDATE daily_submissions
           SET visit_ids_json = ?, visit_count = ?, conveyance_total = ?, summary_notes = ?, submitted_at = ?
           WHERE id = ?`,
          [JSON.stringify(visitIds), visitIds.length, convTotal, req.body.summary_notes || '', now, existing.id]
        );
        const updated = await db.get('SELECT * FROM daily_submissions WHERE id = ?', [existing.id]);
        return res.json({ submission: updated });
      }

      const receiptCode = `VAL-${subDate.replace(/-/g, '')}-${req.user.id}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const { id } = await db.insert(
        `INSERT INTO daily_submissions
         (user_id, submission_date, receipt_code, visit_ids_json, visit_count, conveyance_total, summary_notes, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.user.id, subDate, receiptCode, JSON.stringify(visitIds), visitIds.length, convTotal, req.body.summary_notes || '', now]
      );
      const created = await db.get('SELECT * FROM daily_submissions WHERE id = ?', [id]);
      res.status(201).json({ submission: created });
    } catch (err) {
      next(err);
    }
  });

  // Raw IndiaMART/JustDial pool stays hidden from Sales; Sales sees only Telecomm-qualified handed-over leads
  app.get('/api/employee/leads', requireAuth, (req, res) => {
    res.status(403).json({ error: 'Raw lead pool is managed by Telecomm. Check Qualified Handed-Over Leads instead.' });
  });

  app.patch('/api/employee/leads/:id', requireAuth, (req, res) => {
    res.status(403).json({ error: 'Raw lead pool is managed by Telecomm.' });
  });

  app.get('/api/employee/qualified-leads', requireAuth, async (req, res, next) => {
    try {
      const { rows } = await db.query(
        "SELECT * FROM indiamart_leads WHERE assigned_sales_id = ? AND lead_stage = 'HANDED_TO_SALES' ORDER BY handed_over_at DESC, created_at DESC",
        [req.user.id]
      );
      res.json({ leads: rows });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/employee/qualified-leads/:id', requireAuth, async (req, res, next) => {
    try {
      const leadId = Number(req.params.id);
      const lead = await db.get('SELECT * FROM indiamart_leads WHERE id = ?', [leadId]);
      if (!lead) return res.status(404).json({ error: 'Lead not found.' });
      if (lead.assigned_sales_id !== req.user.id && req.user.role !== 'owner') {
        return res.status(403).json({ error: 'Forbidden: This lead is not assigned to you.' });
      }
      const allowed = ['NEW', 'REACHED_OUT', 'VISIT_DONE', 'EXECUTED', 'NOT_INTERESTED'];
      const status = allowed.includes(req.body.outreach_status) ? req.body.outreach_status : lead.outreach_status;
      const now = nowIST();
      await db.run(
        `UPDATE indiamart_leads
         SET outreach_status = ?, outreach_notes = ?, reached_out_at = COALESCE(reached_out_at, ?),
             executed_at = CASE WHEN ? = 'EXECUTED' THEN ? ELSE executed_at END, updated_at = ?
         WHERE id = ?`,
        [status, req.body.outreach_notes ?? lead.outreach_notes, now, status, now, now, leadId]
      );
      res.json({ lead: await db.get('SELECT * FROM indiamart_leads WHERE id = ?', [leadId]) });
    } catch (err) {
      next(err);
    }
  });

  // ---------------- TELECOMM DEPARTMENT ENDPOINTS ----------------
  function requireTelecommOrOwner(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
    if (req.user.role !== 'owner' && req.user.department !== 'telecomm') {
      return res.status(403).json({ error: 'Forbidden: Telecomm department access required.' });
    }
    next();
  }

  app.get('/api/telecomm/dashboard', requireTelecommOrOwner, async (req, res, next) => {
    try {
      const today = todayIST();
      const week = getWeekBoundsIST(today);
      const settings = await getAllSettings(db);
      const attendance = await db.get(
        'SELECT * FROM attendance_logs WHERE user_id = ? AND work_date = ?',
        [req.user.id, today]
      );
      const { rows: allLeads } = await db.query(
        `SELECT l.*, su.name AS assigned_sales_name
         FROM indiamart_leads l
         LEFT JOIN users su ON su.id = l.assigned_sales_id
         WHERE l.assigned_telecomm_id IS NULL OR l.assigned_telecomm_id = ?
         ORDER BY l.created_at DESC`,
        [req.user.id]
      );
      const { rows: todayCalls } = await db.query(
        'SELECT * FROM call_logs WHERE user_id = ? AND created_at >= ? ORDER BY created_at DESC',
        [req.user.id, `${today}T00:00:00`]
      );
      const followUpsDue = allLeads
        .filter((l) => l.followup_requested && ['TELECOMM', 'FOLLOW_UP'].includes(l.lead_stage))
        .sort((a, b) => String(a.next_followup_date || '9999-99-99').localeCompare(String(b.next_followup_date || '9999-99-99')));

      res.json({
        todayIST: today,
        weekBounds: week,
        schedule: settings.schedule,
        catalog: settings.catalog,
        gpsConsentNotice: settings.security_privacy?.gpsConsentNotice,
        telephonyMode: settings.telephony?.mode || 'device_dialer',
        telephonyConfigured: Boolean(
          settings.telephony?.mode === 'exotel'
            ? settings.telephony?.exotelApiKey && settings.telephony?.exotelApiToken && settings.telephony?.exotelCallerId
            : settings.telephony?.mode === 'custom_webhook'
              ? settings.telephony?.customWebhookUrl
              : true
        ),
        attendance,
        todayCalls,
        followUpsDue,
        summary: {
          pendingCall: allLeads.filter((l) => l.handoff_status === 'PENDING_CALL').length,
          followUpsDueTodayOrOverdue: followUpsDue.filter((l) => !l.next_followup_date || l.next_followup_date <= today).length,
          followUpsThisWeek: followUpsDue.filter((l) => l.next_followup_date && l.next_followup_date <= week.end).length,
          handedOver: allLeads.filter((l) => l.lead_stage === 'HANDED_TO_SALES').length,
          callsToday: todayCalls.length,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/telecomm/leads', requireTelecommOrOwner, async (req, res, next) => {
    try {
      const { rows } = await db.query(
        `SELECT l.*, su.name AS assigned_sales_name
         FROM indiamart_leads l
         LEFT JOIN users su ON su.id = l.assigned_sales_id
         WHERE l.assigned_telecomm_id IS NULL OR l.assigned_telecomm_id = ?
         ORDER BY l.created_at DESC`,
        [req.user.id]
      );
      res.json({ leads: rows });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/telecomm/leads', requireTelecommOrOwner, async (req, res, next) => {
    try {
      const b = req.body || {};
      const senderName = String(b.sender_name || '').trim();
      const senderCompany = String(b.sender_company || '').trim();
      const senderMobile = normalizePhone(b.sender_mobile || '');
      const matchedRegion = String(b.matched_region || b.city || '').trim();
      const productName = String(b.product_name || '').trim();

      if (!senderName && !senderCompany) {
        return res.status(400).json({ error: 'Customer name or company name is required.' });
      }
      if (!senderMobile) {
        return res.status(400).json({ error: 'Valid customer mobile number is required.' });
      }
      if (!matchedRegion) {
        return res.status(400).json({ error: 'Customer region / city is required.' });
      }
      if (!productName) {
        return res.status(400).json({ error: 'Product interested is required.' });
      }

      const rTurn = Number(b.rank_turnover);
      const rExp = Number(b.rank_experience);
      const rPay = Number(b.rank_payment_term);
      const rBeh = Number(b.rank_behaviour);
      if (![rTurn, rExp, rPay, rBeh].every((r) => Number.isFinite(r) && r >= 1 && r <= 5)) {
        return res.status(400).json({ error: 'Please rate the customer (1–5) on turnover, experience, payment term, and behaviour.' });
      }
      const { overall_rank_score, dealer_tier } = computeDealerRanking({
        rank_turnover: rTurn,
        rank_experience: rExp,
        rank_payment_term: rPay,
        rank_behaviour: rBeh,
      });

      const source = ['indiamart', 'justdial', 'direct'].includes(String(b.source || '').toLowerCase())
        ? String(b.source).toLowerCase()
        : 'indiamart';
      const brandPref = b.brand_preference || 'Valora Branded';
      const requestedQty = b.requested_qty !== undefined && b.requested_qty !== '' ? Number(b.requested_qty) : null;
      const followupRequested = b.followup_requested ? 1 : 0;
      const followupDays = followupRequested ? Math.max(1, Number(b.followup_days || 7)) : null;
      const nextFollowupDate = followupRequested ? (b.next_followup_date || addDays(todayIST(), followupDays)) : null;
      const pricelistRequested = b.pricelist_requested ? 1 : 0;
      const pricelistSent = b.pricelist_sent ? 1 : 0;
      const warmth = b.warmth || 'WARM';
      const teleNotes = String(b.telecomm_notes || '').trim();
      const handoverToSales = Boolean(b.handover_to_sales);
      const now = nowIST();

      let leadStage = 'TELECOMM';
      let handoffStatus = 'CALLED';
      let assignedSalesId = null;
      let handedOverAt = null;
      let unmatchedRegionAlert = false;
      let assignedSalesName = null;

      if (handoverToSales) {
        leadStage = 'HANDED_TO_SALES';
        handedOverAt = now;
        const routeRes = await routeLeadToSales(db, {
          matched_region: matchedRegion,
          city: b.city || matchedRegion,
          state: b.state || '',
        });
        if (routeRes.salesEmployee) {
          assignedSalesId = routeRes.salesEmployee.id;
          assignedSalesName = routeRes.salesEmployee.name;
          handoffStatus = 'ASSIGNED_TO_SALES';
        } else {
          handoffStatus = 'UNMATCHED_REGION_ALERT';
          unmatchedRegionAlert = true;
        }
      } else if (warmth === 'NOT_INTERESTED') {
        leadStage = 'CLOSED';
        handoffStatus = 'DROPPED';
      } else if (followupRequested) {
        leadStage = 'FOLLOW_UP';
        handoffStatus = 'FOLLOW_UP';
      }

      const externalId = `TC-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const { id } = await db.insert(
        `INSERT INTO indiamart_leads
         (external_query_id, source, sender_name, sender_company, sender_mobile,
          city, state, matched_region, product_name, brand_preference, requested_qty,
          followup_requested, followup_days, next_followup_date, pricelist_requested, pricelist_sent,
          warmth, rank_turnover, rank_experience, rank_payment_term, rank_behaviour,
          overall_rank_score, dealer_tier, telecomm_notes, qualified_by_user_id,
          lead_stage, assigned_telecomm_id, assigned_sales_id, handoff_status, handed_over_at,
          call_count, last_called_at, reached_out_at, outreach_status, query_time, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'REACHED_OUT', ?, ?, ?)`,
        [
          externalId,
          source,
          senderName,
          senderCompany,
          senderMobile,
          b.city || matchedRegion,
          b.state || '',
          matchedRegion,
          productName,
          brandPref,
          requestedQty,
          followupRequested,
          followupDays,
          nextFollowupDate,
          pricelistRequested,
          pricelistSent,
          warmth,
          rTurn,
          rExp,
          rPay,
          rBeh,
          overall_rank_score,
          dealer_tier,
          teleNotes,
          req.user.id,
          leadStage,
          req.user.department === 'telecomm' ? req.user.id : null,
          assignedSalesId,
          handoffStatus,
          handedOverAt,
          now,
          now,
          now,
          now,
          now,
        ]
      );

      await db.insert(
        `INSERT INTO call_logs (lead_id, user_id, phone_dialed, call_mode, duration_seconds, outcome, notes, external_call_sid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)`,
        [
          id,
          req.user.id,
          senderMobile,
          'reported_call',
          Number(b.call_duration_seconds || 0),
          warmth,
          teleNotes,
          now,
        ]
      );

      const lead = await db.get('SELECT * FROM indiamart_leads WHERE id = ?', [id]);
      res.status(201).json({ lead, unmatchedRegionAlert, assignedSalesName });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/telecomm/leads/:id/call', requireTelecommOrOwner, async (req, res, next) => {
    try {
      const leadId = Number(req.params.id);
      const lead = await db.get('SELECT * FROM indiamart_leads WHERE id = ?', [leadId]);
      if (!lead) return res.status(404).json({ error: 'Lead not found.' });
      const phoneToDial = normalizePhone(req.body.phone || lead.sender_mobile);
      if (!phoneToDial) return res.status(400).json({ error: 'Lead has no valid phone number.' });

      const telephony = await getSetting(db, 'telephony');
      const mode = telephony?.mode || 'device_dialer';
      let externalSid = '';
      let bridgeStatus = 'device_dialer';

      if (mode === 'exotel' && telephony.exotelSid && telephony.exotelApiKey && telephony.exotelApiToken && telephony.exotelCallerId) {
        const sub = telephony.exotelSubdomain || 'api.exotel.com';
        const endpoint = `https://${sub}/v1/Accounts/${telephony.exotelSid}/Calls/connect.json`;
        const authHeader = Buffer.from(`${telephony.exotelApiKey}:${telephony.exotelApiToken}`).toString('base64');
        const params = new URLSearchParams({
          From: req.user.phone,
          To: phoneToDial,
          CallerId: telephony.exotelCallerId,
        });
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { Authorization: `Basic ${authHeader}`, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          return res.status(502).json({ error: data?.RestException?.Message || 'Exotel call bridge failed.' });
        }
        externalSid = data?.Call?.Sid || '';
        bridgeStatus = 'exotel_bridged';
      } else if (mode === 'custom_webhook' && telephony.customWebhookUrl) {
        const resp = await fetch(telephony.customWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agentPhone: req.user.phone, customerPhone: phoneToDial, leadId }),
        });
        if (!resp.ok) {
          return res.status(502).json({ error: 'Telephony webhook call trigger failed.' });
        }
        bridgeStatus = 'webhook_bridged';
      }

      const now = nowIST();
      const { id } = await db.insert(
        `INSERT INTO call_logs (lead_id, user_id, phone_dialed, call_mode, duration_seconds, outcome, notes, external_call_sid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          leadId,
          req.user.id,
          phoneToDial,
          bridgeStatus,
          Number(req.body.duration_seconds || 0),
          req.body.outcome || 'DIALED',
          req.body.notes || '',
          externalSid,
          now,
        ]
      );
      await db.run(
        'UPDATE indiamart_leads SET call_count = COALESCE(call_count, 0) + 1, last_called_at = ?, updated_at = ? WHERE id = ?',
        [now, now, leadId]
      );

      res.status(201).json({
        callLogId: id,
        mode: bridgeStatus,
        dialUri: `tel:+91${phoneToDial.slice(-10)}`,
        externalSid,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/telecomm/leads/:id/qualify', requireTelecommOrOwner, async (req, res, next) => {
    try {
      const leadId = Number(req.params.id);
      const existing = await db.get('SELECT * FROM indiamart_leads WHERE id = ?', [leadId]);
      if (!existing) return res.status(404).json({ error: 'Lead not found.' });

      const b = req.body || {};
      const rTurn = Number(b.rank_turnover);
      const rExp = Number(b.rank_experience);
      const rPay = Number(b.rank_payment_term);
      const rBeh = Number(b.rank_behaviour);
      if (![rTurn, rExp, rPay, rBeh].every((r) => Number.isFinite(r) && r >= 1 && r <= 5)) {
        return res.status(400).json({ error: 'Please rate the customer (1–5) on turnover, experience, payment term, and behaviour.' });
      }
      const { overall_rank_score, dealer_tier } = computeDealerRanking({
        rank_turnover: rTurn,
        rank_experience: rExp,
        rank_payment_term: rPay,
        rank_behaviour: rBeh,
      });

      const senderName = b.sender_name !== undefined ? String(b.sender_name).trim() : existing.sender_name;
      const senderCompany = b.sender_company !== undefined ? String(b.sender_company).trim() : existing.sender_company;
      const matchedRegion = b.matched_region !== undefined ? String(b.matched_region).trim() : existing.matched_region;
      const productName = b.product_name !== undefined ? String(b.product_name).trim() : existing.product_name;
      const brandPref = b.brand_preference || existing.brand_preference || 'Valora Branded';
      const requestedQty = b.requested_qty !== undefined && b.requested_qty !== '' ? Number(b.requested_qty) : existing.requested_qty;
      const followupRequested = b.followup_requested ? 1 : 0;
      const followupDays = followupRequested ? Math.max(1, Number(b.followup_days || 7)) : null;
      const nextFollowupDate = followupRequested ? (b.next_followup_date || addDays(todayIST(), followupDays)) : null;
      const pricelistRequested = b.pricelist_requested ? 1 : 0;
      const pricelistSent = b.pricelist_sent ? 1 : 0;
      const warmth = b.warmth || 'WARM';
      const teleNotes = b.telecomm_notes !== undefined ? String(b.telecomm_notes) : existing.telecomm_notes || '';
      const handoverToSales = Boolean(b.handover_to_sales);
      const now = nowIST();

      let leadStage = existing.lead_stage;
      let handoffStatus = existing.handoff_status;
      let assignedSalesId = existing.assigned_sales_id;
      let handedOverAt = existing.handed_over_at;
      let unmatchedRegionAlert = false;
      let assignedSalesName = null;

      if (handoverToSales) {
        leadStage = 'HANDED_TO_SALES';
        handedOverAt = now;
        const routeRes = await routeLeadToSales(db, {
          ...existing,
          matched_region: matchedRegion,
          city: b.city ?? existing.city,
          state: b.state ?? existing.state,
        });
        if (routeRes.salesEmployee) {
          assignedSalesId = routeRes.salesEmployee.id;
          assignedSalesName = routeRes.salesEmployee.name;
          handoffStatus = 'ASSIGNED_TO_SALES';
        } else {
          assignedSalesId = null;
          handoffStatus = 'UNMATCHED_REGION_ALERT';
          unmatchedRegionAlert = true;
        }
      } else if (warmth === 'NOT_INTERESTED') {
        leadStage = 'CLOSED';
        handoffStatus = 'DROPPED';
      } else if (followupRequested) {
        leadStage = 'FOLLOW_UP';
        handoffStatus = 'FOLLOW_UP';
      } else {
        leadStage = 'TELECOMM';
        handoffStatus = 'CALLED';
      }

      await db.run(
        `UPDATE indiamart_leads
         SET sender_name = ?, sender_company = ?, matched_region = ?, city = ?,
             product_name = ?, brand_preference = ?, requested_qty = ?,
             followup_requested = ?, followup_days = ?, next_followup_date = ?,
             pricelist_requested = ?, pricelist_sent = ?, warmth = ?,
             rank_turnover = ?, rank_experience = ?, rank_payment_term = ?, rank_behaviour = ?,
             overall_rank_score = ?, dealer_tier = ?, telecomm_notes = ?,
             qualified_by_user_id = ?, lead_stage = ?, handoff_status = ?,
             assigned_sales_id = ?, handed_over_at = ?, reached_out_at = COALESCE(reached_out_at, ?), updated_at = ?
         WHERE id = ?`,
        [
          senderName,
          senderCompany,
          matchedRegion,
          b.city ?? existing.city,
          productName,
          brandPref,
          requestedQty,
          followupRequested,
          followupDays,
          nextFollowupDate,
          pricelistRequested,
          pricelistSent,
          warmth,
          rTurn,
          rExp,
          rPay,
          rBeh,
          overall_rank_score,
          dealer_tier,
          teleNotes,
          req.user.id,
          leadStage,
          handoffStatus,
          assignedSalesId,
          handedOverAt,
          now,
          now,
          leadId,
        ]
      );

      const updated = await db.get('SELECT * FROM indiamart_leads WHERE id = ?', [leadId]);
      res.json({ lead: updated, unmatchedRegionAlert, assignedSalesName });
    } catch (err) {
      next(err);
    }
  });

  // Employee Monthly Sales Target (employee can set target & log achieved sales; salary remains hidden)
  app.get('/api/employee/target', requireAuth, async (req, res, next) => {
    try {
      const monthKey = String(req.query.month || getMonthKeyIST());
      const targetState = await getMonthlyTargetState(db, req.user.id, monthKey);
      res.json({ targetState });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/employee/target', requireAuth, async (req, res, next) => {
    try {
      const monthKey = String(req.body.month_key || getMonthKeyIST());
      const updates = {};
      if (req.body.employee_custom_target_inr !== undefined) {
        updates.employee_custom_target_inr =
          req.body.employee_custom_target_inr === '' || req.body.employee_custom_target_inr == null
            ? null
            : Number(req.body.employee_custom_target_inr);
      }
      if (req.body.achieved_sales_inr !== undefined) {
        updates.achieved_sales_inr = Number(req.body.achieved_sales_inr || 0);
      }
      if (req.body.notes !== undefined) {
        updates.notes = String(req.body.notes);
      }
      const targetState = await saveMonthlyTarget(db, req.user.id, monthKey, updates, req.user.id);
      res.json({ targetState });
    } catch (err) {
      next(err);
    }
  });

  // Weekly Lead Maturity Analysis (Employee-registered)
  app.get('/api/employee/maturity', requireAuth, async (req, res, next) => {
    try {
      const { rows } = await db.query(
        'SELECT * FROM weekly_lead_maturity WHERE user_id = ? ORDER BY week_start_date DESC, created_at DESC LIMIT 100',
        [req.user.id]
      );
      res.json({ entries: rows, currentWeek: getWeekBoundsIST(todayIST()) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/employee/maturity', requireAuth, async (req, res, next) => {
    try {
      const b = req.body;
      const dealerName = String(b.dealer_name || '').trim();
      const productSummary = String(b.product_summary || '').trim();
      const originalQty = Number(b.original_qty);
      const maturedQty = Number(b.matured_qty);
      if (!dealerName || !productSummary) {
        return res.status(400).json({ error: 'Dealer name and product summary are required.' });
      }
      if (!Number.isFinite(originalQty) || originalQty <= 0) {
        return res.status(400).json({ error: 'Original requested quantity must be greater than 0.' });
      }
      if (!Number.isFinite(maturedQty) || maturedQty < 0) {
        return res.status(400).json({ error: 'Matured quantity must be 0 or greater.' });
      }

      const week = b.week_start_date && b.week_end_date
        ? { start: b.week_start_date, end: b.week_end_date }
        : getWeekBoundsIST(b.reference_date || todayIST());

      const pct = Math.round((maturedQty / originalQty) * 1000) / 10;
      let status = b.maturity_status;
      if (!status) {
        if (maturedQty >= originalQty) status = 'FULLY_MATURED';
        else if (maturedQty > 0) status = 'PARTIALLY_MATURED';
        else status = 'DROPPED';
      }

      const now = nowIST();
      const { id } = await db.insert(
        `INSERT INTO weekly_lead_maturity
         (user_id, week_start_date, week_end_date, indiamart_lead_id, dealer_visit_id, dealer_name, product_summary,
          original_qty, matured_qty, maturity_percent, agreed_value_inr, maturity_status, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user.id,
          week.start,
          week.end,
          b.indiamart_lead_id ? Number(b.indiamart_lead_id) : null,
          b.dealer_visit_id ? Number(b.dealer_visit_id) : null,
          dealerName,
          productSummary,
          originalQty,
          maturedQty,
          pct,
          Number(b.agreed_value_inr || 0),
          status,
          b.notes || '',
          now,
          now,
        ]
      );
      const created = await db.get('SELECT * FROM weekly_lead_maturity WHERE id = ?', [id]);
      res.status(201).json({ entry: created });
    } catch (err) {
      next(err);
    }
  });

  // ---------------- OWNER / ADMIN ENDPOINTS ----------------
  app.get('/api/admin/overview', requireOwner, async (req, res, next) => {
    try {
      const range = resolvePeriodRange(req.query.period, req.query.start, req.query.end);
      const dataset = await gatherAnalyticsDataset(db, range.start, range.end);
      const { rows: reportRuns } = await db.query('SELECT * FROM report_runs ORDER BY created_at DESC LIMIT 20', []);
      const { rows: unmatchedRegionLeads } = await db.query(
        "SELECT * FROM indiamart_leads WHERE handoff_status = 'UNMATCHED_REGION_ALERT' ORDER BY handed_over_at DESC, created_at DESC",
        []
      );
      res.json({
        ...dataset,
        period: range.period,
        reportRuns,
        unmatchedRegionLeads,
        unmatchedRegionAlertsCount: unmatchedRegionLeads.length,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/admin/employees', requireOwner, async (req, res, next) => {
    try {
      const { rows } = await db.query(
        "SELECT id, name, phone, role, department, assigned_regions, work_days, monthly_salary, active, consent_accepted_at, is_demo, created_at FROM users WHERE role = 'employee' ORDER BY created_at DESC",
        []
      );
      const privacy = await getSetting(db, 'security_privacy');
      res.json({
        employees: rows.map((r) => ({
          ...r,
          department: r.department || 'sales',
          monthly_salary: Number(r.monthly_salary || 0),
          assigned_regions: safeJsonParse(r.assigned_regions, []),
          work_days: r.work_days ? safeJsonParse(r.work_days, null) : null,
          active: Boolean(r.active),
          is_demo: Boolean(r.is_demo),
        })),
        defaultSalesPassword: privacy?.defaultSalesPassword || process.env.DEFAULT_SALES_PASSWORD || 'sales#1234',
        defaultTelecommPassword: privacy?.defaultTelecommPassword || process.env.DEFAULT_TELECOMM_PASSWORD || 'telecomm#1234',
        defaultEmployeePassword: privacy?.defaultSalesPassword || process.env.DEFAULT_EMPLOYEE_PASSWORD || 'sales#1234',
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/employees', requireOwner, async (req, res, next) => {
    try {
      const name = String(req.body.name || '').trim();
      const phone = normalizePhone(req.body.phone);
      const department = req.body.department === 'telecomm' ? 'telecomm' : 'sales';
      const monthlySalary = Number(req.body.monthly_salary || 0);
      if (!name) return res.status(400).json({ error: 'Employee name is required.' });
      if (phone.length < 10) return res.status(400).json({ error: 'Valid 10-digit mobile number is required.' });
      if (!Number.isFinite(monthlySalary) || monthlySalary < 0) {
        return res.status(400).json({ error: 'Monthly salary must be 0 or greater.' });
      }

      const existing = await db.get('SELECT id FROM users WHERE phone = ?', [phone]);
      if (existing) return res.status(409).json({ error: 'A user with this phone number already exists.' });

      const privacy = await getSetting(db, 'security_privacy');
      const deptDefaultPw =
        department === 'telecomm'
          ? privacy?.defaultTelecommPassword || process.env.DEFAULT_TELECOMM_PASSWORD || 'telecomm#1234'
          : privacy?.defaultSalesPassword || process.env.DEFAULT_SALES_PASSWORD || 'sales#1234';
      const rawPassword = String(req.body.password || deptDefaultPw);
      if (rawPassword.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });

      const regions = Array.isArray(req.body.assigned_regions)
        ? req.body.assigned_regions.map((r) => String(r).trim()).filter(Boolean)
        : String(req.body.assigned_regions || '')
            .split(',')
            .map((r) => r.trim())
            .filter(Boolean);

      const now = nowIST();
      const { id } = await db.insert(
        `INSERT INTO users (name, phone, role, department, password_hash, assigned_regions, work_days, monthly_salary, active, is_demo, created_at, updated_at)
         VALUES (?, ?, 'employee', ?, ?, ?, ?, ?, 1, 0, ?, ?)`,
        [
          name,
          phone,
          department,
          hashPassword(rawPassword),
          JSON.stringify(regions),
          req.body.work_days ? JSON.stringify(req.body.work_days) : null,
          monthlySalary,
          now,
          now,
        ]
      );

      // Automatically route any unmatched Sales-handed-over leads or Telecomm leads matching this new employee's regions
      let newlyMatchedLeads = 0;
      if (regions.length) {
        const lowerRegions = regions.map((r) => r.toLowerCase());
        if (department === 'sales') {
          const { rows: waitingSales } = await db.query(
            "SELECT * FROM indiamart_leads WHERE lead_stage = 'HANDED_TO_SALES' AND assigned_sales_id IS NULL",
            []
          );
          for (const lead of waitingSales) {
            const hay = [lead.matched_region, lead.city, lead.state, lead.address].filter(Boolean).join(' ').toLowerCase();
            if (lowerRegions.some((rg) => hay.includes(rg))) {
              await db.run(
                "UPDATE indiamart_leads SET assigned_sales_id = ?, handoff_status = 'ASSIGNED_TO_SALES', updated_at = ? WHERE id = ?",
                [id, now, lead.id]
              );
              newlyMatchedLeads += 1;
            }
          }
        } else {
          const { rows: waitingTele } = await db.query(
            "SELECT * FROM indiamart_leads WHERE lead_stage IN ('TELECOMM', 'FOLLOW_UP') AND assigned_telecomm_id IS NULL",
            []
          );
          for (const lead of waitingTele) {
            const hay = [lead.matched_region, lead.city, lead.state, lead.address].filter(Boolean).join(' ').toLowerCase();
            if (lowerRegions.some((rg) => hay.includes(rg))) {
              await db.run('UPDATE indiamart_leads SET assigned_telecomm_id = ?, updated_at = ? WHERE id = ?', [
                id,
                now,
                lead.id,
              ]);
              newlyMatchedLeads += 1;
            }
          }
        }
      }

      const created = await db.get(
        'SELECT id, name, phone, role, department, assigned_regions, work_days, monthly_salary, active, created_at FROM users WHERE id = ?',
        [id]
      );
      res.status(201).json({
        employee: {
          ...created,
          department: created.department || 'sales',
          monthly_salary: Number(created.monthly_salary || 0),
          assigned_regions: safeJsonParse(created.assigned_regions, []),
          active: Boolean(created.active),
        },
        newlyMatchedLeads,
      });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/admin/employees/:id', requireOwner, async (req, res, next) => {
    try {
      const empId = Number(req.params.id);
      const emp = await db.get("SELECT * FROM users WHERE id = ? AND role = 'employee'", [empId]);
      if (!emp) return res.status(404).json({ error: 'Employee not found.' });

      const name = req.body.name != null ? String(req.body.name).trim() : emp.name;
      const phone = req.body.phone != null ? normalizePhone(req.body.phone) : emp.phone;
      const department =
        req.body.department != null
          ? req.body.department === 'telecomm'
            ? 'telecomm'
            : 'sales'
          : emp.department || 'sales';
      const active = req.body.active != null ? (req.body.active ? 1 : 0) : emp.active;
      const monthlySalary =
        req.body.monthly_salary !== undefined ? Number(req.body.monthly_salary || 0) : Number(emp.monthly_salary || 0);
      const regions =
        req.body.assigned_regions != null
          ? Array.isArray(req.body.assigned_regions)
            ? req.body.assigned_regions.map((r) => String(r).trim()).filter(Boolean)
            : String(req.body.assigned_regions)
                .split(',')
                .map((r) => r.trim())
                .filter(Boolean)
          : safeJsonParse(emp.assigned_regions, []);

      let passwordHash = emp.password_hash;
      if (req.body.resetPassword) {
        passwordHash = hashPassword(String(req.body.resetPassword));
      }

      await db.run(
        `UPDATE users SET name = ?, phone = ?, department = ?, active = ?, assigned_regions = ?, monthly_salary = ?, password_hash = ?, updated_at = ? WHERE id = ?`,
        [name, phone, department, active, JSON.stringify(regions), monthlySalary, passwordHash, nowIST(), empId]
      );
      const updated = await db.get(
        'SELECT id, name, phone, role, department, assigned_regions, monthly_salary, active, created_at FROM users WHERE id = ?',
        [empId]
      );
      res.json({
        employee: {
          ...updated,
          department: updated.department || 'sales',
          monthly_salary: Number(updated.monthly_salary || 0),
          assigned_regions: safeJsonParse(updated.assigned_regions, []),
          active: Boolean(updated.active),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // Owner Attendance Override + Audit
  app.post('/api/admin/attendance/override', requireOwner, async (req, res, next) => {
    try {
      const employeeId = Number(req.body.employee_id);
      const workDate = String(req.body.work_date || todayIST());
      const newStatus = String(req.body.new_status || 'CORRECTED_PRESENT');
      const evidenceNote = String(req.body.evidence_note || '').trim();
      if (!employeeId || !evidenceNote) {
        return res.status(400).json({ error: 'Employee ID and evidence note are mandatory for attendance correction.' });
      }
      const now = nowIST();
      let att = await db.get('SELECT * FROM attendance_logs WHERE user_id = ? AND work_date = ?', [
        employeeId,
        workDate,
      ]);
      const oldStatus = att ? att.status : 'ABSENT';

      if (att) {
        await db.run('UPDATE attendance_logs SET status = ?, notes = ?, updated_at = ? WHERE id = ?', [
          newStatus,
          `Owner correction: ${evidenceNote}`,
          now,
          att.id,
        ]);
      } else {
        const { id } = await db.insert(
          `INSERT INTO attendance_logs (user_id, work_date, status, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [employeeId, workDate, newStatus, `Owner correction: ${evidenceNote}`, now, now]
        );
        att = await db.get('SELECT * FROM attendance_logs WHERE id = ?', [id]);
      }

      await db.insert(
        `INSERT INTO attendance_audit_logs (attendance_id, employee_id, changed_by_user_id, old_status, new_status, evidence_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [att.id, employeeId, req.user.id, oldStatus, newStatus, evidenceNote, now]
      );

      res.json({ attendance: await db.get('SELECT * FROM attendance_logs WHERE id = ?', [att.id]) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/attendance/run-cutoff', requireOwner, async (req, res, next) => {
    try {
      const result = await enforceAttendanceCutoff(db, req.body.date || todayIST());
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Storefront GPS fallback review
  app.patch('/api/admin/visits/:id/gps-review', requireOwner, async (req, res, next) => {
    try {
      const visitId = Number(req.params.id);
      const status = ['OWNER_APPROVED', 'OWNER_REJECTED', 'VERIFIED'].includes(req.body.gps_verification_status)
        ? req.body.gps_verification_status
        : 'OWNER_APPROVED';
      await db.run(
        'UPDATE dealer_visits SET gps_verification_status = ?, gps_review_note = ? WHERE id = ?',
        [status, req.body.gps_review_note || '', visitId]
      );
      const updated = await db.get('SELECT * FROM dealer_visits WHERE id = ?', [visitId]);
      res.json({ visit: updated });
    } catch (err) {
      next(err);
    }
  });

  // Admin full edit control over any dealer visit
  app.patch('/api/admin/visits/:id', requireOwner, async (req, res, next) => {
    try {
      const visitId = Number(req.params.id);
      const existing = await db.get('SELECT * FROM dealer_visits WHERE id = ?', [visitId]);
      if (!existing) return res.status(404).json({ error: 'Visit not found.' });

      const b = req.body || {};
      const rTurn = b.rank_turnover !== undefined ? Number(b.rank_turnover) : existing.rank_turnover;
      const rExp = b.rank_experience !== undefined ? Number(b.rank_experience) : existing.rank_experience;
      const rPay = b.rank_payment_term !== undefined ? Number(b.rank_payment_term) : existing.rank_payment_term;
      const rBeh = b.rank_behaviour !== undefined ? Number(b.rank_behaviour) : existing.rank_behaviour;
      const { overall_rank_score, dealer_tier } = computeDealerRanking({
        rank_turnover: rTurn,
        rank_experience: rExp,
        rank_payment_term: rPay,
        rank_behaviour: rBeh,
      });

      await db.run(
        `UPDATE dealer_visits
         SET business_name = ?, contact_person = ?, mobile = ?, address = ?, region = ?,
             entity_type = ?, gst_number = ?, annual_turnover = ?, years_in_industry = ?,
             other_brands = ?, brand_interest = ?,
             rank_turnover = ?, rank_experience = ?, rank_payment_term = ?, rank_behaviour = ?,
             overall_rank_score = ?, dealer_tier = ?, order_value_inr = ?,
             payment_method = ?, payment_method_custom = ?, terms = ?, notes = ?,
             visit_outcome = ?, lead_status = ?
         WHERE id = ?`,
        [
          b.business_name ?? existing.business_name,
          b.contact_person ?? existing.contact_person,
          b.mobile ?? existing.mobile,
          b.address ?? existing.address,
          b.region ?? existing.region,
          b.entity_type ?? existing.entity_type,
          b.gst_number ?? existing.gst_number,
          b.annual_turnover ?? existing.annual_turnover,
          b.years_in_industry !== undefined ? Number(b.years_in_industry) : existing.years_in_industry,
          b.other_brands ?? existing.other_brands,
          b.brand_interest ?? existing.brand_interest,
          rTurn,
          rExp,
          rPay,
          rBeh,
          overall_rank_score,
          dealer_tier,
          b.order_value_inr !== undefined ? Number(b.order_value_inr) : existing.order_value_inr,
          b.payment_method ?? existing.payment_method,
          b.payment_method_custom ?? existing.payment_method_custom,
          b.terms ?? existing.terms,
          b.notes ?? existing.notes,
          b.visit_outcome ?? existing.visit_outcome,
          b.lead_status ?? existing.lead_status,
          visitId,
        ]
      );
      const updated = await db.get('SELECT * FROM dealer_visits WHERE id = ?', [visitId]);
      res.json({ visit: { ...updated, products: safeJsonParse(updated.products_json, []) } });
    } catch (err) {
      next(err);
    }
  });

  // Admin full edit control over any conveyance entry (odometer, distance, rate, amount)
  app.patch('/api/admin/conveyance/:id', requireOwner, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await db.get('SELECT * FROM conveyance_entries WHERE id = ?', [id]);
      if (!existing) return res.status(404).json({ error: 'Conveyance entry not found.' });

      const b = req.body || {};
      const initOdo = b.initial_odometer !== undefined ? Number(b.initial_odometer) : existing.initial_odometer;
      const finalOdo = b.final_odometer !== undefined ? Number(b.final_odometer) : existing.final_odometer;
      const rate = b.rate_per_km_applied !== undefined ? Number(b.rate_per_km_applied) : existing.rate_per_km_applied ?? 2.5;
      let dist = b.distance_km !== undefined ? Number(b.distance_km) : existing.distance_km;
      if (b.initial_odometer !== undefined || b.final_odometer !== undefined) {
        if (initOdo != null && finalOdo != null && finalOdo >= initOdo) {
          dist = Math.round((finalOdo - initOdo) * 100) / 100;
        }
      }
      const amount =
        b.amount !== undefined
          ? Number(b.amount)
          : dist != null && rate != null
            ? Math.round(dist * rate * 100) / 100
            : existing.amount;

      await db.run(
        `UPDATE conveyance_entries
         SET initial_odometer = ?, final_odometer = ?, distance_km = ?, rate_per_km_applied = ?,
             amount = ?, travel_mode = ?, route_description = ?, updated_at = ?
         WHERE id = ?`,
        [
          initOdo,
          finalOdo,
          dist,
          rate,
          amount,
          b.travel_mode ?? existing.travel_mode,
          b.route_description ?? existing.route_description,
          nowIST(),
          id,
        ]
      );
      const updated = await db.get('SELECT * FROM conveyance_entries WHERE id = ?', [id]);
      res.json({ entry: updated });
    } catch (err) {
      next(err);
    }
  });

  // Admin-only Payroll, Leave Deductions, Sales Targets & Monthly Incentive Eligibility
  app.get('/api/admin/payroll', requireOwner, async (req, res, next) => {
    try {
      const monthKey = String(req.query.month || getMonthKeyIST());
      const { rows: employees } = await db.query(
        "SELECT id, name, phone, role, assigned_regions, work_days, monthly_salary, active FROM users WHERE role = 'employee' ORDER BY name ASC",
        []
      );
      const payroll = [];
      for (const emp of employees) {
        payroll.push(await computeEmployeePayrollAndIncentive(db, emp, monthKey));
      }
      const settings = await getAllSettings(db);
      res.json({
        monthKey,
        payroll,
        payrollTargetsConfig: settings.payroll_targets,
        incentiveRules: settings.incentive_rules,
      });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/admin/targets/:employeeId', requireOwner, async (req, res, next) => {
    try {
      const empId = Number(req.params.employeeId);
      const monthKey = String(req.body.month_key || getMonthKeyIST());
      const state = await saveMonthlyTarget(db, empId, monthKey, req.body || {}, req.user.id);
      res.json({ targetState: state });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/admin/incentives/:employeeId', requireOwner, async (req, res, next) => {
    try {
      const empId = Number(req.params.employeeId);
      const monthKey = String(req.body.month_key || getMonthKeyIST());
      const status = ['PENDING', 'APPROVED', 'HOLD', 'PAID', 'INELIGIBLE'].includes(req.body.status)
        ? req.body.status
        : 'APPROVED';
      const approvedBonus = Number(req.body.approved_bonus_inr ?? 0);
      const adminNote = String(req.body.admin_note || '');
      const now = nowIST();

      const existing = await db.get(
        'SELECT * FROM monthly_incentives WHERE user_id = ? AND month_key = ?',
        [empId, monthKey]
      );
      if (existing) {
        await db.run(
          `UPDATE monthly_incentives
           SET status = ?, approved_bonus_inr = ?, admin_note = ?, updated_by_user_id = ?, updated_at = ?
           WHERE id = ?`,
          [status, approvedBonus, adminNote, req.user.id, now, existing.id]
        );
      } else {
        await db.insert(
          `INSERT INTO monthly_incentives
           (user_id, month_key, eligible, recommended_bonus_inr, approved_bonus_inr, status, admin_note, updated_by_user_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [empId, monthKey, status === 'INELIGIBLE' ? 0 : 1, approvedBonus, approvedBonus, status, adminNote, req.user.id, now, now]
        );
      }
      const updated = await db.get('SELECT * FROM monthly_incentives WHERE user_id = ? AND month_key = ?', [
        empId,
        monthKey,
      ]);
      res.json({ incentive: updated });
    } catch (err) {
      next(err);
    }
  });

  // Conveyance Verification & Payment Done
  app.patch('/api/admin/conveyance/:id/verify', requireOwner, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const status = ['VERIFIED', 'PAID', 'REJECTED', 'PENDING'].includes(req.body.verification_status)
        ? req.body.verification_status
        : 'VERIFIED';
      const now = nowIST();
      await db.run(
        `UPDATE conveyance_entries
         SET verification_status = ?, owner_payment_ref = ?, owner_payment_mode = ?,
             verified_by_user_id = ?, verified_at = ?, verification_note = ?, updated_at = ?
         WHERE id = ?`,
        [
          status,
          req.body.owner_payment_ref || '',
          req.body.owner_payment_mode || '',
          req.user.id,
          now,
          req.body.verification_note || '',
          now,
          id,
        ]
      );
      const updated = await db.get('SELECT * FROM conveyance_entries WHERE id = ?', [id]);
      res.json({ entry: updated });
    } catch (err) {
      next(err);
    }
  });

  // Admin Shift Route Map & Odometer Cross-Check
  app.get('/api/admin/routes', requireOwner, async (req, res, next) => {
    try {
      const workDate = String(req.query.date || todayIST());
      const empId = req.query.employee_id ? Number(req.query.employee_id) : null;
      const routeCfg = await getSetting(db, 'route_tracking');

      if (!empId) {
        return res.json({ date: workDate, points: [], gpsDistanceKm: 0, claimedDistanceKm: 0, crossCheck: null, routeCfg });
      }

      const { rows: breadcrumbs } = await db.query(
        'SELECT * FROM location_breadcrumbs WHERE user_id = ? AND work_date = ? ORDER BY recorded_at ASC',
        [empId, workDate]
      );
      const { rows: visits } = await db.query(
        'SELECT id, business_name, entity_type, visit_date, photo_lat, photo_lng, photo_accuracy, photo_captured_at, gps_verification_status FROM dealer_visits WHERE user_id = ? AND visit_date = ? ORDER BY created_at ASC',
        [empId, workDate]
      );
      const { rows: convs } = await db.query(
        'SELECT id, initial_odometer, final_odometer, distance_km, amount, route_description, verification_status FROM conveyance_entries WHERE user_id = ? AND entry_date = ?',
        [empId, workDate]
      );
      const attendance = await db.get(
        'SELECT * FROM attendance_logs WHERE user_id = ? AND work_date = ?',
        [empId, workDate]
      );

      // Combine breadcrumbs (or synthesize from attendance/visits if breadcrumbs empty on older records)
      let allPoints = [...breadcrumbs];
      if (allPoints.length === 0) {
        if (attendance?.punch_in_lat != null && attendance?.punch_in_lng != null) {
          allPoints.push({
            lat: attendance.punch_in_lat,
            lng: attendance.punch_in_lng,
            accuracy: attendance.punch_in_accuracy,
            source: 'punch_in',
            label: 'Punch-In',
            recorded_at: attendance.punch_in_at,
          });
        }
        for (const v of visits) {
          if (v.photo_lat != null && v.photo_lng != null) {
            allPoints.push({
              lat: v.photo_lat,
              lng: v.photo_lng,
              accuracy: v.photo_accuracy,
              source: 'visit',
              label: v.business_name,
              recorded_at: v.photo_captured_at,
            });
          }
        }
        if (attendance?.punch_out_lat != null && attendance?.punch_out_lng != null) {
          allPoints.push({
            lat: attendance.punch_out_lat,
            lng: attendance.punch_out_lng,
            accuracy: attendance.punch_out_accuracy,
            source: 'punch_out',
            label: 'Punch-Out',
            recorded_at: attendance.punch_out_at,
          });
        }
      }

      const { filteredPoints, gpsDistanceKm } = computeRouteStats(allPoints);
      const claimedDistanceKm = Math.round(convs.reduce((s, c) => s + Number(c.distance_km || 0), 0) * 100) / 100;
      const crossCheck = evaluateRouteCrossCheck({
        gpsDistanceKm,
        claimedDistanceKm,
        pointCount: filteredPoints.length,
        mismatchThresholdPct: Number(routeCfg?.mismatchThresholdPct ?? 35),
      });

      res.json({
        date: workDate,
        employeeId: empId,
        attendance,
        visits,
        conveyance: convs,
        points: filteredPoints,
        rawPointCount: allPoints.length,
        gpsDistanceKm,
        claimedDistanceKm,
        crossCheck,
        routeCfg,
      });
    } catch (err) {
      next(err);
    }
  });

  // IndiaMART Admin Routes
  app.get('/api/admin/leads', requireOwner, async (req, res, next) => {
    try {
      const { rows } = await db.query(
        `SELECT l.*, tu.name AS assigned_telecomm_name, su.name AS assigned_sales_name
         FROM indiamart_leads l
         LEFT JOIN users tu ON tu.id = l.assigned_telecomm_id
         LEFT JOIN users su ON su.id = l.assigned_sales_id
         ORDER BY l.created_at DESC`,
        []
      );
      res.json({ leads: rows });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/leads/import', requireOwner, async (req, res, next) => {
    try {
      let rows = [];
      if (typeof req.body.csvText === 'string') {
        rows = parseCSVLeads(req.body.csvText);
      } else if (Array.isArray(req.body.leads)) {
        rows = req.body.leads;
      } else if (req.body.sender_company || req.body.sender_name || req.body.product_name) {
        rows = [req.body];
      }
      if (!rows.length) {
        return res.status(400).json({ error: 'No valid lead rows provided.' });
      }
      const source = req.body.source || (req.body.csvText ? 'csv_import' : 'manual');
      const summary = await upsertIndiaMARTLeads(db, rows, source);
      res.status(201).json(summary);
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/admin/leads/:id/assign', requireOwner, async (req, res, next) => {
    try {
      const leadId = Number(req.params.id);
      const empId = req.body.assigned_employee_id ? Number(req.body.assigned_employee_id) : null;
      const emp = empId ? await db.get('SELECT id, department FROM users WHERE id = ?', [empId]) : null;
      const now = nowIST();
      if (emp?.department === 'telecomm') {
        await db.run('UPDATE indiamart_leads SET assigned_telecomm_id = ?, updated_at = ? WHERE id = ?', [
          empId,
          now,
          leadId,
        ]);
      } else {
        await db.run(
          `UPDATE indiamart_leads
           SET assigned_sales_id = ?, assigned_employee_id = ?,
               lead_stage = CASE WHEN ? IS NOT NULL THEN 'HANDED_TO_SALES' ELSE lead_stage END,
               handoff_status = CASE WHEN ? IS NOT NULL THEN 'ASSIGNED_TO_SALES' ELSE handoff_status END,
               handed_over_at = COALESCE(handed_over_at, ?), updated_at = ?
           WHERE id = ?`,
          [empId, empId, empId, empId, now, now, leadId]
        );
      }
      const updated = await db.get('SELECT * FROM indiamart_leads WHERE id = ?', [leadId]);
      res.json({ lead: updated });
    } catch (err) {
      next(err);
    }
  });

  // Settings
  app.get('/api/admin/settings', requireOwner, async (req, res, next) => {
    try {
      const settings = await getAllSettings(db);
      res.json({
        ...settings,
        smtp: {
          ...settings.smtp,
          passConfigured: Boolean(settings.smtp?.pass),
          pass: settings.smtp?.pass ? maskSecret(settings.smtp.pass) : '',
        },
        telephony: {
          ...settings.telephony,
          exotelApiToken: settings.telephony?.exotelApiToken ? maskSecret(settings.telephony.exotelApiToken) : '',
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/admin/settings', requireOwner, async (req, res, next) => {
    try {
      const current = await getAllSettings(db);
      const body = req.body || {};

      for (const key of ['org_profile', 'schedule', 'catalog', 'reports', 'security_privacy', 'conveyance', 'payroll_targets', 'incentive_rules', 'route_tracking']) {
        if (body[key]) {
          await saveSetting(db, key, { ...current[key], ...body[key] });
        }
      }

      if (body.smtp) {
        const nextSmtp = { ...current.smtp, ...body.smtp };
        if (typeof body.smtp.pass === 'string' && body.smtp.pass.startsWith('*')) {
          nextSmtp.pass = current.smtp?.pass || '';
        }
        delete nextSmtp.passConfigured;
        await saveSetting(db, 'smtp', nextSmtp);
      }

      if (body.telephony) {
        const nextTel = { ...current.telephony, ...body.telephony };
        if (typeof body.telephony.exotelApiToken === 'string' && body.telephony.exotelApiToken.startsWith('*')) {
          nextTel.exotelApiToken = current.telephony?.exotelApiToken || '';
        }
        await saveSetting(db, 'telephony', nextTel);
      }

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Excel Reports & Scheduled Email
  app.get('/api/admin/reports/download', requireOwner, async (req, res, next) => {
    try {
      const range = resolvePeriodRange(req.query.period, req.query.start, req.query.end);
      const filename = `valora-report-${range.period}-${range.start}-to-${range.end}.xlsx`;
      const { buffer } = await generateExcelReportBuffer(db, range.start, range.end, range.period);
      const reportSettings = await getSetting(db, 'reports');
      let backupPath = null;
      if (reportSettings?.localBackupEnabled) {
        backupPath = saveReportBackup(buffer, filename, reportSettings.backupDir || './backups');
      }
      await db.insert(
        `INSERT INTO report_runs (period, start_date, end_date, trigger_type, email_status, backup_path, created_by_user_id, created_at)
         VALUES (?, ?, ?, 'manual_download', 'n/a', ?, ?, ?)`,
        [range.period, range.start, range.end, backupPath, req.user.id, nowIST()]
      );
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/reports/email-now', requireOwner, async (req, res, next) => {
    try {
      const range = resolvePeriodRange(req.body.period, req.body.start, req.body.end);
      const filename = `valora-report-${range.period}-${range.start}-to-${range.end}.xlsx`;
      const { buffer, data } = await generateExcelReportBuffer(db, range.start, range.end, range.period);
      const reportSettings = await getSetting(db, 'reports');
      let backupPath = null;
      if (reportSettings?.localBackupEnabled) {
        backupPath = saveReportBackup(buffer, filename, reportSettings.backupDir || './backups');
      }
      const emailResult = await sendScheduledReportEmail(db, buffer, filename, data.range, data.totals);
      await db.insert(
        `INSERT INTO report_runs (period, start_date, end_date, trigger_type, email_status, backup_path, created_by_user_id, created_at)
         VALUES (?, ?, ?, 'manual_email', ?, ?, ?, ?)`,
        [range.period, range.start, range.end, emailResult.status, backupPath, req.user.id, nowIST()]
      );
      res.json({ ...emailResult, backupPath });
    } catch (err) {
      next(err);
    }
  });

  app.use((err, req, res, _next) => {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  return app;
}
