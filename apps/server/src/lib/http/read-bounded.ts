// SPDX-License-Identifier: MIT

/** The whole Marketplace catalogue, read by the update check and the admin's browse page. */
export const MAX_CATALOG_BYTES = 8 * 1024 * 1024;

/** A response body went past the size its caller allows. */
export class ResponseTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`Response exceeds ${maxBytes} bytes`);
    this.name = "ResponseTooLargeError";
  }
}

/**
 * Read a response body without ever holding more than `maxBytes` of it.
 *
 * `response.text()` and `response.json()` buffer the whole body first, so a
 * size check after them comes too late: a hostile or broken endpoint could
 * exhaust memory. The body is streamed and the read stops at the limit; a
 * declared `Content-Length` over the limit is refused before reading.
 */
export async function readBoundedBuffer(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new ResponseTooLargeError(maxBytes);
  }
  if (!response.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ResponseTooLargeError(maxBytes);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

export async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  return (await readBoundedBuffer(response, maxBytes)).toString("utf8");
}

export async function readBoundedJson<T = unknown>(
  response: Response,
  maxBytes: number,
): Promise<T> {
  return JSON.parse(await readBoundedText(response, maxBytes)) as T;
}
