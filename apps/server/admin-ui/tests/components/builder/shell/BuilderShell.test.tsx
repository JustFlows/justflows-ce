import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../../../src/i18n/I18nProvider";
import PageBuilder from "../../../../src/components/builder/PageBuilder";
import { DESKTOP_MIN_WIDTH } from "../../../../src/components/builder/shell/builder-prefs";
import { DEVICE_MAX_TABLET, breakpointForWidth } from "@justflows/blocks";
import type { BlockCatalogEntry, BlockDocument } from "../../../../src/components/builder/types";

const CATALOG: BlockCatalogEntry[] = [
  { type: "core.section", version: 1, title: "Section", category: "layout", supportsChildren: true },
  { type: "core.paragraph", version: 1, title: "Paragraph", category: "content", supportsChildren: false },
];

function Controlled(props: Omit<React.ComponentProps<typeof PageBuilder>, "value" | "onChange">) {
  const [value, setValue] = useState<BlockDocument>({ version: 1, blocks: [] });
  return <PageBuilder value={value} onChange={setValue} {...props} />;
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: async () => (String(input).includes("/api/blocks") ? { blocks: CATALOG } : {}),
      } as Response),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("BuilderShell", () => {
  it("shows the page context without a site-wide warning", async () => {
    render(
      <I18nProvider>
        <Controlled isPage />
      </I18nProvider>,
    );
    const toolbar = await screen.findByRole("toolbar", { name: "Builder tools" });
    expect(within(toolbar).getByText("Page")).toBeInTheDocument();
    expect(screen.queryByText(/every page/)).not.toBeInTheDocument();
  });

  it("warns that footer changes are site-wide", async () => {
    render(
      <I18nProvider>
        <Controlled context="footer" />
      </I18nProvider>,
    );
    expect(await screen.findByText("Global footer", { selector: ".jf-shell__context" })).toBeInTheDocument();
    expect(screen.getByText("Changes appear on every page.")).toBeInTheDocument();
  });

  it("keeps the Desktop canvas at least desktop-wide, so it never counts as a tablet", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <I18nProvider>
        <Controlled isPage />
      </I18nProvider>,
    );
    await screen.findByRole("button", { name: "Desktop" });
    const frame = container.querySelector<HTMLElement>(".jf-shell__frame")!;
    expect(frame.dataset.breakpoint).toBe("desktop");
    expect(DESKTOP_MIN_WIDTH).toBe(DEVICE_MAX_TABLET + 1);
    expect(breakpointForWidth(DESKTOP_MIN_WIDTH)).toBe("desktop");
    /** The content box gets the floor; the frame adds its own padding around it. */
    expect(frame.style.minWidth).toBe(`calc(${DESKTOP_MIN_WIDTH}px + 2rem)`);

    /** A device preset sets its own width, without the desktop floor. */
    await user.click(screen.getByRole("button", { name: "Tablet" }));
    expect(frame.style.minWidth).toBe("");
    expect(frame.style.maxWidth).toBe("calc(768px + 2rem)");
  });

  it("previews at a breakpoint width and zoom, and remembers them", async () => {
    const user = userEvent.setup();
    const { container, unmount } = render(
      <I18nProvider>
        <Controlled isPage />
      </I18nProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "Mobile" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Zoom" }), "75");
    const frame = container.querySelector<HTMLElement>(".jf-shell__frame")!;
    expect(frame.dataset.breakpoint).toBe("mobile");
    /** The content box is exactly the preset width; the frame adds its own padding around it. */
    expect(frame.style.maxWidth).toBe("calc(390px + 2rem)");
    expect(screen.getByRole("button", { name: "Mobile" })).toHaveAttribute("aria-pressed", "true");
    unmount();

    const again = render(
      <I18nProvider>
        <Controlled isPage />
      </I18nProvider>,
    );
    await screen.findByRole("button", { name: "Mobile" });
    expect(again.container.querySelector<HTMLElement>(".jf-shell__frame")!.dataset.breakpoint).toBe("mobile");
  });

  it("collapses and restores the side panels", async () => {
    const user = userEvent.setup();
    render(
      <I18nProvider>
        <Controlled isPage />
      </I18nProvider>,
    );
    const toggle = await screen.findByRole("button", { name: "Blocks" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("complementary", { name: "Blocks" })).not.toBeInTheDocument();
    await user.click(toggle);
    expect(screen.getByRole("complementary", { name: "Blocks" })).toBeInTheDocument();
  });

  it("on a phone, opens the side panels as drawers that start shut, one at a time", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 960px)", media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    const user = userEvent.setup();
    render(
      <I18nProvider>
        <Controlled isPage />
      </I18nProvider>,
    );
    const blocks = await screen.findByRole("button", { name: "Blocks" });
    const settings = screen.getByRole("button", { name: "Settings" });
    /** The page shows first: both drawers shut, whatever the saved desktop layout says. */
    expect(blocks).toHaveAttribute("aria-expanded", "false");
    expect(settings).toHaveAttribute("aria-expanded", "false");
    await user.click(settings);
    expect(settings).toHaveAttribute("aria-expanded", "true");
    await user.click(blocks);
    expect(blocks).toHaveAttribute("aria-expanded", "true");
    expect(settings).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{Escape}");
    expect(blocks).toHaveAttribute("aria-expanded", "true");
    /** Escape from a control inside the open drawer shuts it. */
    within(screen.getByRole("complementary", { name: "Blocks" })).getAllByRole("button")[0]!.focus();
    await user.keyboard("{Escape}");
    expect(blocks).toHaveAttribute("aria-expanded", "false");
  });

  it("puts Preview and the less-used bar controls behind More, which phones show", async () => {
    const user = userEvent.setup();
    render(
      <I18nProvider>
        <Controlled
          isPage
          shellBar={{
            title: "About us",
            onExit: () => {},
            previewUrl: "/about",
            actions: <button type="button">Save</button>,
            secondaryActions: <button type="button">Revisions</button>,
          }}
        />
      </I18nProvider>,
    );
    const more = await screen.findByRole("button", { name: "More" });
    const panel = document.getElementById(more.getAttribute("aria-controls")!)!;
    expect(within(panel).getByRole("link", { name: /Preview/ })).toHaveAttribute("href", "/about");
    expect(within(panel).getByRole("button", { name: "Revisions" })).toBeInTheDocument();
    /** Save stays in the bar itself. */
    expect(within(panel).queryByRole("button", { name: "Save" })).toBeNull();
    expect(panel).not.toHaveAttribute("data-open");
    await user.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(panel).toHaveAttribute("data-open", "true");
    within(panel).getByRole("button", { name: "Revisions" }).focus();
    await user.keyboard("{Escape}");
    expect(more).toHaveAttribute("aria-expanded", "false");
  });

  it("renders the stand-alone top bar with save state and exit", async () => {
    const user = userEvent.setup();
    const onExit = vi.fn();
    render(
      <I18nProvider>
        <Controlled isPage shellBar={{ title: "About us", onExit, saveState: "dirty" }} />
      </I18nProvider>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "About us" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
    await user.click(screen.getByRole("button", { name: /Back/ }));
    expect(onExit).toHaveBeenCalledOnce();
  });
});
