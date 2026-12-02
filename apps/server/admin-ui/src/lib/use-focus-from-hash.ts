// SPDX-License-Identifier: MIT
import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/**
 * After opening a setting, bring its field into view and focus it. The page
 * may still be loading, so look for it for a few seconds.
 */
export function useFocusFieldFromHash(): void {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    const id = decodeURIComponent(hash.replace(/^#/, ""));
    if (!/^[a-z][a-z0-9-]*$/i.test(id)) return;
    let frame = 0;
    let tries = 0;
    const look = () => {
      const field = document.getElementById(id);
      if (field) {
        field.scrollIntoView?.({ block: "center" });
        field.focus({ preventScroll: true });
        return;
      }
      if (++tries < 180) frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [pathname, hash]);
}
