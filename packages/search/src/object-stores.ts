import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import type { ObjectStore } from './types';

export class S3ObjectStore implements ObjectStore {
  constructor(
    private readonly s3: S3Client,
    private readonly bucket: string,
  ) {}

  async list(prefix: string) {
    const found: Array<{ key: string; etag: string; size: number }> = [];
    let token: string | undefined;
    do {
      const page = await this.s3.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const object of page.Contents ?? []) {
        if (object.Key)
          found.push({ key: object.Key, etag: object.ETag ?? '', size: object.Size ?? 0 });
      }
      token = page.NextContinuationToken;
    } while (token);
    return found;
  }

  async get(key: string) {
    const { Body } = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!Body) throw new Error(`empty object ${key}`);
    return Buffer.from(await Body.transformToByteArray());
  }

  async put(key: string, body: Buffer, contentType?: string) {
    await this.s3.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  async delete(keys: string[]) {
    for (let i = 0; i < keys.length; i += 1000) {
      await this.s3.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true },
        }),
      );
    }
  }
}

/** An in-memory store for tests. The ETag changes whenever the content does. */
export class MemoryObjectStore implements ObjectStore {
  readonly objects = new Map<string, { body: Buffer; version: number }>();
  private version = 0;

  async list(prefix: string) {
    return [...this.objects.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([key, { body, version }]) => ({ key, etag: `"v${version}"`, size: body.length }));
  }

  async get(key: string) {
    const object = this.objects.get(key);
    if (!object) throw new Error(`no such object ${key}`);
    return object.body;
  }

  async put(key: string, body: Buffer) {
    this.objects.set(key, { body, version: ++this.version });
  }

  async delete(keys: string[]) {
    for (const key of keys) this.objects.delete(key);
  }
}
