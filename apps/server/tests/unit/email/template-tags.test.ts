// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { applyConditions, replaceVariables, templateTags } from "../../../src/lib/email/template-tags.js";

/** The regular expressions the scanner replaced, kept here to check it renders the same. */
function oldRender(source: string, values: Record<string, string>): string {
  const shown = source.replace(/{{#if\s+([a-z0-9_]+)}}([\s\S]*?){{\/if}}/gi, (_all, key: string, body: string) => (values[key] ? body : ""));
  return shown.replace(/{{\s*([a-z0-9_]+)\s*}}/gi, (_all, key: string) => `[${values[key] ?? ""}]`);
}
function oldKeys(source: string): string[] {
  return [...source.matchAll(/{{(?:#if\s+|\/if\s*)?([a-z0-9_]+)?\s*}}/gi)].flatMap((match) => (match[1] ? [match[1]] : []));
}
function newRender(source: string, values: Record<string, string>): string {
  return replaceVariables(applyConditions(source, (key) => Boolean(values[key])), (key) => `[${values[key] ?? ""}]`);
}

const values = { name: "Ann", empty: "", link: "https://example.com" };
const cases = [
  "Hello {{name}}, {{ name }}!",
  "{{#if name}}Hi {{name}}{{/if}} and {{#if empty}}gone{{/if}}.",
  "{{#if name}}a{{#if empty}}b{{/if}}c{{/if}}",
  "{{#if name}}never closed {{name}}",
  "{{#IF name}}upper{{/IF}} {{NAME}}",
  "{{#if name }}trailing{{/if}}",
  "{{#ifname}}{{/if name}}{{/ifx}}",
  "{{{name}}} {{{{name}}}} {{}} {{ }} {{name}",
  "}}{{name}}{{ unknown_key }}{{#if unknown}}x{{/if}}",
  "{{na me}} {{name\n}} {{\tname\t}} {{#if\nname}}nl{{/if}}",
  "{{#if empty}}{{#if name}}x{{/if}}y{{/if}}z",
];

describe("email template tags", () => {
  it.each(cases)("renders like the old patterns: %j", (source) => {
    expect(newRender(source, values)).toBe(oldRender(source, values));
  });

  /** The old check skipped tags with space after `{{`, which the renderer does fill. */
  const spaced = /{{\s/;
  it.each(cases.filter((source) => !spaced.test(source)))("finds the same variable names as the old check: %j", (source) => {
    expect(templateTags(source).flatMap((tag) => (tag.key ? [tag.key] : []))).toEqual(oldKeys(source));
  });

  it("also checks the names in tags with space after {{, as the renderer reads them", () => {
    expect(templateTags("{{ name }} {{ unknown_key }} {{\tother\t}}").map((tag) => tag.key)).toEqual(["name", "unknown_key", "other"]);
  });

  it("takes linear time on input that made the old patterns slow", () => {
    const unclosed = `{{{{#if\t0}}}}${"{{{{#if\t0}}}}a".repeat(20_000)}`;
    const spaces = `{{{{${"\t".repeat(200_000)}`;
    const started = performance.now();
    expect(applyConditions(unclosed, () => true)).toBe(unclosed);
    expect(templateTags(spaces)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
