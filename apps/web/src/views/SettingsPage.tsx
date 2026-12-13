import { Link, useParams } from '@tanstack/react-router';
import { useMe } from '../lib/queries';
import { DomainsTab } from './settings/DomainsTab';
import { MailboxesTab } from './settings/MailboxesTab';
import { MembersTab } from './settings/MembersTab';
import { AuditTab } from './settings/AuditTab';
import { SuppressionsTab } from './settings/SuppressionsTab';

const TABS = {
  mailboxes: 'メールボックス',
  domains: 'ドメイン',
  members: 'メンバー',
  suppressions: '送信停止リスト',
  audit: '監査ログ',
} as const;

export function SettingsPage() {
  const { tenantId, tab } = useParams({ strict: false }) as {
    tenantId: string;
    tab: keyof typeof TABS;
  };
  const { data: me, error } = useMe();
  if (error) return <p className="notice">読み込めませんでした: {String(error)}</p>;
  if (!me) return <p className="notice">読み込み中…</p>;
  const tenant = me.tenants.find((entry) => entry.tenantId === tenantId);
  if (!tenant || tenant.role === 'member')
    return <p className="notice">この設定を開く権限がありません。</p>;
  const firstMailbox = tenant.mailboxes[0];

  return (
    <div className="settings">
      <header>
        <h1>{tenant.name} の設定</h1>
        {firstMailbox ? (
          <Link
            to="/t/$tenantId/m/$mailboxId/$folder"
            params={{ tenantId, mailboxId: firstMailbox.id, folder: 'inbox' }}
            search={{}}
          >
            ← メールに戻る
          </Link>
        ) : null}
      </header>
      <nav className="tabs" aria-label="設定">
        {(Object.keys(TABS) as Array<keyof typeof TABS>).map((name) => (
          <Link
            key={name}
            to="/t/$tenantId/settings/$tab"
            params={{ tenantId, tab: name }}
            className={name === tab ? 'active' : undefined}
          >
            {TABS[name]}
          </Link>
        ))}
      </nav>
      {tab === 'mailboxes' && <MailboxesTab tenantId={tenantId} />}
      {tab === 'domains' && <DomainsTab tenantId={tenantId} />}
      {tab === 'members' && <MembersTab tenantId={tenantId} isOwner={tenant.role === 'owner'} />}
      {tab === 'suppressions' && <SuppressionsTab tenantId={tenantId} />}
      {tab === 'audit' && <AuditTab tenantId={tenantId} />}
    </div>
  );
}
