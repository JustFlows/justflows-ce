# @justflows/sdk

The public API for [Justflows](https://github.com/JustFlows/justflows-ce)
plugins and themes: TypeScript types for the plugin context, hooks and
manifest, the schemas the host validates packages with, and a few small
runtime helpers.

## Install

```bash
npm install --save-dev @justflows/sdk
```

Declare the SDK as a peer dependency too, at the lowest version whose features
you use:

```json
{
  "peerDependencies": { "@justflows/sdk": "^1.2.0" },
  "devDependencies": { "@justflows/sdk": "^1.2.0" }
}
```

The Justflows host provides the plugin runtime, so the SDK is what you build
against, not something you ship.

## A minimal plugin

```ts
import type { PluginModule } from "@justflows/sdk";

const plugin: PluginModule = {
  manifest: {
    id: "acme.hello",
    name: "Hello",
    version: "1.0.0",
    license: "GPL-2.0-or-later",
    engines: { justflows: ">=1.1.0 <2.0.0" },
    permissions: [],
    main: "index.js",
  },
  activate(ctx) {
    ctx.hooks.action("content.published", (event) => {
      ctx.logger.info("published", { contentId: event.contentId });
    });
  },
  async deleteData(ctx) {
    await ctx.data.clear();
  },
};

export default plugin;
```

`activate` receives a `PluginContext`: hooks, settings, plugin-scoped data and
secrets, HTTP routes, cache, mail, users and more, each behind the permissions
your manifest asks for.

## What is in it

- **Plugin contract:** `PluginModule`, `PluginContext`, `PluginManifestSchema`
  and the permission names.
- **Hooks:** typed actions, gates and filters (`ActionEventMap`,
  `FilterValueMap`, `GateEventMap`).
- **Package manifests:** `ExtensionEnginesSchema` for `engines.justflows`, plus
  the theme template and pattern schemas.
- **Helpers:** `renderResponsiveImage` and `escapeHtml` for block output, and
  `pluginApiUrl` to build your plugin's API URLs in the browser.
- **Versions:** `SDK_VERSION` and `SDK_API_VERSION`. At runtime, read
  `ctx.runtime.sdk` and `ctx.runtime.justflows` for the host's versions.

## Versions

The SDK follows Semantic Versioning: minor releases only add, and breaking
changes wait for a major release after a deprecation period. Each release is
built and published from the Justflows repository by GitHub Actions, with npm
provenance.

| SDK   | Justflows               |
| ----- | ----------------------- |
| 1.3.x | the release after 1.1.0 |
| 1.2.x | the release after 1.1.0 |
| 1.0.x | 1.0.0 and 1.1.0         |

## Documentation

- [Plugin guide](https://github.com/JustFlows/justflows-ce/blob/main/docs/PLUGINS.md)
- [SDK compatibility and deprecation policy](https://github.com/JustFlows/justflows-ce/blob/main/docs/SDK-COMPATIBILITY.md)
- [Hooks](https://github.com/JustFlows/justflows-ce/blob/main/docs/HOOKS.md)
- [Themes](https://github.com/JustFlows/justflows-ce/blob/main/docs/THEMES.md)

For a plugin's admin screens, see
[`@justflows/admin-bridge`](https://www.npmjs.com/package/@justflows/admin-bridge).

## License

MIT
