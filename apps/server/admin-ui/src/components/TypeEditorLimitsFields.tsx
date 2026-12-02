// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { useT } from "../i18n/I18nProvider";
import { CheckboxGroup } from "./ui/CheckboxGroup";
import { Switch } from "./ui/Switch";

type Limits = { allowedBlocks?: string[] | null; patternCategories?: string[] | null };

/**
 * What editors can add to entries of one content type: which blocks, and
 * which pattern categories the editor suggests. Off means "everything", which
 * is the default; the server refuses new blocks outside the list.
 */
export default function TypeEditorLimitsFields({ value, onChange }: { value: Limits; onChange: (patch: Limits) => void }) {
  const { t, locale } = useT();
  const [blocks, setBlocks] = useState<Array<{ type: string; title: string; category: string }>>([]);
  const [categories, setCategories] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/blocks")
      .then((res) => (res.ok ? res.json() : { blocks: [] }))
      .then((data: { blocks?: Array<{ type: string; title: string; category: string }> }) => {
        if (!cancelled) setBlocks(data.blocks ?? []);
      })
      .catch(() => undefined);
    fetch(`/api/patterns?locale=${encodeURIComponent(locale)}`)
      .then((res) => (res.ok ? res.json() : { patterns: [] }))
      .then((data: { patterns?: Array<{ category?: string }> }) => {
        if (!cancelled) setCategories([...new Set((data.patterns ?? []).map((pattern) => pattern.category ?? "sections"))].sort());
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [locale]);

  const limitBlocks = Array.isArray(value.allowedBlocks);
  const limitPatterns = Array.isArray(value.patternCategories);

  return (
    <>
      <h3 className="jf-card__title">{t("contentTypes.limits.title")}</h3>
      <p className="jf-field__hint">{t("contentTypes.limits.hint")}</p>
      <Switch
        label={t("contentTypes.limits.blocks")}
        hint={t("contentTypes.limits.blocksHint")}
        checked={limitBlocks}
        onChange={(on) => onChange({ allowedBlocks: on ? blocks.map((block) => block.type) : null })}
      />
      {limitBlocks && (
        <CheckboxGroup
          legend={t("contentTypes.limits.blocksList")}
          options={blocks.map((block) => ({ value: block.type, label: block.title, group: block.category }))}
          value={value.allowedBlocks ?? []}
          onChange={(allowedBlocks) => onChange({ allowedBlocks })}
        />
      )}
      <Switch
        label={t("contentTypes.limits.patterns")}
        hint={t("contentTypes.limits.patternsHint")}
        checked={limitPatterns}
        onChange={(on) => onChange({ patternCategories: on ? categories : null })}
      />
      {limitPatterns && (
        <CheckboxGroup
          legend={t("contentTypes.limits.patternsList")}
          options={categories.map((category) => ({ value: category, label: category }))}
          value={value.patternCategories ?? []}
          onChange={(patternCategories) => onChange({ patternCategories })}
        />
      )}
    </>
  );
}
