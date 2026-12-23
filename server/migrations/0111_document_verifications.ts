/**
 * Migration 0111 — document verification (public /verify page)
 *
 * Anyone holding a printed letter can check that it is genuine: they enter the document number,
 * their name, email, phone and why they are checking, and confirm a one-time code sent to that email.
 * Every request is kept here — who asked, why, and whether they confirmed the code — so the
 * organisation can see who verified its documents. The code itself is stored only as a hash.
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS document_verifications (
      id              SERIAL PRIMARY KEY,
      tenant_id       INT          NOT NULL,
      token           VARCHAR(64)  NOT NULL UNIQUE,
      doc_type        VARCHAR(20)  NOT NULL DEFAULT 'letter',
      doc_id          INT,
      doc_no          VARCHAR(60)  NOT NULL,
      verifier_name   VARCHAR(120) NOT NULL DEFAULT '',
      verifier_email  VARCHAR(200) NOT NULL,
      verifier_phone  VARCHAR(30)  NOT NULL DEFAULT '',
      purpose         VARCHAR(300) NOT NULL DEFAULT '',
      otp_hash        VARCHAR(128) NOT NULL,
      otp_expires_at  TIMESTAMPTZ  NOT NULL,
      attempts        INT          NOT NULL DEFAULT 0,
      verified_at     TIMESTAMPTZ,
      ip              VARCHAR(64)  NOT NULL DEFAULT '',
      user_agent      VARCHAR(300) NOT NULL DEFAULT '',
      created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_docverify_doc ON document_verifications(tenant_id, doc_type, doc_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_docverify_ip ON document_verifications(ip, created_at DESC);
  `)
}

export async function down(client: pg.PoolClient) {
  await client.query('DROP TABLE IF EXISTS document_verifications')
}
