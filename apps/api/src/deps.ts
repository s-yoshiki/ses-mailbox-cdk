import type { DomainProvisioner, UserDirectory } from '@repo/domain-admin';
import type { RawSender, SentStorage } from '@repo/mail-send';
import type { SearchHit, SearchIndexWriter, SearchRequest } from '@repo/search';
import type { MailStore } from '@repo/mail-store';
import type { Context } from 'hono';

export type AuthenticatedUser = { userId: string; email?: string | undefined };

/** The mail bucket, as the API uses it. */
interface MailFiles {
  getObject(key: string): Promise<Buffer>;
  /** A short-lived download link that forces a download under the given name. */
  presignDownload(key: string, filename: string, expiresInSeconds: number): Promise<string>;
}

export type ApiDeps = {
  store: MailStore;
  /** Who is calling. Returns nothing for a request without a verified token. */
  authenticate: (c: Context) => AuthenticatedUser | undefined;
  directory: UserDirectory;
  provisioner: DomainProvisioner;
  files: MailFiles;
  sender: RawSender;
  sentStorage: SentStorage;
  /** The search service. The API has already decided which mailboxes the caller may search. */
  searchClient: { search(request: SearchRequest): Promise<SearchHit[]> };
  index?: SearchIndexWriter | undefined;
  newId: () => string;
  now?: () => Date;
};
