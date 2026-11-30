/**
 * Public signups waiting for their email address to be confirmed. With
 * "Send a verification email" on, signup stores the request here and mails a
 * link; the workspace is created only when the link is confirmed. A row
 * holds the site address until it expires, then the cleanup job deletes it.
 * The link's token and the password are stored only as hashes.
 */
CREATE TABLE IF NOT EXISTS pending_signups (
  id UUID PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE,
  email VARCHAR(320) NOT NULL,
  display_name VARCHAR(255) NOT NULL,
  site_name VARCHAR(255) NOT NULL,
  slug VARCHAR(60) NOT NULL,
  hostname VARCHAR(253) NOT NULL,
  site_url VARCHAR(2048) NOT NULL,
  username VARCHAR(64) NOT NULL,
  password_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pending_signups_hostname ON pending_signups(hostname);
CREATE INDEX IF NOT EXISTS idx_pending_signups_email ON pending_signups(email);
CREATE INDEX IF NOT EXISTS idx_pending_signups_expires ON pending_signups(expires_at);
