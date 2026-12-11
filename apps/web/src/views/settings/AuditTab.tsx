import { useQuery } from '@tanstack/react-query';
import { callApi } from '../../lib/api';

const ACTIONS = {
  'message.view': 'メールを開いた',
  'message.update': 'メールを移動した',
  'message.send': 'メールを送信した',
  'attachment.download': '添付をダウンロードした',
  'mailbox.create': 'メールボックスを作成した',
  'domain.add': 'ドメインを追加した',
  'member.invite': 'メンバーを招待した',
  'member.remove': 'メンバーを外した',
  'suppression.remove': '送信停止を解除した',
} as const;

export function AuditTab({ tenantId }: { tenantId: string }) {
  const list = useQuery({
    queryKey: ['audit', tenantId],
    queryFn: () => callApi('listAudit', { params: { tenantId }, query: { limit: '200' } }),
  });
  return (
    <section>
      <p className="muted">
        誰がいつ何をしたかの記録です(新しい順、最大 200 件)。1 年で自動的に消えます。
      </p>
      {list.error && <p className="notice">読み込めませんでした: {String(list.error)}</p>}
      {list.data?.items.length === 0 && <p className="notice">記録はまだありません。</p>}
      <table>
        <tbody>
          {list.data?.items.map((entry) => (
            <tr key={`${entry.at}/${entry.userId}/${entry.action}/${entry.target ?? ''}`}>
              <td>{new Date(entry.at).toLocaleString('ja-JP')}</td>
              <td>{entry.email}</td>
              <td>{ACTIONS[entry.action]}</td>
              <td>{entry.target ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
