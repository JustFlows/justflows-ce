-- MySQL already created idx_site_domains_site in 0037_tenancy. A duplicate
-- name is ignored by the migration runner, so PostgreSQL and MySQL stay aligned.
CREATE INDEX idx_site_domains_site ON site_domains (site_id);
