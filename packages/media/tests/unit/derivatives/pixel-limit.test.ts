// SPDX-License-Identifier: MIT

import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { generateDerivatives } from "../../../src/derivatives/image-processor.js";
import { generateResponsiveSet } from "../../../src/derivatives/responsive.js";
import { MAX_INPUT_PIXELS } from "../../../src/derivatives/limits.js";

/** A PNG of a few dozen bytes whose header claims `width` × `height` pixels. */
function pngClaiming(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  header.writeUInt8(2, 9);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", Buffer.alloc(0)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("the input pixel limit", () => {
  const huge = pngClaiming(15_000, 15_000);

  it("is 100 megapixels", () => {
    expect(MAX_INPUT_PIXELS).toBe(100_000_000);
  });

  it("refuses responsive variants of an image over the limit before decoding it", async () => {
    await expect(generateResponsiveSet(huge)).rejects.toThrow(/too large|pixel limit/);
  });

  it("refuses fixed derivatives of an image over the limit", async () => {
    await expect(generateDerivatives(huge)).rejects.toThrow(/too large|pixel limit/);
  });
});
