// SPDX-License-Identifier: MIT

/**
 * The most pixels an uploaded image may have (100 megapixels, such as
 * 10,000 × 10,000). A small file can claim enormous dimensions, and every
 * derivative decodes it in full, so anything larger is refused before work
 * starts instead of using gigabytes of memory per job.
 */
export const MAX_INPUT_PIXELS = 100_000_000;

/** Throws when an image's stated dimensions are over `MAX_INPUT_PIXELS`. */
export function assertImageWithinPixelLimit(width: number, height: number): void {
  if (width * height > MAX_INPUT_PIXELS) {
    throw new Error(
      `Image is too large: ${String(width)} × ${String(height)} pixels is over the ${String(MAX_INPUT_PIXELS / 1_000_000)} megapixel limit`,
    );
  }
}
