/**
 * Migration 0068 — Fleet & Vehicle Tracking extension (module key "vehicle")
 *
 * Every database: vehicles, drivers, trips and GPS points. The vehicle row keeps its latest
 * position so the live map is one small query; fleet_locations keeps the trail.
 *
 * Master database: fleet_track_keys — a phone or GPS device posts locations without signing in,
 * using a secret key that says which organisation and driver / vehicle it belongs to.
 */
import type pg from 'pg'
import { MASTER_DB_NAME } from '../db.js'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS fleet_vehicles (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      reg_no           VARCHAR(20)   NOT NULL,
      name             VARCHAR(80)   NOT NULL DEFAULT '',
      type             VARCHAR(30)   NOT NULL DEFAULT 'Car',
      seats            INT           NOT NULL DEFAULT 4,
      fuel_type        VARCHAR(15)   NOT NULL DEFAULT 'Diesel',
      ownership        VARCHAR(15)   NOT NULL DEFAULT 'Own' CHECK (ownership IN ('Own','Attached')),
      owner_name       VARCHAR(120)  NOT NULL DEFAULT '',
      status           VARCHAR(15)   NOT NULL DEFAULT 'Available' CHECK (status IN ('Available','On Trip','Maintenance','Inactive')),
      odometer         INT           NOT NULL DEFAULT 0,
      insurance_expiry DATE, permit_expiry DATE, fitness_expiry DATE, puc_expiry DATE,
      notes            TEXT          NOT NULL DEFAULT '',
      last_lat         DOUBLE PRECISION, last_lng DOUBLE PRECISION,
      last_speed       REAL, last_heading REAL, last_seen TIMESTAMPTZ, last_source VARCHAR(10),
      created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, reg_no)
    );

    CREATE TABLE IF NOT EXISTS fleet_drivers (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name             VARCHAR(120)  NOT NULL,
      phone            VARCHAR(20)   NOT NULL DEFAULT '',
      license_no       VARCHAR(30)   NOT NULL DEFAULT '',
      license_expiry   DATE,
      status           VARCHAR(15)   NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Off Duty','Inactive')),
      vehicle_id       INT           REFERENCES fleet_vehicles(id) ON DELETE SET NULL,
      notes            TEXT          NOT NULL DEFAULT '',
      created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS fleet_trips (
      id               SERIAL PRIMARY KEY,
      tenant_id        INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      trip_no          VARCHAR(30)   NOT NULL,
      vehicle_id       INT           REFERENCES fleet_vehicles(id) ON DELETE SET NULL,
      driver_id        INT           REFERENCES fleet_drivers(id) ON DELETE SET NULL,
      customer_name    VARCHAR(120)  NOT NULL DEFAULT '',
      customer_phone   VARCHAR(20)   NOT NULL DEFAULT '',
      pickup           VARCHAR(200)  NOT NULL DEFAULT '',
      dropoff          VARCHAR(200)  NOT NULL DEFAULT '',
      stops            JSONB         NOT NULL DEFAULT '[]',
      scheduled_at     TIMESTAMPTZ,
      started_at       TIMESTAMPTZ,
      ended_at         TIMESTAMPTZ,
      status           VARCHAR(15)   NOT NULL DEFAULT 'Scheduled' CHECK (status IN ('Scheduled','Started','Completed','Cancelled')),
      start_odometer   INT, end_odometer INT,
      gps_km           NUMERIC(10,2) NOT NULL DEFAULT 0,
      notes            TEXT          NOT NULL DEFAULT '',
      created_by       VARCHAR(120)  NOT NULL DEFAULT '',
      created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (tenant_id, trip_no)
    );
    CREATE INDEX IF NOT EXISTS idx_fleet_trips_status ON fleet_trips(tenant_id, status, scheduled_at DESC);

    CREATE TABLE IF NOT EXISTS fleet_locations (
      id           BIGSERIAL PRIMARY KEY,
      tenant_id    INT              NOT NULL,
      vehicle_id   INT              REFERENCES fleet_vehicles(id) ON DELETE CASCADE,
      driver_id    INT,
      trip_id      INT,
      lat          DOUBLE PRECISION NOT NULL,
      lng          DOUBLE PRECISION NOT NULL,
      speed        REAL, heading REAL, accuracy REAL,
      source       VARCHAR(10)      NOT NULL DEFAULT 'phone',
      recorded_at  TIMESTAMPTZ      NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_fleet_loc_vehicle ON fleet_locations(vehicle_id, recorded_at DESC);
    CREATE INDEX IF NOT EXISTS idx_fleet_loc_trip    ON fleet_locations(trip_id, recorded_at);
  `)

  const { rows: [db] } = await client.query('SELECT current_database() AS name')
  if (db.name === MASTER_DB_NAME) {
    await client.query(`
      CREATE TABLE IF NOT EXISTS fleet_track_keys (
        key         VARCHAR(40)  PRIMARY KEY,
        tenant_id   INT          NOT NULL,
        kind        VARCHAR(10)  NOT NULL CHECK (kind IN ('driver','vehicle')),
        ref_id      INT          NOT NULL,
        created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        UNIQUE (tenant_id, kind, ref_id)
      );
    `)
  }
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS fleet_locations, fleet_trips, fleet_drivers, fleet_vehicles')
  await client.query('DROP TABLE IF EXISTS fleet_track_keys')
}
