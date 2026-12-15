import { lazy, Suspense, useEffect, useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Menu } from '@base-ui/react/menu';
import { Tooltip } from '@base-ui/react/tooltip';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  LogOut,
  Mail,
  MailOpen,
  Menu as Bars,
  PenLine,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { logout } from '../lib/auth';
import { FOLDER_LABELS } from '../lib/format';
import { keys, useMe } from '../lib/queries';
import { applyTheme, currentTheme, themes, type Theme } from '../lib/theme';

import { MessageList } from './MessageList';
import { MessageView } from './MessageView';
import { SearchResults } from './SearchResults';
import { Sidebar } from './Sidebar';
import s from './mailbox.module.css';

const Compose = lazy(async () => ({ default: (await import('./Compose')).Compose }));
const route = '/t/$tenantId/m/$mailboxId/$folder';
export function MailboxPage() {
  const { tenantId, mailboxId, folder } = useParams({ from: route });
  const { m, q, compose } = useSearch({ from: route });
  const navigate = useNavigate();
  const { data: me, error } = useMe();
  const [drawer, setDrawer] = useState(false);
  const [sent, setSent] = useState(false);
  const client = useQueryClient();
  const queryKey = q ? keys.search(tenantId, q) : keys.messages(tenantId, mailboxId, folder);
  const refreshing = useIsFetching({ queryKey }) > 0;
  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSent(false), 3500);
    return () => clearTimeout(timer);
  }, [sent]);
  if (error) return <p className="notice">読み込めませんでした: {String(error)}</p>;
  if (!me) return <p className="notice">読み込み中…</p>;
  function create() {
    setDrawer(false);
    void navigate({ to: '.', search: (prev) => ({ ...prev, compose: 'new' }) });
  }
  const sidebar = (
    <Sidebar
      me={me}
      tenantId={tenantId}
      mailboxId={mailboxId}
      folder={folder}
      onCompose={create}
      onClose={() => setDrawer(false)}
    />
  );
  return (
    <div className={s.shell}>
      <header className={s.header}>
        <div className={s.brand}>
          <span>
            <Mail size={21} />
          </span>
          <strong>{document.title}</strong>
        </div>
        <Dialog.Root open={drawer} onOpenChange={setDrawer}>
          <Dialog.Trigger className={s.mobile} aria-label="メニュー">
            <Bars size={21} />
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Backdrop className={s.shade} />
            <Dialog.Popup className={s.drawer}>
              <div className={s.bar}>
                <Dialog.Title>{document.title}</Dialog.Title>
                <Dialog.Close aria-label="閉じる">
                  <X size={18} />
                </Dialog.Close>
              </div>
              {sidebar}
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
        <SearchBox
          key={q ?? ''}
          initial={q ?? ''}
          onSearch={(value) => void navigate({ to: '.', search: { q: value || undefined } })}
        />
        <Account email={me.email ?? me.userId} />
      </header>
      <div className={s.side}>{sidebar}</div>
      <main className={s.main} data-reading={Boolean(m)}>
        <section className={s.list} aria-label="メール一覧">
          <div className={s.bar}>
            <h1>
              {q ? '検索結果' : (FOLDER_LABELS[folder as keyof typeof FOLDER_LABELS] ?? folder)}
            </h1>
            <Tooltip.Root>
              <Tooltip.Trigger
                aria-label="一覧を更新"
                disabled={refreshing}
                onClick={() => void client.invalidateQueries({ queryKey })}
              >
                <RefreshCw size={16} className={refreshing ? s.spin : undefined} />
              </Tooltip.Trigger>
              <Tooltip.Portal>
                <Tooltip.Positioner sideOffset={5}>
                  <Tooltip.Popup className={s.tip}>一覧を更新</Tooltip.Popup>
                </Tooltip.Positioner>
              </Tooltip.Portal>
            </Tooltip.Root>
          </div>
          <div className={s.scroll} key={JSON.stringify(queryKey)}>
            {q ? (
              <SearchResults tenantId={tenantId} q={q} selected={m} />
            ) : (
              <MessageList tenantId={tenantId} mailboxId={mailboxId} folder={folder} selected={m} />
            )}
          </div>
          <button className={`primary ${s.fab}`} onClick={create} aria-label="新規作成">
            <PenLine size={22} />
          </button>
        </section>
        <section className={s.reader} key={m} aria-label="メール本文">
          {m ? (
            <>
              <Link className={s.back} to="." search={{ q }}>
                <ArrowLeft size={17} />
                一覧へ
              </Link>
              <MessageView tenantId={tenantId} mailboxId={mailboxId} id={m} folder={folder} />
            </>
          ) : (
            <div className={s.empty}>
              <MailOpen size={38} strokeWidth={1.4} />
              <p>メールを選択すると、ここに本文が表示されます</p>
            </div>
          )}
        </section>
      </main>
      {compose && (
        <Suspense
          fallback={
            <div className={s.toast} role="status">
              読み込み中…
            </div>
          }
        >
          <Compose
            tenantId={tenantId}
            mailboxId={mailboxId}
            replyTo={compose === 'reply' ? m : undefined}
            onSent={() => setSent(true)}
          />
        </Suspense>
      )}
      {sent && (
        <div className={s.toast} role="status">
          <CheckCircle2 size={18} />
          メールを送信しました
        </div>
      )}
    </div>
  );
}

function SearchBox({ initial, onSearch }: { initial: string; onSearch: (value: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <form
      className={s.search}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(value.trim());
      }}
    >
      <button aria-label="検索">
        <Search size={18} />
      </button>
      <input
        type="search"
        value={value}
        maxLength={300}
        placeholder="メールを検索"
        aria-label="メールを検索"
        title="from: to: subject: has:attachment after:2026-01-01"
        onChange={(e) => setValue(e.target.value)}
      />
      {(value || initial) && (
        <button
          type="button"
          aria-label="検索をクリア"
          onClick={() => {
            setValue('');
            if (initial) onSearch('');
          }}
        >
          <X size={17} />
        </button>
      )}
    </form>
  );
}

function Account({ email }: { email: string }) {
  const [theme, setTheme] = useState<Theme>(currentTheme);
  return (
    <Menu.Root>
      <Menu.Trigger className={s.avatar} aria-label="アカウントと表示設定">
        {email.slice(0, 1).toUpperCase()}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={10}>
          <Menu.Popup className={s.menu}>
            <strong>{email}</strong>
            <Menu.Group>
              <Menu.GroupLabel className="muted">外観</Menu.GroupLabel>
              <Menu.RadioGroup
                value={theme}
                onValueChange={(next: Theme) => {
                  applyTheme(next);
                  setTheme(next);
                  localStorage.setItem('mailbox.theme', next);
                }}
              >
                {Object.entries(themes).map(([key, label]) => (
                  <Menu.RadioItem key={key} value={key}>
                    {label}
                    <Menu.RadioItemIndicator>
                      <Check size={16} />
                    </Menu.RadioItemIndicator>
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
            </Menu.Group>
            <Menu.Separator />
            <Menu.Item onClick={() => void logout()}>
              サインアウト
              <LogOut size={16} />
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
