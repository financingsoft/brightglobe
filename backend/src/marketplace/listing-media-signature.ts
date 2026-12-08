const MIME_SIGNATURES = {
  "image/jpeg": (bytes: Uint8Array) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  "image/png": (bytes: Uint8Array) => bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a,
  "image/webp": (bytes: Uint8Array) => bytes.length >= 12 &&
    ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP",
  "image/avif": (bytes: Uint8Array) => bytes.length >= 12 &&
    ascii(bytes, 4, 4) === "ftyp" && ["avif", "avis"].includes(ascii(bytes, 8, 4)),
  "video/mp4": (bytes: Uint8Array) => bytes.length >= 12 &&
    ascii(bytes, 4, 4) === "ftyp" &&
    ["isom", "iso2", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "MSNV", "dash"].includes(ascii(bytes, 8, 4)),
  "video/webm": (bytes: Uint8Array) => bytes.length >= 4 &&
    bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3
} as const;

function ascii(bytes: Uint8Array, offset: number, length: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

export type ListingMediaMime = keyof typeof MIME_SIGNATURES;

/**
 * Detects the supported container/image format from a bounded R2 range.
 * This is an intake sanity check, not a decoder, malware scan or clean verdict.
 */
export function detectListingMediaMime(bytes: Uint8Array): ListingMediaMime | null {
  for (const [mime, matches] of Object.entries(MIME_SIGNATURES) as Array<[ListingMediaMime, (value: Uint8Array) => boolean]>) {
    if (matches(bytes)) return mime;
  }
  return null;
}
