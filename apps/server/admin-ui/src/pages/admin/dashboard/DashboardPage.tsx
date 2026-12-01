import { useEffect, useState } from "react";
import { useContentTypeMenu } from "../../../components/PluginMenuProvider";
import PluginPanels from "../../../components/PluginPanels";
import { useNavAccess } from "../../../components/useNavAccess";
import { contentTypeQuickActions } from "../../../lib/content-type-navigation";
import { Link } from "../../../admin-router";
import { useT } from "../../../i18n/I18nProvider";
import { initialJson } from "../../../ssr-data";
import DashboardWelcomePanel, { useDashboardWelcome } from "./DashboardWelcomePanel";
import { AttentionList } from "./AttentionList";
import { RecentDrafts } from "./RecentDrafts";

/** Morning before 12:00, afternoon before 18:00, evening after, in the viewer's own clock. */
export function greetingKey(hour: number): string {
  if (hour < 12) return "home.greeting.morning";
  if (hour < 18) return "home.greeting.afternoon";
  return "home.greeting.evening";
}

/**
 * Home: what to do today. Setup steps and links for administrators, what needs
 * attention, drafts to pick up, and cards from active plugins. The sidebar
 * already lists every section, so Home does not repeat it.
 */
export default function AdminDashboard() {
  const { t } = useT();
  const { role, canOpen } = useNavAccess();
  const quickActions = contentTypeQuickActions(useContentTypeMenu());
  const welcome = useDashboardWelcome();
  const siteTitle = initialJson<{ siteTitle?: string }>("/api/site/identity")?.siteTitle ?? "";
  /** The server does not know the viewer's clock; greet neutrally until the browser does. */
  const [greeting, setGreeting] = useState("home.greeting.default");
  useEffect(() => setGreeting(greetingKey(new Date().getHours())), []);

  return (
    <div className="jf-page jf-home">
      <header className="jf-pagehead">
        <div className="jf-pagehead__text">
          <h1>{t(greeting)}</h1>
          <p>{siteTitle ? t("home.subtitleSite", { site: siteTitle }) : t("home.subtitle")}</p>
        </div>
        <div className="jf-pagehead__actions">
          {quickActions.map((type) => (
            <Link key={type.slug} className="jf-btn jf-btn--primary" to={`/admin/content/new?type=${encodeURIComponent(type.slug)}`}>
              {t("contentTypes.newEntry", { label: type.label })}
            </Link>
          ))}
        </div>
      </header>

      <DashboardWelcomePanel welcome={welcome} />

      <div className="jf-home__grid">
        <AttentionList />
        <RecentDrafts />
        <PluginPanels
          endpoint="/api/plugins/dashboard-panels"
          include={(panel) => canOpen(`/admin/plugins/${panel.pluginId}`)}
          cardClassName={(panel) => (panel.size === "wide" ? "jf-home__wide" : undefined)}
        />
      </div>

      {role === "administrator" && welcome.state.dismissed && (
        <p className="jf-dashboard__restore">
          <button type="button" className="jf-btn jf-btn--ghost jf-btn--sm" onClick={() => welcome.update({ dismissed: false })}>
            {t("dashboard.welcome.restore")}
          </button>
        </p>
      )}
    </div>
  );
}
