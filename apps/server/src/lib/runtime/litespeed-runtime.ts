// SPDX-License-Identifier: MIT

/**
 * LiteSpeed's Node runtime (`lsnode.js`, used by OpenLiteSpeed, LiteSpeed Web
 * Server and cPanel's "Setup Node.js App" on LiteSpeed) titles the process
 * `lsnode:<app root>` and passes `LSNODE_*` variables. No imports, so the
 * restart helper and the update worker can use it cheaply.
 */
export function startedByLsnode(env: NodeJS.ProcessEnv = process.env, title: string = process.title): boolean {
  if (title.toLowerCase().startsWith("lsnode")) return true;
  return Object.keys(env).some((key) => key.startsWith("LSNODE_") && Boolean(env[key]));
}
