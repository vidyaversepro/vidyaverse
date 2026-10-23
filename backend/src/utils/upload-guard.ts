/**
 * Uploaded images are never stored as received (P1-11).
 *
 * The browser's Content-Type is a claim, not a fact: a file posted as
 * image/png can be HTML, and an SVG can carry script. And a photo straight off
 * a phone carries EXIF — make, model and the GPS position it was taken at,
 * which for a child's photo is usually their home.
 *
 * normaliseImageUpload() checks the real format from the file's magic bytes,
 * decodes it with a pixel ceiling (decompression-bomb guard), applies the EXIF
 * orientation and re-encodes. Re-encoding drops every metadata block; only an
 * sRGB colour profile is written back. SVG is sanitised and rasterised to PNG,
 * so no markup is ever stored.
 */
import sharp from 'sharp';
import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import { BadRequestError } from './errors.js';

export type ImageKind = 'jpeg' | 'png' | 'webp' | 'gif' | 'svg';

/** 40 megapixels: well above any phone camera, far below a decompression bomb. */
const MAX_INPUT_PIXELS = 40_000_000;
const SVG_RASTER_WIDTH = 1200;

/** The real format of `buf`, from its leading bytes; null when it is not an image we accept. */
export function sniffImageKind(buf: Buffer): ImageKind | null {
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
    if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
    if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
    if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return 'gif';
    const head = buf.subarray(0, 512).toString('utf8').replace(/^\uFEFF/, '').trimStart().toLowerCase();
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'svg';
    return null;
}

let purify: ReturnType<typeof createDOMPurify> | null = null;
function svgSanitiser() {
    if (!purify) purify = createDOMPurify(new JSDOM('').window as unknown as Window & typeof globalThis);
    return purify;
}

export interface NormalisedImage {
    buffer: Buffer;
    mimetype: string;
    ext: string;
}

/**
 * Validate and re-encode an uploaded image. Throws BadRequestError (400) for
 * anything that is not a real JPEG/PNG/WebP/GIF/SVG or that will not decode.
 */
export async function normaliseImageUpload(input: Buffer, opts: { allowSvg?: boolean } = {}): Promise<NormalisedImage> {
    const kind = sniffImageKind(input);
    if (!kind || (kind === 'svg' && !opts.allowSvg)) {
        throw new BadRequestError('Upload a JPG, PNG or WebP image.', 'INVALID_IMAGE');
    }

    try {
        if (kind === 'svg') {
            // Strip script, event handlers and anything that can pull in other
            // content, then rasterise: what is stored is pixels, not markup.
            const clean = svgSanitiser().sanitize(input.toString('utf8'), {
                USE_PROFILES: { svg: true, svgFilters: true },
                FORBID_TAGS: ['image', 'use', 'foreignObject', 'script', 'style'],
            });
            const buffer = await sharp(Buffer.from(clean, 'utf8'), { density: 300, limitInputPixels: MAX_INPUT_PIXELS })
                .resize({ width: SVG_RASTER_WIDTH, withoutEnlargement: false })
                .png()
                .toBuffer();
            return { buffer, mimetype: 'image/png', ext: '.png' };
        }

        const pipeline = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, animated: false, failOn: 'error' })
            .rotate() // apply EXIF orientation before the EXIF is dropped
            .withIccProfile('srgb');
        switch (kind) {
            case 'jpeg':
                return { buffer: await pipeline.jpeg({ quality: 90, mozjpeg: true }).toBuffer(), mimetype: 'image/jpeg', ext: '.jpg' };
            case 'webp':
                return { buffer: await pipeline.webp({ quality: 90 }).toBuffer(), mimetype: 'image/webp', ext: '.webp' };
            default: // png, and gif flattened to its first frame as png
                return { buffer: await pipeline.png().toBuffer(), mimetype: 'image/png', ext: '.png' };
        }
    } catch (err) {
        if (err instanceof BadRequestError) throw err;
        throw new BadRequestError('That image could not be read. Try saving it again as JPG or PNG.', 'INVALID_IMAGE');
    }
}

/** Filename with its extension replaced to match what is actually stored. */
export function withExtension(filename: string, ext: string): string {
    const base = filename.replace(/\.[^./\\]*$/, '') || 'upload';
    return `${base}${ext}`;
}
