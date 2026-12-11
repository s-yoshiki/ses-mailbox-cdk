import type { MailboxRecord, Member } from '@repo/mail-store';
import type { Context } from 'hono';
import type { ApiDeps, AuthenticatedUser } from './deps';
import { ApiError, notFound } from './errors';

export function requireUser(deps: ApiDeps, c: Context): AuthenticatedUser {
  const user = deps.authenticate(c);
  if (!user) throw new ApiError(401, 'unauthenticated');
  return user;
}

/**
 * The caller's membership in the tenant named by the URL. A tenant the caller does not belong to
 * looks the same as one that does not exist, so tenant IDs cannot be probed.
 */
export async function requireMember(
  deps: ApiDeps,
  c: Context,
  tenantId: string,
): Promise<{ user: AuthenticatedUser; member: Member }> {
  const user = requireUser(deps, c);
  const member = await deps.store.getMember(tenantId, user.userId);
  if (!member) throw notFound();
  return { user, member };
}

export async function requireAdmin(deps: ApiDeps, c: Context, tenantId: string) {
  const result = await requireMember(deps, c, tenantId);
  if (result.member.role === 'member') throw new ApiError(403, 'forbidden');
  return result;
}

/** Owners and admins open every mailbox of the tenant; a member only the ones granted. */
const canOpen = (member: Member, mailboxId: string): boolean =>
  member.role !== 'member' || member.mailboxIds.includes(mailboxId);

export async function requireMailbox(
  deps: ApiDeps,
  c: Context,
  tenantId: string,
  mailboxId: string,
): Promise<{ user: AuthenticatedUser; member: Member; mailbox: MailboxRecord }> {
  const { user, member } = await requireMember(deps, c, tenantId);
  const mailbox = await deps.store.getMailbox(tenantId, mailboxId);
  if (!mailbox || !canOpen(member, mailboxId)) throw notFound();
  return { user, member, mailbox };
}
