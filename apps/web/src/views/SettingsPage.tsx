import { Link, useParams } from '@tanstack/react-router';
import { Activity, AtSign, Mail, ShieldBan, Users, ArrowLeft, Settings2 } from 'lucide-react';
import { useMe } from '../lib/queries';
import styles from './settings/settings.module.css';
import { DomainsTab } from './settings/DomainsTab';
import { MailboxesTab } from './settings/MailboxesTab';
import { MembersTab } from './settings/MembersTab';
import { AuditTab } from './settings/AuditTab';
import { SuppressionsTab } from './settings/SuppressionsTab';

const TABS = {
  mailboxes: { label: 'メールボックス', icon: Mail, description: '共有アドレスとエイリアス' },
  domains: { label: 'ドメイン', icon: AtSign, description: '送受信ドメインの確認' },
  members: { label: 'メンバー', icon: Users, description: 'チームとアクセス権' },
  suppressions: { label: '送信停止リスト', icon: ShieldBan, description: '送信できない宛先' },
  audit: { label: '監査ログ', icon: Activity, description: '操作の履歴' },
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
  const current = TABS[tab] ?? TABS.mailboxes;

  return (
    <div className={styles.settings}>
      <header className={styles.header}>
        <div>
          <div className={styles.eyebrow}>
            <Settings2 size={14} /> ワークスペース設定
          </div>
          <h1>{tenant.name}</h1>
        </div>
        {firstMailbox && (
          <Link
            className={styles.back}
            to="/t/$tenantId/m/$mailboxId/$folder"
            params={{ tenantId, mailboxId: firstMailbox.id, folder: 'inbox' }}
            search={{}}
          >
            <ArrowLeft size={16} /> メールに戻る
          </Link>
        )}
      </header>
      <div className={styles.workspace}>
        <nav className={styles.nav} aria-label="設定">
          <div className={styles.navTitle}>設定メニュー</div>
          {(Object.keys(TABS) as Array<keyof typeof TABS>).map((name) => {
            const item = TABS[name];
            const Icon = item.icon;
            return (
              <Link
                key={name}
                to="/t/$tenantId/settings/$tab"
                params={{ tenantId, tab: name }}
                className={`${styles.navLink} ${name === tab ? styles.active : ''}`}
              >
                <Icon size={18} strokeWidth={1.8} />
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.description}</small>
                </span>
              </Link>
            );
          })}
          <div className={styles.role}>
            あなたの権限 <b>{tenant.role === 'owner' ? 'オーナー' : '管理者'}</b>
          </div>
        </nav>
        <main className={styles.content}>
          <div className={styles.contentHead}>
            <div>
              <span className={styles.kicker}>ワークスペース</span>
              <h2>{current.label}</h2>
            </div>
            <span className={styles.tenantBadge}>{tenant.name}</span>
          </div>
          <div className={styles.panel}>
            {tab === 'mailboxes' && <MailboxesTab tenantId={tenantId} />}
            {tab === 'domains' && <DomainsTab tenantId={tenantId} />}
            {tab === 'members' && (
              <MembersTab tenantId={tenantId} isOwner={tenant.role === 'owner'} />
            )}
            {tab === 'suppressions' && <SuppressionsTab tenantId={tenantId} />}
            {tab === 'audit' && <AuditTab tenantId={tenantId} />}
          </div>
        </main>
      </div>
    </div>
  );
}
