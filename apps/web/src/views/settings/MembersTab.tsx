import styles from './settings.module.css';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { callApi } from '../../lib/api';
import { ConfirmAction } from './ConfirmAction';

const ROLES = { owner: 'オーナー', admin: '管理者', member: 'メンバー' } as const;

export function MembersTab({ tenantId, isOwner }: { tenantId: string; isOwner: boolean }) {
  const queryClient = useQueryClient();
  const members = useQuery({
    queryKey: ['members', tenantId],
    queryFn: () => callApi('listMembers', { params: { tenantId } }),
  });
  const mailboxes = useQuery({
    queryKey: ['mailboxes', tenantId],
    queryFn: () => callApi('listMailboxes', { params: { tenantId } }),
  });
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<keyof typeof ROLES>('member');
  const [granted, setGranted] = useState<string[]>([]);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['members', tenantId] });

  const invite = useMutation({
    mutationFn: () =>
      callApi('inviteMember', {
        params: { tenantId },
        body: { email, role, mailboxIds: role === 'member' ? granted : [] },
      }),
    onSuccess: () => {
      setEmail('');
      setGranted([]);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (userId: string) => callApi('removeMember', { params: { tenantId, userId } }),
    onSuccess: () => void refresh(),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    invite.mutate();
  };

  return (
    <section>
      <table>
        <thead>
          <tr>
            <th>メール</th>
            <th>権限</th>
            <th>開けるメールボックス</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {members.data?.items.map((member) => (
            <tr key={member.userId}>
              <td>{member.email}</td>
              <td>
                <span className={styles.badge} data-status={member.role}>
                  {ROLES[member.role]}
                </span>
              </td>
              <td>
                {member.role === 'member'
                  ? member.mailboxIds
                      .map(
                        (id) =>
                          mailboxes.data?.items.find((mailbox) => mailbox.id === id)?.address ?? id,
                      )
                      .join(', ') || '—'
                  : 'すべて'}
              </td>
              <td>
                <ConfirmAction
                  label="外す"
                  title="メンバーを外しますか?"
                  description={`${member.email} はこのテナントのメールボックスにアクセスできなくなります。`}
                  onConfirm={() => remove.mutate(member.userId)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {remove.error && (
        <p className="warning" role="alert">
          {remove.error.message}
        </p>
      )}
      <form onSubmit={submit} aria-label="メンバーを招待">
        <h2>メンバーを招待</h2>
        <p className="muted">
          招待メールが届きます。初回のサインインで認証アプリの登録が必要です。
        </p>
        <label>
          メールアドレス
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </label>
        <label>
          権限
          <select
            value={role}
            onChange={(event) => setRole(event.target.value as keyof typeof ROLES)}
          >
            <option value="member">メンバー</option>
            {isOwner && <option value="admin">管理者</option>}
            {isOwner && <option value="owner">オーナー</option>}
          </select>
        </label>
        {role === 'member' && (
          <fieldset>
            <legend>開けるメールボックス</legend>
            {mailboxes.data?.items.map((mailbox) => (
              <label key={mailbox.id} className="check">
                <input
                  type="checkbox"
                  checked={granted.includes(mailbox.id)}
                  onChange={(event) =>
                    setGranted((current) =>
                      event.target.checked
                        ? [...current, mailbox.id]
                        : current.filter((id) => id !== mailbox.id),
                    )
                  }
                />
                {mailbox.address}
              </label>
            ))}
          </fieldset>
        )}
        {invite.error && (
          <p className="warning" role="alert">
            {invite.error.message}
          </p>
        )}
        <button type="submit" disabled={invite.isPending}>
          招待する
        </button>
      </form>
    </section>
  );
}
