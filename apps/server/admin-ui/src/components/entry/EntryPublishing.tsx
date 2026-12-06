// SPDX-License-Identifier: MIT
import ContentSchedule from "../ContentSchedule";
import { Badge } from "../ui/Badge";
import { useOptionalCapability } from "../SessionProvider";
import { useT } from "../../i18n/I18nProvider";
import type { EntryDraft, EntryItem } from "./useEntryDraft";
import { useEntryActions } from "./useEntryActions";
import type { SiteLanguage, SitePageRole, useSitePages } from "./entry-data";

/** Published, Draft, or Published with unsaved draft changes. */
export function EntryStatusBadge({ item }: { item: Pick<EntryItem, "status" | "hasWorkingRevision"> }) {
  const { t } = useT();
  if (item.status === "published" && item.hasWorkingRevision) return <Badge tone="info">{t("content.publishedDraftBadge")}</Badge>;
  const key = `content.list.badge.${item.status}`;
  const label = t(key);
  return <Badge tone={item.status === "published" ? "published" : item.status === "archived" ? "archived" : "neutral"}>{label === key ? item.status : label}</Badge>;
}

/**
 * Where the entry stands and what can be done with it beyond saving: its
 * language, a schedule, unpublishing, dropping or comparing draft changes,
 * opening it on the site, and making a page the home or blog page.
 */
export function EntryPublishing({
  draft,
  item,
  publicHref,
  language,
  previewEnabled,
  sitePages,
}: {
  draft: EntryDraft;
  item: EntryItem;
  publicHref: string;
  language: SiteLanguage | undefined;
  previewEnabled: boolean;
  sitePages: ReturnType<typeof useSitePages>;
}) {
  const { t } = useT();
  const canSetSitePages = useOptionalCapability("design:manage");
  const { busy, run, unpublish, discardDraft, loadCompare, compare } = useEntryActions(draft, item);
  const isHome = sitePages.homePageId === item.id;
  const isBlog = sitePages.blogPageId === item.id;
  const isPrivacy = sitePages.privacyPageId === item.id;
  const href = isHome ? "/" : publicHref;

  const setPage = (which: SitePageRole, on: boolean) =>
    run(async () => {
      await sitePages.setSitePage(which, on ? item.id : null);
    });

  const disabled = busy || draft.saving !== "idle";

  return (
    <div className="jf-entry__stack">
      <div className="jf-entry__row">
        <span className="jf-field__label">{t("content.list.colStatus")}</span>
        <EntryStatusBadge item={item} />
      </div>
      <div className="jf-entry__row">
        <span className="jf-field__label">{t("content.locale")}</span>
        <span>{language ? `${language.nativeName} (${language.code})` : item.locale}</span>
      </div>

      <ContentSchedule
        item={item}
        disabled={disabled || draft.dirty}
        siteTimezone={sitePages.timezone}
        onSaved={(next) => draft.adopt(next)}
      />

      {item.hasWorkingRevision && (
        <p className="jf-field__hint">
          {item.workingRevision?.updatedByName ? t("content.lastDraftBy", { name: item.workingRevision.updatedByName }) : t("content.draftChanges")}
        </p>
      )}

      <div className="jf-entry__actions">
        {item.status === "published" && (
          <a className="jf-btn jf-btn--ghost jf-btn--sm" href={href} target="_blank" rel="noreferrer">
            {t("content.viewLive")} ↗
          </a>
        )}
        {previewEnabled && (
          <a className="jf-btn jf-btn--ghost jf-btn--sm" href={`${href}?preview=1`} target="_blank" rel="noreferrer">
            {t("content.previewDraft")} ↗
          </a>
        )}
        {item.hasWorkingRevision && (
          <>
            <button type="button" className="jf-btn jf-btn--ghost jf-btn--sm" disabled={disabled} onClick={() => void loadCompare()}>
              {t("content.compareDraft")}
            </button>
            <button type="button" className="jf-btn jf-btn--ghost jf-btn--sm" disabled={disabled} onClick={() => void discardDraft()}>
              {t("content.discardDraft")}
            </button>
          </>
        )}
        {item.status === "published" && !item.hasWorkingRevision && !draft.dirty && (
          <button type="button" className="jf-btn jf-btn--ghost jf-btn--sm" disabled={disabled} onClick={() => void unpublish()}>
            {t("content.unpublish")}
          </button>
        )}
      </div>

      {compare && (
        <div className="jf-field" role="status">
          <span className="jf-field__label">{t("content.compareDraft")}</span>
          {compare.length === 0 ? (
            <p className="jf-field__hint">{t("content.noDifferences")}</p>
          ) : (
            <ul className="jf-entry__list">
              {compare.map((entry) => (
                <li key={entry.field}>{entry.field}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {item.type === "page" && canSetSitePages && (
        <div className="jf-entry__stack">
          {isHome && <p className="jf-field__hint">{t("content.homePageNotice")}</p>}
          <button type="button" className="jf-btn jf-btn--ghost jf-btn--sm" disabled={disabled || sitePages.busy !== null} onClick={() => void setPage("home", !isHome)}>
            {sitePages.busy === "home" ? t("content.updating") : isHome ? t("content.stopUsingAsHomePage") : t("content.setAsHomePage")}
          </button>
          {isBlog && <p className="jf-field__hint">{t("content.blogPageNotice")}</p>}
          <button type="button" className="jf-btn jf-btn--ghost jf-btn--sm" disabled={disabled || sitePages.busy !== null} onClick={() => void setPage("blog", !isBlog)}>
            {sitePages.busy === "blog" ? t("content.updating") : isBlog ? t("content.stopUsingAsBlogPage") : t("content.setAsBlogPage")}
          </button>
          {isPrivacy && <p className="jf-field__hint">{t("content.privacyPageNotice")}</p>}
          <button type="button" className="jf-btn jf-btn--ghost jf-btn--sm" disabled={disabled || sitePages.busy !== null} onClick={() => void setPage("privacy", !isPrivacy)}>
            {sitePages.busy === "privacy" ? t("content.updating") : isPrivacy ? t("content.stopUsingAsPrivacyPage") : t("content.setAsPrivacyPage")}
          </button>
        </div>
      )}
    </div>
  );
}
