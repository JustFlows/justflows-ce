import type { NextFunction, Request, Response } from "express";
import { resolveSession } from "../lib/auth/auth-session.js";
import { getEffectiveAccess, holdsStaffCapability } from "../lib/auth/access-policy.js";
import { sessionMatchesRequestSite } from "../lib/tenancy/access.js";
import { getAdminPathConfig } from "../lib/admin/admin-path.js";

/**
 * Who is asking for an admin surface: nobody signed in on this site (a
 * revoked session, or one for another site, counts as nobody), a member, or
 * staff. Every role, a plugin's own roles included, is checked by what it
 * may do (`holdsStaffCapability`), not by its name.
 */
export async function adminVisitor(req: Request, res: Response): Promise<"anonymous" | "member" | "staff"> {
  const session = await resolveSession(req, res);
  if (!session || !sessionMatchesRequestSite(session.siteId)) return "anonymous";
  const access = await getEffectiveAccess(session.userId, session.siteId, session.role);
  return (await holdsStaffCapability(access.capabilities)) ? "staff" : "member";
}

/**
 * Gate for the /admin surface: a session is required, and a subscriber — who
 * has no admin capability at all, every admin route requires at least
 * contributor — is sent to the site instead of an empty dashboard full of
 * 403s.
 *
 * This is UX only, not the security boundary: every admin API route still
 * enforces its own role independently via `requireRole`, regardless of
 * whether a browser ever reaches this gate.
 */
export function adminAccessGate(req: Request, res: Response, next: NextFunction): void {
  // Static assets under /admin (JS, CSS, images) are not pages — never bounce
  // those, or the app shell itself fails to load.
  if (req.path.match(/\.\w+$/)) {
    next();
    return;
  }

  adminVisitor(req, res)
    .then((visitor) => {
      if (visitor === "staff") {
        next();
        return;
      }
      if (visitor === "member") {
        res.redirect("/");
        return;
      }
      // A CDN will cache this redirect. On a renamed admin path that is not in
      // the edge bypass list, the cached 302 sends every later sign-in back to
      // the login page, including one that just set a session cookie.
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("CDN-Cache-Control", "no-store");
      // Staff sign in under the admin path itself. The public /login is for
      // members and will not open a staff session once the path is moved.
      return getAdminPathConfig().then((config) => res.redirect(`${config.path}/login`));
    })
    .catch(() => res.redirect("/"));
}
