import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { RawMailStorage } from './ingest';

export class S3Storage implements RawMailStorage {
  constructor(
    private readonly s3: S3Client,
    /** The bucket attachments go to (the mail bucket). */
    private readonly bucket: string,
  ) {}

  async getRaw(bucket: string, key: string): Promise<Buffer> {
    const { Body } = await this.s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!Body) throw new Error(`empty object s3://${bucket}/${key}`);
    return Buffer.from(await Body.transformToByteArray());
  }

  async putAttachment(key: string, content: Buffer, contentType: string): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: content,
        ContentType: contentType,
        // Never served as a page, whatever the sender called it.
        ContentDisposition: 'attachment',
      }),
    );
  }
}
