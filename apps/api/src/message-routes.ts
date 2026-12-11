import { ENDPOINTS, messageId, parseMessageId } from '@repo/api-contract';
import { parseMime } from '@repo/mail-core';
import { AllRecipientsSuppressedError, sendMail } from '@repo/mail-send';
import type { Message } from '@repo/mail-store';
import type { Context, Hono } from 'hono';
import { audit, requireMailbox, requireMember } from './access';
import type { ApiDeps } from './deps';
import { ApiError, notFound } from './errors';
import { detailOf, summaryOf } from './present';
import { readBody } from './validate';

const FOLDER_NAMES = new Set(['inbox', 'junk', 'trash', 'sent', 'draft', 'archive']);
const DOWNLOAD_SECONDS = 300;

const param = (c: Context, name: string) => c.req.param(name) ?? '';

export function messageRoutes(app: Hono, deps: ApiDeps) {
  const { store } = deps;

  async function findMessage(c: Context, mailboxId: string): Promise<Message> {
    const ref = parseMessageId(decodeURIComponent(param(c, 'id')));
    if (!ref) throw notFound();
    const message = await store.getMessage(mailboxId, ref.receivedAt, ref.messageKey);
    if (!message) throw notFound();
    return message;
  }

  app.get(ENDPOINTS.listMessages.path, async (c) => {
    const { mailbox } = await requireMailbox(deps, c, param(c, 'tenantId'), param(c, 'mailboxId'));
    const folder = c.req.query('folder') ?? 'inbox';
    if (!FOLDER_NAMES.has(folder)) throw new ApiError(422, 'invalid_folder');
    const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 50) || 50, 1), 100);
    const page = await store.listMessages(mailbox.mailboxId, folder as Message['folder'], {
      limit,
      cursor: c.req.query('cursor'),
    });
    return c.json({
      items: page.items.map(summaryOf),
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    });
  });

  app.get(ENDPOINTS.getMessage.path, async (c) => {
    const { user, mailbox } = await requireMailbox(
      deps,
      c,
      param(c, 'tenantId'),
      param(c, 'mailboxId'),
    );
    const message = await findMessage(c, mailbox.mailboxId);
    await audit(deps, user, mailbox.tenantId, 'message.view', {
      target: param(c, 'id'),
      mailboxId: mailbox.mailboxId,
    });
    const parsed = await parseMime(await deps.files.getObject(message.rawKey), message.messageKey);
    return c.json(detailOf(message, parsed));
  });

  app.patch(ENDPOINTS.patchMessage.path, async (c) => {
    const { user, mailbox } = await requireMailbox(
      deps,
      c,
      param(c, 'tenantId'),
      param(c, 'mailboxId'),
    );
    const message = await findMessage(c, mailbox.mailboxId);
    const patch = await readBody(c, ENDPOINTS.patchMessage.request);
    const updated = await store.updateMessage(
      mailbox.mailboxId,
      message.receivedAt,
      message.messageKey,
      patch,
    );
    if (!updated) throw notFound();
    // Reading and flagging are routine; moving a message to the trash is what an audit looks for.
    if (patch.folder) {
      await audit(deps, user, mailbox.tenantId, 'message.update', {
        target: param(c, 'id'),
        mailboxId: mailbox.mailboxId,
      });
    }
    return c.json(summaryOf(updated));
  });

  app.get(ENDPOINTS.getThread.path, async (c) => {
    const { mailbox } = await requireMailbox(deps, c, param(c, 'tenantId'), param(c, 'mailboxId'));
    const messages = await store.listThread(mailbox.mailboxId, param(c, 'threadId'));
    return c.json({
      items: messages.toSorted((a, b) => a.receivedAt.localeCompare(b.receivedAt)).map(summaryOf),
    });
  });

  app.get(ENDPOINTS.attachmentUrl.path, async (c) => {
    const { user, mailbox } = await requireMailbox(
      deps,
      c,
      param(c, 'tenantId'),
      param(c, 'mailboxId'),
    );
    const message = await findMessage(c, mailbox.mailboxId);
    const attachment = message.attachments[Number(param(c, 'index'))];
    // The key must lie under this mailbox's own attachments, whatever the record says.
    const prefix = `attachments/${mailbox.tenantId}/${mailbox.mailboxId}/`;
    if (!attachment || !attachment.key.startsWith(prefix)) throw notFound();
    await audit(deps, user, mailbox.tenantId, 'attachment.download', {
      target: `${param(c, 'id')}#${param(c, 'index')}`,
      mailboxId: mailbox.mailboxId,
    });
    return c.json({
      url: await deps.files.presignDownload(attachment.key, attachment.filename, DOWNLOAD_SECONDS),
      expiresInSeconds: DOWNLOAD_SECONDS,
    });
  });

  app.post(ENDPOINTS.sendMessage.path, async (c) => {
    const { user, mailbox } = await requireMailbox(
      deps,
      c,
      param(c, 'tenantId'),
      param(c, 'mailboxId'),
    );
    const body = await readBody(c, ENDPOINTS.sendMessage.request);

    // A mailbox sends only from its own address, on a domain SES has verified for the tenant.
    const domain = await store.getDomain(
      mailbox.tenantId,
      mailbox.address.slice(mailbox.address.lastIndexOf('@') + 1),
    );
    if (!domain || domain.status !== 'verified') {
      throw new ApiError(409, 'domain_not_verified', 'the mailbox domain is not verified yet');
    }

    let inReplyTo: string | undefined;
    let references: string[] = [];
    if (body.inReplyTo) {
      const ref = parseMessageId(body.inReplyTo);
      const original =
        ref && (await store.getMessage(mailbox.mailboxId, ref.receivedAt, ref.messageKey));
      if (!original) throw new ApiError(422, 'unknown_reply_target');
      inReplyTo = original.rfcMessageId;
      references = (
        await parseMime(await deps.files.getObject(original.rawKey), original.messageKey)
      ).references;
    }

    try {
      const result = await sendMail(
        {
          tenantId: mailbox.tenantId,
          mailboxId: mailbox.mailboxId,
          ...(deps.now ? { now: deps.now() } : {}),
          draft: {
            from: { name: mailbox.name, address: mailbox.address },
            to: body.to.map((address) => ({ address })),
            cc: body.cc.map((address) => ({ address })),
            bcc: body.bcc.map((address) => ({ address })),
            subject: body.subject,
            text: body.text,
            html: body.html,
            inReplyTo,
            references,
          },
        },
        {
          store,
          sender: deps.sender,
          storage: deps.sentStorage,
          index: deps.index,
          id: deps.newId,
        },
      );
      await audit(deps, user, mailbox.tenantId, 'message.send', {
        target: messageId(result.receivedAt, result.messageKey),
        mailboxId: mailbox.mailboxId,
      });
      return c.json(
        {
          id: messageId(result.receivedAt, result.messageKey),
          threadId: result.threadId,
          skipped: result.skipped,
        },
        201,
      );
    } catch (error) {
      if (error instanceof AllRecipientsSuppressedError) {
        throw new ApiError(
          422,
          'all_recipients_suppressed',
          'every recipient bounced or complained before',
        );
      }
      throw error;
    }
  });

  app.get(ENDPOINTS.search.path, async (c) => {
    const { member } = await requireMember(deps, c, param(c, 'tenantId'));
    const query = (c.req.query('q') ?? '').trim();
    if (!query) throw new ApiError(422, 'empty_query');
    if (query.length > 300) throw new ApiError(422, 'query_too_long');

    // The mailboxes the caller may search: all of the tenant's for an owner or admin, the granted
    // ones for a member, narrowed to one if asked. Never taken from the query text.
    const allowed = (await store.listMailboxes(member.tenantId))
      .map((mailbox) => mailbox.mailboxId)
      .filter((id) => member.role !== 'member' || member.mailboxIds.includes(id));
    const wanted = c.req.query('mailboxId');
    const mailboxIds = wanted ? allowed.filter((id) => id === wanted) : allowed;
    if (wanted && mailboxIds.length === 0) throw notFound();

    const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 50) || 50, 1), 100);
    const hits = await deps.searchClient.search({
      tenantId: member.tenantId,
      mailboxIds,
      query,
      limit: limit * 2,
    });

    // The index holds what a mail said when it arrived; where it is now (trash, junk, a deleted
    // message) comes from the table. Trash and junk are left out unless asked for.
    const folder = c.req.query('folder');
    const items = [];
    for (const hit of hits) {
      const message = await store.getMessage(hit.mailboxId, hit.receivedAt, hit.messageKey);
      if (!message || !mailboxIds.includes(message.mailboxId)) continue;
      if (
        folder ? message.folder !== folder : message.folder === 'trash' || message.folder === 'junk'
      )
        continue;
      items.push({ message: summaryOf(message), mailboxId: hit.mailboxId, excerpt: hit.excerpt });
      if (items.length === limit) break;
    }
    return c.json({ items });
  });
}
