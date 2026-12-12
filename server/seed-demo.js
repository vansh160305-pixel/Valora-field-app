import 'dotenv/config';
import { hashPassword } from './auth.js';
import { createDatabase } from './db.js';
import { upsertIndiaMARTLeads } from './indiamart.js';
import { addDays, getWeekBoundsIST, nowIST, todayIST } from './time.js';

// 1x1 tiny valid PNG placeholder for demo media records
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';

async function run() {
  const db = await createDatabase();
  const now = nowIST();
  const today = todayIST();
  const week = getWeekBoundsIST(today);

  console.log('[seed:demo] Seeding explicit DEMO dataset (is_demo = 1)...');

  // Ensure demo owner
  let owner = await db.get("SELECT * FROM users WHERE role = 'owner' LIMIT 1", []);
  if (!owner) {
    const { id } = await db.insert(
      `INSERT INTO users (name, phone, role, password_hash, assigned_regions, active, is_demo, created_at, updated_at)
       VALUES (?, ?, 'owner', ?, '[]', 1, 1, ?, ?)`,
      ['Vaibhav Owner (Demo)', '9999900000', hashPassword('admin#1234'), now, now]
    );
    owner = await db.get('SELECT * FROM users WHERE id = ?', [id]);
  }

  // Demo employees (password: valora#1234)
  const demoEmployees = [
    { name: 'Rahul Sharma (Demo)', phone: '9811111111', regions: ['Delhi', 'East Delhi', 'Noida'] },
    { name: 'Amit Verma (Demo)', phone: '9822222222', regions: ['Ghaziabad', 'Meerut', 'Faridabad'] },
  ];

  const empIds = [];
  for (const emp of demoEmployees) {
    let row = await db.get('SELECT * FROM users WHERE phone = ?', [emp.phone]);
    if (!row) {
      const { id } = await db.insert(
        `INSERT INTO users (name, phone, role, password_hash, assigned_regions, active, consent_accepted_at, is_demo, created_at, updated_at)
         VALUES (?, ?, 'employee', ?, ?, 1, ?, 1, ?, ?)`,
        [emp.name, emp.phone, hashPassword('valora#1234'), JSON.stringify(emp.regions), now, now, now]
      );
      empIds.push(id);
    } else {
      empIds.push(row.id);
    }
  }

  // Demo media
  const { id: storefrontMediaId } = await db.insert(
    `INSERT INTO media_files (owner_user_id, kind, mime_type, data_base64, size_bytes, created_at)
     VALUES (?, 'storefront', 'image/png', ?, 85, ?)`,
    [empIds[0], TINY_PNG_BASE64, now]
  );

  // Demo attendance
  const existingAtt = await db.get('SELECT id FROM attendance_logs WHERE user_id = ? AND work_date = ?', [
    empIds[0],
    today,
  ]);
  if (!existingAtt) {
    await db.insert(
      `INSERT INTO attendance_logs
       (user_id, work_date, status, punch_in_at, punch_in_lat, punch_in_lng, punch_in_accuracy, punch_in_gps_status, is_demo, created_at, updated_at)
       VALUES (?, ?, 'PRESENT', ?, 28.6139, 77.209, 18, 'captured', 1, ?, ?)`,
      [empIds[0], today, now, now, now]
    );
  }

  // Demo dealer visit
  const existingVisit = await db.get('SELECT id FROM dealer_visits WHERE user_id = ? AND is_demo = 1 LIMIT 1', [
    empIds[0],
  ]);
  if (!existingVisit) {
    await db.insert(
      `INSERT INTO dealer_visits
       (user_id, visit_date, business_name, contact_person, mobile, address, region, products_json,
        payment_method, payment_method_custom, terms, notes, follow_up_date, visit_outcome, lead_status,
        storefront_media_id, photo_captured_at, photo_lat, photo_lng, photo_accuracy, gps_status, gps_verification_status, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'captured', 'VERIFIED', 1, ?)`,
      [
        empIds[0],
        today,
        'Mahalaxmi Home Appliances (DEMO)',
        'Suresh Gupta',
        '9810098100',
        'Laxmi Nagar Main Market, East Delhi',
        'East Delhi',
        JSON.stringify([
          { category: 'Irons', skuOrModel: 'Valora SteamPro 1600W', quantity: 50, brandType: 'Valora Branded', specifications: 'Ceramic soleplate' },
          { category: 'Coolers', skuOrModel: 'Desert 65L', quantity: 20, brandType: 'Unbranded / Private Label', specifications: 'OEM sticker' },
        ]),
        'Custom',
        '50% UPI advance + 50% PDC 15 days',
        '15 days credit after delivery',
        'Interested in bulk seasonal stock',
        addDays(today, 3),
        'Order Confirmed',
        'Won',
        storefrontMediaId,
        now,
        28.6315,
        77.2772,
        14,
        now,
      ]
    );
  }

  // Demo conveyance
  const existingConv = await db.get('SELECT id FROM conveyance_entries WHERE user_id = ? AND is_demo = 1 LIMIT 1', [
    empIds[0],
  ]);
  if (!existingConv) {
    await db.insert(
      `INSERT INTO conveyance_entries
       (user_id, entry_date, amount, travel_mode, route_description, employee_payment_ref, verification_status, is_demo, created_at, updated_at)
       VALUES (?, ?, 320, 'Bike / Fuel', 'Laxmi Nagar -> Noida Sec 18 -> Preet Vihar', 'UPI-REF-DEMO-101', 'PENDING', 1, ?, ?)`,
      [empIds[0], today, now, now]
    );
  }

  // Demo IndiaMART leads
  await upsertIndiaMARTLeads(
    db,
    [
      {
        UNIQUE_QUERY_ID: 'DEMO-IM-9001',
        SENDER_NAME: 'Rakesh Aggarwal',
        SENDER_COMPANY: 'Aggarwal Electronics Hub (DEMO)',
        SENDER_MOBILE: '9871122334',
        CITY: 'Noida',
        STATE: 'Uttar Pradesh',
        QUERY_PRODUCT_NAME: 'Electric Dry & Steam Irons',
        requested_qty: 100,
        QUERY_MESSAGE: 'Need quotation for 100 pcs Valora electric irons.',
        is_demo: 1,
      },
      {
        UNIQUE_QUERY_ID: 'DEMO-IM-9002',
        SENDER_NAME: 'Manoj Jain',
        SENDER_COMPANY: 'Jain Cooling Mart (DEMO)',
        SENDER_MOBILE: '9899445566',
        CITY: 'Ghaziabad',
        STATE: 'Uttar Pradesh',
        QUERY_PRODUCT_NAME: 'Air Coolers & Geysers',
        requested_qty: 40,
        QUERY_MESSAGE: 'Looking for 40 desert coolers wholesale.',
        is_demo: 1,
      },
    ],
    'demo'
  );

  // Demo Weekly Maturity
  const existingMat = await db.get('SELECT id FROM weekly_lead_maturity WHERE user_id = ? AND is_demo = 1 LIMIT 1', [
    empIds[0],
  ]);
  if (!existingMat) {
    await db.insert(
      `INSERT INTO weekly_lead_maturity
       (user_id, week_start_date, week_end_date, dealer_name, product_summary, original_qty, matured_qty, maturity_percent, agreed_value_inr, maturity_status, notes, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, 'Aggarwal Electronics Hub (DEMO)', 'Valora Steam Irons', 100, 50, 50, 42500, 'PARTIALLY_MATURED', 'Dealer agreed to 50 pcs trial order first; balance 50 next month.', 1, ?, ?)`,
      [empIds[0], week.start, week.end, now, now]
    );
  }

  console.log('[seed:demo] Done. Demo credentials -> Owner: 9999900000 / admin#1234 | Employees: 9811111111 & 9822222222 / valora#1234');
  await db.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
