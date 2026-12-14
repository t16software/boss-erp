/**
 * Migration 0080 — Document storage keeps the actual file.
 *
 * Until now the Documents module saved only a file's name / type / size, so a file could
 * not be opened, previewed or downloaded, and folders lived only in the browser.
 *
 *   documents     + content (BYTEA), mime, bytes, folder, linked record, description
 *   doc_folders   folders (nested through parent_id), branch-scoped like documents
 */
import type pg from 'pg'

export async function up(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS doc_folders (
      id          SERIAL PRIMARY KEY,
      tenant_id   INT          NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name        VARCHAR(200) NOT NULL,
      parent_id   INT          REFERENCES doc_folders(id) ON DELETE CASCADE,
      color       VARCHAR(20)  NOT NULL DEFAULT '#6366f1',
      created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_doc_folders_tenant ON doc_folders(tenant_id, parent_id);

    ALTER TABLE documents ADD COLUMN IF NOT EXISTS folder_id     INT REFERENCES doc_folders(id) ON DELETE SET NULL;
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS linked_module VARCHAR(40);
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS linked_no     VARCHAR(60);
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS description   VARCHAR(2000);
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS mime          VARCHAR(120) NOT NULL DEFAULT '';
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS bytes         INT NOT NULL DEFAULT 0;
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS content       BYTEA;
    CREATE INDEX IF NOT EXISTS idx_docs_folder ON documents(tenant_id, folder_id);
  `)

  // Folders follow the same branch visibility as the files in them (see 0079)
  await client.query(`ALTER TABLE doc_folders ADD COLUMN IF NOT EXISTS branch_code VARCHAR(20)`)
  await client.query(`CREATE INDEX IF NOT EXISTS ix_doc_folders_branch ON doc_folders(branch_code)`)
  await client.query(`DROP TRIGGER IF EXISTS trg_doc_folders_branch ON doc_folders`)
  await client.query(`CREATE TRIGGER trg_doc_folders_branch BEFORE INSERT OR UPDATE ON doc_folders FOR EACH ROW EXECUTE FUNCTION erp_branch_stamp()`)
  await client.query(`ALTER TABLE doc_folders ENABLE ROW LEVEL SECURITY`)
  await client.query(`ALTER TABLE doc_folders FORCE ROW LEVEL SECURITY`)
  await client.query(`DROP POLICY IF EXISTS branch_scope ON doc_folders`)
  await client.query(`CREATE POLICY branch_scope ON doc_folders USING (erp_branch_visible(branch_code)) WITH CHECK (erp_branch_visible(branch_code))`)
  const { rows: [role] } = await client.query(`SELECT 1 FROM pg_roles WHERE rolname = 'erp_branch_scope'`)
  if (role) {
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON doc_folders TO erp_branch_scope`)
    await client.query(`GRANT USAGE, SELECT, UPDATE ON SEQUENCE doc_folders_id_seq TO erp_branch_scope`)
  }
}

export async function down(client: pg.PoolClient) {
  await client.query(`
    ALTER TABLE documents DROP COLUMN IF EXISTS folder_id;
    ALTER TABLE documents DROP COLUMN IF EXISTS linked_module;
    ALTER TABLE documents DROP COLUMN IF EXISTS linked_no;
    ALTER TABLE documents DROP COLUMN IF EXISTS description;
    ALTER TABLE documents DROP COLUMN IF EXISTS mime;
    ALTER TABLE documents DROP COLUMN IF EXISTS bytes;
    ALTER TABLE documents DROP COLUMN IF EXISTS content;
    DROP TABLE IF EXISTS doc_folders;
  `)
}
