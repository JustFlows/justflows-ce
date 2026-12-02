// SPDX-License-Identifier: MIT
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useT } from "../../i18n/I18nProvider";
import { matchesWords } from "../../lib/match-words";
import { NavGlyph } from "../Icon";
import { CATEGORY_LABEL_KEYS, CATEGORY_ORDER } from "./block-defaults";
import type { BlockCatalogEntry } from "./types";

/** Group key for blocks an active plugin added, listed after the core categories. */
const PLUGINS = "plugins";

/** Core blocks by category in library order, then every plugin block under "From your plugins". */
export function groupForInserter(entries: readonly BlockCatalogEntry[]): Array<{ key: string; blocks: BlockCatalogEntry[] }> {
  const groups = new Map<string, BlockCatalogEntry[]>();
  for (const key of [...CATEGORY_ORDER, PLUGINS]) groups.set(key, []);
  for (const entry of entries) {
    const key = entry.source === "plugin" ? PLUGINS : (entry.category ?? "content");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(entry);
  }
  const plugin = groups.get(PLUGINS)!;
  groups.delete(PLUGINS);
  groups.set(PLUGINS, plugin);
  return [...groups.entries()].filter(([, blocks]) => blocks.length > 0).map(([key, blocks]) => ({ key, blocks }));
}

/**
 * Find a block by typing and add it: the "+ Add block" slots and the "/" key
 * on the canvas both open this. Arrow keys move, Enter adds, Escape closes.
 */
export function BlockInserter({
  entries,
  onPick,
  onClose,
  className,
}: {
  entries: readonly BlockCatalogEntry[];
  onPick: (type: string) => void;
  onClose: () => void;
  className?: string;
}) {
  const { t } = useT();
  const listId = useId();
  const input = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  useEffect(() => {
    input.current?.focus();
  }, []);

  const groups = useMemo(
    () =>
      groupForInserter(
        entries.filter((entry) => matchesWords(query, [entry.title, entry.description ?? "", entry.type, ...(entry.keywords ?? [])])),
      ),
    [entries, query],
  );
  const flat = groups.flatMap((group) => group.blocks);

  useEffect(() => setActive(0), [query]);

  function choose(index: number) {
    const entry = flat[index];
    if (!entry) return;
    onPick(entry.type);
    onClose();
  }

  function onKeyDown(event: ReactKeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => (flat.length ? (index + 1) % flat.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => (flat.length ? (index - 1 + flat.length) % flat.length : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  }

  const optionId = (index: number) => `${listId}-${index}`;
  let index = -1;

  return (
    <div className={className ? `jf-inserter ${className}` : "jf-inserter"} onKeyDown={onKeyDown} onClick={(event) => event.stopPropagation()}>
      <input
        ref={input}
        className="jf-inserter__search"
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={flat.length ? optionId(active) : undefined}
        aria-label={t("builder.inserter.search")}
        placeholder={t("builder.inserter.search")}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="jf-inserter__list" id={listId} role="listbox" aria-label={t("builder.inserter.title")}>
        {groups.map((group) => (
          <div key={group.key} role="group" aria-label={group.key === PLUGINS ? t("builder.inserter.fromPlugins") : t(CATEGORY_LABEL_KEYS[group.key] ?? group.key)}>
            <div className="jf-inserter__group" aria-hidden="true">
              {group.key === PLUGINS ? t("builder.inserter.fromPlugins") : t(CATEGORY_LABEL_KEYS[group.key] ?? group.key)}
            </div>
            {group.blocks.map((entry) => {
              index += 1;
              const position = index;
              return (
                <div
                  key={entry.type}
                  id={optionId(position)}
                  role="option"
                  aria-selected={position === active}
                  className="jf-inserter__option"
                  onMouseMove={() => setActive(position)}
                  onClick={() => choose(position)}
                >
                  <NavGlyph icon={entry.icon || "box"} className="jf-inserter__icon" />
                  <span className="jf-inserter__text">
                    <span className="jf-inserter__title">{entry.title}</span>
                    {entry.description ? <span className="jf-inserter__desc">{entry.description}</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
        {flat.length === 0 && (
          <p className="jf-inserter__empty" role="status">
            {t("builder.inserter.empty", { query: query.trim() })}
          </p>
        )}
      </div>
    </div>
  );
}
