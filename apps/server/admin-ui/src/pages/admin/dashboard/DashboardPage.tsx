import { useContentTypeMenu } from "../../../components/PluginMenuProvider";
import { contentTypeQuickActions } from "../../../lib/content-type-navigation";
import { NavGlyph } from "../../../components/Icon";
import { Link } from "../../../admin-router";
import { canAccessPath } from "../../../config/admin-nav";
import { useSessionRole } from "@components/SessionProvider";
import { useT } from "../../../i18n/I18nProvider";
import DashboardWelcomePanel, { useDashboardWelcome } from "./DashboardWelcomePanel";

const tiles = [
  { key: "content", href: "/admin/content", icon: "file" },
  { key: "media", href: "/admin/media", icon: "image" },
  { key: "plugins", href: "/admin/plugins", icon: "plug" },
  { key: "themes", href: "/admin/themes", icon: "brush" },
  { key: "users", href: "/admin/users", icon: "users" },
  { key: "settings", href: "/admin/settings", icon: "settings" },
] as const;

export default function AdminDashboard() {
  const role = useSessionRole();
  const contentTypes = useContentTypeMenu();
  const quickActions = contentTypeQuickActions(contentTypes);
  const { t } = useT();
  const welcome = useDashboardWelcome();
  const visibleTiles = tiles.filter((tile) => role === null || canAccessPath(role, tile.href));

  return (
    <div className="jf-page">
      <header className="jf-pagehead">
        <div className="jf-pagehead__text">
          <h1>{t("nav.dashboard")}</h1>
          <p>{t("dashboard.subtitle")}</p>
        </div>
        <div className="jf-pagehead__actions">
          {quickActions.map(type => <Link key={type.slug} className="jf-btn jf-btn--primary" to={`/admin/content/new?type=${encodeURIComponent(type.slug)}`}>{t("contentTypes.newEntry", { label: type.label })}</Link>)}
        </div>
      </header>

      <DashboardWelcomePanel welcome={welcome} />

      <div className="jf-tiles">
        {visibleTiles.map((item) => (
          <Link key={item.href} to={item.href} className="jf-tile">
            <NavGlyph icon={item.icon} className="jf-tile__icon" />
            <div className="jf-tile__label">{t(`nav.${item.key}`)}</div>
            <div className="jf-tile__desc">{t(`dashboard.tiles.${item.key}`)}</div>
          </Link>
        ))}
      </div>

      {role === "administrator" && welcome.state.dismissed && (
        <p className="jf-dashboard__restore">
          <button
            type="button"
            className="jf-btn jf-btn--ghost jf-btn--sm"
            onClick={() => welcome.update({ dismissed: false })}
          >
            {t("dashboard.welcome.restore")}
          </button>
        </p>
      )}
    </div>
  );
}
