/**
 * Workspace plugin holds. While a hold is in effect the host treats that
 * plugin as off on every site in the workspace, next to `<plugin id>.enabled`.
 * `tenant_id` is a workspace id, or `*` for every workspace; a row for one
 * workspace (a hold or a release) wins over the `*` row. A hold with
 * `starts_at` in the future is not in effect yet. `reason` and `action_path`
 * are shown to the workspace owner. An empty table changes nothing.
 */
CREATE TABLE IF NOT EXISTS workspace_plugin_holds (
  tenant_id VARCHAR(64) NOT NULL,
  plugin_id VARCHAR(255) NOT NULL,
  effect VARCHAR(16) NOT NULL DEFAULT 'hold',
  starts_at DATETIME(3) NULL,
  reason VARCHAR(500) NULL,
  action_path VARCHAR(255) NULL,
  set_by VARCHAR(300) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, plugin_id),
  INDEX idx_workspace_plugin_holds_plugin (plugin_id),
  CONSTRAINT ck_workspace_plugin_holds_effect CHECK (effect IN ('hold', 'release'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
