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
  starts_at TIMESTAMPTZ NULL,
  reason VARCHAR(500) NULL,
  action_path VARCHAR(255) NULL,
  set_by VARCHAR(300) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, plugin_id),
  CONSTRAINT ck_workspace_plugin_holds_effect CHECK (effect IN ('hold', 'release'))
);

CREATE INDEX IF NOT EXISTS idx_workspace_plugin_holds_plugin ON workspace_plugin_holds (plugin_id);
