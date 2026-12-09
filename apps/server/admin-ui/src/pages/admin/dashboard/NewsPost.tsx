// SPDX-License-Identifier: MIT
import { Fragment, type ReactNode } from "react";
import { Link } from "../../../admin-router";
import { useT } from "../../../i18n/I18nProvider";

/** A piece of inline text in a news post, as the server checked it. */
export interface NewsRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  href?: string;
}

/** One block of a news post: a small fixed set the server checked (lib/admin/justflows-news.ts). */
export type NewsBlock =
  | { type: "heading"; level: 2 | 3; text: string }
  | { type: "paragraph"; content: NewsRun[] }
  | { type: "list"; ordered: boolean; items: NewsRun[][] }
  | { type: "quote"; content: NewsRun[]; attribution?: string }
  | { type: "image"; src: string; alt: string; caption?: string }
  | { type: "buttons"; buttons: Array<{ label: string; href: string; primary: boolean }> }
  | { type: "divider" };

/** The post in the viewer's language: exact locale, then its language, then English, then any. */
export function localizedBody(body: Record<string, NewsBlock[]> | undefined, locale: string): NewsBlock[] {
  if (!body) return [];
  return body[locale] ?? body[locale.split("-")[0]!] ?? body["en"] ?? Object.values(body)[0] ?? [];
}

/**
 * A link out of a news post: an admin page stays in the admin, anything else
 * (justflows.com only; the server refused the rest) opens in a new tab and
 * says so.
 */
export function NewsLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const { t } = useT();
  if (href.startsWith("/admin")) {
    return (
      <Link className={className} to={href}>
        {children}
      </Link>
    );
  }
  return (
    <a className={className} href={href} target="_blank" rel="noopener noreferrer">
      {children} <span aria-hidden="true">↗</span>
      <span className="jf-sr-only"> {t("home.news.newTab")}</span>
    </a>
  );
}

/**
 * An image Justflows serves for news. No referrer, so Justflows does not
 * learn which admin page or site showed it. Images in an opened post load at
 * once (`eager`): lazy images inside the dialog's scroll area can stay half
 * drawn until scrolled.
 */
export function NewsImg({ src, alt, className, loading = "lazy" }: { src: string; alt: string; className?: string; loading?: "lazy" | "eager" }) {
  return <img className={className} src={src} alt={alt} loading={loading} decoding="async" referrerPolicy="no-referrer" />;
}

function Runs({ runs }: { runs: NewsRun[] }) {
  return (
    <>
      {runs.map((run, index) => {
        let node: ReactNode = run.text;
        if (run.code) node = <code>{node}</code>;
        if (run.italic) node = <em>{node}</em>;
        if (run.bold) node = <strong>{node}</strong>;
        if (run.href) node = <NewsLink href={run.href}>{node}</NewsLink>;
        return <Fragment key={index}>{node}</Fragment>;
      })}
    </>
  );
}

/**
 * A full news post, drawn as React from the checked blocks: there is no HTML
 * to inject, and images and links have already passed the server's rules.
 * Headings start at h3 because the dialog's title is the h2.
 */
export function NewsPost({ blocks }: { blocks: NewsBlock[] }) {
  return (
    <div className="jf-news-post">
      {blocks.map((block, index) => {
        switch (block.type) {
          case "heading":
            return block.level === 2 ? <h3 key={index}>{block.text}</h3> : <h4 key={index}>{block.text}</h4>;
          case "paragraph":
            return (
              <p key={index}>
                <Runs runs={block.content} />
              </p>
            );
          case "list": {
            const items = block.items.map((runs, item) => (
              <li key={item}>
                <Runs runs={runs} />
              </li>
            ));
            return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
          }
          case "quote":
            return (
              <figure key={index} className="jf-news-post__quote">
                <blockquote>
                  <Runs runs={block.content} />
                </blockquote>
                {block.attribution ? <figcaption>{block.attribution}</figcaption> : null}
              </figure>
            );
          case "image":
            return (
              <figure key={index} className="jf-news-post__figure">
                <NewsImg src={block.src} alt={block.alt} loading="eager" />
                {block.caption ? <figcaption>{block.caption}</figcaption> : null}
              </figure>
            );
          case "buttons":
            return (
              <div key={index} className="jf-news-post__buttons">
                {block.buttons.map((button, item) => (
                  <NewsLink key={item} href={button.href} className={button.primary ? "jf-btn jf-btn--primary" : "jf-btn jf-btn--ghost"}>
                    {button.label}
                  </NewsLink>
                ))}
              </div>
            );
          case "divider":
            return <hr key={index} />;
          default:
            return null;
        }
      })}
    </div>
  );
}
