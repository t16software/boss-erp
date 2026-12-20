# BOSS Cloud Admin Panel

Admin panel for maintaining:

- Chart of Accounts (COA)
- Ledgers
- Branches
- Finance Settings

Includes role-based access control (RBAC) simulation for common finance roles.

## Features

- `RBAC`:
  - `Admin`: Full access
  - `Finance Manager`: COA + Ledger access
  - `Branch Accountant`: Ledger posting + read-only COA
  - `Auditor`: Read-only COA and Ledgers
- `COA maintenance`: Add and view accounts
- `Ledger maintenance`: Post and view entries
- `Branch management`: Add and view branches
- `Settings`: Fiscal year, base currency, posting lock date, back-dated entry toggle
- `Dashboard`: Quick totals and balancing indicator

## Tech Stack

- React + TypeScript + Vite
- ESLint

## Run

On Windows, double-click [`start-local.bat`](./start-local.bat). It checks for Node.js/npm, installs dependencies if needed, starts the local app, and opens it in your browser.

Or start it from a terminal:

```bash
npm install
npm run dev
```

## Validate

```bash
npm run lint
npm run build
```

## Notes

- Data is currently in-memory mock data in the React client.
- To move to production, connect forms/tables to backend APIs and persistent database storage.
