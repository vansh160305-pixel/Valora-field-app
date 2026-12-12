import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import { hashPassword, normalizePhone, safeJsonParse } from './auth.js';
import { nowIST } from './time.js';

const { Pool } = pg;

export const DEFAULT_SETTINGS = {
  org_profile: {
    companyName: 'Vaibhav Electronics and Trading Company',
    brandName: 'Valora',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
  },
  schedule: {
    workDays: [1, 2, 3, 4, 5, 6], // Mon-Sat
    cutoffTime: '10:30', // 10:30 AM IST
    holidays: ['2026-01-26', '2026-08-15', '2026-10-02'],
  },
  catalog: {
    products: ['TVs', 'Coolers', 'Washing Machines', 'Geysers', 'Irons'],
    paymentMethods: ['Cash', 'UPI', 'NEFT / RTGS', 'Cheque', 'Credit Terms'],
    visitOutcomes: ['Order Confirmed', 'Quotation Sent', 'Follow-up Required', 'Sample Requested', 'Not Interested', 'Other'],
    leadStatuses: ['New', 'Contacted', 'Qualified', 'Negotiation', 'Won', 'Lost'],
  },
  reports: {
    autoEmailEnabled: false,
    recipientEmail: process.env.REPORT_RECIPIENT_EMAIL || '',
    frequency: 'daily', // daily | weekly | monthly
    sendTime: '20:30',
    localBackupEnabled: true,
    backupDir: process.env.BACKUP_DIR || './backups',
  },
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    fromEmail: process.env.SMTP_FROM || process.env.SMTP_USER || '',
  },
  security_privacy: {
    dataRetentionDays: 365,
    sessionDays: 7,
    defaultEmployeePassword: process.env.DEFAULT_EMPLOYEE_PASSWORD || 'sales#1234',
    defaultSalesPassword: process.env.DEFAULT_SALES_PASSWORD || 'sales#1234',
    defaultTelecommPassword: process.env.DEFAULT_TELECOMM_PASSWORD || 'telecomm#1234',
    gpsConsentNotice:
      'Location is captured at punch-in, punch-out, storefront photo capture, and (when Shift Route Tracking is enabled) periodically while punched in. Tracking stops automatically on punch-out.',
  },
  telephony: {
    mode: 'device_dialer', // device_dialer | exotel | custom_webhook
    exotelSid: '',
    exotelApiKey: '',
    exotelApiToken: '',
    exotelSubdomain: 'api.exotel.com',
    exotelCallerId: '',
    customWebhookUrl: '',
  },
  route_tracking: {
    enabled: true,
    intervalSeconds: 120,
    minDistanceMeters: 150,
    mismatchThresholdPct: 35,
  },
  conveyance: {
    ratePerKm: 2.5,
    requireInitialOdometer: true,
  },
  payroll_targets: {
    paidMonthlyLeaves: 1,
    sundayIsPaidOff: true,
    targetSalaryMultiplier: 120,
    monthEndReminderDays: 7,
    deductionBasis: 'working_days',
  },
  incentive_rules: {
    minTargetPct: 100,
    minAttendancePct: 85,
    minVisitsCount: 15,
    gstRatePct: 18,
    surplusBonusMultiplier: 0.5,
    flatBonusInr: 0,
  },
};

function toPgSql(sql) {
  let idx = 0;
  let out = '';
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && sql[i - 1] !== '\\') {
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

export async function createDatabase(options = {}) {
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  const isPostgres = Boolean(databaseUrl && databaseUrl.trim());

  let adapter;
  if (isPostgres) {
    const useSSL =
      !databaseUrl.includes('localhost') &&
      !databaseUrl.includes('127.0.0.1') &&
      process.env.PG_SSL !== 'false';
    const pool = new Pool({
      connectionString: databaseUrl,
      ssl: useSSL ? { rejectUnauthorized: false } : false,
    });
    adapter = {
      dialect: 'postgres',
      async query(sql, params = []) {
        const res = await pool.query(toPgSql(sql), params);
        return { rows: res.rows, rowCount: res.rowCount };
      },
      async get(sql, params = []) {
        const res = await pool.query(toPgSql(sql), params);
        return res.rows[0] || null;
      },
      async run(sql, params = []) {
        const res = await pool.query(toPgSql(sql), params);
        return { rowCount: res.rowCount, lastInsertRowid: res.rows?.[0]?.id ?? null };
      },
      async insert(sql, params = []) {
        const pgSql = toPgSql(sql).trim().replace(/;$/, '') + ' RETURNING id';
        const res = await pool.query(pgSql, params);
        return { id: Number(res.rows[0].id) };
      },
      async exec(sql) {
        await pool.query(sql);
      },
      async close() {
        await pool.end();
      },
    };
  } else {
    const sqlitePath = options.sqlitePath || path.join(path.resolve(process.env.DATA_DIR || './data'), 'valora.db');
    if (sqlitePath !== ':memory:') {
      fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
    }
    const sqlite = new DatabaseSync(sqlitePath);
    sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    adapter = {
      dialect: 'sqlite',
      async query(sql, params = []) {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...params);
        return { rows, rowCount: rows.length };
      },
      async get(sql, params = []) {
        const stmt = sqlite.prepare(sql);
        return stmt.get(...params) || null;
      },
      async run(sql, params = []) {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...params);
        return { rowCount: Number(info.changes), lastInsertRowid: Number(info.lastInsertRowid) };
      },
      async insert(sql, params = []) {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...params);
        return { id: Number(info.lastInsertRowid) };
      },
      async exec(sql) {
        sqlite.exec(sql);
      },
      async close() {
        sqlite.close();
      },
    };
  }

  await initSchema(adapter);
  await seedDefaultSettings(adapter);
  await bootstrapAdminFromEnv(adapter);
  return adapter;
}

