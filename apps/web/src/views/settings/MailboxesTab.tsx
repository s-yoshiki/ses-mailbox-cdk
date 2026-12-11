import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { callApi } from '../../lib/api';
import { parseAddressList } from '../../lib/addresses';

export function MailboxesTab({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: ['mailboxes', tenantId],
    queryFn: () => callApi('listMailboxes', { params: { tenantId } }),
  });
  const [address, setAddress] = useState('');
  const [name, setName] = useState('');
  const [aliases, setAliases] = useState('');
  const create = useMutation({
    mutationFn: () =>
      callApi('createMailbox', {
        params: { tenantId },
        body: { address, name, aliases: parseAddressList(aliases) },
      }),
    onSuccess: () => {
      setAddress('');
      setName('');
      setAliases('');
      void queryClient.invalidateQueries({ queryKey: ['mailboxes', tenantId] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate();
  };

  return (
    <section>
      <table>
        <thead>
          <tr>
            <th>名前</th>
            <th>アドレス</th>
            <th>エイリアス</th>
          </tr>
        </thead>
        <tbody>
          {list.data?.items.map((mailbox) => (
            <tr key={mailbox.id}>
              <td>{mailbox.name}</td>
              <td>{mailbox.address}</td>
              <td>{mailbox.aliases.join(', ') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form onSubmit={submit} aria-label="メールボックスを作る">
        <h2>メールボックスを作る</h2>
        <p className="muted">
          アドレスはこのテナントのドメインでなければなりません。<code>*@ドメイン</code>{' '}
          をエイリアスにすると、そのドメイン宛のメールをすべて受け取ります(キャッチオール)。
        </p>
        <label>
          アドレス
          <input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="support@mail.example.com"
            required
          />
        </label>
        <label>
          名前
          <input value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label>
          エイリアス
          <input
            value={aliases}
            onChange={(event) => setAliases(event.target.value)}
            placeholder="info@mail.example.com, *@mail.example.com"
          />
        </label>
        {create.error && (
          <p className="warning" role="alert">
            {create.error.message}
          </p>
        )}
        <button type="submit" disabled={create.isPending}>
          作成
        </button>
      </form>
    </section>
  );
}
