// SPDX-License-Identifier: MIT
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminErrorBoundary from "../../src/components/AdminErrorBoundary";
import { I18nProvider } from "../../src/i18n/I18nProvider";

function Boom({ message }: { message: string }): never {
  throw new Error(message);
}

describe("AdminErrorBoundary", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows a reload screen instead of a blank page when a page throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <AdminErrorBoundary>
        <Boom message="chunk failed" />
      </AdminErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "This page could not be shown" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Home" })).toHaveAttribute("href", "/admin");
    expect(screen.getByText("chunk failed")).toBeInTheDocument();
  });

  it("reloads the page from its button", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, reload } as Location);
    render(
      <AdminErrorBoundary>
        <Boom message="x" />
      </AdminErrorBoundary>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reload page" }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("uses the admin's translations when it sits inside them", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <I18nProvider>
        <AdminErrorBoundary variant="inline">
          <Boom message="x" />
        </AdminErrorBoundary>
      </I18nProvider>,
    );
    expect(screen.getByRole("heading", { name: "This page could not be shown" })).toBeInTheDocument();
    expect(screen.queryByText("shell.crash.title")).not.toBeInTheDocument();
  });

  it("tries again when the page changes", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { rerender } = render(
      <AdminErrorBoundary variant="inline" resetKey="/admin/a">
        <Boom message="x" />
      </AdminErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    rerender(
      <AdminErrorBoundary variant="inline" resetKey="/admin/b">
        <p>Next page</p>
      </AdminErrorBoundary>,
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Next page")).toBeInTheDocument();
  });
});
