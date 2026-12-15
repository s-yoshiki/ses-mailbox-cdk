import type { Folder } from '@repo/api-contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  Mail,
  ShieldAlert,
  Reply,
  Star,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { useEffect } from 'react';
import { callApi } from '../lib/api';
import { formatSize, personLabel } from '../lib/format';
import { MAIL_SANDBOX, mailDocument } from '../lib/html';
import { keys } from '../lib/queries';
import styles from './mail.module.css';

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
      void queryClient.invalidateQueries({ queryKey: ['search', tenantId] });
      void queryClient.invalidateQueries({ queryKey: keys.message(tenantId, mailboxId, id) });
    },
  });
  const unread = message !== undefined && !message.read;
  useEffect(() => {
    if (unread)
      patch.mutate({ read: true }); /* eslint-disable-next-line react-hooks/exhaustive-deps */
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
    <article className={styles.message}>
      <header className={styles.readingHeader}>
        <div className={styles.messageTitleRow}>
          <h2>{message.subject || '(件名なし)'}</h2>
          <div className={styles.headerTools}>
            <button
              title="未読にする"
              aria-label="未読にする"
              onClick={() =>
                patch.mutate(
                  { read: false },
                  {
                    onSuccess: () =>
                      void navigate({ to: '.', search: (prev) => ({ ...prev, m: undefined }) }),
                  },
                )
              }
            >
              <Mail size={17} />
            </button>
            <button
              title={message.starred ? 'スターを外す' : 'スターを付ける'}
              aria-label={message.starred ? 'スターを外す' : 'スターを付ける'}
              onClick={() => patch.mutate({ starred: !message.starred })}
            >
              <Star size={17} fill={message.starred ? 'currentColor' : 'none'} />
            </button>
            {folder !== 'archive' && (
              <button title="アーカイブ" aria-label="アーカイブ" onClick={() => move('archive')}>
                <Archive size={17} />
              </button>
            )}
            {folder === 'trash' || folder === 'junk' ? (
              <button title="受信箱へ戻す" aria-label="受信箱へ戻す" onClick={() => move('inbox')}>
                <ArrowLeft size={17} />
              </button>
            ) : (
              <button title="削除" aria-label="削除" onClick={() => move('trash')}>
                <Trash2 size={17} />
              </button>
            )}
            {folder !== 'junk' && (
              <button title="迷惑メール" aria-label="迷惑メール" onClick={() => move('junk')}>
                <ShieldAlert size={17} />
              </button>
            )}
          </div>
        </div>
        <div className={styles.senderBlock}>
          <span className={styles.avatarLarge}>
            {(message.from?.name || message.from?.address || '?').slice(0, 1).toUpperCase()}
          </span>
          <div className={styles.senderDetails}>
            <div className={styles.senderLine}>
              <strong>{personLabel(message.from)}</strong>
              <span className="muted">&lt;{message.from?.address}&gt;</span>
            </div>
            <div className={styles.recipientLine}>
              宛先: {message.to.map((person) => person.address).join(', ')}
              {message.cc.length > 0 &&
                ` · Cc: ${message.cc.map((person) => person.address).join(', ')}`}
            </div>
          </div>
          <time className={styles.messageDate}>
            {new Date(message.receivedAt).toLocaleString('ja-JP')}
          </time>
          <button
            className={styles.replyIcon}
            title="返信"
            aria-label="返信"
            onClick={() =>
              void navigate({ to: '.', search: (previous) => ({ ...previous, compose: 'reply' }) })
            }
          >
            <Reply size={17} />
          </button>
        </div>
        {suspicious && (
          <p className={`warning ${styles.authWarning}`} role="alert">
            <TriangleAlert size={17} />
            送信元の認証に失敗しています (SPF / DKIM / DMARC)。なりすましの可能性があります。
          </p>
        )}
        {message.attachments.length > 0 && (
          <div className={styles.attachments}>
            {message.attachments.map((attachment) => (
              <button
                className={styles.attachment}
                key={attachment.index}
                onClick={() => download.mutate(attachment.index)}
                disabled={download.isPending}
              >
                <ArrowUpRight size={16} />
                <span>
                  <strong>{attachment.filename}</strong>
                  <small>{formatSize(attachment.size)}</small>
                </span>
              </button>
            ))}
          </div>
        )}
      </header>

      {(patch.error || download.error) && (
        <p className="warning" role="alert">
          {(patch.error ?? download.error)?.message}
        </p>
      )}
      <div className={styles.bodyWrap}>
        {message.html ? (
          <iframe
            title="メール本文"
            className={styles.bodyHtml}
            sandbox={MAIL_SANDBOX}
            srcDoc={mailDocument(message.html)}
          />
        ) : (
          <pre className={styles.bodyText}>{message.text}</pre>
        )}
      </div>

      {thread.data && thread.data.items.length > 1 && (
        <details className={styles.thread}>
          <summary>このスレッド ({thread.data.items.length} 通)</summary>
          <ul>
            {thread.data.items.map((entry) => (
              <li key={entry.id}>
                <button
                  className={entry.id === id ? styles.threadCurrent : ''}
                  onClick={() =>
                    void navigate({ to: '.', search: (previous) => ({ ...previous, m: entry.id }) })
                  }
                >
                  <span className={styles.threadSender}>{personLabel(entry.from)}</span>
                  <time>{new Date(entry.receivedAt).toLocaleString('ja-JP')}</time>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
