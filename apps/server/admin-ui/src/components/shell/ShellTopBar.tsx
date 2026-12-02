// SPDX-License-Identifier: MIT
import { useNavigate } from "../../admin-router";
import { useT } from "../../i18n/I18nProvider";
import { contentTypeQuickActions } from "../../lib/content-type-navigation";
import { useAssistant } from "../ai/AssistantProvider";
import { Icon, NavGlyph } from "../Icon";
import { useContentTypeMenu } from "../PluginMenuProvider";
import { MenuButton } from "../ui/MenuButton";

/**
 * The bar above every admin page: search (opens ⌘K), the assistant, the
 * live site, and Create. On phones it also opens the sidebar.
 */
export function ShellTopBar({
  onSearch,
  onOpenNav,
  navOpen,
  shortcut,
}: {
  onSearch: () => void;
  onOpenNav: () => void;
  navOpen: boolean;
  /** "⌘K" or "Ctrl K", for the hint in the search field. */
  shortcut: string;
}) {
  const { t } = useT();
  const navigate = useNavigate();
  const assistant = useAssistant();
  const types = useContentTypeMenu();
  const quick = contentTypeQuickActions(types);
  /** Most-used types first (pages and posts unless a type says otherwise), then the rest. */
  const ordered = [...quick, ...types.filter((type) => !quick.includes(type))];

  return (
    <header className="jf-topbar-shell">
      <button type="button" className="jf-navtoggle" onClick={onOpenNav} aria-label={t("shell.openNavigation")} aria-expanded={navOpen}>
        <Icon name="menu" />
      </button>
      <button type="button" className="jf-topsearch" onClick={onSearch} aria-haspopup="dialog">
        <NavGlyph icon="search" className="jf-topsearch__icon" />
        <span className="jf-topsearch__label">{t("shell.searchPlaceholder")}</span>
        <kbd className="jf-topsearch__kbd">{shortcut}</kbd>
      </button>
      <span className="jf-topbar-shell__spacer" />
      {assistant.available && (
        <button type="button" className="jf-btn jf-btn--ghost" onClick={() => assistant.open()}>
          <Icon name="sparkles" size={16} />
          <span className="jf-topbar-shell__label">{t("shell.ask")}</span>
        </button>
      )}
      <a className="jf-btn jf-btn--ghost" href="/" target="_blank" rel="noreferrer">
        <Icon name="external" size={16} />
        <span className="jf-topbar-shell__label">{t("shell.viewSite")}</span>
      </a>
      {ordered.length > 0 && (
        <MenuButton
          label={t("shell.create")}
          menuLabel={t("shell.createMenu")}
          icon={<Icon name="plus" size={16} />}
          actions={ordered.map((type) => ({
            id: type.slug,
            label: t("contentTypes.newEntry", { label: type.label }),
            icon: type.slug === "page" || type.slug === "post" ? "file" : "box",
            onSelect: () => navigate(`/admin/content/new?type=${encodeURIComponent(type.slug)}`),
          }))}
        />
      )}
    </header>
  );
}
