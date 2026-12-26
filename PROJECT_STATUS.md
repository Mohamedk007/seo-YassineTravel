# Project architecture and remaining feature backlog

**Status snapshot:** 2026-12-26  
**Working branch:** `feat/mysql-lead-inbox`  
**Source of truth:** `brain/tour-operator-platform-roadmap.md` (workbook stays private and out of Git).

## Architecture today

- **Shape:** Modular monolith. One Node/Express process in `server.js` serves the public SSR site, `/api/public/*`, and the separately authenticated `/admin` application/API. The browser never connects directly to the database.
- **Public site:** React/Vite under `apps/web/src`; bilingual EN/FR static catalog/content is still the source of truth for SEO pages and tour IDs. Build tools generate sitemap and `llms.txt`.
- **Admin:** React UI in `apps/web/admin`; API client in `apps/web/admin/api.js`; authenticated routes and the existing content editor are mounted from `admin-server.js`.
- **Persistence:** MySQL via `mysql2/promise` (`server/db.js`). The roadmap mentions PostgreSQL as a recommendation, but the code and current migrations use MySQL; do not silently change database engines.
- **Schema changes:** Explicit numbered SQL files in `server/migrations`, checked/applied by `tools/migrate-db.mjs` through `npm run db:migrate`. Never run migrations automatically at app start or against production without explicit authorization.
- **Current operational modules:** `server/modules/leads.js`, `admin-leads.js`, `notification-worker.js`, `admin-notifications.js`, `catalog.js`, `bookings.js`, `calendar.js`, `audit.js`, and `rate-limit.js`; staff auth/role permissions live in `server/auth/staff.js`.
- **Current data flow:** Public inquiry/transfer forms call `/api/public/*`; the server validates and persists leads/customers and queues notification outbox work. Staff manage leads in the admin inbox. A booking is created only through an authorized staff action; a lead is not itself a booking. Bookings have draft/provisional/confirmed lifecycle, travelers, date intervals, idempotency, capacity/resource-conflict checks, status history, and calendar projection.
- **Tests/build:** Node built-in test runner (`npm test`), web lint, client + SSR production build. `.github/workflows/validate.yml` runs tests/build/lint/diff check.
- **Operational boundaries:** Keep secrets outside Git; no raw payment-card data; no real SMTP tests/sends without recipient and approval; no production DB migration, workbook import, deploy, or destructive operation without explicit authorization.

## Roadmap status and next features

Status labels describe the repository as inspected for this snapshot, not production readiness.

### Existing foundation

- **Lead capture and inbox — implemented, needs integration proof:** Public inquiry, transfer, and newsletter endpoints; validation, consent, idempotency/rate limiting, MySQL persistence, staff inbox, statuses/notes/assignment, customer lookup/history, and notification outbox/worker/status view exist.
- **Platform safety — partially implemented:** Staff roles/permissions, audit table/helper, shared DB limiter, explicit checksummed migrations, and CI exist. Login-failure throttling is still process-local; audit coverage is not yet a complete cross-module guarantee; restore drill is not evidenced.
- **Bookings/calendar — foundation implemented, end-to-end hardening remains:** Staff booking creation, traveler requirement, lifecycle, calendar, resource assignments/conflict checks and audit events exist. **Feature 1 is complete:** the catalog API overlays known static tours when no operational product row exists, while persisted inactive products remain inactive; the empty-catalog route regression passes.
- **Catalog — bridge only:** Stable static-tour IDs link to operational `tour_products`. Full structured pricing, variants, seasonal validity, party/child tiers, quote state, itinerary-day/overnight records, taxes, and cancellation/deposit policies are not implemented.

### Ordered feature slices

1. **Booking flow completion — COMPLETE:** Make the booking form selectable from the known static tour catalog even before any operational product row exists; preserve inactive-product behavior; keep explicit lead-to-draft conversion; add a route-level empty-catalog regression test. Verified with `npm test` (35/35), `npm run lint`, `npm run build`, and `git diff --check`.
2. **CRM and first-release evidence (active):** Add route/database-boundary tests proving public inquiries persist as leads and do not create bookings; verify a staff lead-linked draft is visible through bookings/calendar. Finish customer profile edits/preferences/dedupe review only after permissions and audit behavior are specified.
3. **Reliability and security hardening:** Replace remaining process-local admin login throttling with the shared limiter; define and test required audit events for staff/lead/customer/booking changes; document backup/restore and run a non-production restore drill; improve operational DB/migration readiness checks. Keep migrations explicit.
4. **Catalog and quoting:** Reconcile static SEO catalog with database-backed operational fields; add precise itinerary/overnight and product variants plus validated pricing rules (party size/ages, seasons, currency/tax, inclusions, cancellation, deposit/balance). Keep an explicit quote/availability state; do not claim instant confirmation.
5. **Fleet and dispatch:** Add vehicle/driver records, capacities, availability/blackouts, maintenance/incidents/document-expiry metadata and access rules; assign resources per service leg and detect overlaps/capacity conflicts. Sensitive documents remain private.
6. **Proformas, invoices, and payments:** Add versioned quotes/proformas, immutable issued-document snapshots, transactional numbering, payments/refunds/balances, and server-side PDFs. Before official-document automation, obtain accountant confirmation on Moroccan tax/legal fields, numbering, and wording. Never store card details.
7. **Staged workbook import:** Build a read-only-source staging/reconciliation flow with duplicate mapping, preserved historic numbers/dates, totals/document-count comparison, and authorized promotion. Never import directly into production or commit the workbook/customer data.
8. **Reporting and operational controls:** Add role-scoped reports/exports, audit search, backup status, and monitored restore evidence; minimize personal data in exports.
9. **Public-site quality and growth:** Complete mobile-menu focus trap/Escape/focus return/background-scroll behavior, image dimension/CLS checks, client/server route parity tests, structured WhatsApp context, accessibility and field performance/conversion measurements, and English/French parity.

## Working agreement

- Use this file as the compact architecture/backlog reference to avoid broad repeated repository reads. Re-open the specific source file only when a feature requires it or implementation changes make this map stale.
- Work one feature slice at a time: define acceptance checks, implement, add focused tests, run relevant full checks, update this status, then move to the next slice.
- Do not mark a feature production-ready based only on unit tests. Track external/production verification separately and never imply it happened when it did not.
