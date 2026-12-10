/**
 * Migration 0071 — E-Commerce Integration extension (module key "ecommerce")
 *
 *   ecom_channels        a connected store: Shopify, WooCommerce, Amazon (SP-API) or Flipkart;
 *                        credentials encrypted (lib/secrets.ts), sync settings, last sync times
 *   ecom_product_links   ERP product ↔ store listing / variant (by SKU), last stock / price pushed
 *   ecom_orders          every order pulled from a store and what it became (invoice, credit notes)
 *   ecom_sync_log        recent sync runs and webhook calls, for the "Sync Log" screen
 *   ecom_webhook_keys    (master DB) public webhook token → organisation + channel
 *   stock_movements      new type 'Sales Return' — items returned on an online refund
 */
import type pg from 'pg'
import { MASTER_DB_NAME } from '../db.js'

const TYPES = ['Purchase Receipt', 'Sales Delivery', 'Transfer In', 'Transfer Out', 'Opening Stock',
               'Adjustment In', 'Adjustment Out', 'Production In', 'Production Out', 'Purchase Return']
const setTypes = (client: pg.PoolClient, types: string[]) => client.query(
  `ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_type_check;
   ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_type_check CHECK (type IN (${types.map(t => `'${t}'`).join(', ')}))`)

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ecom_channels (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      platform            VARCHAR(12)   NOT NULL CHECK (platform IN ('shopify','woocommerce','amazon','flipkart')),
      name                VARCHAR(80)   NOT NULL,
      store_url           VARCHAR(200)  NOT NULL DEFAULT '',
      credentials         TEXT          NOT NULL DEFAULT '',
      settings            JSONB         NOT NULL DEFAULT '{}',
      state               JSONB         NOT NULL DEFAULT '{}',
      active              BOOLEAN       NOT NULL DEFAULT TRUE,
      status              VARCHAR(12)   NOT NULL DEFAULT 'New' CHECK (status IN ('New','Connected','Error')),
      last_error          TEXT          NOT NULL DEFAULT '',
      orders_synced_at    TIMESTAMPTZ,
      stock_synced_at     TIMESTAMPTZ,
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS ecom_product_links (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      channel_id          INT           NOT NULL REFERENCES ecom_channels(id) ON DELETE CASCADE,
      product_id          INT           REFERENCES products(id) ON DELETE SET NULL,
      external_id         VARCHAR(80)   NOT NULL DEFAULT '',
      external_variant_id VARCHAR(80)   NOT NULL DEFAULT '',
      external_sku        VARCHAR(120)  NOT NULL DEFAULT '',
      external_name       VARCHAR(250)  NOT NULL DEFAULT '',
      external_price      NUMERIC(14,2),
      external_qty        NUMERIC(14,3),
      meta                JSONB         NOT NULL DEFAULT '{}',
      sync_stock          BOOLEAN       NOT NULL DEFAULT TRUE,
      pushed_qty          NUMERIC(14,3),
      pushed_at           TIMESTAMPTZ,
      last_error          TEXT          NOT NULL DEFAULT '',
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (channel_id, external_id, external_variant_id)
    );
    CREATE INDEX IF NOT EXISTS idx_ecom_links_product ON ecom_product_links(product_id);
    CREATE INDEX IF NOT EXISTS idx_ecom_links_sku     ON ecom_product_links(channel_id, external_sku);

    CREATE TABLE IF NOT EXISTS ecom_orders (
      id                  SERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      channel_id          INT           NOT NULL REFERENCES ecom_channels(id) ON DELETE CASCADE,
      external_id         VARCHAR(80)   NOT NULL,
      order_no            VARCHAR(80)   NOT NULL DEFAULT '',
      order_date          TIMESTAMPTZ   NOT NULL,
      customer_name       VARCHAR(160)  NOT NULL DEFAULT '',
      customer_email      VARCHAR(160)  NOT NULL DEFAULT '',
      customer_phone      VARCHAR(40)   NOT NULL DEFAULT '',
      ship_to             TEXT          NOT NULL DEFAULT '',
      payment             VARCHAR(12)   NOT NULL DEFAULT 'Prepaid',
      store_status        VARCHAR(40)   NOT NULL DEFAULT '',
      status              VARCHAR(20)   NOT NULL DEFAULT 'New'
                          CHECK (status IN ('New','Needs Mapping','Invoiced','Cancelled','Refunded','Part Refunded','Skipped','Error')),
      currency            VARCHAR(3)    NOT NULL DEFAULT 'INR',
      total               NUMERIC(14,2) NOT NULL DEFAULT 0,
      tax                 NUMERIC(14,2) NOT NULL DEFAULT 0,
      lines               JSONB         NOT NULL DEFAULT '[]',
      refunds             JSONB         NOT NULL DEFAULT '[]',
      refunded_amount     NUMERIC(14,2) NOT NULL DEFAULT 0,
      invoice_id          INT,
      invoice_no          VARCHAR(30)   NOT NULL DEFAULT '',
      credit_notes        TEXT[]        NOT NULL DEFAULT '{}',
      error               TEXT          NOT NULL DEFAULT '',
      imported_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
      UNIQUE (channel_id, external_id)
    );
    CREATE INDEX IF NOT EXISTS idx_ecom_orders_date ON ecom_orders(tenant_id, order_date DESC);

    CREATE TABLE IF NOT EXISTS ecom_sync_log (
      id                  BIGSERIAL PRIMARY KEY,
      tenant_id           INT           NOT NULL,
      channel_id          INT           REFERENCES ecom_channels(id) ON DELETE CASCADE,
      kind                VARCHAR(12)   NOT NULL,
      ok                  BOOLEAN       NOT NULL DEFAULT TRUE,
      message             TEXT          NOT NULL DEFAULT '',
      created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ecom_log ON ecom_sync_log(tenant_id, created_at DESC);
  `)

  await setTypes(client, [...TYPES, 'Sales Return'])

  const { rows: [db] } = await client.query('SELECT current_database() AS name')
  if (db.name === MASTER_DB_NAME) {
    await client.query(`
      CREATE TABLE IF NOT EXISTS ecom_webhook_keys (
        token       VARCHAR(48)  PRIMARY KEY,
        tenant_id   INT          NOT NULL,
        channel_id  INT          NOT NULL,
        created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        UNIQUE (tenant_id, channel_id)
      );
    `)
  }
}

export async function down(client: pg.PoolClient) {
  await client.query(`DELETE FROM stock_movements WHERE type = 'Sales Return'`)
  await setTypes(client, TYPES)
  await client.query('DROP TABLE IF EXISTS ecom_sync_log, ecom_orders, ecom_product_links, ecom_channels')
  await client.query('DROP TABLE IF EXISTS ecom_webhook_keys')
}
