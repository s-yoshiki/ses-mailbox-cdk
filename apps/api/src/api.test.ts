import { readFileSync } from 'node:fs';
import { messageId } from '@repo/api-contract';
import { threadIdOf } from '@repo/mail-core';
import { MemoryMailStore, type Message } from '@repo/mail-store';
import type { SearchHit, SearchRequest } from '@repo/search';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { ApiDeps } from './deps';

/** Hono's test response, whose `json()` is typed `unknown`. */
type TestResponse = Omit<Response, 'json'> & { json(): Promise<any> };

const eml = (name: string) =>
  readFileSync(new URL(`../../../packages/mail-core/fixtures/${name}`, import.meta.url));

const message = (overrides: Partial<Message> = {}): Message => ({
  tenantId: 'A',
  mailboxId: 'mA',
  messageKey: 'k1',
  rfcMessageId: '<a1@example.org>',
  threadId: 'th1',
  folder: 'inbox',
  receivedAt: '2026-12-01T00:00:00.000Z',
  subject: '請求書のご送付',
  to: [],
  cc: [],
  snippet: '先月分',
  read: false,
  starred: false,
  labels: [],
  attachments: [
    {
      key: 'attachments/A/mA/k1/0-invoice.csv',
      filename: 'invoice.csv',
      contentType: 'text/csv',
      size: 10,
    },
  ],
  rawKey: 'raw/k1',
  ...overrides,
});

async function setup() {
  const store = new MemoryMailStore();
  for (const [tenantId, mailboxId, address] of [
    ['A', 'mA', 'team@a.example.com'],
    ['A', 'mA2', 'ops@a.example.com'],
    ['B', 'mB', 'team@b.example.com'],
  ] as const) {
    await store.putTenant({ tenantId, name: `Tenant ${tenantId}`, createdAt: 'x' });
    await store.putMailbox({ tenantId, mailboxId, address, name: address, aliases: [] });
  }
  for (const [tenantId, domain] of [
    ['A', 'a.example.com'],
    ['B', 'b.example.com'],
  ] as const) {
    await store.claimDomain({ tenantId, domain, status: 'verified', createdAt: 'x' });
  }
  await store.putMember({
    tenantId: 'A',
    userId: 'owner',
    email: 'owner@x',
    role: 'owner',
    mailboxIds: [],
  });
  await store.putMember({
    tenantId: 'A',
    userId: 'admin',
    email: 'admin@x',
    role: 'admin',
    mailboxIds: [],
  });
  await store.putMember({
    tenantId: 'A',
    userId: 'member',
    email: 'member@x',
    role: 'member',
    mailboxIds: ['mA'],
  });
  await store.putMember({
    tenantId: 'B',
    userId: 'bob',
    email: 'bob@x',
    role: 'owner',
    mailboxIds: [],
  });
  await store.putMessage(message());
  await store.touchThread(message());
  await store.putMessage(
    message({ tenantId: 'B', mailboxId: 'mB', messageKey: 'kB', rawKey: 'raw/kB' }),
  );

  const sent: Array<{ destination: string[] }> = [];
  const searches: SearchRequest[] = [];
  const hits: SearchHit[] = [];
  const provisioned: string[] = [];
  let counter = 0;
  const deps: ApiDeps = {
    store,
    authenticate: (c) => {
      const userId = c.req.header('x-user');
      return userId ? { userId, email: `${userId}@x` } : undefined;
    },
    directory: { invite: async (email) => ({ userId: `u-${email}`, created: true }) },
    provisioner: {
      provision: async (domain) => {
        provisioned.push(domain);
        return {
          records: [{ type: 'TXT', name: domain, value: 'v' }],
          managed: domain.endsWith('.a.example.com'),
        };
      },
      isVerified: async () => true,
    },
    files: {
      getObject: async (key) =>
        key === 'raw/kB'
          ? eml('reply.eml')
          : key === 'raw/html'
            ? eml('html-inline-image.eml')
            : eml('japanese-attachment.eml'),
      presignDownload: async (key) => `https://files.example/${key}`,
    },
    sender: { sendRaw: async (_raw, destination) => (sent.push({ destination }), 'ses-1') },
    sentStorage: { putSent: async () => {} },
    searchClient: { search: async (request) => (searches.push(request), hits) },
    newId: () => `id${++counter}`,
    now: () => new Date('2026-12-02T00:00:00.000Z'),
  };
  const app = createApp(deps);
  const call = (user: string | undefined, method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        ...(user ? { 'x-user': user } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }) as Promise<TestResponse>;
  return { store, call, sent, provisioned, searches, hits };
}

