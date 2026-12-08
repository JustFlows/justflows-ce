// SPDX-License-Identifier: MIT
import { useCallback, useEffect, useState } from "react";
import { Badge, type BadgeTone } from "../../../components/ui/Badge";
import { Card } from "../../../components/ui/Card";
import { Dialog } from "../../../components/ui/Dialog";
import { localizedLabel, type LocalizedLabel } from "../../../config/admin-nav";
import { useT } from "../../../i18n/I18nProvider";
import { localizedBody, NewsImg, NewsLink, NewsPost, type NewsBlock } from "./NewsPost";

/** One item from Justflows, as `/api/dashboard/news` sends it (already filtered for this viewer). */
export interface NewsItem {
  id: string;
  kind: "news" | "release" | "event" | "offer";
  title: LocalizedLabel;
  text: LocalizedLabel;
  link?: string;
  linkLabel?: LocalizedLabel;
  /** A cover image from api.justflows.com; no `alt` means decorative. */
  image?: { src: string; alt?: LocalizedLabel };
  /** The full post per language, opened from the card. */
  body?: Record<string, NewsBlock[]>;
  /** In All news only: this administrator dismissed it. */
  dismissed?: boolean;
}

const ENDPOINT = "/api/dashboard/news";
const KIND_TONE: Record<NewsItem["kind"], BadgeTone> = { news: "info", release: "published", event: "neutral", offer: "warn" };

/** What the dialog shows: every item, or one post (opened from the card or from the list). */
type View = { mode: "list" } | { mode: "post"; item: NewsItem; fromList: boolean };

