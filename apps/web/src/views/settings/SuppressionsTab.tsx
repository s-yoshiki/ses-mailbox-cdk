import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { callApi } from '../../lib/api';
import { ConfirmAction } from './ConfirmAction';

const REASONS = { bounce: 'バウンス', complaint: '苦情', manual: '手動' } as const;

export function SuppressionsTab({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: ['suppressions', tenantId],
    queryFn: () => callApi('listSuppressions', { params: { tenantId } }),
  });
  const remove = useMutation({
    mutationFn: (address: string) =>
      callApi('removeSuppression', { params: { tenantId, address } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['suppressions', tenantId] }),
  });

  return (
    <section>
      <p className="muted">
        送信してバウンスした宛先や、苦情が届いた宛先には、以降は送信されません。原因が解消したと分かっている宛先だけ解除してください。
      </p>
      {list.data?.items.length === 0 && <p className="notice">送信停止中の宛先はありません。</p>}
      <table>
        <tbody>
          {list.data?.items.map((entry) => (
            <tr key={entry.address}>
              <td>{entry.address}</td>
              <td>{REASONS[entry.reason]}</td>
              <td>{new Date(entry.at).toLocaleString('ja-JP')}</td>
              <td>
                <ConfirmAction
                  label="解除"
                  title="送信停止を解除しますか?"
                  description={`${entry.address} に再びメールを送信できるようになります。原因が解消していることを確認してください。`}
                  onConfirm={() => remove.mutate(entry.address)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
