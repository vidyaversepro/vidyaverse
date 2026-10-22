/**
 * Move private-class objects (student photos, signatures, generated documents,
 * WhatsApp media, import uploads) out of the public bucket (P0-2).
 *
 * Requires R2_PRIVATE_BUCKET_NAME — the same value the API will run with. Which
 * keys move is decided by config/minio.ts privateObjectOwner(), the function the
 * API uses to route reads, so the two cannot disagree.
 *
 *   tsx src/scripts/migrate-private-objects.ts                  # report only
 *   tsx src/scripts/migrate-private-objects.ts --copy           # copy missing objects
 *   tsx src/scripts/migrate-private-objects.ts --delete-public  # copy, verify, then delete the public copy
 *
 * Order of operations for a live system:
 *   1. Create the private bucket (no public access) and give the API's R2 token
 *      read/write on it.
 *   2. Run with --copy. Existing files are now in both buckets.
 *   3. Deploy with R2_PRIVATE_BUCKET_NAME set. Reads and new writes use the
 *      private bucket from here on.
 *   4. Run --copy again to catch files uploaded between steps 2 and 3.
 *   5. Spot-check the app, then run --delete-public. Until this step every file
 *      is still publicly reachable by URL, so do not leave it for long.
 *
 * Idempotent: an object already in the private bucket with the same size is
 * skipped; a public copy is deleted only after the private one is verified.
 */
import {
    CopyObjectCommand,
    DeleteObjectCommand,
    HeadObjectCommand,
    ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { env } from '../config/env.js';
import { getS3Client, isPrivateObjectKey } from '../config/minio.js';

const copy = process.argv.includes('--copy') || process.argv.includes('--delete-public');
const deletePublic = process.argv.includes('--delete-public');

async function sizeIn(bucket: string, key: string): Promise<number | null> {
    try {
        const head = await getS3Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return head.ContentLength ?? 0;
    } catch (err: unknown) {
        const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
        if (e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return null;
        throw err;
    }
}

async function main(): Promise<void> {
    const privateBucket = env.R2_PRIVATE_BUCKET_NAME;
    if (!privateBucket) throw new Error('R2_PRIVATE_BUCKET_NAME is not set');
    if (privateBucket === env.R2_BUCKET_NAME) throw new Error('R2_PRIVATE_BUCKET_NAME must differ from R2_BUCKET_NAME');

    const client = getS3Client();
    const stats = { scanned: 0, privateClass: 0, alreadyPrivate: 0, copied: 0, deleted: 0, failed: 0 };
    let token: string | undefined;

    console.log(`Public bucket "${env.R2_BUCKET_NAME}" → private bucket "${privateBucket}" (${deletePublic ? 'copy + delete' : copy ? 'copy' : 'report only'})`);
    do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: env.R2_BUCKET_NAME, ContinuationToken: token }));
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
        for (const object of page.Contents ?? []) {
            stats.scanned++;
            const key = object.Key;
            if (!key || !isPrivateObjectKey(key)) continue;
            stats.privateClass++;
            try {
                const size = object.Size ?? 0;
                let privateSize = await sizeIn(privateBucket, key);
                if (privateSize === size) {
                    stats.alreadyPrivate++;
                } else if (copy) {
                    await client.send(new CopyObjectCommand({
                        Bucket: privateBucket,
                        Key: key,
                        CopySource: `${env.R2_BUCKET_NAME}/${encodeURIComponent(key).replace(/%2F/g, '/')}`,
                    }));
                    privateSize = await sizeIn(privateBucket, key);
                    if (privateSize !== size) throw new Error(`size mismatch after copy (${privateSize} vs ${size})`);
                    stats.copied++;
                }
                if (deletePublic && privateSize === size) {
                    await client.send(new DeleteObjectCommand({ Bucket: env.R2_BUCKET_NAME, Key: key }));
                    stats.deleted++;
                }
            } catch (err) {
                stats.failed++;
                console.error(`  ${key}: ${err instanceof Error ? err.message : err}`);
            }
        }
        console.log(`  scanned ${stats.scanned}, private-class ${stats.privateClass}`);
    } while (token);

    console.log(JSON.stringify(stats));
    if (stats.failed) process.exitCode = 1;
}

main().catch((err) => {
    console.error('Migration failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
});
