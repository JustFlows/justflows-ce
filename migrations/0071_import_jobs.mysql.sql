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
  id CHAR(36) PRIMARY KEY,
  site_id CHAR(36) NOT NULL,
  kind VARCHAR(20) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'running',
  phase VARCHAR(20) NOT NULL DEFAULT 'parsing',
  done INT NOT NULL DEFAULT 0,
  total INT NOT NULL DEFAULT 0,
  progress INT NOT NULL DEFAULT 0,
  options_json TEXT,
  report_json MEDIUMTEXT,
  error TEXT,
  cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
  started_by CHAR(36),
  worker VARCHAR(120),
  heartbeat_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_import_jobs_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE,
  INDEX idx_import_jobs_site (site_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
