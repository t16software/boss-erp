/**
 * Migration 0069 — Tours & Travel extension (module key "travel")
 *
 *   travel_tariffs            price plans: local package, outstation per-km, transfer, daily rental
 *   travel_bookings           cab bookings — fare estimate, then actuals → final fare; may own a fleet trip
 *   travel_packages           tour packages with a day-by-day itinerary
 *   travel_package_bookings   bookings of a tour package
 *   travel_bus_routes         fixed routes with stops
 *   travel_bus_trips          a departure of a route on a bus (seat count from the bus)
 *   travel_seat_bookings      tickets — a seat can be booked only once per departure (unique index)
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS travel_tariffs (
      id                SERIAL PRIMARY KEY,
      tenant_id         INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name              VARCHAR(100)  NOT NULL,
      vehicle_type      VARCHAR(30)   NOT NULL DEFAULT 'Car',
      plan_type         VARCHAR(12)   NOT NULL CHECK (plan_type IN ('local','outstation','transfer','daily')),
      base_fare         NUMERIC(12,2) NOT NULL DEFAULT 0,
      included_km       NUMERIC(10,2) NOT NULL DEFAULT 0,
      included_hours    NUMERIC(6,2)  NOT NULL DEFAULT 0,
      per_km            NUMERIC(10,2) NOT NULL DEFAULT 0,
      per_hour          NUMERIC(10,2) NOT NULL DEFAULT 0,
      min_km_per_day    NUMERIC(10,2) NOT NULL DEFAULT 0,
      driver_allowance  NUMERIC(10,2) NOT NULL DEFAULT 0,
      night_charge      NUMERIC(10,2) NOT NULL DEFAULT 0,
      gst_pct           NUMERIC(5,2)  NOT NULL DEFAULT 5,
      active            BOOLEAN       NOT NULL DEFAULT TRUE,
      notes             TEXT          NOT NULL DEFAULT '',
      created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS travel_bookings (
      id                SERIAL PRIMARY KEY,
      tenant_id         INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      booking_no        VARCHAR(30)   NOT NULL,
      customer_name     VARCHAR(120)  NOT NULL,
      customer_phone    VARCHAR(20)   NOT NULL DEFAULT '',
      customer_email    VARCHAR(160)  NOT NULL DEFAULT '',
      tariff_id         INT           REFERENCES travel_tariffs(id) ON DELETE SET NULL,
      tariff_name       VARCHAR(100)  NOT NULL DEFAULT '',
      plan_type         VARCHAR(12)   NOT NULL DEFAULT 'local',
      vehicle_type      VARCHAR(30)   NOT NULL DEFAULT '',
      pickup            VARCHAR(200)  NOT NULL DEFAULT '',
      dropoff           VARCHAR(200)  NOT NULL DEFAULT '',
      start_at          TIMESTAMPTZ   NOT NULL,
      end_at            TIMESTAMPTZ,
      est_km            NUMERIC(10,2) NOT NULL DEFAULT 0,
      est_hours         NUMERIC(6,2)  NOT NULL DEFAULT 0,
      estimate          JSONB         NOT NULL DEFAULT '{}',
      estimated_total   NUMERIC(12,2) NOT NULL DEFAULT 0,
      actual_km         NUMERIC(10,2),
      actual_hours      NUMERIC(6,2),
      tolls             NUMERIC(10,2) NOT NULL DEFAULT 0,
      parking           NUMERIC(10,2) NOT NULL DEFAULT 0,
      final             JSONB,
      final_total       NUMERIC(12,2),
      advance           NUMERIC(12,2) NOT NULL DEFAULT 0,
      status            VARCHAR(12)   NOT NULL DEFAULT 'Enquiry' CHECK (status IN ('Enquiry','Confirmed','Assigned','Completed','Cancelled')),
      vehicle_id        INT,
      driver_id         INT,
      fleet_trip_id     INT,
      notes             TEXT          NOT NULL DEFAULT '',
      created_by        VARCHAR(120)  NOT NULL DEFAULT '',
      created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, booking_no)
    );
    CREATE INDEX IF NOT EXISTS idx_travel_bookings_start ON travel_bookings(tenant_id, start_at DESC);

    CREATE TABLE IF NOT EXISTS travel_packages (
      id                SERIAL PRIMARY KEY,
      tenant_id         INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code              VARCHAR(20)   NOT NULL,
      name              VARCHAR(120)  NOT NULL,
      destination       VARCHAR(120)  NOT NULL DEFAULT '',
      days              INT           NOT NULL DEFAULT 1,
      nights            INT           NOT NULL DEFAULT 0,
      price_adult       NUMERIC(12,2) NOT NULL DEFAULT 0,
      price_child       NUMERIC(12,2) NOT NULL DEFAULT 0,
      gst_pct           NUMERIC(5,2)  NOT NULL DEFAULT 5,
      inclusions        TEXT          NOT NULL DEFAULT '',
      exclusions        TEXT          NOT NULL DEFAULT '',
      itinerary         JSONB         NOT NULL DEFAULT '[]',
      active            BOOLEAN       NOT NULL DEFAULT TRUE,
      created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, code)
    );

    CREATE TABLE IF NOT EXISTS travel_package_bookings (
      id                SERIAL PRIMARY KEY,
      tenant_id         INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      booking_no        VARCHAR(30)   NOT NULL,
      package_id        INT           REFERENCES travel_packages(id) ON DELETE SET NULL,
      package_name      VARCHAR(120)  NOT NULL DEFAULT '',
      customer_name     VARCHAR(120)  NOT NULL,
      customer_phone    VARCHAR(20)   NOT NULL DEFAULT '',
      customer_email    VARCHAR(160)  NOT NULL DEFAULT '',
      travel_date       DATE          NOT NULL,
      adults            INT           NOT NULL DEFAULT 1,
      children          INT           NOT NULL DEFAULT 0,
      price_adult       NUMERIC(12,2) NOT NULL DEFAULT 0,
      price_child       NUMERIC(12,2) NOT NULL DEFAULT 0,
      subtotal          NUMERIC(12,2) NOT NULL DEFAULT 0,
      gst_amount        NUMERIC(12,2) NOT NULL DEFAULT 0,
      total             NUMERIC(12,2) NOT NULL DEFAULT 0,
      advance           NUMERIC(12,2) NOT NULL DEFAULT 0,
      status            VARCHAR(12)   NOT NULL DEFAULT 'Enquiry' CHECK (status IN ('Enquiry','Confirmed','Completed','Cancelled')),
      notes             TEXT          NOT NULL DEFAULT '',
      created_by        VARCHAR(120)  NOT NULL DEFAULT '',
      created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, booking_no)
    );

    CREATE TABLE IF NOT EXISTS travel_bus_routes (
      id                SERIAL PRIMARY KEY,
      tenant_id         INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      code              VARCHAR(20)   NOT NULL,
      name              VARCHAR(120)  NOT NULL,
      origin            VARCHAR(120)  NOT NULL,
      destination       VARCHAR(120)  NOT NULL,
      stops             JSONB         NOT NULL DEFAULT '[]',
      distance_km       NUMERIC(10,2) NOT NULL DEFAULT 0,
      default_fare      NUMERIC(10,2) NOT NULL DEFAULT 0,
      active            BOOLEAN       NOT NULL DEFAULT TRUE,
      created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, code)
    );

    CREATE TABLE IF NOT EXISTS travel_bus_trips (
      id                SERIAL PRIMARY KEY,
      tenant_id         INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      route_id          INT           NOT NULL REFERENCES travel_bus_routes(id) ON DELETE CASCADE,
      vehicle_id        INT,
      driver_id         INT,
      departure_at      TIMESTAMPTZ   NOT NULL,
      fare              NUMERIC(10,2) NOT NULL DEFAULT 0,
      seats             INT           NOT NULL DEFAULT 40,
      status            VARCHAR(12)   NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Closed','Departed','Cancelled')),
      fleet_trip_id     INT,
      created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_travel_bus_trips_dep ON travel_bus_trips(tenant_id, departure_at);

    CREATE TABLE IF NOT EXISTS travel_seat_bookings (
      id                SERIAL PRIMARY KEY,
      tenant_id         INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      bus_trip_id       INT           NOT NULL REFERENCES travel_bus_trips(id) ON DELETE CASCADE,
      ticket_no         VARCHAR(30)   NOT NULL,
      seat_no           INT           NOT NULL,
      passenger_name    VARCHAR(120)  NOT NULL,
      passenger_phone   VARCHAR(20)   NOT NULL DEFAULT '',
      boarding_point    VARCHAR(120)  NOT NULL DEFAULT '',
      fare              NUMERIC(10,2) NOT NULL DEFAULT 0,
      status            VARCHAR(10)   NOT NULL DEFAULT 'Booked' CHECK (status IN ('Booked','Cancelled')),
      created_by        VARCHAR(120)  NOT NULL DEFAULT '',
      created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );
    -- One live ticket per seat per departure
    CREATE UNIQUE INDEX IF NOT EXISTS uq_travel_seat ON travel_seat_bookings(bus_trip_id, seat_no) WHERE status = 'Booked';
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query(`DROP TABLE IF EXISTS travel_seat_bookings, travel_bus_trips, travel_bus_routes,
    travel_package_bookings, travel_packages, travel_bookings, travel_tariffs`)
}
