// SPDX-License-Identifier: MIT

/**
 * Help links in the account menu: documentation, what is coming, and the
 * community. Static and bundled, so they work offline and never load remote
 * markup. Each opens in a new tab.
 */
export type HelpLink = {
  id: string;
  /** A line-icon name from `components/Icon.tsx`. */
  icon: string;
  href: string;
  labelKey: string;
};

export const HELP_LINKS: readonly HelpLink[] = [
  { id: "docs", icon: "book", href: "https://justflows.com/documentation", labelKey: "shell.help.docs" },
  { id: "roadmap", icon: "route", href: "https://justflows.com/roadmap", labelKey: "shell.help.roadmap" },
  { id: "community", icon: "chat", href: "https://discord.gg/TMgPNwp3TP", labelKey: "shell.help.community" },
];
