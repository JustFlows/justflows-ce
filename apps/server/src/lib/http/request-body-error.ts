// SPDX-License-Identifier: MIT

/** Error types raised by body-parser and raw-body, such as `entity.parse.failed`. */
const BODY_ERROR_TYPE = /^(entity|encoding|charset|parameters|request)\.[a-z.]+$/;

/** What may be logged and answered for a request body the parser rejected. */
export interface RequestBodyError {
  status: number;
  type: string;
}

/**
 * Recognize a request body that body-parser rejected, such as malformed JSON
 * or a body over the size limit.
 *
 * Those errors carry the raw body in `err.body`, and a JSON parse error quotes
 * part of it in `err.message`, so logging the error wrote whatever the client
 * sent, a sign-in password included, to the server log. Callers log only the
 * returned type and status. It is the client's mistake, so the status stays
 * in the 4xx range.
 */
export function requestBodyError(err: unknown): RequestBodyError | null {
  if (!err || typeof err !== "object") return null;
  const { type, status } = err as { type?: unknown; status?: unknown };
  if (typeof type !== "string" || !BODY_ERROR_TYPE.test(type)) return null;
  const code = typeof status === "number" && status >= 400 && status < 500 ? status : 400;
  return { status: code, type };
}

/** Public answer for a rejected body. Never echoes what the client sent. */
export function requestBodyErrorMessage(error: RequestBodyError): string {
  if (error.status === 413) return "Request body too large";
  if (error.status === 415) return "Unsupported request body encoding";
  return "Invalid request body";
}
