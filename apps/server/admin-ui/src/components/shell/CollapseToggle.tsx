// SPDX-License-Identifier: MIT
import { setCollapsed, useCollapsed, type CollapsibleMenu } from "../../lib/admin-nav-collapse";
import { NavGlyph } from "../Icon";

/**
 * The button that collapses a menu to icons and back. Each menu remembers
 * its own choice, so the main sidebar and the Settings menu collapse
 * independently. While collapsed, the label stays for screen readers and
 * shows on hover.
 */
export function CollapseToggle({
  menu,
  collapseLabel,
  expandLabel,
  className,
}: {
  menu: CollapsibleMenu;
  collapseLabel: string;
  expandLabel: string;
  className?: string;
}) {
  const collapsed = useCollapsed(menu);
  const label = collapsed ? expandLabel : collapseLabel;
  return (
    <button type="button" className={className ? `jf-collapse ${className}` : "jf-collapse"} onClick={() => setCollapsed(menu, !collapsed)} title={collapsed ? label : undefined}>
      <NavGlyph icon="sidebar" />
      <span className="jf-collapse__label">{label}</span>
    </button>
  );
}
