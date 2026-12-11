import { ENDPOINTS } from '@repo/api-contract';
import { domainOf, normalizeAddress } from '@repo/mail-core';
import type { MailboxRecord } from '@repo/mail-store';
import type { Hono } from 'hono';
import { audit, requireAdmin, requireMember, requireUser } from './access';
import type { ApiDeps } from './deps';
import { ApiError } from './errors';
import { readBody } from './validate';

const mailboxView = (mailbox: MailboxRecord) => ({
  id: mailbox.mailboxId,
  address: mailbox.address,
  name: mailbox.name,
  aliases: mailbox.aliases,
});

/** `*@domain` is a catch-all; anything else is an address. Returns the domain part either way. */
const aliasDomain = (alias: string) => domainOf(alias.toLowerCase());

export function tenantRoutes(app: Hono, deps: ApiDeps) {
  const { store } = deps;

  app.get(ENDPOINTS.me.path, async (c) => {
    const user = requireUser(deps, c);
    const memberships = await store.listMembershipsOfUser(user.userId);
    const tenants = [];
    for (const member of memberships) {
      const tenant = await store.getTenant(member.tenantId);
      if (!tenant) continue;
      const mailboxes = (await store.listMailboxes(member.tenantId)).filter(
        (mailbox) => member.role !== 'member' || member.mailboxIds.includes(mailbox.mailboxId),
      );
      tenants.push({
        tenantId: tenant.tenantId,
        name: tenant.name,
        role: member.role,
        mailboxes: mailboxes.map(mailboxView),
      });
    }
    return c.json({ userId: user.userId, ...(user.email ? { email: user.email } : {}), tenants });
  });

  app.get(ENDPOINTS.listMailboxes.path, async (c) => {
    const { member } = await requireMember(deps, c, c.req.param('tenantId'));
    const mailboxes = (await store.listMailboxes(member.tenantId)).filter(
      (mailbox) => member.role !== 'member' || member.mailboxIds.includes(mailbox.mailboxId),
    );
    return c.json({ items: mailboxes.map(mailboxView) });
  });

  app.post(ENDPOINTS.createMailbox.path, async (c) => {
    const { user, member } = await requireAdmin(deps, c, c.req.param('tenantId'));
    const body = await readBody(c, ENDPOINTS.createMailbox.request);
    const address = normalizeAddress(body.address);
    const aliases = body.aliases.map((alias) => alias.trim().toLowerCase());

    // Every address of the mailbox must be on a domain the tenant owns.
    for (const entry of [address, ...aliases]) {
      if ((await store.findDomainOwner(aliasDomain(entry))) !== member.tenantId) {
        throw new ApiError(
          422,
          'domain_not_owned',
          `${aliasDomain(entry)} is not a domain of this tenant`,
        );
      }
    }
    for (const entry of [address, ...aliases]) {
      if (await store.resolveAddress([entry])) {
        throw new ApiError(409, 'address_taken', `${entry} already has a mailbox`);
      }
    }
    const mailbox: MailboxRecord = {
      tenantId: member.tenantId,
      mailboxId: deps.newId(),
      address,
      name: body.name,
      aliases,
    };
    await store.putMailbox(mailbox);
    await audit(deps, user, member.tenantId, 'mailbox.create', { target: address });
    return c.json(mailboxView(mailbox), 201);
  });

  app.get(ENDPOINTS.listDomains.path, async (c) => {
    const { member } = await requireMember(deps, c, c.req.param('tenantId'));
    const items = [];
    for (const record of await store.listDomains(member.tenantId)) {
      let { status } = record;
      if (status === 'pending' && (await deps.provisioner.isVerified(record.domain))) {
        status = 'verified';
        await store.setDomainStatus(member.tenantId, record.domain, status);
      }
      items.push({ domain: record.domain, status });
    }
    return c.json({ items });
  });

  app.post(ENDPOINTS.addDomain.path, async (c) => {
    const { user, member } = await requireAdmin(deps, c, c.req.param('tenantId'));
    const { domain } = await readBody(c, ENDPOINTS.addDomain.request);
    const claimed = await store.claimDomain({
      tenantId: member.tenantId,
      domain,
      status: 'pending',
      createdAt: (deps.now?.() ?? new Date()).toISOString(),
    });
    if (!claimed) throw new ApiError(409, 'domain_taken', `${domain} already belongs to a tenant`);
    await audit(deps, user, member.tenantId, 'domain.add', { target: domain });
    const { records, managed } = await deps.provisioner.provision(domain);
    // A managed domain gets its records right away and only waits for DKIM; others add them by hand.
    return c.json({ domain, status: 'pending' as const, ...(managed ? {} : { records }) }, 201);
  });

  app.get(ENDPOINTS.listMembers.path, async (c) => {
    const { member } = await requireAdmin(deps, c, c.req.param('tenantId'));
    const members = await store.listMembers(member.tenantId);
    return c.json({
      items: members.map(({ userId, email, role, mailboxIds }) => ({
        userId,
        email,
        role,
        mailboxIds,
      })),
    });
  });

  app.post(ENDPOINTS.inviteMember.path, async (c) => {
    const { user, member: caller } = await requireAdmin(deps, c, c.req.param('tenantId'));
    const body = await readBody(c, ENDPOINTS.inviteMember.request);
    // Only an owner makes owners and admins.
    if (body.role !== 'member' && caller.role !== 'owner') throw new ApiError(403, 'forbidden');
    const known = new Set((await store.listMailboxes(caller.tenantId)).map((m) => m.mailboxId));
    if (body.mailboxIds.some((id) => !known.has(id))) {
      throw new ApiError(422, 'unknown_mailbox', 'a mailbox does not belong to this tenant');
    }
    const email = body.email.toLowerCase();
    const { userId } = await deps.directory.invite(email);
    const member = {
      tenantId: caller.tenantId,
      userId,
      email,
      role: body.role,
      mailboxIds: body.mailboxIds,
    };
    await store.putMember(member);
    await audit(deps, user, caller.tenantId, 'member.invite', { target: email });
    return c.json({ userId, email, role: member.role, mailboxIds: member.mailboxIds }, 201);
  });

  app.delete(ENDPOINTS.removeMember.path, async (c) => {
    const { user, member: caller } = await requireAdmin(deps, c, c.req.param('tenantId'));
    const userId = c.req.param('userId');
    const target = await store.getMember(caller.tenantId, userId);
    if (!target) throw new ApiError(404, 'not_found');
    if (target.role === 'owner' && caller.role !== 'owner') throw new ApiError(403, 'forbidden');
    if (target.role === 'owner') {
      const owners = (await store.listMembers(caller.tenantId)).filter((m) => m.role === 'owner');
      if (owners.length === 1) throw new ApiError(409, 'last_owner', 'a tenant needs an owner');
    }
    await store.removeMember(caller.tenantId, userId);
    await audit(deps, user, caller.tenantId, 'member.remove', { target: userId });
    return c.json({ ok: true as const });
  });

  app.get(ENDPOINTS.listSuppressions.path, async (c) => {
    const { member } = await requireAdmin(deps, c, c.req.param('tenantId'));
    return c.json({ items: await store.listSuppressions(member.tenantId) });
  });

  app.get(ENDPOINTS.listAudit.path, async (c) => {
    const { member } = await requireAdmin(deps, c, c.req.param('tenantId'));
    const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 100) || 100, 1), 500);
    const entries = await store.listAudit(member.tenantId, { limit });
    return c.json({ items: entries.map(({ tenantId: _tenant, ...entry }) => entry) });
  });

  app.delete(ENDPOINTS.removeSuppression.path, async (c) => {
    const { user, member } = await requireAdmin(deps, c, c.req.param('tenantId'));
    const address = decodeURIComponent(c.req.param('address')).toLowerCase();
    await store.removeSuppression(member.tenantId, address);
    await audit(deps, user, member.tenantId, 'suppression.remove', { target: address });
    return c.json({ ok: true as const });
  });
}
