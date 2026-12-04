-- A website's domains are read by site id (export folder, cache flush, platform).
-- PostgreSQL does not index a foreign key, so this was a scan of every domain.
CREATE INDEX IF NOT EXISTS idx_site_domains_site ON site_domains (site_id);
