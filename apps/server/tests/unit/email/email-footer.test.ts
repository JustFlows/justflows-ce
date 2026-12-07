import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_EMAIL_DESIGN,
  footerTextFor,
  listEmailTemplateDefinitions,
  previewValues,
  registerEmailTemplate,
  renderEmailSource,
  SYSTEM_FOOTER_TEXT,
} from "../../../src/lib/email/email-templates.js";

const source = { subject: "Hello", preheader: "Hi", html: "<p>Hello {{site_name}}</p>", text: "Hello {{site_name}}" };
let dispose: (() => void) | null = null;

afterEach(() => {
  dispose?.();
  dispose = null;
});

function pluginTemplate(): string {
  const key = "acme.newsletter.issue";
  dispose = registerEmailTemplate({
    key,
    owner: "acme.newsletter",
    label: "Issue",
    description: "A newsletter issue.",
    purpose: "account",
    recipient: "user",
    disableSafe: true,
    variables: [{ key: "site_name", label: "Site name", description: "", kind: "text", example: "Acme", required: true }],
    defaults: source,
  });
  return key;
}

describe("email footer", () => {
  it("keeps the system notification sentence on the core's own system emails", () => {
    const definition = listEmailTemplateDefinitions().find((item) => item.key === "core.password-reset")!;
    const rendered = renderEmailSource({ key: definition.key, values: previewValues(definition), source: definition.defaults, design: DEFAULT_EMAIL_DESIGN });
    expect(rendered.html).toContain(SYSTEM_FOOTER_TEXT);
  });

  it("leaves the system notification sentence out of other emails", () => {
    const key = pluginTemplate();
    const rendered = renderEmailSource({ key, values: { site_name: "Acme" }, source, design: DEFAULT_EMAIL_DESIGN });
    expect(rendered.html).not.toContain("system notification");
    expect(rendered.html).not.toContain("<hr");
  });

  it("shows a footer the site wrote, and its address, on every email", () => {
    const key = pluginTemplate();
    const design = { ...DEFAULT_EMAIL_DESIGN, footerText: "Acme BV, made with care", address: "Main Street 1" };
    const rendered = renderEmailSource({ key, values: { site_name: "Acme" }, source, design });
    expect(rendered.html).toContain("Acme BV, made with care<br>Main Street 1");
  });

  it("still knows the sentence when the saved design has stray spaces around it", () => {
    expect(footerTextFor({ footerText: ` ${SYSTEM_FOOTER_TEXT}\n` }, false)).toBe("");
    expect(footerTextFor({ footerText: SYSTEM_FOOTER_TEXT }, true)).toBe(SYSTEM_FOOTER_TEXT);
  });
});
