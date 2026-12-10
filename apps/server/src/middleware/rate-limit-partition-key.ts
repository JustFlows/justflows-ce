// SPDX-License-Identifier: MIT

import type { NextFunction, Request, Response } from "express";

/**
 * Removes the `pk` (partition key) parameter from `RateLimit-Policy`.
 *
 * express-rate-limit's draft-8 headers add `pk=:<base64>:` to every policy: the
 * first 12 hex characters of an unsalted SHA-256 of the client's IP address.
 * Clients have no use for it, and a shared cache (LiteSpeed Cache, a CDN)
 * replays the header of the request that filled it to every later visitor.
 * With only 2^32 IPv4 addresses that hash is easy to reverse, so a cached page
 * would publish the address of whoever loaded it first. The quota, window and
 * policy names stay.
 */
export function stripRateLimitPartitionKey(value: string): string {
  return value.replace(/;\s*pk=:[^:]*:/g, "");
}

export function rateLimitPartitionKeyMiddleware(_req: Request, res: Response, next: NextFunction): void {
  const original = res.writeHead.bind(res);
  res.writeHead = ((...args: Parameters<Response["writeHead"]>) => {
    if (!res.headersSent) {
      const policy = res.getHeader("RateLimit-Policy");
      if (typeof policy === "string") res.setHeader("RateLimit-Policy", stripRateLimitPartitionKey(policy));
      else if (Array.isArray(policy)) res.setHeader("RateLimit-Policy", policy.map(stripRateLimitPartitionKey));
    }
    return original(...args);
  }) as Response["writeHead"];
  next();
}
