/**
 * Blog listings, the recent-posts widget, and their counts read a site's
 * published posts in one language, newest first. No index covered that
 * filter and order, so each listing read every row of the site and sorted
 * it. This index serves the filter and the order, and a LIMIT/OFFSET page
 * stops after the rows it needs.
 */
CREATE INDEX IF NOT EXISTS idx_content_listing
  ON content (site_id, type, locale, status, published_at, created_at);

/**
 * `status` and `type` alone hold a handful of values, so they never narrow a
 * query down and every query is already scoped by site through a wider
 * index. They only cost time on every write.
 */
DROP INDEX IF EXISTS idx_content_status;
DROP INDEX IF EXISTS idx_content_type;

ANALYZE content;
