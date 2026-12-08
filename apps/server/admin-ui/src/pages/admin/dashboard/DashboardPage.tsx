import { useEffect, useState } from "react";
import { PluginPanelCards, usePluginPanels, type PluginPanel } from "../../../components/PluginPanels";
import { useOptionalSession } from "../../../components/SessionProvider";
import { usePluginVisibility } from "../../../components/shell/usePluginVisibility";
import { useNavAccess } from "../../../components/useNavAccess";
import { useT } from "../../../i18n/I18nProvider";
import { initialJson } from "../../../ssr-data";
import { AttentionList } from "./AttentionList";
import { JustflowsNews } from "./JustflowsNews";
import { RecentDrafts } from "./RecentDrafts";
import { SetupChecklist, useSetupSteps } from "./SetupChecklist";
import { useSetupPreference } from "./setup-preference";

/** Morning before 12:00, afternoon before 18:00, evening after, in the viewer's own clock. */
export function greetingKey(hour: number): string {
  if (hour < 12) return "home.greeting.morning";
  if (hour < 18) return "home.greeting.afternoon";
  return "home.greeting.evening";
}

/** The first word of the account's name, for "Good afternoon, Sam". */
export function firstName(displayName: string | undefined): string {
  return displayName?.trim().split(/\s+/)[0] ?? "";
}

const isWide = (panel: PluginPanel) => panel.size === "wide";
const isTop = (panel: PluginPanel) => panel.placement === "top";
/**
 * At most this many plugin cards on Home, numbers first, so Home loads a
 * bounded number of frames however many plugins are active.
 */
export const MAX_HOME_CARDS = 8;
/** A Home card's frame starts this tall (a number, a note and a chart) and grows to fit. */
const HOME_CARD_MIN_HEIGHT = 96;

/**
 * Home: what to do today. News from Justflows (root site only) first, then
 * plugins' `top` cards (things to act on), then
 * their number cards across the top, then setting
 * up the site beside what needs attention, then drafts to pick up, then any
 * wide plugin cards. The sidebar lists every section and the top bar creates
 * content, so Home repeats neither.
 */
export default function AdminDashboard() {
  const { t } = useT();
  const session = useOptionalSession();
  const { role, canOpen } = useNavAccess();
  const setup = useSetupPreference();
  const { steps, failed: setupFailed, retry: retrySetup } = useSetupSteps();
  const setupOpen = steps.some((step) => !step.done);
  const isAdmin = role === "administrator";
  const siteTitle = initialJson<{ siteTitle?: string }>("/api/site/identity")?.siteTitle ?? "";
  const name = firstName(session?.displayName);
  /** The server does not know the viewer's clock; greet neutrally until the browser does. */
  const [greeting, setGreeting] = useState("home.greeting.default");
  useEffect(() => setGreeting(greetingKey(new Date().getHours())), []);
  /**
   * Plugin cards this viewer may open, both the plugin and the page the card
   * is drawn from: `top` ones lead Home, small ones are the number row, wide
   * ones follow the drafts.
   */
  const allowed = usePluginPanels("/api/plugins/dashboard-panels").filter(
    (panel) => canOpen(`/admin/plugins/${panel.pluginId}`) && canOpen(`/admin/plugins/${panel.pluginId}/${panel.app}`),
  );
  /** A card with a `visibility` route loads its app only once that route says there is something to show. */
  const visible = usePluginVisibility(allowed.flatMap((panel) => panel.visibilityUrl ?? []));
  const panels = allowed.filter((panel) => !panel.visibilityUrl || visible[panel.visibilityUrl] === true);
  const top = panels.filter(isTop).slice(0, MAX_HOME_CARDS);
  const numbers = panels.filter((panel) => !isTop(panel) && !isWide(panel)).slice(0, MAX_HOME_CARDS - top.length);
  const wide = panels.filter((panel) => !isTop(panel) && isWide(panel)).slice(0, MAX_HOME_CARDS - top.length - numbers.length);

  return (
    <div className="jf-page jf-home">
      <header className="jf-pagehead">
        <div className="jf-pagehead__text">
          <h1>{name ? t("home.greeting.named", { greeting: t(greeting), name }) : t(greeting)}</h1>
          <p>{siteTitle ? t("home.subtitleSite", { site: siteTitle }) : t("home.subtitle")}</p>
        </div>
      </header>

      {/** News from Justflows, first so a release or notice is seen: the installation root's administrators only. */}
      <JustflowsNews enabled={isAdmin && session?.installationRoot === true} />

      <PluginPanelCards panels={top} surface="card" minHeight={HOME_CARD_MIN_HEIGHT} />

      {numbers.length > 0 && (
        <div className="jf-home__stats">
          <PluginPanelCards panels={numbers} surface="card" minHeight={HOME_CARD_MIN_HEIGHT} />
        </div>
      )}

      <div className="jf-home__pair">
        {isAdmin && !setup.state.dismissed && (
          <SetupChecklist steps={steps} failed={setupFailed} onRetry={retrySetup} onHide={() => setup.update({ dismissed: true })} />
        )}
        <AttentionList />
      </div>

      <RecentDrafts />

      <PluginPanelCards panels={wide} surface="card" minHeight={HOME_CARD_MIN_HEIGHT} />

      {isAdmin && setup.state.dismissed && setupOpen && (
        <p className="jf-home__restore">
          <button type="button" className="jf-btn jf-btn--ghost jf-btn--sm" onClick={() => setup.update({ dismissed: false })}>
            {t("home.setup.show")}
          </button>
        </p>
      )}
    </div>
  );
}
