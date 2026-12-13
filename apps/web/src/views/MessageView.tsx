import type { Folder } from '@repo/api-contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { callApi } from '../lib/api';
import { formatSize, personLabel } from '../lib/format';
import { MAIL_SANDBOX, mailDocument } from '../lib/html';
import { keys } from '../lib/queries';

type Props = { tenantId: string; mailboxId: string; id: string; folder: string };

export function MessageView({ tenantId, mailboxId, id, folder }: Props) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const params = { tenantId, mailboxId, id };
  const query = useQuery({
    queryKey: keys.message(tenantId, mailboxId, id),
    queryFn: () => callApi('getMessage', { params }),
  });
  const message = query.data;

  const invalidateLists = () =>
    queryClient.invalidateQueries({ queryKey: ['messages', tenantId, mailboxId] });
  const patch = useMutation({
    mutationFn: (body: { read?: boolean; starred?: boolean; folder?: Folder }) =>
      callApi('patchMessage', { params, body }),
    onSuccess: () => {
      void invalidateLists();
      void queryClient.invalidateQueries({ queryKey: keys.message(tenantId, mailboxId, id) });
    },
  });

  // Opening a message reads it.
  const unread = message !== undefined && !message.read;
  useEffect(() => {
    if (unread) patch.mutate({ read: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread, id]);

  const thread = useQuery({
    queryKey: keys.thread(tenantId, mailboxId, message?.threadId ?? ''),
    queryFn: () =>
      callApi('getThread', { params: { tenantId, mailboxId, threadId: message!.threadId } }),
    enabled: message !== undefined,
  });

  const download = useMutation({
    mutationFn: async (index: number) => {
      const { url } = await callApi('attachmentUrl', {
        params: { ...params, index: String(index) },
      });
      window.open(url, '_blank', 'noopener');
    },
  });

  if (query.error) return <p className="notice">読み込めませんでした: {String(query.error)}</p>;
  if (!message) return <p className="notice">読み込み中…</p>;

  const move = (target: Folder) =>
    patch.mutate(
      { folder: target },
      {
        onSuccess: () =>
          void navigate({ to: '.', search: (previous) => ({ ...previous, m: undefined }) }),
      },
    );
  const flags = message.verdicts;
  const suspicious =
    flags && (flags.dmarc === 'FAIL' || flags.spf === 'FAIL' || flags.dkim === 'FAIL');

  return (
    <article className="message">
      <header>
        <h2>{message.subject || '(件名なし)'}</h2>
        <p>
          <strong>{personLabel(message.from)}</strong>{' '}
          <span className="muted">&lt;{message.from?.address}&gt;</span>
        </p>
        <p className="muted">
          宛先: {message.to.map((person) => person.address).join(', ')}
          {message.cc.length > 0 &&
            ` / Cc: ${message.cc.map((person) => person.address).join(', ')}`}
          {' · '}
          {new Date(message.receivedAt).toLocaleString('ja-JP')}
        </p>
        {suspicious && (
          <p className="warning" role="alert">
            送信元の認証に失敗しています(SPF / DKIM / DMARC)。なりすましの可能性があります。
          </p>
        )}
        <div className="actions">
          <button
            onClick={() =>
              void navigate({ to: '.', search: (previous) => ({ ...previous, compose: 'reply' }) })
            }
          >
            返信
          </button>
          <button onClick={() => patch.mutate({ starred: !message.starred })}>
            {message.starred ? '★ 外す' : '☆ スター'}
          </button>
          <button onClick={() => patch.mutate({ read: false })}>未読にする</button>
          {folder !== 'archive' && <button onClick={() => move('archive')}>アーカイブ</button>}
          {folder !== 'junk' && <button onClick={() => move('junk')}>迷惑メール</button>}
          {folder === 'trash' || folder === 'junk' ? (
            <button onClick={() => move('inbox')}>受信箱へ戻す</button>
          ) : (
            <button onClick={() => move('trash')}>削除</button>
          )}
        </div>
      </header>

      {message.html ? (
        <iframe
          title="メール本文"
          className="body-html"
          sandbox={MAIL_SANDBOX}
          srcDoc={mailDocument(message.html)}
        />
      ) : (
        <pre className="body-text">{message.text}</pre>
      )}

      {message.attachments.length > 0 && (
        <ul className="attachments">
          {message.attachments.map((attachment) => (
            <li key={attachment.index}>
              <button
                onClick={() => download.mutate(attachment.index)}
                disabled={download.isPending}
              >
                📎 {attachment.filename}{' '}
                <span className="muted">({formatSize(attachment.size)})</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {thread.data && thread.data.items.length > 1 && (
        <section className="thread">
          <h3>このスレッド({thread.data.items.length} 通)</h3>
          <ul>
            {thread.data.items.map((entry) => (
              <li key={entry.id}>
                <button
                  className={entry.id === id ? 'selected' : undefined}
                  onClick={() =>
                    void navigate({ to: '.', search: (previous) => ({ ...previous, m: entry.id }) })
                  }
                >
                  {personLabel(entry.from)} — {new Date(entry.receivedAt).toLocaleString('ja-JP')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
