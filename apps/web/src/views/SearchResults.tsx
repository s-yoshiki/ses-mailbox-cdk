import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { callApi } from '../lib/api';
import { keys } from '../lib/queries';
import { MessageRow, ListSkeleton } from './MessageRow';
import styles from './mail.module.css';

type Props = { tenantId: string; q: string; selected?: string | undefined };

/** Search runs across the whole tenant (the mailboxes this user may read), not one mailbox. */
export function SearchResults({ tenantId, q, selected }: Props) {
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: keys.search(tenantId, q),
    queryFn: () => callApi('search', { params: { tenantId }, query: { q } }),
  });

  if (query.error) return <p className="notice">検索できませんでした: {String(query.error)}</p>;
  if (!query.data) return <ListSkeleton />;
  if (query.data.items.length === 0) return <p className="notice">見つかりませんでした。</p>;

  return (
    <ul className={styles.list}>
      {query.data.items.map(({ message, mailboxId, excerpt }) => (
        <li key={`${mailboxId}/${message.id}`}>
          <MessageRow
            message={message}
            selected={message.id === selected}
            snippet={excerpt}
            onClick={() =>
              void navigate({
                to: '/t/$tenantId/m/$mailboxId/$folder',
                params: { tenantId, mailboxId, folder: message.folder },
                search: { m: message.id, q },
              })
            }
          />
        </li>
      ))}
    </ul>
  );
}
