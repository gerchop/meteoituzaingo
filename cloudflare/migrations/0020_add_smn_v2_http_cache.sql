-- Bounded durable validators for the enabled SMN V2 index only.
CREATE TABLE IF NOT EXISTS smn_v2_http_cache (
  resource_url TEXT PRIMARY KEY,
  resource_class TEXT NOT NULL CHECK (resource_class IN ('index', 'cap-document')),
  etag TEXT,
  last_modified TEXT,
  index_json TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_smn_v2_http_cache_class_updated
  ON smn_v2_http_cache(resource_class, updated_at);
