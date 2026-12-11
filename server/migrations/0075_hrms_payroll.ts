/**
 * HRMS & Payroll extensions (module keys "hrm" and "payroll") — per organisation database.
 *
 *   hr_settings          week offs, leave year, payroll rules (PF / ESI / PT / TDS) — one row per organisation
 *   employees            employee master (job, statutory numbers, bank, tax regime, self-service login)
 *   employee_salaries    salary structure history (monthly fixed amounts, effective from a date)
 *   employee_documents   files kept against an employee (offer letter, ID proof …)
 *   hr_holidays          holiday calendar
 *   leave_types          leave types with yearly quota, paid / unpaid, carry-forward cap
 *   leave_adjustments    opening balances / manual corrections per leave year
 *   leave_requests       apply → approve / reject / cancel
 *   attendance           one row per employee per day (unmarked days follow the settings)
 *   pay_runs             monthly payroll run: Draft → Finalised (posted to accounts) → Paid
 *   payslips             one per employee per run, with a snapshot of the employee and every amount
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS hr_settings (
      tenant_id         INT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
      week_offs         INT[]   NOT NULL DEFAULT '{0}',          -- 0 = Sunday … 6 = Saturday
      unmarked_present  BOOLEAN NOT NULL DEFAULT TRUE,           -- unmarked working days count as present
      leave_year_start  INT     NOT NULL DEFAULT 4 CHECK (leave_year_start BETWEEN 1 AND 12),
      payroll           JSONB   NOT NULL DEFAULT '{}'::jsonb,
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS employees (
      id                 SERIAL PRIMARY KEY,
      tenant_id          INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      emp_code           VARCHAR(30)  NOT NULL,
      name               VARCHAR(120) NOT NULL,
      email              VARCHAR(160) NOT NULL DEFAULT '',
      phone              VARCHAR(30)  NOT NULL DEFAULT '',
      gender             VARCHAR(20)  NOT NULL DEFAULT '',
      dob                DATE,
      doj                DATE         NOT NULL,
      exit_date          DATE,
      status             VARCHAR(20)  NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','On Notice','Exited')),
      department_id      INT,
      designation        VARCHAR(120) NOT NULL DEFAULT '',
      employment_type    VARCHAR(20)  NOT NULL DEFAULT 'Full-time' CHECK (employment_type IN ('Full-time','Part-time','Contract','Intern')),
      branch_code        VARCHAR(20)  NOT NULL DEFAULT '',
      work_state         VARCHAR(40)  NOT NULL DEFAULT '',
      manager_id         INT REFERENCES employees(id) ON DELETE SET NULL,
      user_id            INT,
      pan                VARCHAR(10)  NOT NULL DEFAULT '',
      aadhaar_last4      VARCHAR(4)   NOT NULL DEFAULT '',
      uan                VARCHAR(12)  NOT NULL DEFAULT '',
      esi_no             VARCHAR(17)  NOT NULL DEFAULT '',
      bank_name          VARCHAR(80)  NOT NULL DEFAULT '',
      account_holder     VARCHAR(120) NOT NULL DEFAULT '',
      account_no         VARCHAR(20)  NOT NULL DEFAULT '',
      ifsc               VARCHAR(11)  NOT NULL DEFAULT '',
      tax_regime         VARCHAR(3)   NOT NULL DEFAULT 'new' CHECK (tax_regime IN ('new','old')),
      declared_deductions NUMERIC(12,2) NOT NULL DEFAULT 0,
      pf_applicable      BOOLEAN      NOT NULL DEFAULT TRUE,
      esi_applicable     BOOLEAN      NOT NULL DEFAULT TRUE,
      pt_applicable      BOOLEAN      NOT NULL DEFAULT TRUE,
      address            TEXT         NOT NULL DEFAULT '',
      emergency_contact  VARCHAR(160) NOT NULL DEFAULT '',
      notes              TEXT         NOT NULL DEFAULT '',
      created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, emp_code)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_employees_user ON employees (tenant_id, user_id) WHERE user_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_employees_status ON employees (tenant_id, status);

    CREATE TABLE IF NOT EXISTS employee_salaries (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT  NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id      INT  NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      effective_from   DATE NOT NULL,
      basic            NUMERIC(12,2) NOT NULL DEFAULT 0,
      hra              NUMERIC(12,2) NOT NULL DEFAULT 0,
      conveyance       NUMERIC(12,2) NOT NULL DEFAULT 0,
      special          NUMERIC(12,2) NOT NULL DEFAULT 0,
      other_allowance  NUMERIC(12,2) NOT NULL DEFAULT 0,
      notes            TEXT NOT NULL DEFAULT '',
      created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (employee_id, effective_from)
    );

    CREATE TABLE IF NOT EXISTS employee_documents (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id  INT          NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      name         VARCHAR(160) NOT NULL,
      doc_type     VARCHAR(40)  NOT NULL DEFAULT 'Other',
      mime         VARCHAR(80)  NOT NULL,
      size         INT          NOT NULL,
      content      BYTEA        NOT NULL,
      uploaded_by  VARCHAR(120) NOT NULL DEFAULT '',
      created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_employee_documents ON employee_documents (employee_id);

    CREATE TABLE IF NOT EXISTS hr_holidays (
      id         SERIAL PRIMARY KEY,
      tenant_id  INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      date       DATE         NOT NULL,
      name       VARCHAR(120) NOT NULL,
      optional   BOOLEAN      NOT NULL DEFAULT FALSE,
      UNIQUE (tenant_id, date)
    );

    CREATE TABLE IF NOT EXISTS leave_types (
      id                 SERIAL PRIMARY KEY,
      tenant_id          INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code               VARCHAR(10)  NOT NULL,
      name               VARCHAR(80)  NOT NULL,
      annual_quota       NUMERIC(6,2) NOT NULL DEFAULT 0,
      paid               BOOLEAN      NOT NULL DEFAULT TRUE,
      carry_forward_max  NUMERIC(6,2) NOT NULL DEFAULT 0,
      active             BOOLEAN      NOT NULL DEFAULT TRUE,
      UNIQUE (tenant_id, code)
    );

    CREATE TABLE IF NOT EXISTS leave_adjustments (
      id             SERIAL PRIMARY KEY,
      tenant_id      INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id    INT          NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      leave_type_id  INT          NOT NULL REFERENCES leave_types(id) ON DELETE CASCADE,
      leave_year     INT          NOT NULL,
      days           NUMERIC(6,2) NOT NULL,
      note           VARCHAR(200) NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS leave_requests (
      id             SERIAL PRIMARY KEY,
      tenant_id      INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id    INT          NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      leave_type_id  INT          NOT NULL REFERENCES leave_types(id),
      from_date      DATE         NOT NULL,
      to_date        DATE         NOT NULL,
      half_day       BOOLEAN      NOT NULL DEFAULT FALSE,
      days           NUMERIC(6,2) NOT NULL,
      reason         TEXT         NOT NULL DEFAULT '',
      status         VARCHAR(12)  NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected','Cancelled')),
      applied_by     VARCHAR(120) NOT NULL DEFAULT '',
      decided_by     VARCHAR(120) NOT NULL DEFAULT '',
      decided_at     TIMESTAMPTZ,
      decision_note  VARCHAR(300) NOT NULL DEFAULT '',
      created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      CHECK (to_date >= from_date)
    );
    CREATE INDEX IF NOT EXISTS idx_leave_requests ON leave_requests (tenant_id, employee_id, from_date);

    CREATE TABLE IF NOT EXISTS attendance (
      id                SERIAL PRIMARY KEY,
      tenant_id         INT         NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id       INT         NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      date              DATE        NOT NULL,
      status            VARCHAR(3)  NOT NULL CHECK (status IN ('P','A','HD','L','LOP','H','WO')),
      leave_request_id  INT REFERENCES leave_requests(id) ON DELETE SET NULL,
      note              VARCHAR(200) NOT NULL DEFAULT '',
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (employee_id, date)
    );
    CREATE INDEX IF NOT EXISTS idx_attendance_day ON attendance (tenant_id, date);

    CREATE TABLE IF NOT EXISTS pay_runs (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      run_no              VARCHAR(30)  NOT NULL,
      month               CHAR(7)      NOT NULL,                 -- YYYY-MM
      status              VARCHAR(12)  NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Finalised','Paid')),
      pay_date            DATE,
      gross               NUMERIC(14,2) NOT NULL DEFAULT 0,
      deductions          NUMERIC(14,2) NOT NULL DEFAULT 0,
      net                 NUMERIC(14,2) NOT NULL DEFAULT 0,
      employer_cost       NUMERIC(14,2) NOT NULL DEFAULT 0,
      voucher_no          VARCHAR(40)  NOT NULL DEFAULT '',
      payment_voucher_no  VARCHAR(40)  NOT NULL DEFAULT '',
      created_by          VARCHAR(120) NOT NULL DEFAULT '',
      finalised_at        TIMESTAMPTZ,
      paid_at             TIMESTAMPTZ,
      created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, month),
      UNIQUE (tenant_id, run_no)
    );

    CREATE TABLE IF NOT EXISTS payslips (
      id                SERIAL PRIMARY KEY,
      tenant_id         INT  NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      run_id            INT  NOT NULL REFERENCES pay_runs(id) ON DELETE CASCADE,
      employee_id       INT  NOT NULL REFERENCES employees(id),
      employee          JSONB NOT NULL DEFAULT '{}'::jsonb,       -- snapshot: name, code, designation, bank …
      days_in_month     INT  NOT NULL,
      payable_days      NUMERIC(5,2) NOT NULL,
      lop_days          NUMERIC(5,2) NOT NULL DEFAULT 0,
      earnings          JSONB NOT NULL DEFAULT '[]'::jsonb,       -- [{ code, name, amount }]
      deductions        JSONB NOT NULL DEFAULT '[]'::jsonb,
      employer          JSONB NOT NULL DEFAULT '[]'::jsonb,       -- employer PF / ESI (cost, not deducted)
      adjustments       JSONB NOT NULL DEFAULT '{}'::jsonb,       -- bonus, other earning, advance recovery, other deduction, TDS override
      gross             NUMERIC(12,2) NOT NULL DEFAULT 0,
      total_deductions  NUMERIC(12,2) NOT NULL DEFAULT 0,
      net               NUMERIC(12,2) NOT NULL DEFAULT 0,
      employer_cost     NUMERIC(12,2) NOT NULL DEFAULT 0,
      emailed_at        TIMESTAMPTZ,
      whatsapp_at       TIMESTAMPTZ,
      UNIQUE (run_id, employee_id)
    );
    CREATE INDEX IF NOT EXISTS idx_payslips_employee ON payslips (tenant_id, employee_id);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS payslips;
    DROP TABLE IF EXISTS pay_runs;
    DROP TABLE IF EXISTS attendance;
    DROP TABLE IF EXISTS leave_requests;
    DROP TABLE IF EXISTS leave_adjustments;
    DROP TABLE IF EXISTS leave_types;
    DROP TABLE IF EXISTS hr_holidays;
    DROP TABLE IF EXISTS employee_documents;
    DROP TABLE IF EXISTS employee_salaries;
    DROP TABLE IF EXISTS employees;
    DROP TABLE IF EXISTS hr_settings;
  `)
}
