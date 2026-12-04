/**
 * Single-use SAML request ids and assertion ids (justflows-ce#338). A response
 * is accepted only when its InResponseTo is still here, and an assertion id
 * can be recorded only once, until it expires.
 */
CREATE TABLE IF NOT EXISTS saml_replay (
  site_id CHAR(36) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  token VARCHAR(255) NOT NULL,
  value VARCHAR(512) NOT NULL DEFAULT '',
  expires_at DATETIME(3) NOT NULL,
  PRIMARY KEY (site_id, kind, token),
  INDEX idx_saml_replay_expires (expires_at),
  CONSTRAINT fk_saml_replay_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
