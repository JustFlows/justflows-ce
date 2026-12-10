import { Component, type ReactNode } from "react";
import { adminBasePath } from "../admin-path";
import { useOptionalT } from "../i18n/I18nProvider";

/**
 * English copy for when the error happened above the translations (or in
 * them), so the screen never depends on what just failed.
 */
const FALLBACK_COPY: Record<string, string> = {
  "shell.crash.title": "This page could not be shown",
  "shell.crash.body": "Something went wrong while loading this page. Reloading usually fixes it.",
  "shell.crash.reload": "Reload page",
  "shell.crash.home": "Go to Home",
  "shell.crash.details": "Error details",
};

type Variant = "page" | "inline";

function CrashNotice({ error, variant }: { error: Error; variant: Variant }) {
  const translate = useOptionalT();
  const t = (key: string) => translate?.(key) ?? FALLBACK_COPY[key] ?? key;
  const content = (
    <>
      <h1>{t("shell.crash.title")}</h1>
      <p>{t("shell.crash.body")}</p>
      <p>
        <button type="button" className="jf-btn jf-btn--primary" onClick={() => window.location.reload()}>
          {t("shell.crash.reload")}
        </button>{" "}
        {/** A full page load, not a router link: the router may be what failed. */}
        <a className="jf-btn jf-btn--ghost" href={adminBasePath()}>
          {t("shell.crash.home")}
        </a>
      </p>
      <details>
        <summary>{t("shell.crash.details")}</summary>
        <code>{error.message}</code>
      </details>
    </>
  );
  if (variant === "inline") {
    return (
      <div className="jf-page">
        <div className="jf-card" role="alert">
          <div className="jf-card__body">{content}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="jf-auth">
      <div className="jf-auth__card" role="alert">
        <div className="jf-auth__body">{content}</div>
      </div>
    </div>
  );
}

interface Props {
  children: ReactNode;
  /** `page` fills the screen (nothing else is left); `inline` sits where the page content goes. */
  variant?: Variant;
  /** A new value clears the error, so opening another page tries again. */
  resetKey?: string;
}

interface State {
  error: Error | null;
  resetKey: string | undefined;
}

/**
 * Shows a reload screen when rendering throws, instead of React unmounting the
 * whole admin and leaving a white page. A lazy page whose chunk fails to load
 * (a deploy in between, a flaky mobile connection) lands here too.
 */
export default class AdminErrorBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey === state.resetKey) return null;
    return { error: null, resetKey: props.resetKey };
  }

  componentDidCatch(error: unknown): void {
    console.error("[justflows] admin page crashed", error);
  }

  render() {
    if (this.state.error) return <CrashNotice error={this.state.error} variant={this.props.variant ?? "page"} />;
    return this.props.children;
  }
}
