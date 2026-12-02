// SPDX-License-Identifier: MIT
import { ADMIN_ICONS, isAdminIconName, lineIconFor as bridgeLineIconFor, type AdminIconName } from "@justflows/admin-bridge";

/**
 * The admin's line icons come from `@justflows/admin-bridge`, the one source
 * the admin and plugin admin apps share: 24×24, stroked with `currentColor`,
 * so they follow the text colour in light and dark. Nav items, plugin menu
 * entries and plugin sections can name one of these instead of an emoji.
 */
export type IconName = AdminIconName;

/** Whether a nav `icon` string names one of the admin's line icons. */
export const isIconName = isAdminIconName;

/** The line icon a declared nav icon stands for, if any: a name, a known symbol (emoji variation marks ignored), or a word. */
export const lineIconFor = bridgeLineIconFor;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className ? `jf-icon ${className}` : "jf-icon"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      /** Fixed markup from the bundled icon set, never user input. */
      dangerouslySetInnerHTML={{ __html: ADMIN_ICONS[name] }}
    />
  );
}

/**
 * A nav icon as configured: a line-icon name, a same-origin image path such
 * as a plugin logo, or an emoji from an older plugin manifest.
 */
export function NavGlyph({ icon, className = "jf-nav__icon" }: { icon: string; className?: string }) {
  const name = lineIconFor(icon);
  if (name) {
    return (
      <span className={className} aria-hidden="true">
        <Icon name={name} />
      </span>
    );
  }
  const image = icon.startsWith("/");
  return (
    <span className={image ? `${className} ${className}--image` : className} aria-hidden="true">
      {image ? <img src={icon} alt="" /> : icon}
    </span>
  );
}
