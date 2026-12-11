import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { callApi } from '../lib/api';
import { personLabel, shortDate } from '../lib/format';
import { keys } from '../lib/queries';

type Props = { tenantId: string; mailboxId: string; folder: string; selected?: string | undefined };

export function MessageList({ tenantId, mailboxId, folder, selected }: Props) {
  const navigate = useNavigate();
  const query = useInfiniteQuery({
    queryKey: keys.messages(tenantId, mailboxId, folder),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      callApi('listMessages', {
        params: { tenantId, mailboxId },
        query: { folder, cursor: pageParam },
      }),
    getNextPageParam: (page) => page.nextCursor,
  });

  if (query.error) return <p className="notice">読み込めませんでした: {String(query.error)}</p>;
  if (!query.data) return <p className="notice">読み込み中…</p>;
  const items = query.data.pages.flatMap((page) => page.items);
  if (items.length === 0) return <p className="notice">メールはありません。</p>;

  return (
    <ul className="message-list">
      {items.map((message) => (
        <li key={message.id}>
          <button
            className={`row${message.read ? '' : ' unread'}${message.id === selected ? ' selected' : ''}`}
            onClick={() =>
              void navigate({
                to: '.',
                search: (previous) => ({ ...previous, m: message.id, compose: undefined }),
              })
            }
          >
            <span className="who">
              {folder === 'sent' ? personLabel(message.to[0]) : personLabel(message.from)}
            </span>
            <span className="when">{shortDate(message.receivedAt)}</span>
            <span className="subject">
              {message.starred ? '★ ' : ''}
              {message.subject || '(件名なし)'}
              {message.hasAttachments ? ' 📎' : ''}
              {message.deliveryStatus &&
              message.deliveryStatus !== 'delivered' &&
              message.deliveryStatus !== 'sending'
                ? ` [${message.deliveryStatus}]`
                : ''}
            </span>
            <span className="snippet">{message.snippet}</span>
          </button>
        </li>
      ))}
      {query.hasNextPage && (
        <li>
          <button
            className="more"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            さらに読み込む
          </button>
        </li>
      )}
    </ul>
  );
}
