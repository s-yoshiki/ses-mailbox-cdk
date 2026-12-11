import { useParams, useSearch } from '@tanstack/react-router';
import { Link, useNavigate } from '@tanstack/react-router';
import { useMe } from '../lib/queries';
import { Compose } from './Compose';
import { MessageList } from './MessageList';
import { MessageView } from './MessageView';
import { Sidebar } from './Sidebar';

export function MailboxPage() {
  const { tenantId, mailboxId, folder } = useParams({ strict: false }) as {
    tenantId: string;
    mailboxId: string;
    folder: string;
  };
  const search = useSearch({ strict: false }) as { m?: string; compose?: 'new' | 'reply' };
  const navigate = useNavigate();
  const { data: me, error } = useMe();

  if (error) return <p className="notice">読み込めませんでした: {String(error)}</p>;
  if (!me) return <p className="notice">読み込み中…</p>;

  return (
    <div className={`layout${search.m || search.compose ? ' reading' : ''}`}>
      <Sidebar me={me} tenantId={tenantId} mailboxId={mailboxId} folder={folder} />
      <main className="list-pane">
        <div className="toolbar">
          <button
            onClick={() =>
              void navigate({ to: '.', search: (previous) => ({ ...previous, compose: 'new' }) })
            }
          >
            新規作成
          </button>
        </div>
        <MessageList
          tenantId={tenantId}
          mailboxId={mailboxId}
          folder={folder}
          selected={search.m}
        />
      </main>
      <section className="reading-pane">
        {search.compose ? (
          <Compose
            tenantId={tenantId}
            mailboxId={mailboxId}
            replyTo={search.compose === 'reply' ? search.m : undefined}
          />
        ) : search.m ? (
          <>
            <Link className="back" to="." search={(previous) => ({ ...previous, m: undefined })}>
              ← 一覧へ
            </Link>
            <MessageView tenantId={tenantId} mailboxId={mailboxId} id={search.m} folder={folder} />
          </>
        ) : (
          <p className="notice">メールを選んでください。</p>
        )}
      </section>
    </div>
  );
}
