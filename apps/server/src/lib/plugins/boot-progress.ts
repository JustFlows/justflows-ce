/**
 * What the plugin runtime is doing while the app starts. Kept free of other
 * imports so the root `server.js` wrapper can read it while the rest of the
 * app is still booting (for example right after a core update).
 */

/** One snapshot of the plugin runtime's start. */
export interface PluginBootProgress {
  /** `starting` before plugins load, `plugins` while they activate, `ready` once done. */
  phase: "starting" | "plugins" | "ready";
  /** The plugin whose `activate` is running now, while `phase` is `plugins`. */
  pluginId?: string;
  /** Whole seconds that plugin has been activating. */
  seconds?: number;
}

let phase: PluginBootProgress["phase"] = "starting";
let current: { pluginId: string; since: number } | null = null;

/** Note that `pluginId` started activating, or that no plugin is activating (`null`). */
export function notePluginActivating(pluginId: string | null): void {
  phase = "plugins";
  current = pluginId ? { pluginId, since: Date.now() } : null;
}

/** Note that every plugin has had its turn. */
export function notePluginsReady(): void {
  phase = "ready";
  current = null;
}

/** Note that the runtime is starting over (it failed and will be retried). */
export function notePluginsRestarting(): void {
  phase = "starting";
  current = null;
}

export function pluginBootProgress(): PluginBootProgress {
  if (!current) return { phase };
  return { phase, pluginId: current.pluginId, seconds: Math.floor((Date.now() - current.since) / 1000) };
}
