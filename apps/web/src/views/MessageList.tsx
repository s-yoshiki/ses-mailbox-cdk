import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { callApi } from '../lib/api';
import { keys } from '../lib/queries';
import { MessageRow, ListSkeleton } from './MessageRow';
import styles from './mail.module.css';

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
  if (!query.data) return <ListSkeleton />;
  const items = query.data.pages.flatMap((page) => page.items);
  if (items.length === 0) return <p className="notice">メールはありません。</p>;

  return (
    <ul className={styles.list}>
      {items.map((message) => (
        <li key={message.id}>
          <MessageRow
            message={message}
            selected={message.id === selected}
            sender={folder === 'sent' ? message.to[0] : message.from}
            onClick={() =>
              void navigate({
                to: '.',
                search: (previous) => ({ ...previous, m: message.id, compose: undefined }),
              })
            }
          />
        </li>
      ))}
      {query.hasNextPage && (
        <li>
          <button
            className={styles.more}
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
