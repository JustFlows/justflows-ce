// SPDX-License-Identifier: MIT
import { Link } from "../../../admin-router";
import { useDeveloperMode } from "../../../components/DeveloperModeProvider";
import { NavGlyph } from "../../../components/Icon";
import { useNavAccess } from "../../../components/useNavAccess";
import { useT } from "../../../i18n/I18nProvider";

/**
 * Every content type as an equal collection (Pages, Posts, Recipes…) with its
 * entry count, then Media and Comments. Defining a new type is a Developer
 * mode task, so its link shows only there.
 */
export function CollectionRail({
  types,
  counts,
  active,
  total,
}: {
  types: ReadonlyArray<{ slug: string; label: string }>;
  counts: ReadonlyMap<string, number>;
  /** Type slug in view, or `all`. */
  active: string;
  total: number;
}) {
  const { t } = useT();
  const { canOpen } = useNavAccess();
  const { enabled: developerMode } = useDeveloperMode();
  const link = (to: string, label: string, icon: string, current: boolean, count?: number) => (
    <Link key={to} to={to} className="jf-collections__link" aria-current={current ? "page" : undefined}>
      <NavGlyph icon={icon} className="jf-collections__icon" />
      <span className="jf-collections__label">{label}</span>
      {count !== undefined ? <span className="jf-collections__count">{count}</span> : null}
    </Link>
  );
  return (
    <nav className="jf-collections" aria-label={t("content.list.collections")}>
      {link("/admin/content", t("content.list.allTypes"), "list", active === "all", total)}
      {types.map((type) =>
        link(
          `/admin/content?type=${encodeURIComponent(type.slug)}`,
          type.label,
          type.slug === "page" || type.slug === "post" ? "file" : "box",
          active === type.slug,
          counts.get(type.slug) ?? 0,
        ),
      )}
      <span className="jf-collections__sep" aria-hidden="true" />
      {canOpen("/admin/media") ? link("/admin/media", t("nav.media"), "image", false) : null}
      {canOpen("/admin/comments") ? link("/admin/comments", t("nav.comments"), "chat", false) : null}
      {developerMode && canOpen("/admin/content-types") ? link("/admin/content-types", t("content.list.newType"), "plus", false) : null}
    </nav>
  );
}
