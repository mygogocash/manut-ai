// Shared memory and size limits for terminal inline images (engine-image.ts) and Kitty Unicode virtual placements
// (kitty-placeholders.ts), extracted into a pure leaf module so the two do not form a circular import.

/** Decoded pictures one terminal keeps, in MB (Orca's figure); past it the oldest are dropped. */
export const IMAGE_STORAGE_MB = 32;
/** The largest encoded picture sequence one image may take (bytes): bounds the decoder's work on a runaway stream. */
export const IMAGE_SEQUENCE_BYTES = 8 * 1024 * 1024;
/** The most pixels one picture may have: one picture can never be larger than the whole store (4 bytes a pixel). */
export const PIXEL_LIMIT = (IMAGE_STORAGE_MB * 1_000_000) / 4;
