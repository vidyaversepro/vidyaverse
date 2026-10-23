/**
 * Remove EXIF (camera, GPS position) from student photos already in storage.
 *
 * utils/photo-processor.ts used to encode with .withMetadata(), which in sharp
 * copies the input's EXIF into the output: photos taken on a parent's phone kept
 * the GPS position they were taken at. New photos are clean; this cleans the
 * ones stored before that fix.
 *
 * Each photo and thumbnail is re-encoded in place (same key, same URL) only if
 * it actually carries EXIF/XMP/IPTC; already-clean files are left untouched, so
 * re-runs are cheap and safe.
 *
 *   tsx src/scripts/strip-photo-metadata.ts [--dry-run] [--institution <id>]
 */
import sharp from 'sharp';
import { prisma } from '../config/database.js';
import { downloadFromMinio, extractKey, uploadToMinio } from '../config/minio.js';

const dryRun = process.argv.includes('--dry-run');
const instArg = process.argv.indexOf('--institution');
const institutionId = instArg > 0 ? process.argv[instArg + 1] : undefined;
const BATCH = 200;

async function cleanObject(url: string): Promise<'cleaned' | 'clean' | 'missing'> {
    const key = extractKey(url);
    if (!key) return 'missing';
    let buf: Buffer;
    try {
        buf = await downloadFromMinio(key);
    } catch {
        return 'missing';
    }
    const meta = await sharp(buf).metadata();
    if (!meta.exif && !meta.xmp && !meta.iptc) return 'clean';
    if (dryRun) return 'cleaned';
    const out = await sharp(buf).withIccProfile('srgb').webp({ quality: 88 }).toBuffer();
    await uploadToMinio(key, out, 'image/webp');
    return 'cleaned';
}

async function main(): Promise<void> {
    const counts = { students: 0, cleaned: 0, clean: 0, missing: 0 };
    let cursor: string | undefined;
    console.log(`Stripping photo metadata${dryRun ? ' (dry run)' : ''}${institutionId ? ` for ${institutionId}` : ''}`);
    for (;;) {
        const students = await prisma.student.findMany({
            where: { photoUrl: { not: null }, ...(institutionId ? { institutionId } : {}) },
            select: { id: true, photoUrl: true, thumbUrl: true },
            orderBy: { id: 'asc' },
            take: BATCH,
            ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        });
        if (students.length === 0) break;
        for (const s of students) {
            counts.students++;
            for (const url of [s.photoUrl, s.thumbUrl]) {
                if (url) counts[await cleanObject(url)]++;
            }
        }
        cursor = students[students.length - 1].id;
        console.log(`  ${counts.students} students checked, ${counts.cleaned} files ${dryRun ? 'need cleaning' : 'cleaned'}`);
    }
    console.log(JSON.stringify(counts));
}

main()
    .catch((err) => {
        console.error('Failed:', err instanceof Error ? err.message : err);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
