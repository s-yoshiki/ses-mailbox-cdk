import type { Folder } from './types';

export const keys = {
  address: (address: string) => ({ pk: `ADDR#${address}`, sk: 'META' }),
  tenant: (tenantId: string) => ({ pk: `T#${tenantId}`, sk: 'META' }),
  mailbox: (tenantId: string, mailboxId: string) => ({
    pk: `T#${tenantId}`,
    sk: `MBX#${mailboxId}`,
  }),
  message: (mailboxId: string, receivedAt: string, messageKey: string) => ({
    pk: `MBX#${mailboxId}`,
    sk: `MSG#${receivedAt}#${messageKey}`,
  }),
  thread: (mailboxId: string, threadId: string) => ({
    pk: `MBX#${mailboxId}`,
    sk: `THR#${threadId}`,
  }),
  suppression: (tenantId: string, address: string) => ({
    pk: `T#${tenantId}`,
    sk: `SUP#${address}`,
  }),
  /** A month at a time, so a busy tenant's log does not become one huge partition. */
  audit: (tenantId: string, month: string, at: string, id: string) => ({
    pk: `AUD#${tenantId}#${month}`,
    sk: `${at}#${id}`,
  }),
  sent: (sesMessageId: string) => ({ pk: `SENT#${sesMessageId}`, sk: 'META' }),
  member: (tenantId: string, userId: string) => ({ pk: `T#${tenantId}`, sk: `USER#${userId}` }),
  userTenant: (userId: string, tenantId: string) => ({ pk: `USER#${userId}`, sk: `T#${tenantId}` }),
  domain: (tenantId: string, domain: string) => ({ pk: `T#${tenantId}`, sk: `DOMAIN#${domain}` }),
  domainOwner: (domain: string) => ({ pk: `DOMAIN#${domain}`, sk: 'META' }),
  folder: (mailboxId: string, folder: Folder) => `MBX#${mailboxId}#${folder}`,
};
