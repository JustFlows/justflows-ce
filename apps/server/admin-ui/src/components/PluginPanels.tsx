// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import PluginPanelFrame, { type PluginPanelTarget } from "./PluginPanelFrame";
import { localizedLabel, type LocalizedLabel } from "../config/admin-nav";
import { useT } from "../i18n/I18nProvider";
import { initialJson } from "../ssr-data";
import { Card } from "./ui/Card";

/** A card an active plugin fills with one of its admin-app screens. */
export interface PluginPanel {
  pluginId: string;
  id: string;
  title: LocalizedLabel;
  app: string;
  catalogs?: Record<string, string>;
  /** Home cards only: `wide` spans the row. */
  size?: "small" | "wide";
}

/**
 * The cards active plugins declare for one host screen (workspace panels,
 * Home cards). One request, however many plugins are active; the server
 * render ships the first answer.
 */
export function usePluginPanels(endpoint: string): PluginPanel[] {
  const [panels, setPanels] = useState<PluginPanel[]>(() => initialJson<{ panels?: PluginPanel[] }>(endpoint)?.panels ?? []);

  useEffect(() => {
    let cancelled = false;
    void fetch(endpoint)
      .then(async (res) => (res.ok ? ((await res.json()) as { panels?: PluginPanel[] }) : {}))
      .then((body) => {
        if (!cancelled) setPanels(Array.isArray(body.panels) ? body.panels : []);
      })
      .catch(() => {
        if (!cancelled) setPanels([]);
      });
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  return panels;
}

/** Each panel as a card holding the plugin's own screen in a frame, given the record it is shown for. */
export function PluginPanelCards({
  panels,
  target = {},
  cardClassName,
  surface,
  minHeight,
}: {
  panels: PluginPanel[];
  target?: PluginPanelTarget;
  cardClassName?: (panel: PluginPanel) => string | undefined;
  /** Passed to each frame: `card` for Home cards. */
  surface?: "card";
  minHeight?: number;
}) {
  const { locale } = useT();
  return (
    <>
      {panels.map((panel) => {
        const title = localizedLabel(panel.title, locale);
        return (
          <Card key={`${panel.pluginId}:${panel.id}`} title={title} className={cardClassName?.(panel)}>
            <PluginPanelFrame
              pluginId={panel.pluginId}
              app={panel.app}
              target={target}
              catalogs={panel.catalogs}
              title={title}
              surface={surface}
              minHeight={minHeight}
            />
          </Card>
        );
      })}
    </>
  );
}

/** Fetch the panels for `endpoint` and show the ones `include` keeps. */
export default function PluginPanels({
  endpoint,
  target = {},
  include = () => true,
  cardClassName,
}: {
  /** `/api/plugins/workspace-panels` or `/api/plugins/dashboard-panels`. */
  endpoint: string;
  target?: PluginPanelTarget;
  /** Leave out panels this viewer should not see. */
  include?: (panel: PluginPanel) => boolean;
  cardClassName?: (panel: PluginPanel) => string | undefined;
}) {
  const panels = usePluginPanels(endpoint);
  return <PluginPanelCards panels={panels.filter(include)} target={target} cardClassName={cardClassName} />;
}
