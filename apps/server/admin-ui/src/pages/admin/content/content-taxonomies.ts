// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";

/** A category or tag as the content list shows it. */
export interface ListTerm {
  id: string;
  name: string;
  count: number;
}

/** A taxonomy (Categories, Tags…) with its terms. */
export interface ListTaxonomy {
  slug: string;
  name: string;
  contentTypes: string[];
  terms: ListTerm[];
}

/**
 * Taxonomies with their terms, for the content list's filters and its
 * "Add to…" bulk action. `reload` reads them again after terms changed.
 * Empty when the viewer may not read them or the request fails.
 */
export function useContentTaxonomies(): { taxonomies: ListTaxonomy[]; reload: () => void } {
  const [taxonomies, setTaxonomies] = useState<ListTaxonomy[]>([]);
  const [round, setRound] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const get = async <T,>(url: string): Promise<T | null> => {
      const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
      return res.ok ? ((await res.json()) as T) : null;
    };
    void (async () => {
      try {
        const list = (await get<{ taxonomies?: Array<{ slug: string; name: string; contentTypes?: string[] }> }>("/api/taxonomies"))?.taxonomies ?? [];
        const withTerms = await Promise.all(
          list.map(async (taxonomy) => ({
            slug: taxonomy.slug,
            name: taxonomy.name,
            contentTypes: taxonomy.contentTypes ?? [],
            terms: ((await get<{ terms?: ListTerm[] }>(`/api/taxonomies/${encodeURIComponent(taxonomy.slug)}/terms`))?.terms ?? []).map((term) => ({
              id: term.id,
              name: term.name,
              count: term.count,
            })),
          })),
        );
        if (!controller.signal.aborted) setTaxonomies(withTerms);
      } catch {
        /** Filters by category stay hidden; everything else works. */
      }
    })();
    return () => controller.abort();
  }, [round]);
  return { taxonomies, reload: () => setRound((value) => value + 1) };
}

/** Taxonomies that apply to the listed type (all of them on the all-types list) and have terms. */
export function taxonomiesFor(taxonomies: readonly ListTaxonomy[], type: string): ListTaxonomy[] {
  return taxonomies.filter((taxonomy) => taxonomy.terms.length > 0 && (type === "all" || taxonomy.contentTypes.includes(type)));
}
