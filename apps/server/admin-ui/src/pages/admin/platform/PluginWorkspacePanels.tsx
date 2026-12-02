import PluginPanels from "@components/PluginPanels";

/**
 * Cards active plugins add to this workspace (`workspacePanels`).
 * Each card is the plugin's own screen; the host passes the workspace id.
 */
export default function PluginWorkspacePanels({ workspaceId }: { workspaceId: string }) {
  return <PluginPanels endpoint="/api/plugins/workspace-panels" target={{ workspaceId }} />;
}
