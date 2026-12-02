// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { Link } from "../../../admin-router";
import { Badge, type BadgeTone } from "../../../components/ui/Badge";
import { Card } from "../../../components/ui/Card";
import { localizedLabel, type LocalizedLabel } from "../../../config/admin-nav";
import { useT } from "../../../i18n/I18nProvider";

/** One item from Justflows, as `/api/dashboard/news` sends it (already filtered for this viewer). */
export interface NewsItem {
  id: string;
  kind: "news" | "release" | "event" | "offer";
  title: LocalizedLabel;
  text: LocalizedLabel;
  link?: string;
  linkLabel?: LocalizedLabel;
}

const ENDPOINT = "/api/dashboard/news";
const KIND_TONE: Record<NewsItem["kind"], BadgeTone> = { news: "info", release: "published", event: "neutral", offer: "warn" };

/**
 * "From Justflows": announcements, releases, events and offers Justflows
 * publishes for every installation, on the root site's Home. It is not a task
 * card, so it shows nothing while loading, when there is nothing to show, or
 * when the request fails. Each item can be dismissed for this administrator.
 */
export function JustflowsNews({ enabled }: { enabled: boolean }) {
  const { t, locale } = useT();
  const [items, setItems] = useState<NewsItem[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch(ENDPOINT, { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? (res.json() as Promise<{ items?: NewsItem[] }>) : { items: [] }))
      .then((body) => {
        if (!cancelled) setItems(Array.isArray(body.items) ? body.items : []);
      })
      .catch(() => {
        /** News is extra: a failure leaves the card out. */
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  if (!enabled || items.length === 0) return null;

  const dismiss = (id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
    void fetch(`${ENDPOINT}/${encodeURIComponent(id)}/dismiss`, { method: "POST" }).catch(() => {
      /** Hidden for now; it returns on the next visit if the server did not store it. */
    });
  };

  return (
    <Card title={t("home.news.title")} className="jf-news">
      <ul className="jf-news__list">
        {items.map((item) => {
          const title = localizedLabel(item.title, locale);
          const more = item.linkLabel ? localizedLabel(item.linkLabel, locale) : t("home.news.more");
          return (
            <li key={item.id} className="jf-news__item">
              <div className="jf-news__head">
                <Badge tone={KIND_TONE[item.kind]}>{t(`home.news.kinds.${item.kind}`)}</Badge>
                <button type="button" className="jf-btn jf-btn--quiet jf-btn--sm jf-news__dismiss" onClick={() => dismiss(item.id)}>
                  {t("home.news.dismiss")}
                  <span className="jf-sr-only">: {title}</span>
                </button>
              </div>
              <h3 className="jf-news__title">{title}</h3>
              <p className="jf-news__text">{localizedLabel(item.text, locale)}</p>
              {item.link ? (
                item.link.startsWith("/admin") ? (
                  <Link className="jf-news__link" to={item.link}>
                    {more}
                    <span className="jf-sr-only">: {title}</span>
                  </Link>
                ) : (
                  <a className="jf-news__link" href={item.link} target="_blank" rel="noopener noreferrer">
                    {more} <span aria-hidden="true">↗</span>
                    <span className="jf-sr-only">
                      : {title} {t("home.news.newTab")}
                    </span>
                  </a>
                )
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
