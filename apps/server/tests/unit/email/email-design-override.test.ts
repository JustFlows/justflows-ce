import { describe, expect, it } from "vitest";
import { checkEmailDesignOverride, DEFAULT_EMAIL_DESIGN, listEmailTemplateDefinitions, previewValues, renderEmailSource } from "../../../src/lib/email/email-templates.js";

describe("checkEmailDesignOverride", () => {
  it("passes no design through as none", () => {
    expect(checkEmailDesignOverride(undefined)).toBeUndefined();
    expect(checkEmailDesignOverride({})).toBeUndefined();
  });

  it("keeps a valid design for one send", () => {
    expect(checkEmailDesignOverride({
      accentColor: "#ea580c",
      pageBackground: "#fff7ed",
      contentBackground: "#ffffff",
      textColor: "#431407",
      fontFamily: "Georgia, 'Times New Roman', serif",
      contentWidth: 640,
      radius: 0,
      alignment: "center",
      logoUrl: "/uploads/logo.png",
      darkLogoUrl: "",
      footerText: "Season greetings",
    })).toMatchObject({ accentColor: "#ea580c", contentWidth: 640, alignment: "center", logoUrl: "/uploads/logo.png", darkLogoUrl: "" });
  });

  it("refuses values that could leave their style attribute or load something unsafe", () => {
    expect(() => checkEmailDesignOverride({ pageBackground: "red;background:url(x)" })).toThrow(/colour/);
    expect(() => checkEmailDesignOverride({ fontFamily: "Arial;}</style><script>" })).toThrow(/font/);
    expect(() => checkEmailDesignOverride({ contentWidth: 2000 })).toThrow(/320 to 800/);
    expect(() => checkEmailDesignOverride({ radius: -1 })).toThrow(/0 to 48/);
    expect(() => checkEmailDesignOverride({ alignment: "right" })).toThrow(/left or center/);
    expect(() => checkEmailDesignOverride({ logoUrl: "http://example.com/x.png" })).toThrow(/https/);
    expect(() => checkEmailDesignOverride({ logoUrl: "javascript:alert(1)" })).toThrow(/https/);
    expect(() => checkEmailDesignOverride("nope")).toThrow(/object/);
  });
});

describe("email layout styles", () => {
  it("keeps the inline styles of a designed template, so the email looks like its design", () => {
    const definition = listEmailTemplateDefinitions().find((item) => item.key === "core.password-reset")!;
    const html = '<h1 style="font-family:Georgia, serif;color:#7c2d12">Reset</h1><a href="{{action_url}}" style="display:inline-block;padding:12px 20px;background-color:#ea580c;color:#ffffff;border-radius:8px">Choose a password</a>';
    const output = renderEmailSource({
      key: definition.key,
      values: previewValues(definition),
      source: { ...definition.defaults, html },
      design: { ...DEFAULT_EMAIL_DESIGN, pageBackground: "#fff7ed", contentWidth: 640 },
    });
    expect(output.html).toContain('style="font-family:Georgia, serif;color:#7c2d12"');
    expect(output.html).toContain("background-color:#ea580c");
    expect(output.html).toContain("background:#fff7ed");
    expect(output.html).toContain("max-width:640px");
  });
});