const msgPath = (
  tenant: string,
  mailbox: string,
  id = messageId('2026-12-01T00:00:00.000Z', 'k1'),
) => `/api/tenants/${tenant}/mailboxes/${mailbox}/messages/${encodeURIComponent(id)}`;

describe('authentication', () => {
  it('refuses a request without a user', async () => {
    const { call } = await setup();
    expect((await call(undefined, 'GET', '/api/me')).status).toBe(401);
  });

  it('does not let a browser cache the answer', async () => {
    const { call } = await setup();
    expect((await call('owner', 'GET', '/api/me')).headers.get('cache-control')).toBe('no-store');
  });
});

describe('me', () => {
  it('lists the tenants and mailboxes the user may open', async () => {
    const { call } = await setup();
    const owner = await (await call('owner', 'GET', '/api/me')).json();
    expect(owner.tenants).toHaveLength(1);
    expect(owner.tenants[0].mailboxes.map((m: { id: string }) => m.id).toSorted()).toEqual([
      'mA',
      'mA2',
    ]);
    const member = await (await call('member', 'GET', '/api/me')).json();
    expect(member.tenants[0].mailboxes.map((m: { id: string }) => m.id)).toEqual(['mA']);
  });
});

describe('tenant isolation', () => {
  it('hides another tenant, as if it did not exist', async () => {
    const { call } = await setup();
    for (const path of [
      '/api/tenants/B/mailboxes',
      '/api/tenants/B/mailboxes/mB/messages',
      '/api/tenants/B/domains',
      '/api/tenants/nope/mailboxes',
    ]) {
      expect((await call('owner', 'GET', path)).status).toBe(404);
    }
  });

  it("does not open another tenant's mailbox through one's own tenant path", async () => {
    const { call } = await setup();
    expect((await call('owner', 'GET', '/api/tenants/A/mailboxes/mB/messages')).status).toBe(404);
    expect((await call('owner', 'GET', msgPath('A', 'mB'))).status).toBe(404);
  });

  it('keeps a member to the mailboxes granted', async () => {
    const { call } = await setup();
    expect((await call('member', 'GET', '/api/tenants/A/mailboxes/mA/messages')).status).toBe(200);
    expect((await call('member', 'GET', '/api/tenants/A/mailboxes/mA2/messages')).status).toBe(404);
    expect((await call('admin', 'GET', '/api/tenants/A/mailboxes/mA2/messages')).status).toBe(200);
  });
});

describe('messages', () => {
  it('lists a folder', async () => {
    const { call } = await setup();
    const body = await (
      await call('owner', 'GET', '/api/tenants/A/mailboxes/mA/messages?folder=inbox')
    ).json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      subject: '請求書のご送付',
      read: false,
      hasAttachments: true,
    });
    expect(
      (await call('owner', 'GET', '/api/tenants/A/mailboxes/mA/messages?folder=bogus')).status,
    ).toBe(422);
  });

  it('reads the body from the raw mail', async () => {
    const { call } = await setup();
    const body = await (await call('owner', 'GET', msgPath('A', 'mA'))).json();
    expect(body.text).toContain('先月分の請求書');
    expect(body.attachments).toEqual([
      { index: 0, filename: 'invoice.csv', contentType: 'text/csv', size: 10 },
    ]);
  });

  it("marks as read and keeps the thread's unread count", async () => {
    const { call, store } = await setup();
    const response = await call('owner', 'PATCH', msgPath('A', 'mA'), {
      read: true,
      starred: true,
    });
    expect(await response.json()).toMatchObject({ read: true, starred: true });
    expect((await store.getThread('mA', 'th1'))?.unread).toBe(0);
  });

  it('moves a message to the trash', async () => {
    const { call } = await setup();
    await call('owner', 'PATCH', msgPath('A', 'mA'), { folder: 'trash' });
    const trash = await (
      await call('owner', 'GET', '/api/tenants/A/mailboxes/mA/messages?folder=trash')
    ).json();
    expect(trash.items).toHaveLength(1);
  });

  it('rejects a bad patch', async () => {
    const { call } = await setup();
    expect((await call('owner', 'PATCH', msgPath('A', 'mA'), { folder: 'elsewhere' })).status).toBe(
      422,
    );
  });

  it('gives a short-lived link for an attachment of the mailbox', async () => {
    const { call, store } = await setup();
    const ok = await (await call('owner', 'GET', `${msgPath('A', 'mA')}/attachments/0`)).json();
    expect(ok.url).toBe('https://files.example/attachments/A/mA/k1/0-invoice.csv');
    expect((await call('owner', 'GET', `${msgPath('A', 'mA')}/attachments/9`)).status).toBe(404);

    // A record pointing outside the mailbox's own prefix is never signed.
    await store.putMessage(
      message({
        messageKey: 'evil',
        attachments: [
          { key: 'attachments/B/mB/k/0-x', filename: 'x', contentType: 'a/b', size: 1 },
        ],
      }),
    );
    const evil = msgPath('A', 'mA', messageId('2026-12-01T00:00:00.000Z', 'evil'));
    expect((await call('owner', 'GET', `${evil}/attachments/0`)).status).toBe(404);
  });
});

