/**
 * Public signups waiting for their email address to be confirmed. With
 * "Send a verification email" on, signup stores the request here and mails a
 * link; the workspace is created only when the link is confirmed. A row
 * holds the site address until it expires, then the cleanup job deletes it.
 * The link's token and the password are stored only as hashes.
 */
CREATE TABLE IF NOT EXISTS pending_signups (
  id CHAR(36) PRIMARY KEY,
  token_hash CHAR(64) NOT NULL,
  email VARCHAR(320) NOT NULL,
  display_name VARCHAR(255) NOT NULL,
  site_name VARCHAR(255) NOT NULL,
  slug VARCHAR(60) NOT NULL,
  hostname VARCHAR(253) NOT NULL,
  site_url VARCHAR(2048) NOT NULL,
  username VARCHAR(64) NOT NULL,
  password_hash TEXT NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_pending_signups_token (token_hash),
  INDEX idx_pending_signups_hostname (hostname),
  INDEX idx_pending_signups_email (email),
  INDEX idx_pending_signups_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
