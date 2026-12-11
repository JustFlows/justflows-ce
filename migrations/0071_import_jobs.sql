/**
 * Content import jobs (WordPress and later importers), visible to every
 * worker. The import runs in the process that received the upload; progress,
 * the cancel request and the final report live here, so a status request
 * that reaches another worker still sees them. A worker refreshes
 * heartbeat_at while it runs, so a job whose worker stopped is marked failed.
 * An interrupted import is safe to run again: entries it already created are
 * skipped.
 */
CREATE TABLE IF NOT EXISTS import_jobs (
  id UUID PRIMARY KEY,
  site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  kind VARCHAR(20) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'running',
  phase VARCHAR(20) NOT NULL DEFAULT 'parsing',
  done INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  progress INTEGER NOT NULL DEFAULT 0,
  options_json TEXT,
  report_json TEXT,
  error TEXT,
  cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
  started_by UUID,
  worker VARCHAR(120),
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_import_jobs_site ON import_jobs(site_id, created_at);
