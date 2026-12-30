import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppError } from '@askdocs/contracts';
import { MAX_UPLOAD_BYTES, SNIFF_BYTES } from '@askdocs/core';
import busboy from 'busboy';
import type { Request } from 'express';

export interface ReceivedFile {
  tempPath: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
  head: Uint8Array;
  validUtf8: boolean;
}

/**
 * Streams one multipart file field to a temp file, enforcing the size limit while streaming and
 * hashing on the way. The file is never held in memory and its name is never used as a path.
 */
export async function receiveFile(
  req: Request,
  tempDir: string,
  maxBytes = MAX_UPLOAD_BYTES,
): Promise<ReceivedFile> {
  if (!req.is('multipart/form-data'))
    throw new AppError('BAD_REQUEST', 'Send the file as multipart/form-data in a field named "file".');
  await mkdir(tempDir, { recursive: true });
  const tempPath = join(tempDir, randomUUID());

  return new Promise<ReceivedFile>((resolve, reject) => {
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      req.unpipe(bb);
      req.resume();
      rm(tempPath, { force: true }).finally(() => reject(err));
    };
    const bb = busboy({
      headers: req.headers,
      limits: { files: 1, fileSize: maxBytes, fields: 5, parts: 6 },
    });
    let got = false;

    bb.on('file', (field, stream, info) => {
      if (field !== 'file' || got) {
        stream.resume();
        return;
      }
      got = true;
      const hash = createHash('sha256');
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let validUtf8 = true;
      let size = 0;
      const headParts: Buffer[] = [];
      let headLength = 0;
      let tooLarge = false;
      stream.on('limit', () => {
        tooLarge = true;
      });
      const inspect = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          size += chunk.length;
          hash.update(chunk);
          if (headLength < SNIFF_BYTES) {
            headParts.push(chunk.subarray(0, SNIFF_BYTES - headLength));
            headLength += Math.min(chunk.length, SNIFF_BYTES - headLength);
          }
          if (validUtf8) {
            try {
              decoder.decode(chunk, { stream: true });
            } catch {
              validUtf8 = false;
            }
          }
          cb(null, chunk);
        },
      });
      pipeline(stream, inspect, createWriteStream(tempPath, { flags: 'wx' }))
        .then(() => {
          if (tooLarge)
            return fail(
              new AppError('FILE_TOO_LARGE', `Files can be up to ${Math.round(maxBytes / 1024 / 1024)} MB.`),
            );
          if (size === 0) return fail(new AppError('BAD_REQUEST', 'The file is empty.'));
          if (validUtf8) {
            try {
              decoder.decode();
            } catch {
              validUtf8 = false;
            }
          }
          if (settled) return;
          settled = true;
          resolve({
            tempPath,
            filename: info.filename ?? 'document',
            sizeBytes: size,
            sha256: hash.digest('hex'),
            head: new Uint8Array(Buffer.concat(headParts)),
            validUtf8,
          });
        })
        .catch(fail);
    });
    bb.on('error', fail);
    bb.on('close', () => {
      if (!got) fail(new AppError('BAD_REQUEST', 'No file found in the "file" field.'));
    });
    req.on('aborted', () => fail(new AppError('BAD_REQUEST', 'Upload was interrupted.')));
    req.pipe(bb);
  });
}
