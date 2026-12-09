import { describe, expect, it } from "vitest";
import { checkMailHeaders, isBulkMail } from "../../../src/lib/email/mail.js";

const link = "<https://example.com/api/messages/newsletter/unsubscribe?token=abc>";

describe("checkMailHeaders", () => {
  it("passes no headers through as none", () => {
    expect(checkMailHeaders(undefined)).toBeUndefined();
    expect(checkMailHeaders(null)).toBeUndefined();
    expect(checkMailHeaders({})).toBeUndefined();
  });

  it("keeps list headers and spells them the standard way", () => {
    expect(checkMailHeaders({
      "list-unsubscribe": `${link}, <mailto:unsubscribe@example.com>`,
      "LIST-UNSUBSCRIBE-POST": "List-Unsubscribe=One-Click",
      "List-Id": "News <news.example.com>",
    })).toEqual({
      "List-Unsubscribe": `${link}, <mailto:unsubscribe@example.com>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "List-Id": "News <news.example.com>",
    });
  });

  it("refuses other headers, so a plugin cannot set the sender or recipients", () => {
    for (const name of ["From", "To", "Bcc", "Reply-To", "Subject", "X-Anything"]) {
      expect(() => checkMailHeaders({ [name]: "a@example.com" })).toThrow(/not allowed/);
    }
    expect(() => checkMailHeaders(["List-Id"])).toThrow(/object/);
  });

  it("refuses unsafe values and links that are not https or mailto", () => {
    expect(() => checkMailHeaders({ "List-Id": "a\r\nBcc: x@example.com" })).toThrow(/unsafe/);
    expect(() => checkMailHeaders({ "List-Id": "" })).toThrow(/value/);
    expect(() => checkMailHeaders({ "List-Unsubscribe": "<http://example.com/u>" })).toThrow(/https/);
    expect(() => checkMailHeaders({ "List-Unsubscribe": "https://example.com/u" })).toThrow(/https/);
    expect(() => checkMailHeaders({ "List-Unsubscribe": "<javascript:alert(1)>" })).toThrow(/https/);
  });

  it("accepts one-click only with an https link", () => {
    expect(() => checkMailHeaders({ "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" })).toThrow(/https/);
    expect(() => checkMailHeaders({
      "List-Unsubscribe": "<mailto:u@example.com>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    })).toThrow(/https/);
    expect(() => checkMailHeaders({ "List-Unsubscribe": link, "List-Unsubscribe-Post": "yes" })).toThrow(/One-Click/);
  });
});

describe("thread headers", () => {
  it("keeps message ids so a reply threads, and is not bulk mail", () => {
    const headers = checkMailHeaders({
      "message-id": "<reply-1@site.example.com>",
      "In-Reply-To": "<CA+abc=x@mail.gmail.com>",
      references: "<root@site.example.com>   <CA+abc=x@mail.gmail.com>",
    });
    expect(headers).toEqual({
      "Message-ID": "<reply-1@site.example.com>",
      "In-Reply-To": "<CA+abc=x@mail.gmail.com>",
      References: "<root@site.example.com> <CA+abc=x@mail.gmail.com>",
    });
    expect(isBulkMail(headers)).toBe(false);
  });

  it("refuses anything but message ids", () => {
    expect(() => checkMailHeaders({ "Message-ID": "reply-1@site.example.com" })).toThrow(/message id/);
    expect(() => checkMailHeaders({ "In-Reply-To": "<a@b> <c@d>" })).toThrow(/message id/);
    expect(() => checkMailHeaders({ References: "<a@b> nope" })).toThrow(/References/);
    const many = Array.from({ length: 21 }, (_, i) => `<r${i}@b>`).join(" ");
    expect(() => checkMailHeaders({ References: many })).toThrow(/20/);
  });
});

describe("isBulkMail", () => {
  it("is true only when the message offers List-Unsubscribe", () => {
    expect(isBulkMail(undefined)).toBe(false);
    expect(isBulkMail({ "List-Id": "News <news.example.com>" })).toBe(false);
    expect(isBulkMail({ "List-Unsubscribe": link })).toBe(true);
  });
});
