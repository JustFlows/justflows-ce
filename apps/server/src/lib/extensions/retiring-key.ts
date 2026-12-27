// SPDX-License-Identifier: MIT

/**
 * The original Ed25519 Marketplace key, shared by both registries before the
 * signing service (#274) moved signing to KMS keys. It signs nothing new. Once
 * `RETIRED_KEY_RELEASES` is generated, it vouches only for the releases listed
 * there: those it signed before it retired.
 */
export const RETIRING_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA2XeYyQg1/VM9A+y2Xh7Yw9+XYHBK6y7gUuOC6NVLZrw=
-----END PUBLIC KEY-----`;

/** How one signed release is named in a frozen list: `id@version@digest`, digest in lower-case hex. */
export function releaseKey(id: string, version: string, digestHex: string): string {
  return `${id}@${version}@${digestHex.toLowerCase()}`;
}
