import { createReadStream, openAsBlob } from 'node:fs';
import { copyFile, mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

/** Stored files are addressed by keys built from ids only, never from user file names. */
export interface FileStorage {
  /** Moves a finished local file into storage under `key`. */
  putFile(key: string, localPath: string): Promise<void>;
  /** Reads a stored file. */
  get(key: string): Promise<Blob>;
  exists(key: string): Promise<boolean>;
  /** Deletes one file. Missing is fine. */
  delete(key: string): Promise<void>;
  /** Deletes every file under a prefix. Missing files are fine, so retries are safe. */
  deletePrefix(prefix: string): Promise<void>;
}

const KEY = /^[a-z0-9][a-z0-9/_.-]*$/;
function checkKey(key: string): string {
  if (!KEY.test(key) || key.includes('..') || key.includes('//'))
    throw new Error(`invalid storage key: ${key}`);
  return key;
}

export const storageKeys = {
  document: (projectId: string, documentId: string, version: number) =>
    `projects/${projectId}/documents/${documentId}/v${version}`,
  documentPrefix: (projectId: string, documentId: string) => `projects/${projectId}/documents/${documentId}/`,
  projectPrefix: (projectId: string) => `projects/${projectId}/`,
};

export function createLocalStorage(rootDir: string): FileStorage {
  const root = resolve(rootDir);
  const pathOf = (key: string) => {
    const p = resolve(root, checkKey(key));
    if (p !== root && !p.startsWith(root + sep)) throw new Error('path escapes storage root');
    return p;
  };
  return {
    async putFile(key, localPath) {
      const target = pathOf(key);
      await mkdir(dirname(target), { recursive: true });
      try {
        await rename(localPath, target);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
        await copyFile(localPath, target);
        await rm(localPath, { force: true });
      }
      // Make sure the bytes are on disk before the database says the file exists.
      const handle = await open(target, 'r');
      await handle.sync();
      await handle.close();
    },
    async get(key) {
      return openAsBlob(pathOf(key));
    },
    async exists(key) {
      try {
        return (await stat(pathOf(key))).isFile();
      } catch {
        return false;
      }
    },
    async delete(key) {
      await rm(pathOf(key), { force: true });
    },
    async deletePrefix(prefix) {
      await rm(pathOf(prefix.replace(/\/$/, '')), { recursive: true, force: true });
    },
  };
}

export function createS3Storage(o: {
  bucket: string;
  region: string;
  endpoint?: string | undefined;
}): FileStorage {
  const s3 = new S3Client({
    region: o.region,
    ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : {}),
  });
  return {
    async putFile(key, localPath) {
      const { size } = await stat(localPath);
      await s3.send(
        new PutObjectCommand({
          Bucket: o.bucket,
          Key: checkKey(key),
          Body: createReadStream(localPath),
          ContentLength: size,
        }),
      );
      await rm(localPath, { force: true });
    },
    async get(key) {
      const res = await s3.send(new GetObjectCommand({ Bucket: o.bucket, Key: checkKey(key) }));
      const bytes = await res.Body?.transformToByteArray();
      if (!bytes) throw new Error(`empty object: ${key}`);
      return new Blob([new Uint8Array(bytes)]);
    },
    async exists(key) {
      try {
        await s3.send(new GetObjectCommand({ Bucket: o.bucket, Key: checkKey(key), Range: 'bytes=0-0' }));
        return true;
      } catch {
        return false;
      }
    },
    async delete(key) {
      await s3.send(
        new DeleteObjectsCommand({
          Bucket: o.bucket,
          Delete: { Objects: [{ Key: checkKey(key) }], Quiet: true },
        }),
      );
    },
    async deletePrefix(prefix) {
      checkKey(prefix);
      let token: string | undefined;
      do {
        const list = await s3.send(
          new ListObjectsV2Command({ Bucket: o.bucket, Prefix: prefix, ContinuationToken: token }),
        );
        const keys = (list.Contents ?? []).map((c) => ({ Key: c.Key as string }));
        if (keys.length)
          await s3.send(
            new DeleteObjectsCommand({ Bucket: o.bucket, Delete: { Objects: keys, Quiet: true } }),
          );
        token = list.IsTruncated ? list.NextContinuationToken : undefined;
      } while (token);
    },
  };
}

export function createStorage(env: {
  STORAGE_DRIVER: 'local' | 's3';
  STORAGE_LOCAL_DIR: string;
  S3_BUCKET?: string | undefined;
  S3_REGION?: string | undefined;
  S3_ENDPOINT?: string | undefined;
}): FileStorage {
  if (env.STORAGE_DRIVER === 's3') {
    return createS3Storage({
      bucket: env.S3_BUCKET as string,
      region: env.S3_REGION as string,
      endpoint: env.S3_ENDPOINT,
    });
  }
  return createLocalStorage(env.STORAGE_LOCAL_DIR);
}

/** Folder for in-progress uploads; on the same disk as local storage so the final move is a rename. */
export function uploadTempDir(env: { STORAGE_LOCAL_DIR: string }): string {
  return join(resolve(env.STORAGE_LOCAL_DIR), '.tmp');
}
