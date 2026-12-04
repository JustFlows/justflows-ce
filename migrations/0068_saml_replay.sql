/**
 * Single-use SAML request ids and assertion ids (justflows-ce#338). A response
 * is accepted only when its InResponseTo is still here, and an assertion id
 * can be recorded only once, until it expires.
 */
CREATE TABLE IF NOT EXISTS saml_replay (
  site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  kind VARCHAR(16) NOT NULL,
  token VARCHAR(255) NOT NULL,
  value VARCHAR(512) NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (site_id, kind, token)
);

CREATE INDEX IF NOT EXISTS idx_saml_replay_expires ON saml_replay (expires_at);
