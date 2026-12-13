import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { callApi } from '../lib/api';
import { personLabel, shortDate } from '../lib/format';
import { keys } from '../lib/queries';

type Props = { tenantId: string; q: string; selected?: string | undefined };

/** Search runs across the whole tenant (the mailboxes this user may read), not one mailbox. */
export function SearchResults({ tenantId, q, selected }: Props) {
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: keys.search(tenantId, q),
    queryFn: () => callApi('search', { params: { tenantId }, query: { q } }),
  });

  if (query.error) return <p className="notice">検索できませんでした: {String(query.error)}</p>;
  if (!query.data) return <p className="notice">検索中…</p>;
  if (query.data.items.length === 0) return <p className="notice">見つかりませんでした。</p>;

  return (
    <ul className="message-list">
      {query.data.items.map(({ message, mailboxId, excerpt }) => (
        <li key={`${mailboxId}/${message.id}`}>
          <button
            className={`row${message.id === selected ? ' selected' : ''}`}
            onClick={() =>
              void navigate({
                to: '/t/$tenantId/m/$mailboxId/$folder',
                params: { tenantId, mailboxId, folder: message.folder },
                search: { m: message.id, q },
              })
            }
          >
            <span className="who">{personLabel(message.from)}</span>
            <span className="when">{shortDate(message.receivedAt)}</span>
            <span className="subject">
              {message.subject || '(件名なし)'}
              {message.hasAttachments ? ' 📎' : ''}
            </span>
            <span className="snippet">{excerpt}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