/** GET JSON from the news API; a failure answers `fallback`, since news is extra. */
async function getJson<T>(url: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    return res.ok ? ((await res.json()) as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * "From Justflows": announcements, releases, events and offers Justflows
 * publishes for every installation, on the root site's Home. It is not a task
 * card, so it shows nothing while loading, when there is nothing to show, or
 * when the request fails. Each item can be dismissed for this administrator;
 * the next one then moves up. **All news** lists every item this site may
 * show, dismissed ones too, and can show a dismissed one again; when every
 * item is dismissed a quiet link to that list takes the card's place. An item
 * with a full post opens it in the dialog; its link then sits at the end of
 * the post. Images load from Justflows, without a referrer.
 */
export function JustflowsNews({ enabled }: { enabled: boolean }) {
  const { t, locale } = useT();
  const [items, setItems] = useState<NewsItem[]>([]);
  const [total, setTotal] = useState(0);
  const [all, setAll] = useState<NewsItem[] | null>(null);
  const [view, setView] = useState<View | null>(null);

  const load = useCallback(async () => {
    const body = await getJson<{ items?: NewsItem[]; total?: number }>(ENDPOINT, { items: [] });
    const shown = Array.isArray(body.items) ? body.items : [];
    setItems(shown);
    setTotal(typeof body.total === "number" ? body.total : shown.length);
  }, []);

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  if (!enabled || total === 0) return null;

  const dismiss = (id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
    void fetch(`${ENDPOINT}/${encodeURIComponent(id)}/dismiss`, { method: "POST" })
      .then(() => load())
      .catch(() => {
        /** Hidden for now; it returns on the next visit if the server did not store it. */
      });
  };

  const openAll = async () => {
    setView({ mode: "list" });
    setAll(null);
    const body = await getJson<{ items?: NewsItem[] }>(`${ENDPOINT}/all`, { items: [] });
    setAll(Array.isArray(body.items) ? body.items : []);
  };

  const restore = (id: string) => {
    setAll((current) => current?.map((item) => (item.id === id ? { ...item, dismissed: false } : item)) ?? null);
    void fetch(`${ENDPOINT}/${encodeURIComponent(id)}/restore`, { method: "POST" })
      .then(() => load())
      .catch(() => {
        /** Shown in the list for now; the next visit tells what the server stored. */
      });
  };

  const close = () => setView(null);
  const allButton = (
    <button type="button" className="jf-btn jf-btn--quiet jf-btn--sm" onClick={() => void openAll()}>
      {t("home.news.all")}
    </button>
  );

  const dialog = view ? (
    view.mode === "list" ? (
      <Dialog
        open
        size="wide"
        className="jf-news__dialog"
        title={t("home.news.allTitle")}
        onClose={close}
        actions={
          <button type="button" className="jf-btn jf-btn--ghost" onClick={close}>
            {t("home.news.close")}
          </button>
        }
      >
        {all === null ? (
          <p className="jf-news__loading">{t("home.news.loading")}</p>
        ) : (
          <ul className="jf-news-all">
            {all.map((item) => {
              const title = localizedLabel(item.title, locale);
              return (
                <li key={item.id} className="jf-news-all__item">
                  <div className="jf-news__head">
                    <span className="jf-news-all__badges">
                      <Badge tone={KIND_TONE[item.kind]}>{t(`home.news.kinds.${item.kind}`)}</Badge>
                      {item.dismissed ? <Badge tone="neutral">{t("home.news.dismissed")}</Badge> : null}
                    </span>
                    {item.dismissed ? (
                      <button type="button" className="jf-btn jf-btn--quiet jf-btn--sm" onClick={() => restore(item.id)}>
                        {t("home.news.restore")}
                        <span className="jf-sr-only">: {title}</span>
                      </button>
                    ) : null}
                  </div>
                  <h3 className="jf-news__title">{title}</h3>
                  <p className="jf-news__text">{localizedLabel(item.text, locale)}</p>
                  <ItemAction item={item} title={title} onOpen={() => setView({ mode: "post", item, fromList: true })} />
                </li>
              );
            })}
          </ul>
        )}
      </Dialog>
    ) : (
      <Dialog
        open
        size="wide"
        className="jf-news__dialog"
        title={localizedLabel(view.item.title, locale)}
        onClose={close}
        actions={
          <>
            {view.fromList ? (
              <button type="button" className="jf-btn jf-btn--ghost jf-news__back" onClick={() => setView({ mode: "list" })}>
                {t("home.news.back")}
              </button>
            ) : null}
            <button type="button" className="jf-btn jf-btn--ghost" onClick={close}>
              {t("home.news.close")}
            </button>
            {view.item.link ? (
              <NewsLink className="jf-btn jf-btn--primary" href={view.item.link}>
                {view.item.linkLabel ? localizedLabel(view.item.linkLabel, locale) : t("home.news.more")}
              </NewsLink>
            ) : null}
          </>
        }
      >
        {view.item.image ? <NewsImg className="jf-news__cover" loading="eager" src={view.item.image.src} alt={localizedLabel(view.item.image.alt, locale)} /> : null}
        <NewsPost blocks={localizedBody(view.item.body, locale)} />
      </Dialog>
    )
  ) : null;

  /** Everything dismissed: the card steps aside, but All news stays one click away. */
  if (items.length === 0) {
    return (
      <div className="jf-home__restore">
        <button type="button" className="jf-btn jf-btn--ghost jf-btn--sm" onClick={() => void openAll()}>
          {t("home.news.show")}
        </button>
        {dialog}
      </div>
    );
  }

  return (
    <Card title={t("home.news.title")} className="jf-news" actions={allButton}>
      <ul className="jf-news__list">
        {items.map((item) => {
          const title = localizedLabel(item.title, locale);
          return (
            <li key={item.id} className="jf-news__item">
              <div className="jf-news__head">
                <Badge tone={KIND_TONE[item.kind]}>{t(`home.news.kinds.${item.kind}`)}</Badge>
                <button type="button" className="jf-btn jf-btn--quiet jf-btn--sm jf-news__dismiss" onClick={() => dismiss(item.id)}>
                  {t("home.news.dismiss")}
                  <span className="jf-sr-only">: {title}</span>
                </button>
              </div>
              {item.image ? <NewsImg className="jf-news__image" src={item.image.src} alt={localizedLabel(item.image.alt, locale)} /> : null}
              <h3 className="jf-news__title">{title}</h3>
              <p className="jf-news__text">{localizedLabel(item.text, locale)}</p>
              <ItemAction item={item} title={title} onOpen={() => setView({ mode: "post", item, fromList: false })} />
            </li>
          );
        })}
      </ul>
      {dialog}
    </Card>
  );
}

/** An item's way on: open its post when it has one, else follow its link. */
function ItemAction({ item, title, onOpen }: { item: NewsItem; title: string; onOpen: () => void }) {
  const { t, locale } = useT();
  if (item.body) {
    return (
      <button type="button" className="jf-news__link jf-news__open" onClick={onOpen}>
        {t("home.news.more")}
        <span className="jf-sr-only">: {title}</span>
      </button>
    );
  }
  if (!item.link) return null;
  return (
    <NewsLink className="jf-news__link" href={item.link}>
      {item.linkLabel ? localizedLabel(item.linkLabel, locale) : t("home.news.more")}
      <span className="jf-sr-only">: {title}</span>
    </NewsLink>
  );
}