describe('HTML mail', () => {
  it('shows pictures embedded with cid: (as data URIs), and leaves remote ones alone', async () => {
    const { call, store } = await setup();
    await store.putMessage(message({ messageKey: 'html', rawKey: 'raw/html' }));
    const id = messageId('2026-12-01T00:00:00.000Z', 'html');
    // The fake bucket serves this fixture for the key `raw/html`.
    const response = await call('owner', 'GET', msgPath('A', 'mA', id));
    const body = await response.json();
    expect(body.html).toContain('<h1');
    expect(body.html).toContain('src="data:image/png;base64,');
    expect(body.html).not.toContain('cid:');
    // Remote images stay as they are: the viewer's policy is what blocks them.
    expect(body.html).toContain('https://tracker.example/p.gif');
    expect(body.subject).toBeTruthy();
  });
});

describe('sending', () => {
  const body = { to: ['alice@example.org'], subject: 'Hi', text: 'Hello' };

  it("sends from the mailbox's own address", async () => {
    const { call, sent, store } = await setup();
    const response = await call('owner', 'POST', '/api/tenants/A/mailboxes/mA/messages', body);
    expect(response.status).toBe(201);
    expect(sent[0]?.destination).toEqual(['alice@example.org']);
    expect((await store.listMessages('mA', 'sent')).items[0]?.from?.address).toBe(
      'team@a.example.com',
    );
  });

  it('threads a reply with the message it answers', async () => {
    const { call } = await setup();
    const reply = await (
      await call('owner', 'POST', '/api/tenants/A/mailboxes/mA/messages', {
        ...body,
        inReplyTo: messageId('2026-12-01T00:00:00.000Z', 'k1'),
      })
    ).json();
    // The reply joins the thread named after the message it answers.
    expect(reply.threadId).toBe(threadIdOf({ messageId: '<a1@example.org>', references: [] }));
    const thread = await (
      await call('owner', 'GET', `/api/tenants/A/mailboxes/mA/threads/${reply.threadId}`)
    ).json();
    expect(thread.items).toHaveLength(1);
  });

  it('refuses until the domain is verified', async () => {
    const { call, store } = await setup();
    await store.setDomainStatus('A', 'a.example.com', 'pending');
    const response = await call('owner', 'POST', '/api/tenants/A/mailboxes/mA/messages', body);
    expect(response.status).toBe(409);
  });

  it('refuses when every recipient is suppressed', async () => {
    const { call, store } = await setup();
    await store.putSuppression({
      tenantId: 'A',
      address: 'alice@example.org',
      reason: 'bounce',
      at: 'x',
    });
    const response = await call('owner', 'POST', '/api/tenants/A/mailboxes/mA/messages', body);
    expect(response.status).toBe(422);
    expect((await response.json()).error).toBe('all_recipients_suppressed');
  });

  it('refuses an unknown reply target', async () => {
    const { call } = await setup();
    const response = await call('owner', 'POST', '/api/tenants/A/mailboxes/mA/messages', {
      ...body,
      inReplyTo: 'x~y',
    });
    expect(response.status).toBe(422);
  });
});