async function initSchema(db) {
  const pk = db.dialect === 'postgres' ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';

  const statements = [
    `CREATE TABLE IF NOT EXISTS users (
      id ${pk},
      name TEXT NOT NULL,
      phone TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('owner', 'employee')),
      password_hash TEXT NOT NULL,
      assigned_regions TEXT NOT NULL DEFAULT '[]',
      work_days TEXT,
      monthly_salary REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      consent_accepted_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS media_files (
      id ${pk},
      owner_user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      data_base64 TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS attendance_logs (
      id ${pk},
      user_id INTEGER NOT NULL,
      work_date TEXT NOT NULL,
      status TEXT NOT NULL,
      punch_in_at TEXT,
      punch_in_lat REAL,
      punch_in_lng REAL,
      punch_in_accuracy REAL,
      punch_in_gps_status TEXT,
      punch_out_at TEXT,
      punch_out_lat REAL,
      punch_out_lng REAL,
      punch_out_accuracy REAL,
      punch_out_gps_status TEXT,
      notes TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, work_date)
    )`,

    `CREATE TABLE IF NOT EXISTS attendance_audit_logs (
      id ${pk},
      attendance_id INTEGER NOT NULL,
      employee_id INTEGER NOT NULL,
      changed_by_user_id INTEGER NOT NULL,
      old_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      evidence_note TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS dealer_visits (
      id ${pk},
      user_id INTEGER NOT NULL,
      visit_date TEXT NOT NULL,
      business_name TEXT NOT NULL,
      contact_person TEXT,
      mobile TEXT,
      address TEXT,
      region TEXT,
      business_card_media_id INTEGER,
      ocr_raw_text TEXT,
      products_json TEXT NOT NULL DEFAULT '[]',
      payment_method TEXT,
      payment_method_custom TEXT,
      terms TEXT,
      notes TEXT,
      follow_up_date TEXT,
      visit_outcome TEXT,
      lead_status TEXT,
      storefront_media_id INTEGER NOT NULL,
      photo_captured_at TEXT,
      photo_lat REAL,
      photo_lng REAL,
      photo_accuracy REAL,
      gps_status TEXT NOT NULL DEFAULT 'captured',
      gps_verification_status TEXT NOT NULL DEFAULT 'VERIFIED',
      gps_review_note TEXT,
      linked_indiamart_lead_id INTEGER,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS conveyance_entries (
      id ${pk},
      user_id INTEGER NOT NULL,
      entry_date TEXT NOT NULL,
      amount REAL NOT NULL,
      travel_mode TEXT,
      route_description TEXT,
      receipt_media_id INTEGER,
      employee_payment_ref TEXT,
      verification_status TEXT NOT NULL DEFAULT 'PENDING',
      owner_payment_ref TEXT,
      owner_payment_mode TEXT,
      verified_by_user_id INTEGER,
      verified_at TEXT,
      verification_note TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS daily_submissions (
      id ${pk},
      user_id INTEGER NOT NULL,
      submission_date TEXT NOT NULL,
      receipt_code TEXT NOT NULL UNIQUE,
      visit_ids_json TEXT NOT NULL DEFAULT '[]',
      visit_count INTEGER NOT NULL DEFAULT 0,
      conveyance_total REAL NOT NULL DEFAULT 0,
      summary_notes TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT NOT NULL,
      UNIQUE(user_id, submission_date)
    )`,

    `CREATE TABLE IF NOT EXISTS indiamart_leads (
      id ${pk},
      external_query_id TEXT NOT NULL UNIQUE,
      source TEXT NOT NULL DEFAULT 'manual',
      sender_name TEXT,
      sender_company TEXT,
      sender_mobile TEXT,
      sender_email TEXT,
      city TEXT,
      state TEXT,
      address TEXT,
      matched_region TEXT,
      product_name TEXT,
      requested_qty REAL,
      query_message TEXT,
      query_time TEXT,
      assigned_employee_id INTEGER,
      outreach_status TEXT NOT NULL DEFAULT 'NEW',
      outreach_notes TEXT,
      reached_out_at TEXT,
      executed_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS weekly_lead_maturity (
      id ${pk},
      user_id INTEGER NOT NULL,
      week_start_date TEXT NOT NULL,
      week_end_date TEXT NOT NULL,
      indiamart_lead_id INTEGER,
      dealer_visit_id INTEGER,
      dealer_name TEXT NOT NULL,
      product_summary TEXT NOT NULL,
      original_qty REAL NOT NULL,
      matured_qty REAL NOT NULL,
      maturity_percent REAL NOT NULL,
      agreed_value_inr REAL DEFAULT 0,
      maturity_status TEXT NOT NULL,
      notes TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS report_runs (
      id ${pk},
      period TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      email_status TEXT,
      backup_path TEXT,
      created_by_user_id INTEGER,
      created_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS monthly_sales_targets (
      id ${pk},
      user_id INTEGER NOT NULL,
      month_key TEXT NOT NULL,
      base_target_inr REAL NOT NULL DEFAULT 0,
      carryover_adjustment_inr REAL NOT NULL DEFAULT 0,
      effective_target_inr REAL NOT NULL DEFAULT 0,
      achieved_sales_inr REAL NOT NULL DEFAULT 0,
      employee_custom_target_inr REAL,
      admin_override_target_inr REAL,
      notes TEXT,
      updated_by_user_id INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, month_key)
    )`,

    `CREATE TABLE IF NOT EXISTS monthly_incentives (
      id ${pk},
      user_id INTEGER NOT NULL,
      month_key TEXT NOT NULL,
      eligible INTEGER NOT NULL DEFAULT 0,
      recommended_bonus_inr REAL NOT NULL DEFAULT 0,
      approved_bonus_inr REAL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      admin_note TEXT,
      updated_by_user_id INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, month_key)
    )`,

    `CREATE TABLE IF NOT EXISTS location_breadcrumbs (
      id ${pk},
      user_id INTEGER NOT NULL,
      work_date TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      accuracy REAL,
      source TEXT NOT NULL DEFAULT 'shift_watch',
      label TEXT,
      recorded_at TEXT NOT NULL
    )`,

    `CREATE TABLE IF NOT EXISTS call_logs (
      id ${pk},
      lead_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      phone_dialed TEXT,
      call_mode TEXT NOT NULL DEFAULT 'device_dialer',
      duration_seconds INTEGER DEFAULT 0,
      outcome TEXT,
      notes TEXT,
      external_call_sid TEXT,
      created_at TEXT NOT NULL
    )`,
  ];

  for (const stmt of statements) {
    await db.exec(stmt);
  }

  // Idempotent migrations for existing databases
  const migrations = [
    ['users', 'monthly_salary', 'REAL NOT NULL DEFAULT 0'],
    ['users', 'department', "TEXT NOT NULL DEFAULT 'sales'"],
    ['attendance_logs', 'areas_covered', 'TEXT'],
    ['dealer_visits', 'entity_type', "TEXT DEFAULT 'Dealer'"],
    ['dealer_visits', 'gst_number', 'TEXT'],
    ['dealer_visits', 'annual_turnover', 'TEXT'],
    ['dealer_visits', 'years_in_industry', 'REAL'],
    ['dealer_visits', 'other_brands', 'TEXT'],
    ['dealer_visits', 'brand_interest', "TEXT DEFAULT 'Medium'"],
    ['dealer_visits', 'rank_turnover', 'INTEGER'],
    ['dealer_visits', 'rank_experience', 'INTEGER'],
    ['dealer_visits', 'rank_payment_term', 'INTEGER'],
    ['dealer_visits', 'rank_behaviour', 'INTEGER'],
    ['dealer_visits', 'overall_rank_score', 'REAL'],
    ['dealer_visits', 'dealer_tier', 'TEXT'],
    ['dealer_visits', 'order_value_inr', 'REAL DEFAULT 0'],
    ['dealer_visits', 'inside_shop_media_id', 'INTEGER'],
    ['dealer_visits', 'deal_closed', 'INTEGER NOT NULL DEFAULT 0'],
    ['dealer_visits', 'deal_matured', 'INTEGER NOT NULL DEFAULT 0'],
    ['conveyance_entries', 'initial_odometer', 'REAL'],
    ['conveyance_entries', 'final_odometer', 'REAL'],
    ['conveyance_entries', 'distance_km', 'REAL'],
    ['conveyance_entries', 'rate_per_km_applied', 'REAL'],
    ['conveyance_entries', 'initial_odometer_media_id', 'INTEGER'],
    ['conveyance_entries', 'final_odometer_media_id', 'INTEGER'],
    ['indiamart_leads', 'lead_stage', "TEXT NOT NULL DEFAULT 'TELECOMM'"],
    ['indiamart_leads', 'assigned_telecomm_id', 'INTEGER'],
    ['indiamart_leads', 'assigned_sales_id', 'INTEGER'],
    ['indiamart_leads', 'handoff_status', "TEXT NOT NULL DEFAULT 'PENDING_CALL'"],
    ['indiamart_leads', 'brand_preference', 'TEXT'],
    ['indiamart_leads', 'followup_requested', 'INTEGER NOT NULL DEFAULT 0'],
    ['indiamart_leads', 'followup_days', 'INTEGER'],
    ['indiamart_leads', 'next_followup_date', 'TEXT'],
    ['indiamart_leads', 'pricelist_requested', 'INTEGER NOT NULL DEFAULT 0'],
    ['indiamart_leads', 'pricelist_sent', 'INTEGER NOT NULL DEFAULT 0'],
    ['indiamart_leads', 'warmth', "TEXT DEFAULT 'NEW'"],
    ['indiamart_leads', 'rank_turnover', 'INTEGER'],
    ['indiamart_leads', 'rank_experience', 'INTEGER'],
    ['indiamart_leads', 'rank_payment_term', 'INTEGER'],
    ['indiamart_leads', 'rank_behaviour', 'INTEGER'],
    ['indiamart_leads', 'overall_rank_score', 'REAL'],
    ['indiamart_leads', 'dealer_tier', 'TEXT'],
    ['indiamart_leads', 'telecomm_notes', 'TEXT'],
    ['indiamart_leads', 'qualified_by_user_id', 'INTEGER'],
    ['indiamart_leads', 'handed_over_at', 'TEXT'],
    ['indiamart_leads', 'call_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['indiamart_leads', 'last_called_at', 'TEXT'],
  ];

  for (const [table, col, def] of migrations) {
    await ensureColumn(db, table, col, def);
  }
}

async function ensureColumn(db, table, column, definition) {
  if (db.dialect === 'postgres') {
    await db.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definition}`);
    return;
  }
  const { rows } = await db.query(`PRAGMA table_info(${table})`, []);
  if (!rows.some((r) => r.name === column)) {
    await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function seedDefaultSettings(db) {
  const now = nowIST();
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    const existing = await db.get('SELECT key FROM app_settings WHERE key = ?', [key]);
    if (!existing) {
      await db.run('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)', [
        key,
        JSON.stringify(value),
        now,
      ]);
    }
  }
}

async function bootstrapAdminFromEnv(db) {
  const adminPhone = normalizePhone(process.env.ADMIN_PHONE);
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPhone || !adminPassword) return;
  const existingOwner = await db.get("SELECT id FROM users WHERE role = 'owner' LIMIT 1", []);
  if (existingOwner) return;
  const now = nowIST();
  await db.insert(
    `INSERT INTO users (name, phone, role, password_hash, assigned_regions, active, is_demo, created_at, updated_at)
     VALUES (?, ?, 'owner', ?, '[]', 1, 0, ?, ?)`,
    ['Owner Admin', adminPhone, hashPassword(adminPassword), now, now]
  );
}

export async function getSetting(db, key) {
  const row = await db.get('SELECT value FROM app_settings WHERE key = ?', [key]);
  if (!row) return DEFAULT_SETTINGS[key] ?? null;
  return safeJsonParse(row.value, DEFAULT_SETTINGS[key] ?? null);
}

export async function getAllSettings(db) {
  const { rows } = await db.query('SELECT key, value FROM app_settings', []);
  const result = structuredClone(DEFAULT_SETTINGS);
  for (const r of rows) {
    result[r.key] = { ...(result[r.key] || {}), ...safeJsonParse(r.value, {}) };
  }
  return result;
}

export async function saveSetting(db, key, value) {
  const now = nowIST();
  const serialized = JSON.stringify(value);
  const existing = await db.get('SELECT key FROM app_settings WHERE key = ?', [key]);
  if (existing) {
    await db.run('UPDATE app_settings SET value = ?, updated_at = ? WHERE key = ?', [serialized, now, key]);
  } else {
    await db.run('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)', [key, serialized, now]);
  }
  return value;
}
