import styles from './settings.module.css';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { callApi } from '../../lib/api';

const STATUS = { verified: '検証済み', pending: '検証待ち', failed: '失敗' } as const;

export function DomainsTab({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: ['domains', tenantId],
    queryFn: () => callApi('listDomains', { params: { tenantId } }),
  });
  const [domain, setDomain] = useState('');
  const add = useMutation({
    mutationFn: () =>
      callApi('addDomain', { params: { tenantId }, body: { domain: domain.trim().toLowerCase() } }),
    onSuccess: () => {
      setDomain('');
      void queryClient.invalidateQueries({ queryKey: ['domains', tenantId] });
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate();
  };

  return (
    <section>
      <table>
        <thead>
          <tr>
            <th>ドメイン</th>
            <th>状態</th>
          </tr>
        </thead>
        <tbody>
          {list.data?.items.map((entry) => (
            <tr key={entry.domain}>
              <td>{entry.domain}</td>
              <td>
                <span className={styles.badge} data-status={entry.status}>
                  {STATUS[entry.status]}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form onSubmit={submit} aria-label="ドメインを追加">
        <h2>ドメインを追加</h2>
        <p className="muted">
          管理しているホストゾーンのドメインは、DNS
          レコードを自動で登録します。それ以外は、表示されるレコードを DNS に登録してください。DKIM
          の検証には数分かかります。
        </p>
        <label>
          ドメイン
          <input
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
            placeholder="team.example.com"
            required
          />
        </label>
        {add.error && (
          <p className="warning" role="alert">
            {add.error.message}
          </p>
        )}
        <button type="submit" disabled={add.isPending}>
          追加
        </button>
      </form>
      {add.data?.records && (
        <div className="records">
          <h3>DNS に登録するレコード({add.data.domain})</h3>
          <table>
            <thead>
              <tr>
                <th>種類</th>
                <th>名前</th>
                <th>値</th>
              </tr>
            </thead>
            <tbody>
              {add.data.records.map((record) => (
                <tr key={`${record.type}${record.name}${record.value}`}>
                  <td>{record.type}</td>
                  <td>
                    <code>{record.name}</code>
                  </td>
                  <td>
                    <code>{record.value}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
