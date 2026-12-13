import { z } from 'zod';

export const FOLDERS = ['inbox', 'junk', 'trash', 'sent', 'draft', 'archive'] as const;
export const FolderSchema = z.enum(FOLDERS);
export const RoleSchema = z.enum(['owner', 'admin', 'member']);

const Address = z.string().min(3).max(320);
export const PersonSchema = z.object({ name: z.string(), address: z.string() });

export const AttachmentSchema = z.object({
  index: z.number().int(),
  filename: z.string(),
  contentType: z.string(),
  size: z.number(),
});

export const MessageSummarySchema = z.object({
  id: z.string(),
  threadId: z.string(),
  folder: FolderSchema,
  receivedAt: z.string(),
  subject: z.string(),
  from: PersonSchema.optional(),
  to: z.array(PersonSchema),
  snippet: z.string(),
  read: z.boolean(),
  starred: z.boolean(),
  labels: z.array(z.string()),
  hasAttachments: z.boolean(),
  deliveryStatus: z.string().optional(),
});

export const MessageDetailSchema = MessageSummarySchema.extend({
  cc: z.array(PersonSchema),
  text: z.string(),
  html: z.string().optional(),
  attachments: z.array(AttachmentSchema),
  rfcMessageId: z.string(),
  verdicts: z
    .object({
      spf: z.string(),
      dkim: z.string(),
      dmarc: z.string(),
      spam: z.string(),
      virus: z.string(),
    })
    .optional(),
});

export const PatchMessageSchema = z
  .object({
    read: z.boolean(),
    starred: z.boolean(),
    folder: FolderSchema,
    labels: z.array(z.string().min(1).max(50)).max(20),
  })
  .partial();

export const SendRequestSchema = z.object({
  to: z.array(Address).min(1).max(50),
  cc: z.array(Address).max(50).default([]),
  bcc: z.array(Address).max(50).default([]),
  subject: z.string().max(998),
  text: z.string().max(1_000_000),
  html: z.string().max(2_000_000).optional(),
  /** The message this answers (its `id`), so the reply keeps the thread. */
  inReplyTo: z.string().optional(),
});

export const SendResponseSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  skipped: z.array(z.string()),
});

export const MailboxSchema = z.object({
  id: z.string(),
  address: z.string(),
  name: z.string(),
  aliases: z.array(z.string()),
});

export const CreateMailboxSchema = z.object({
  /** The local part and domain, like `support@mail.example.com`. The domain must be the tenant's. */
  address: Address,
  name: z.string().min(1).max(100),
  aliases: z.array(Address).max(20).default([]),
});

export const DomainSchema = z.object({
  domain: z.string(),
  status: z.enum(['pending', 'verified', 'failed']),
  /** DNS records to add by hand, for a domain outside the managed hosted zone. */
  records: z.array(z.object({ type: z.string(), name: z.string(), value: z.string() })).optional(),
});

export const AddDomainSchema = z.object({
  domain: z.string().regex(/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'a lower-case domain name'),
});

export const MemberSchema = z.object({
  userId: z.string(),
  email: z.string(),
  role: RoleSchema,
  mailboxIds: z.array(z.string()),
});

export const InviteMemberSchema = z.object({
  email: z.email(),
  role: RoleSchema.default('member'),
  mailboxIds: z.array(z.string()).default([]),
});

export const MeSchema = z.object({
  userId: z.string(),
  email: z.string().optional(),
  tenants: z.array(
    z.object({
      tenantId: z.string(),
      name: z.string(),
      role: RoleSchema,
      mailboxes: z.array(MailboxSchema),
    }),
  ),
});

export const MessageListSchema = z.object({
  items: z.array(MessageSummarySchema),
  nextCursor: z.string().optional(),
});

export const SearchResultSchema = z.object({
  message: MessageSummarySchema,
  mailboxId: z.string(),
  excerpt: z.string(),
});

export const SearchResponseSchema = z.object({ items: z.array(SearchResultSchema) });

export const SuppressionSchema = z.object({
  address: z.string(),
  reason: z.enum(['bounce', 'complaint', 'manual']),
  at: z.string(),
});

export const AuditEntrySchema = z.object({
  at: z.string(),
  userId: z.string(),
  email: z.string(),
  action: z.enum([
    'message.view',
    'message.update',
    'message.send',
    'attachment.download',
    'mailbox.create',
    'domain.add',
    'member.invite',
    'member.remove',
    'suppression.remove',
  ]),
  target: z.string().optional(),
  mailboxId: z.string().optional(),
});

export const ErrorSchema = z.object({ error: z.string(), message: z.string().optional() });

