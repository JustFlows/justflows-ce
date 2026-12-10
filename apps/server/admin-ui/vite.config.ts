import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hideReactRouterVersion } from "./hide-react-router-version.ts";

const adminUiRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [hideReactRouterVersion(), react()],
  optimizeDeps: {
    rolldownOptions: {
      plugins: [hideReactRouterVersion()],
    },
  },
  root: adminUiRoot,
  base: "/",
  experimental: {
    /**
     * The admin is served under its configurable path (`/admin`,
     * `/platformadmin`, …); the server rewrites `/assets/` in index.html to
     * that path. URLs inside scripts and stylesheets cannot be rewritten, so
     * they resolve relative to the file that names them. Otherwise the
     * preload helper asked `/assets/<chunk>.js` while the import itself asked
     * `<admin path>/assets/<chunk>.js`, and every lazy page and its
     * dependencies downloaded twice.
     */
    renderBuiltUrl(_filename, { hostType }) {
      return hostType === "html" ? undefined : { relative: true };
    },
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "react-vendor",
              test: /node_modules[\\/](?:react|react-dom|react-router|react-router-dom)[\\/]/,
              priority: 30,
            },
            // Keep heavy, rarely-changing libraries out of the builder chunk
            // so they cache independently across admin releases.
            {
              name: "katex-vendor",
              test: /node_modules[\\/]katex[\\/]/,
              priority: 25,
            },
            {
              name: "motion-vendor",
              test: /node_modules[\\/](?:framer-motion|motion-dom|motion-utils)[\\/]/,
              priority: 25,
            },
            /**
             * `math-katex` stays out: it is loaded on demand, and inside this
             * group it would make every builder load KaTeX (justflows-ce#318).
             */
            {
              name: "blocks-core",
              test: /packages[\\/]blocks[\\/](?:src|dist)[\\/](?!math-katex\.)/,
              priority: 24,
            },
            {
              name: "validation-vendor",
              test: /node_modules[\\/](?:zod|sanitize-html|htmlparser2|domhandler|domutils|entities|dom-serializer|domelementtype)[\\/]/,
              priority: 23,
            },
            /**
             * Admin source is not grouped: each lazy route in App.tsx gets its
             * own chunk, and builder code splits with the pages that use it.
             * A group here would also capture the shared modules it imports
             * (i18n, router helpers), which the entry needs, and so turn the
             * whole group into part of every first load.
             */
          ],
        },
      },
    },
  },
  resolve: {
    alias: {
      "@components": path.resolve(adminUiRoot, "src/components"),
      "@lib": path.resolve(adminUiRoot, "../src/lib"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3000",
    },
  },
});
