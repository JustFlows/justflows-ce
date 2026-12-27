// SPDX-License-Identifier: MIT

import { createBlockRegistrySync, type BlockDefinition, type BlockRegistry } from "@justflows/blocks";
import type { PluginBlockRegistry } from "@justflows/plugin-api";
import type { PluginBlockDefinition } from "@justflows/sdk";
import { withRenderTimeLimit } from "./plugin-render-guard.js";
import { getTenantContext } from "../tenancy/context.js";

/**
 * Whether the plugin that owns `type` (`<plugin id>` or `<plugin id>.…`) is
 * switched off or held for this request's site. Blocks are registered once
 * per process, so a site that turned the plugin off still has its types.
 */
export function blockOwnerOffForRequest(type: string): boolean {
  const off = getTenantContext()?.disabledPluginIds;
  if (!off?.size) return false;
  for (const pluginId of off) if (type === pluginId || type.startsWith(`${pluginId}.`)) return true;
  return false;
}

/** A plugin block that renders nothing on a site where its plugin is switched off. */
function offWhereSwitchedOff<T extends { type: string; render: (...args: never[]) => string }>(definition: T): T {
  const render = definition.render;
  const gated = {
    ...definition,
    render: (...args: Parameters<T["render"]>) => (blockOwnerOffForRequest(definition.type) ? "" : render.apply(definition, args)),
  };
  return Object.setPrototypeOf(gated, Object.getPrototypeOf(definition) as object | null) as T;
}

let registry: BlockRegistry | null = null;

export function getRuntimeBlockRegistry(): BlockRegistry {
  if (!registry) registry = createBlockRegistrySync();
  return registry;
}

export function pluginBlockAdapter(): PluginBlockRegistry {
  const blocks = getRuntimeBlockRegistry();
  return {
    register(definition: PluginBlockDefinition) {
      /** Every plugin render runs under a time limit (justflows-ce#316). */
      blocks.register(offWhereSwitchedOff(withRenderTimeLimit(definition as unknown as BlockDefinition)));
    },
    unregister(type: string) {
      blocks.unregister(type);
    },
  };
}