export type MessageSummary = z.infer<typeof MessageSummarySchema>;
export type MessageDetail = z.infer<typeof MessageDetailSchema>;
export type SendRequest = z.infer<typeof SendRequestSchema>;
export type Me = z.infer<typeof MeSchema>;
export type Mailbox = z.infer<typeof MailboxSchema>;
export type Domain = z.infer<typeof DomainSchema>;
export type Member = z.infer<typeof MemberSchema>;
export type SearchResult = z.infer<typeof SearchResultSchema>;
export type Folder = z.infer<typeof FolderSchema>;

/** A message is addressed by when it arrived and its key, which is how the table sorts it. */
export const messageId = (receivedAt: string, messageKey: string): string =>
  `${receivedAt}~${messageKey}`;

export function parseMessageId(id: string): { receivedAt: string; messageKey: string } | undefined {
  const split = id.indexOf('~');
  if (split < 1 || split === id.length - 1) return undefined;
  return { receivedAt: id.slice(0, split), messageKey: id.slice(split + 1) };
}

/**
 * The one definition of the API. Paths use `:name` parameters. The server validates requests with
 * these schemas, and the web app builds its calls and checks responses with them.
 */
export const ENDPOINTS = {
  me: { method: 'GET', path: '/api/me', response: MeSchema },
  listMailboxes: {
    method: 'GET',
    path: '/api/tenants/:tenantId/mailboxes',
    response: z.object({ items: z.array(MailboxSchema) }),
  },
  createMailbox: {
    method: 'POST',
    path: '/api/tenants/:tenantId/mailboxes',
    request: CreateMailboxSchema,
    response: MailboxSchema,
    status: 201,
  },
  listDomains: {
    method: 'GET',
    path: '/api/tenants/:tenantId/domains',
    response: z.object({ items: z.array(DomainSchema) }),
  },
  addDomain: {
    method: 'POST',
    path: '/api/tenants/:tenantId/domains',
    request: AddDomainSchema,
    response: DomainSchema,
    status: 201,
  },
  listMembers: {
    method: 'GET',
    path: '/api/tenants/:tenantId/members',
    response: z.object({ items: z.array(MemberSchema) }),
  },
  inviteMember: {
    method: 'POST',
    path: '/api/tenants/:tenantId/members',
    request: InviteMemberSchema,
    response: MemberSchema,
    status: 201,
  },
  removeMember: {
    method: 'DELETE',
    path: '/api/tenants/:tenantId/members/:userId',
    response: z.object({ ok: z.literal(true) }),
  },
  listMessages: {
    method: 'GET',
    path: '/api/tenants/:tenantId/mailboxes/:mailboxId/messages',
    response: MessageListSchema,
  },
  getMessage: {
    method: 'GET',
    path: '/api/tenants/:tenantId/mailboxes/:mailboxId/messages/:id',
    response: MessageDetailSchema,
  },
  patchMessage: {
    method: 'PATCH',
    path: '/api/tenants/:tenantId/mailboxes/:mailboxId/messages/:id',
    request: PatchMessageSchema,
    response: MessageSummarySchema,
  },
  sendMessage: {
    method: 'POST',
    path: '/api/tenants/:tenantId/mailboxes/:mailboxId/messages',
    request: SendRequestSchema,
    response: SendResponseSchema,
    status: 201,
  },
  getThread: {
    method: 'GET',
    path: '/api/tenants/:tenantId/mailboxes/:mailboxId/threads/:threadId',
    response: z.object({ items: z.array(MessageSummarySchema) }),
  },
  attachmentUrl: {
    method: 'GET',
    path: '/api/tenants/:tenantId/mailboxes/:mailboxId/messages/:id/attachments/:index',
    response: z.object({ url: z.string(), expiresInSeconds: z.number() }),
  },
  search: {
    method: 'GET',
    path: '/api/tenants/:tenantId/search',
    response: SearchResponseSchema,
  },
  listAudit: {
    method: 'GET',
    path: '/api/tenants/:tenantId/audit',
    response: z.object({ items: z.array(AuditEntrySchema) }),
  },
  listSuppressions: {
    method: 'GET',
    path: '/api/tenants/:tenantId/suppressions',
    response: z.object({ items: z.array(SuppressionSchema) }),
  },
  removeSuppression: {
    method: 'DELETE',
    path: '/api/tenants/:tenantId/suppressions/:address',
    response: z.object({ ok: z.literal(true) }),
  },
} as const;

export type EndpointName = keyof typeof ENDPOINTS;

/** Fills `:name` parameters of an endpoint path. */
export function pathOf(name: EndpointName, params: Record<string, string> = {}): string {
  return ENDPOINTS[name].path.replace(/:(\w+)/g, (_, key: string) => {
    const value = params[key];
    if (value === undefined) throw new Error(`missing path parameter ${key}`);
    return encodeURIComponent(value);
  });
}
