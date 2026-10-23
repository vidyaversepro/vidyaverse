/**
 * ZIP-bomb guards for archive uploads (P1-11).
 *
 * A ZIP's central directory states each entry's uncompressed size, so an
 * oversized or bomb-like archive is refused before anything is inflated into
 * memory. The size is re-checked after inflating in case the directory lied.
 */
import type { IZipEntry } from 'adm-zip';

export const ZIP_LIMITS = {
    maxEntryBytes: 15 * 1024 * 1024,      // one photo
    maxTotalBytes: 1024 * 1024 * 1024,    // whole archive, uncompressed
    maxEntries: 5000,                     // a large school's roll
    maxCompressionRatio: 100,             // real JPEG/PNG barely compress
};

export class ZipLimitError extends Error {}

/** Whole-archive checks, before any entry is inflated. */
export function assertArchiveWithinLimits(entries: IZipEntry[]): void {
    if (entries.length > ZIP_LIMITS.maxEntries) {
        throw new ZipLimitError(`ZIP has ${entries.length} files; the limit is ${ZIP_LIMITS.maxEntries}. Split it into smaller archives.`);
    }
    const declaredTotal = entries.reduce((sum, e) => sum + (e.header.size || 0), 0);
    if (declaredTotal > ZIP_LIMITS.maxTotalBytes) {
        throw new ZipLimitError('ZIP expands to more than 1 GB. Split it into smaller archives.');
    }
}

/** Inflate one entry, refusing anything oversized or bomb-like. */
export function readEntryWithinLimits(entry: IZipEntry): Buffer {
    const declared = entry.header.size || 0;
    const compressed = entry.header.compressedSize || 0;
    if (declared > ZIP_LIMITS.maxEntryBytes) {
        throw new ZipLimitError(`${entry.entryName}: file is larger than 15 MB`);
    }
    if (compressed > 0 && declared / compressed > ZIP_LIMITS.maxCompressionRatio) {
        throw new ZipLimitError(`${entry.entryName}: not a real photo (compresses ${Math.round(declared / compressed)}:1)`);
    }
    const data = entry.getData();
    if (data.length > ZIP_LIMITS.maxEntryBytes) {
        throw new ZipLimitError(`${entry.entryName}: file is larger than 15 MB`); // directory lied
    }
    return data;
}
