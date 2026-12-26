# CLAUDE.md

## Project
- Yassine Travel is a bilingual (English/French) Morocco travel site plus a small-team staff admin.
- Stack: Node.js (ES modules), Express 5, React 18, Vite 7, React Router 7, SSR, MySQL 8-compatible SQL through `mysql2/promise`.
- Public app: `apps/web/src`; staff UI: `apps/web/admin`; server/API: `server/`, `admin-server.js`, `server.js`.
- Operational data currently uses MySQL. PostgreSQL is a possible future target, not the current database.
- The private `brain/` folder is ignored by Git. Never copy its workbook, customer data, or private notes into tracked files.

## Commands
- `npm install` — install workspaces.
- `npm run dev` — start the Vite public-site development server.
- `npm test` — run the Node test suite.
- `npm run lint` — lint the web workspace.
- `npm run build` — generate SEO assets and build client + SSR output.
- `npm run db:health` — check configured DB connectivity.
- `npm run db:migrate` — explicitly apply checksum-verified migrations; do not run against production without owner authorization.
- `npm start` — start the built Express/SSR app; requires `dist/`.

## Conventions
- Keep the application a modular monolith; avoid services and dependencies without a concrete small-team need.
- Preserve stable tour IDs and existing EN/FR URLs/content. Keep public SEO pages independent from staff workflows.
- Put operational business logic in `server/modules/`, routes in server route modules or `admin-server.js`, and UI in `apps/web/admin`.
- Use parameterized SQL, transactions for multi-record changes, exact `DECIMAL` money, explicit date/time semantics, and database constraints.
- Validate input server-side. Enforce authorization on every admin API action; the UI is not an authorization boundary.
- Add focused Node tests for behavior and route boundaries. Do not claim production readiness from unit tests alone.
- Use accessible labels, keyboard behavior, responsive layouts, and clear pending/success/error states.
- Make one small feature slice at a time; update docs when architecture or commands actually change.

## Safety
- Do not edit, reset, or overwrite unrelated user changes. Inspect existing changes before touching the same files.
- Never put secrets, customer data, workbook contents, or payment-card data in source, logs, build output, or Git.
- Never store raw card details. Use a compliant provider if online payments are later approved.
- Do not send real email/notifications, deploy, change DNS, import customer data, or run production migrations without explicit authorization.
- Keep migrations explicit; never run them automatically at app startup. Back up and rehearse restore outside production before migration/import work.
- Do not claim a feature, integration, backup, or deployment works in production unless it has been verified there.
