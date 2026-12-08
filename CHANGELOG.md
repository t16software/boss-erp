# Changelog

All notable changes to FreeRP are documented here.  
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [1.0.0] — 2026-04-27

### Added
- **Multi-tenant ERP shell** with MODULE_REGISTRY, RBAC gates, and plug-and-play module routing
- **Authentication**: JWT login/logout, bcrypt password hashing, rate-limited login endpoint
- **Onboarding**: `/onboard` flow — creates tenant + Super Admin in a single atomic transaction
- **Tenant Management**: list, add, delete tenants; per-tenant config (branding, modules, users, status)
- **User Management**: list, add (with password), edit, delete users; show/hide password toggle
- **Chart of Accounts (COA)**: hierarchical account tree, import/export CSV, opening balances
- **Ledger / Journal**: double-entry journal posting (single line or balanced voucher array), SOA, General Ledger
- **Purchases**: purchase orders with line items, GRN, debit notes, vendor management
- **Sales**: sales orders with line items, delivery vouchers, credit notes, customer management
- **Inventory**: locations, movements, adjustments
- **POS**: full point-of-sale register, cash sessions, receipt printing, UPI QR
- **Products & Categories**: product catalogue with tax rates, units, active/inactive status
- **Plans & Extensions**: subscription plan management, extension install/uninstall
- **Config Engine**: general settings, appearance themes, branding, module flags, security (password reset)
- **Dashboard**: KPI cards, revenue/expense charts, recent activity feed
- **Reports**: P&L, balance sheet stubs
- **Stub modules**: CRM, HRM, Payroll, Recruitment, Helpdesk, WhatsApp, Budget, Vehicle, Assets, Projects, Maintenance, Surveys

### Fixed
- `ALLOWED_ROLES` in `server/routes/users.ts` changed `'Viewer'` → `'Auditor'` (users with Auditor role were rejected on create/update)
- Ledger POST now accepts a single entry object (no balance check) OR a balanced array of 2+ lines
- Add User form: password field added with show/hide toggle; `onAdd` prop posts directly to `/users` (bypassing `apiSync.sync` which cannot include password)
- Tenant POST/PUT: strips `module_overrides` and `created_at` from request body to prevent DB errors
- `apiSync.sync`: shows error toast on POST/PUT/DELETE failures (previously silent)
- Tenant list: delete button added with confirmation dialog
- Tenant list: `createdAt` formatted as human-readable date (was raw ISO string)
- `TenantConfigPage.saveModules`: uses `/config/flags/:key` endpoint instead of tenant PUT (fixed `module_overrides` DB crash)
- `api.ts`: handles 204 No Content responses without crashing on JSON parse
- KPI gradient cards extended to 12 positions; max-width 260 px

### Infrastructure
- CI pipeline added: lint → typecheck → test → build → audit → deploy (`.github/workflows/ci.yml`)
- Docker: `Dockerfile.frontend`, `Dockerfile.backend`, `docker-compose.yml` — non-root user in images
- Bundle splitting: recharts, lucide-react, react, and domain module chunks via `manualChunks`
- Vitest added as test runner (`npm run test`); `passWithNoTests` until test suite is built out
- `npm audit`: no HIGH or CRITICAL vulnerabilities
- `.env.example` documents all `VITE_*` environment variables
