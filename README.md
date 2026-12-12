# Valora Field Force — Vaibhav Electronics and Trading Company

A cross-platform mobile-first PWA and Owner Admin Dashboard for **Vaibhav Electronics and Trading Company / Valora**.

## Features Implemented
- **Deployment-Ready Login & Server-Side RBAC**:
  - Opens directly to the Login Screen (or one-time Owner Account Setup on a blank database). No demo data is shown on deployment unless explicitly seeded via `npm run seed:demo`.
  - Employees log in using their **registered 10-digit mobile number** and password:
    - **Sales Department** (`sales`): default password **`sales#1234`** (configurable in Settings).
    - **Telecomm Department** (`telecomm`): default password **`telecomm#1234`** (configurable in Settings).
  - Strict `HttpOnly` signed session cookies and server-side RBAC: Sales employees see only leads handed off to them by Telecomm, Telecomm cannot access admin analytics, and `monthly_salary` is strictly Admin-only.
- **Department Onboarding (`Sales` vs `Telecomm`)**:
  - Owner can onboard employees into **Sales** or **Telecomm** (or switch departments later) with independent live profiles.
  - Newly onboarded Sales employees also specify **Districts / Areas Covering Today** (auto-detected via GPS + manually editable).
- **Telecomm Department Workflow (IndiaMART & JustDial Call Reporting)**:
  - Telecomm employees access IndiaMART & JustDial directly and **punch in call reports** inside the app (`POST /api/telecomm/leads`).
  - In-app calling modal (device dialer + live in-app call timer & logging, plus optional Exotel / custom click-to-call webhook bridge).
  - Telecomm logs the 4-criteria rating (`1–5`), **Customer Name, Region, Product, Brand Preference (`Valora Branded` / `OEM` / `Plain`), Quantity Demanded, Pricelist Requested/Sent, and Follow-Up Days**, with a **Scheduled / Weekly Follow-Ups Dashboard**.
  - When Telecomm hands over a warm/matured lead to Sales, it auto-allots to a matching **Sales** employee by region — or raises an **Admin Region Coverage Alert (`UNMATCHED_REGION_ALERT`)** if no Sales employee covers that region.
- **Mobile-First Employee Field Sales PWA**:
  - Single-capture location consent notice (no continuous background tracking).
  - Attendance Punch-In / Punch-Out (Asia/Kolkata IST), configurable cutoff (`10:30` IST), automated absent marking on scheduled workdays, and owner-only audited attendance corrections.
  - Dealer/Distributor Visits: Business card photo + browser Tesseract.js OCR (editable Business Name, Contact Person, Mobile, Address/Region), configurable products (`TVs`, `Coolers`, `Washing Machines`, `Geysers`, `Irons`), quantity per SKU, **Valora Branded vs Unbranded / Private Label**, specifications, **Payment Methods + Custom Payment Method field**, terms, notes, follow-up date, outcome, lead status, and **mandatory fresh geotagged storefront photo** (with Owner GPS fallback review queue if GPS is denied).
  - Daily Conveyance tracking (with receipt/payment proof upload), automatic **Weekly & Monthly accumulation**, and Owner verification against **Payments Done**.
  - Daily wrap-up submission with unique receipt code (`VAL-YYYYMMDD-...`).
- **IndiaMART Lead Integration & Weekly Maturity Analysis**:
  - Connects to IndiaMART CRM Pull API v2 (`INDIAMART_CRM_KEY`) OR imports IndiaMART CSV / manual leads.
  - Filters & routes leads automatically to employees controlling matching regions; tracks outreach (`NEW`, `REACHED_OUT`, `VISIT_DONE`, `EXECUTED`).
  - **Weekly Lead Maturity Analysis**: employees record weekly inquiry qty vs matured/agreed qty (e.g., `100` requested → `50` agreed = `50%` `PARTIALLY_MATURED`) with deal value & reason notes.
- **Excel `.xlsx` Reports, Local Backup & Scheduled Email**:
  - Generates 6-tab `.xlsx` workbooks (`Executive Summary`, `Employee Performance`, `Attendance & Audit`, `Dealer Visits`, `IndiaMART & Maturity`, `Conveyance & Payouts`) — Amazon module removed per requirements.
  - Supports local download, local backup folder sync, and scheduled email via SMTP when configured.

---

## Option A: Hands-Free Free Cloud Deployment (Recommended — No Laptop Needed)
Deploy once so employees can submit from anywhere on their phones 24/7 even when your Windows laptop is turned off:

1. **Free PostgreSQL Database** (choose any free tier):
   - [Neon](https://neon.tech) or [Supabase](https://supabase.com) or Render Free Postgres — copy the `DATABASE_URL` connection string.
2. **Free Web Hosting** (Render / Koyeb / Railway):
   - Using the included `render.yaml` Blueprint on [Render](https://render.com), or deploy the included `Dockerfile` on [Koyeb](https://www.koyeb.com) / [Fly.io](https://fly.io).
   - Set environment variables:
     - `NODE_ENV=production`
     - `TZ=Asia/Kolkata`
     - `DATABASE_URL=<your-postgres-connection-string>`
     - `SESSION_SECRET=<long-random-string>`
     - `DEFAULT_EMPLOYEE_PASSWORD=valora#1234`
   - Optional: set `ADMIN_PHONE` and `ADMIN_PASSWORD` (or simply open the deployed URL once to complete the one-time **First-Time Owner Setup** screen!).
3. Employees open the HTTPS URL on Android Chrome or iPhone Safari and tap **Add to Home Screen** to install it as an app.

---

## Option B: Run Locally on a Windows Laptop
1. Install Node.js 22+ (`node -v`).
2. Double-click `run-local.bat`, or run in PowerShell:
   ```powershell
   npm.cmd install
   npm.cmd run build
   npm.cmd start
   ```
3. Open `http://localhost:3000` in your browser.
   - *(Note: Employees on external mobile networks cannot reach `http://localhost:3000` on a private laptop without cloud hosting or a secure tunnel like Cloudflare Tunnel / Tailscale. Use Option A for hands-free remote access.)*
4. *(Optional Local Demo Data)*: To load explicitly marked `DEMO` records locally for testing:
   ```powershell
   npm.cmd run seed:demo
   ```

---

## Integration Limitations & Implemented vs Future
- **IndiaMART & JustDial Lead Entry**: Telecomm employees access IndiaMART & JustDial directly and punch call reports into the app (`Report IndiaMART Lead` / `Report JustDial Lead`), or Admin can import CSV/manual entries.
- **In-App Telephony**: Uses the mobile phone dialer (`tel:`) + live in-app call timer/logging by default, or **Exotel Cloud Click-to-Call** / custom webhook when configured in Admin Settings.
- **Scheduled Email**: Requires valid SMTP credentials (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`) and recipient email. Until configured, `.xlsx` reports are available via direct browser download and local backup directory.