describe('mailboxes and domains', () => {
  it("lets an admin create a mailbox on the tenant's own domain only", async () => {
    const { call } = await setup();
    const ok = await call('admin', 'POST', '/api/tenants/A/mailboxes', {
      address: 'Sales+x@A.example.com',
      name: 'Sales',
    });
    expect(ok.status).toBe(201);
    expect((await ok.json()).address).toBe('sales@a.example.com');

    const foreign = await call('admin', 'POST', '/api/tenants/A/mailboxes', {
      address: 'sales@b.example.com',
      name: 'x',
    });
    expect(foreign.status).toBe(422);
  });

  it('refuses an address that already has a mailbox, an alias included', async () => {
    const { call } = await setup();
    expect(
      (
        await call('admin', 'POST', '/api/tenants/A/mailboxes', {
          address: 'team@a.example.com',
          name: 'x',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call('admin', 'POST', '/api/tenants/A/mailboxes', {
          address: 'new@a.example.com',
          name: 'x',
          aliases: ['ops@a.example.com'],
        })
      ).status,
    ).toBe(409);
  });

  it('keeps members from creating mailboxes', async () => {
    const { call } = await setup();
    expect(
      (
        await call('member', 'POST', '/api/tenants/A/mailboxes', {
          address: 'x@a.example.com',
          name: 'x',
        })
      ).status,
    ).toBe(403);
  });

  it('claims a domain once, across tenants', async () => {
    const { call, provisioned } = await setup();
    const added = await call('owner', 'POST', '/api/tenants/A/domains', {
      domain: 'team.a.example.com',
    });
    expect(added.status).toBe(201);
    expect(provisioned).toEqual(['team.a.example.com']);
    expect((await added.json()).records).toBeUndefined();

    const taken = await call('bob', 'POST', '/api/tenants/B/domains', {
      domain: 'team.a.example.com',
    });
    expect(taken.status).toBe(409);
    // A domain outside the managed zone comes with the records to add by hand.
    const external = await (
      await call('owner', 'POST', '/api/tenants/A/domains', { domain: 'elsewhere.org' })
    ).json();
    expect(external.records).toHaveLength(1);
  });
});

describe('members', () => {
  it('lets an owner invite an admin, but not an admin', async () => {
    const { call, store } = await setup();
    const ok = await call('owner', 'POST', '/api/tenants/A/members', {
      email: 'New@X.com',
      role: 'admin',
    });
    expect(ok.status).toBe(201);
    expect((await store.getMember('A', 'u-new@x.com'))?.role).toBe('admin');
    const denied = await call('admin', 'POST', '/api/tenants/A/members', {
      email: 'z@x.com',
      role: 'admin',
    });
    expect(denied.status).toBe(403);
    expect(
      (await call('admin', 'POST', '/api/tenants/A/members', { email: 'z@x.com', role: 'member' }))
        .status,
    ).toBe(201);
  });

  it('refuses to grant a mailbox of another tenant', async () => {
    const { call } = await setup();
    const response = await call('owner', 'POST', '/api/tenants/A/members', {
      email: 'z@x.com',
      role: 'member',
      mailboxIds: ['mB'],
    });
    expect(response.status).toBe(422);
  });

  it('keeps the last owner', async () => {
    const { call } = await setup();
    expect((await call('owner', 'DELETE', '/api/tenants/A/members/owner')).status).toBe(409);
    expect((await call('admin', 'DELETE', '/api/tenants/A/members/owner')).status).toBe(403);
    expect((await call('admin', 'DELETE', '/api/tenants/A/members/member')).status).toBe(200);
  });
});

describe('suppressions', () => {
  it("lists and clears the tenant's own entries", async () => {
    const { call, store } = await setup();
    await store.putSuppression({
      tenantId: 'A',
      address: 'gone@example.org',
      reason: 'bounce',
      at: 'x',
    });
    await store.putSuppression({
      tenantId: 'B',
      address: 'other@example.org',
      reason: 'bounce',
      at: 'x',
    });
    const list = await (await call('admin', 'GET', '/api/tenants/A/suppressions')).json();
    expect(list.items.map((entry: { address: string }) => entry.address)).toEqual([
      'gone@example.org',
    ]);
    await call('admin', 'DELETE', '/api/tenants/A/suppressions/gone%40example.org');
    expect(await store.findSuppressed('A', ['gone@example.org'])).toEqual([]);
  });
});

const hit = (messageKey = 'k1', mailboxId = 'mA'): SearchHit => ({
  mailboxId,
  messageKey,
  receivedAt: '2026-12-01T00:00:00.000Z',
  excerpt: '先月分の請求書',
});

describe('search', () => {
  it("searches the tenant's mailboxes and returns the messages as they are now", async () => {
    const { call, searches, hits } = await setup();
    hits.push(hit());
    const response = await call('owner', 'GET', '/api/tenants/A/search?q=%E8%AB%8B%E6%B1%82');
    const body = await response.json();
    expect(searches[0]).toMatchObject({ tenantId: 'A', query: '請求' });
    expect(searches[0]?.mailboxIds.toSorted()).toEqual(['mA', 'mA2']);
    expect(body.items[0]).toMatchObject({
      mailboxId: 'mA',
      excerpt: '先月分の請求書',
      message: { subject: '請求書のご送付' },
    });
  });

  it('limits a member to the mailboxes granted, whatever the query says', async () => {
    const { call, searches } = await setup();
    await call('member', 'GET', '/api/tenants/A/search?q=x');
    expect(searches[0]?.mailboxIds).toEqual(['mA']);
    expect((await call('member', 'GET', '/api/tenants/A/search?q=x&mailboxId=mA2')).status).toBe(
      404,
    );
  });

  it("does not search another tenant's mailbox, even when asked by ID", async () => {
    const { call } = await setup();
    expect((await call('owner', 'GET', '/api/tenants/A/search?q=x&mailboxId=mB')).status).toBe(404);
    expect((await call('owner', 'GET', '/api/tenants/B/search?q=x')).status).toBe(404);
  });

  it('leaves out trash and junk unless the folder is asked for, and mail that no longer exists', async () => {
    const { call, store, hits } = await setup();
    await store.putMessage(message({ messageKey: 'trashed', folder: 'trash' }));
    hits.push(hit('k1'), hit('trashed'), hit('gone'));
    const normal = await (await call('owner', 'GET', '/api/tenants/A/search?q=x')).json();
    expect(normal.items.map((item: { message: { id: string } }) => item.message.id)).toEqual([
      messageId('2026-12-01T00:00:00.000Z', 'k1'),
    ]);
    const trash = await (
      await call('owner', 'GET', '/api/tenants/A/search?q=x&folder=trash')
    ).json();
    expect(trash.items).toHaveLength(1);
  });

  it('refuses an empty or very long query', async () => {
    const { call } = await setup();
    expect((await call('owner', 'GET', '/api/tenants/A/search?q=%20')).status).toBe(422);
    expect((await call('owner', 'GET', `/api/tenants/A/search?q=${'a'.repeat(301)}`)).status).toBe(
      422,
    );
  });

  it('needs a signed-in user', async () => {
    const { call } = await setup();
    expect((await call(undefined, 'GET', '/api/tenants/A/search?q=x')).status).toBe(401);
  });
});

describe('audit log', () => {
  it('records who opened a message and who sent one', async () => {
    const { call, store } = await setup();
    const id = messageId('2026-12-01T00:00:00.000Z', 'k1');
    await call('member', 'GET', `/api/tenants/A/mailboxes/mA/messages/${encodeURIComponent(id)}`);
    const entries = await store.listAudit('A');
    expect(entries[0]).toMatchObject({
      tenantId: 'A',
      userId: 'member',
      email: 'member@x',
      action: 'message.view',
      mailboxId: 'mA',
      target: id,
    });
  });

  it('is read by owners and admins only, and only their own tenant', async () => {
    const { call, store } = await setup();
    await store.putAudit({
      tenantId: 'B',
      at: '2026-12-01T00:00:00.000Z',
      userId: 'x',
      email: 'x@x',
      action: 'message.view',
    });
    await call(
      'owner',
      'GET',
      '/api/tenants/A/mailboxes/mA/messages/' +
        encodeURIComponent(messageId('2026-12-01T00:00:00.000Z', 'k1')),
    );
    const response = await call('owner', 'GET', '/api/tenants/A/audit');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(body)).not.toContain('"x@x"');
    expect(body.items[0]).not.toHaveProperty('tenantId');
    expect((await call('member', 'GET', '/api/tenants/A/audit')).status).toBe(403);
    expect((await call('owner', 'GET', '/api/tenants/B/audit')).status).toBe(404);
  });

  it('does not log a view that was refused', async () => {
    const { call, store } = await setup();
    const id = messageId('2026-12-01T00:00:00.000Z', 'k1');
    // The member has no access to mailbox mA2.
    const response = await call(
      'member',
      'GET',
      `/api/tenants/A/mailboxes/mA2/messages/${encodeURIComponent(id)}`,
    );
    expect(response.status).toBe(404);
    expect(await store.listAudit('A')).toHaveLength(0);
  });

  it('keeps serving when the log cannot be written', async () => {
    const { call, store } = await setup();
    store.putAudit = async () => {
      throw new Error('down');
    };
    const id = messageId('2026-12-01T00:00:00.000Z', 'k1');
    const response = await call(
      'owner',
      'GET',
      `/api/tenants/A/mailboxes/mA/messages/${encodeURIComponent(id)}`,
    );
    expect(response.status).toBe(200);
  });
});
