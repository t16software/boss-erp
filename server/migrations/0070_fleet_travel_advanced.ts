/**
 * Migration 0070 — advanced Fleet & Tours & Travel options
 *
 * Fleet:  service schedules + service records, fuel / expense log, geofences, alerts,
 *         fleet settings (speed limit, no-GPS minutes), driver pay rules
 * Travel: discounts + coupons, cancellation charge / refund, driver payout,
 *         link to the sales invoice made from a booking, booking reference for bus tickets
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    -- ── Fleet: maintenance ──────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS fleet_service_schedules (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      vehicle_id   INT          NOT NULL REFERENCES fleet_vehicles(id) ON DELETE CASCADE,
      name         VARCHAR(80)  NOT NULL,
      every_km     INT,
      every_days   INT,
      last_km      INT,
      last_date    DATE,
      active       BOOLEAN      NOT NULL DEFAULT TRUE,
      notes        TEXT         NOT NULL DEFAULT '',
      created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS fleet_service_records (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      vehicle_id   INT           NOT NULL REFERENCES fleet_vehicles(id) ON DELETE CASCADE,
      schedule_id  INT           REFERENCES fleet_service_schedules(id) ON DELETE SET NULL,
      date         DATE          NOT NULL,
      odometer     INT,
      name         VARCHAR(120)  NOT NULL,
      cost         NUMERIC(12,2) NOT NULL DEFAULT 0,
      vendor       VARCHAR(120)  NOT NULL DEFAULT '',
      notes        TEXT          NOT NULL DEFAULT '',
      created_by   VARCHAR(120)  NOT NULL DEFAULT '',
      created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );

    -- ── Fleet: fuel & expenses ──────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS fleet_expenses (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      vehicle_id   INT           NOT NULL REFERENCES fleet_vehicles(id) ON DELETE CASCADE,
      trip_id      INT,
      date         DATE          NOT NULL,
      category     VARCHAR(12)   NOT NULL CHECK (category IN ('Fuel','Repair','Toll','Parking','Fine','Insurance','Other')),
      amount       NUMERIC(12,2) NOT NULL DEFAULT 0,
      litres       NUMERIC(8,2),
      odometer     INT,
      full_tank    BOOLEAN       NOT NULL DEFAULT FALSE,
      vendor       VARCHAR(120)  NOT NULL DEFAULT '',
      notes        TEXT          NOT NULL DEFAULT '',
      created_by   VARCHAR(120)  NOT NULL DEFAULT '',
      created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_fleet_expenses_vehicle ON fleet_expenses(vehicle_id, date);

    -- ── Fleet: alerts & geofences ───────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS fleet_settings (
      tenant_id        INT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
      speed_limit      INT NOT NULL DEFAULT 80,
      no_gps_minutes   INT NOT NULL DEFAULT 15
    );
    CREATE TABLE IF NOT EXISTS fleet_geofences (
      id           SERIAL PRIMARY KEY,
      tenant_id    INT              NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name         VARCHAR(80)      NOT NULL,
      lat          DOUBLE PRECISION NOT NULL,
      lng          DOUBLE PRECISION NOT NULL,
      radius_m     INT              NOT NULL DEFAULT 500,
      alert_enter  BOOLEAN          NOT NULL DEFAULT TRUE,
      alert_exit   BOOLEAN          NOT NULL DEFAULT TRUE,
      active       BOOLEAN          NOT NULL DEFAULT TRUE,
      created_at   TIMESTAMPTZ      NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS fleet_alerts (
      id               BIGSERIAL PRIMARY KEY,
      tenant_id        INT              NOT NULL,
      vehicle_id       INT              REFERENCES fleet_vehicles(id) ON DELETE CASCADE,
      driver_id        INT,
      trip_id          INT,
      kind             VARCHAR(16)      NOT NULL CHECK (kind IN ('overspeed','geofence_enter','geofence_exit')),
      message          VARCHAR(300)     NOT NULL,
      lat              DOUBLE PRECISION,
      lng              DOUBLE PRECISION,
      speed            REAL,
      geofence_id      INT,
      created_at       TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
      acknowledged_at  TIMESTAMPTZ,
      acknowledged_by  VARCHAR(120)
    );
    CREATE INDEX IF NOT EXISTS idx_fleet_alerts_open ON fleet_alerts(tenant_id, created_at DESC);
    ALTER TABLE fleet_vehicles ADD COLUMN IF NOT EXISTS inside_geofences INT[] NOT NULL DEFAULT '{}';
    ALTER TABLE fleet_vehicles ADD COLUMN IF NOT EXISTS last_overspeed_at TIMESTAMPTZ;

    -- ── Fleet: driver pay rule (payout per completed booking) ───────────────────
    ALTER TABLE fleet_drivers ADD COLUMN IF NOT EXISTS pay_type VARCHAR(10) NOT NULL DEFAULT 'none';
    ALTER TABLE fleet_drivers ADD COLUMN IF NOT EXISTS pay_rate NUMERIC(10,2) NOT NULL DEFAULT 0;

    -- ── Travel: coupons ─────────────────────────────────────────────────────────
    CREATE TABLE IF NOT EXISTS travel_coupons (
      id            SERIAL PRIMARY KEY,
      tenant_id     INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code          VARCHAR(30)   NOT NULL,
      kind          VARCHAR(5)    NOT NULL CHECK (kind IN ('pct','flat')),
      value         NUMERIC(10,2) NOT NULL,
      max_discount  NUMERIC(10,2) NOT NULL DEFAULT 0,
      min_amount    NUMERIC(10,2) NOT NULL DEFAULT 0,
      applies_to    VARCHAR(5)    NOT NULL DEFAULT 'all' CHECK (applies_to IN ('all','cab','tour','bus')),
      valid_from    DATE,
      valid_to      DATE,
      max_uses      INT           NOT NULL DEFAULT 0,
      used_count    INT           NOT NULL DEFAULT 0,
      active        BOOLEAN       NOT NULL DEFAULT TRUE,
      created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, code)
    );

    -- ── Travel: discounts, cancellation, payout, invoice link ───────────────────
    ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS discount_type   VARCHAR(5)    NOT NULL DEFAULT 'none';
    ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS discount_value  NUMERIC(10,2) NOT NULL DEFAULT 0;
    ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS coupon_code     VARCHAR(30)   NOT NULL DEFAULT '';
    ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS cancel_charge   NUMERIC(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS refund_amount   NUMERIC(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS driver_payout   NUMERIC(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS invoice_id      INT;
    ALTER TABLE travel_bookings ADD COLUMN IF NOT EXISTS invoice_no      VARCHAR(30)   NOT NULL DEFAULT '';

    ALTER TABLE travel_package_bookings ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE travel_package_bookings ADD COLUMN IF NOT EXISTS coupon_code     VARCHAR(30)   NOT NULL DEFAULT '';
    ALTER TABLE travel_package_bookings ADD COLUMN IF NOT EXISTS cancel_charge   NUMERIC(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE travel_package_bookings ADD COLUMN IF NOT EXISTS refund_amount   NUMERIC(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE travel_package_bookings ADD COLUMN IF NOT EXISTS invoice_id      INT;
    ALTER TABLE travel_package_bookings ADD COLUMN IF NOT EXISTS invoice_no      VARCHAR(30)   NOT NULL DEFAULT '';

    ALTER TABLE travel_seat_bookings ADD COLUMN IF NOT EXISTS booking_ref VARCHAR(30) NOT NULL DEFAULT '';
    ALTER TABLE travel_seat_bookings ADD COLUMN IF NOT EXISTS invoice_no  VARCHAR(30) NOT NULL DEFAULT '';
    ALTER TABLE travel_seat_bookings ADD COLUMN IF NOT EXISTS passenger_email VARCHAR(160) NOT NULL DEFAULT '';
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    DROP TABLE IF EXISTS travel_coupons, fleet_alerts, fleet_geofences, fleet_settings, fleet_expenses, fleet_service_records, fleet_service_schedules;
    ALTER TABLE fleet_vehicles DROP COLUMN IF EXISTS inside_geofences, DROP COLUMN IF EXISTS last_overspeed_at;
    ALTER TABLE fleet_drivers DROP COLUMN IF EXISTS pay_type, DROP COLUMN IF EXISTS pay_rate;
    ALTER TABLE travel_bookings DROP COLUMN IF EXISTS discount_type, DROP COLUMN IF EXISTS discount_value, DROP COLUMN IF EXISTS coupon_code,
      DROP COLUMN IF EXISTS cancel_charge, DROP COLUMN IF EXISTS refund_amount, DROP COLUMN IF EXISTS driver_payout, DROP COLUMN IF EXISTS invoice_id, DROP COLUMN IF EXISTS invoice_no;
    ALTER TABLE travel_package_bookings DROP COLUMN IF EXISTS discount_amount, DROP COLUMN IF EXISTS coupon_code, DROP COLUMN IF EXISTS cancel_charge,
      DROP COLUMN IF EXISTS refund_amount, DROP COLUMN IF EXISTS invoice_id, DROP COLUMN IF EXISTS invoice_no;
    ALTER TABLE travel_seat_bookings DROP COLUMN IF EXISTS booking_ref, DROP COLUMN IF EXISTS invoice_no, DROP COLUMN IF EXISTS passenger_email;
  `)
}
