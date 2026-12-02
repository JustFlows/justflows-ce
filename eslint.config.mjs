// SPDX-License-Identifier: MIT
import js from "@eslint/js";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";

/**
 * Lint for the TypeScript packages (`pnpm lint`). ESLint 9 and later read
 * only this flat config; it carries over the rules of the former
 * `.eslintrc.js`: ESLint's recommended rules plus typescript-eslint's strict
 * and stylistic type-checked sets, with type information from each
 * package's own tsconfig.
 */
export default [
  {
    ignores: ["**/dist/**", "**/node_modules/**", "**/.next/**", "**/*.js", "**/*.mjs", "**/*.cjs"],
  },
  js.configs.recommended,
  ...tsPlugin.configs["flat/strict-type-checked"],
  ...tsPlugin.configs["flat/stylistic-type-checked"],
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tsParser,
      parserOptions: { projectService: true },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-import-type-side-effects": "error",
    },
  },
];
