// SPDX-License-Identifier: MIT
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { SENSITIVE_PERMISSIONS, PluginPermissionSchema } from "../../../../../packages/sdk/src/plugin";
import { describePermissions, usePermissionApproval } from "../../src/components/PermissionApproval";
import { useT } from "../../src/i18n/I18nProvider";
import { expectNoCriticalAxe } from "../helpers/a11y";
import { render } from "../helpers/render";

function Harness({ permissions }: { permissions: string[] }) {
  const approval = usePermissionApproval();
  const [answer, setAnswer] = useState("none");
  return (
    <>
      <button type="button" onClick={() => void approval.ask("Forms", permissions).then((allowed) => setAnswer(String(allowed)))}>
        Install
      </button>
      <output data-testid="answer">{answer}</output>
      {approval.dialog}
    </>
  );
}

describe("permission approval", () => {
  it("explains each permission in plain words, sensitive ones first, and resolves with the choice", async () => {
    const { container } = render(<Harness permissions={["files:private", "mail:send", "acme:custom"]} />);
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    const dialog = screen.getByRole("dialog", { name: "Allow “Forms” to do this?" });
    const items = Array.from(dialog.querySelectorAll("li")).map((item) => item.textContent);
    expect(items).toEqual(["Send email from your siteSensitive", "Store private files", "acme:custom"]);
    /** Focus starts on Cancel, the safe choice. */
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await expectNoCriticalAxe(container);
    fireEvent.click(screen.getByRole("button", { name: "Allow and continue" }));
    expect(await screen.findByText("true")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels with Escape", async () => {
    render(<Harness permissions={["users:read"]} />);
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(await screen.findByText("false")).toBeInTheDocument();
  });

  it("has words for every SDK permission and flags exactly the SDK's sensitive ones", () => {
    function Check() {
      const { t } = useT();
      const described = describePermissions(PluginPermissionSchema.options, t);
      return <output data-testid="described">{JSON.stringify(described)}</output>;
    }
    render(<Check />);
    const described = JSON.parse(screen.getByTestId("described").textContent!) as Array<{ id: string; label: string; sensitive: boolean }>;
    for (const entry of described) expect(entry.label, entry.id).not.toBe(entry.id);
    expect(described.filter((entry) => entry.sensitive).map((entry) => entry.id).sort()).toEqual([...SENSITIVE_PERMISSIONS].sort());
  });
});
