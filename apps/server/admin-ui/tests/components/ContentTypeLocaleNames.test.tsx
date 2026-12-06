// SPDX-License-Identifier: MIT
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ContentTypeSettings } from "@justflows/content";
import ContentTypeLocaleNames from "../../src/components/ContentTypeLocaleNames";
import { expectNoCriticalAxe } from "../helpers/a11y";
import { render } from "../helpers/render";

type Names = ContentTypeSettings["localeLabels"];

const LANGUAGES = [
  { code: "nl", nativeName: "Nederlands", isDefault: true },
  { code: "en", nativeName: "English" },
];

function Harness({ onChange, initial = {} }: { onChange: (value: Names) => void; initial?: Names }) {
  const [value, setValue] = useState<Names>(initial);
  return (
    <ContentTypeLocaleNames
      languages={LANGUAGES}
      typeLabel="Artikel"
      pluralLabel="Artikelen"
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe("ContentTypeLocaleNames", () => {
  it("edits the names of the chosen language and falls back to the type's own names", async () => {
    const onChange = vi.fn();
    const { container } = render(<Harness onChange={onChange} />);
    expect(screen.getByText("Names per language")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveAttribute("placeholder", "Artikel");
    expect(screen.getByLabelText("Plural name")).toHaveAttribute("placeholder", "Artikelen");

    /** Short locale codes as chips; the chosen language's full name is spelled out under them. */
    expect(screen.getByRole("radio", { name: "Nederlands (nl)" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Nederlands")).toHaveAttribute("lang", "nl");
    expect(screen.getByText(/default language/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "English (en)" }));
    expect(screen.getByText("English")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Article" } });
    fireEvent.change(screen.getByLabelText("Plural name"), { target: { value: "Articles" } });
    expect(onChange).toHaveBeenLastCalledWith({ en: { label: "Article", pluralLabel: "Articles" } });
    /** A language with names gets a dot, announced as "names set". */
    expect(screen.getByRole("radio", { name: "English (en), names set" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Nederlands (nl)" })).toBeInTheDocument();
    await expectNoCriticalAxe(container);
  });

  it("drops a language once both of its names are emptied", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} initial={{ en: { label: "Article", pluralLabel: "" } }} />);
    fireEvent.click(screen.getByRole("radio", { name: "English (en), names set" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it("stays hidden on a site with one language", () => {
    const { container } = render(
      <ContentTypeLocaleNames languages={[LANGUAGES[0]!]} typeLabel="Artikel" pluralLabel="" onChange={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
