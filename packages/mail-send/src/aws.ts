import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { SendEmailCommand, type SESv2Client } from '@aws-sdk/client-sesv2';
import type { RawSender, SentStorage } from './send';

export class SesRawSender implements RawSender {
  constructor(
    private readonly ses: SESv2Client,
    /** The configuration set that reports delivery events and applies the suppression settings. */
    private readonly configurationSetName: string,
  ) {}

  async sendRaw(raw: Buffer, destination: string[]): Promise<string> {
    const { MessageId } = await this.ses.send(
      new SendEmailCommand({
        Content: { Raw: { Data: raw } },
        Destination: { ToAddresses: destination },
        ConfigurationSetName: this.configurationSetName,
      }),
    );
    if (!MessageId) throw new Error('SES returned no message ID');
    return MessageId;
  }
}

export class S3SentStorage implements SentStorage {
  constructor(
    private readonly s3: S3Client,
    private readonly bucket: string,
  ) {}

  async putSent(key: string, raw: Buffer): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: raw,
        ContentType: 'message/rfc822',
      }),
    );
  }
}
