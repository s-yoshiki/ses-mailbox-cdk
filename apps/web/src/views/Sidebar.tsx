import type { Me } from '@repo/api-contract';
import { Link, useNavigate } from '@tanstack/react-router';
import { Archive, File, Inbox, PenLine, Send, Settings, ShieldAlert, Trash2 } from 'lucide-react';
import { FOLDER_LABELS } from '../lib/format';
import s from './mailbox.module.css';

const icons = {
  inbox: Inbox,
  sent: Send,
  draft: File,
  archive: Archive,
  junk: ShieldAlert,
  trash: Trash2,
};
type Props = {
  me: Me;
  tenantId: string;
  mailboxId: string;
  folder: string;
  onClose: () => void;
  onCompose: () => void;
};

export function Sidebar({ me, tenantId, mailboxId, folder, onClose, onCompose }: Props) {
  const navigate = useNavigate();
  const tenant = me.tenants.find((t) => t.tenantId === tenantId);
  const mailbox = tenant?.mailboxes.find((m) => m.id === mailboxId);
  function open(nextTenant: string, nextMailbox: string) {
    onClose();
    void navigate({
      to: '/t/$tenantId/m/$mailboxId/$folder',
      params: { tenantId: nextTenant, mailboxId: nextMailbox, folder: 'inbox' },
      search: {},
    });
  }
  return (
    <nav className={s.nav} aria-label="メールボックス">
      <button className={`primary ${s.compose}`} onClick={onCompose}>
        <PenLine size={17} />
        新規作成
      </button>
      {me.tenants.length > 1 && (
        <select
          aria-label="テナント"
          value={tenantId}
          onChange={(e) => {
            const next = me.tenants.find((t) => t.tenantId === e.target.value);
            const first = next?.mailboxes[0];
            if (next && first) open(next.tenantId, first.id);
          }}
        >
          {me.tenants.map((t) => (
            <option key={t.tenantId} value={t.tenantId} disabled={!t.mailboxes.length}>
              {t.name}
            </option>
          ))}
        </select>
      )}
      <div className={s.identity}>
        {tenant && tenant.mailboxes.length > 1 ? (
          <select
            aria-label="メールボックスを切り替え"
            value={mailboxId}
            onChange={(e) => open(tenantId, e.target.value)}
          >
            {tenant.mailboxes.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} · {m.address}
              </option>
            ))}
          </select>
        ) : (
          <strong>{mailbox?.name}</strong>
        )}
        <small title={mailbox?.address}>{mailbox?.address}</small>
      </div>
      {Object.entries(FOLDER_LABELS).map(([name, label]) => {
        const Icon = icons[name as keyof typeof icons];
        return (
          <Link
            key={name}
            to="/t/$tenantId/m/$mailboxId/$folder"
            params={{ tenantId, mailboxId, folder: name }}
            search={{}}
            onClick={onClose}
            className={folder === name ? s.active : undefined}
          >
            <Icon size={18} />
            {label}
          </Link>
        );
      })}
      {tenant && tenant.role !== 'member' && (
        <Link
          className={s.settings}
          to="/t/$tenantId/settings/$tab"
          params={{ tenantId, tab: 'mailboxes' }}
          onClick={onClose}
        >
          <Settings size={18} />
          設定
        </Link>
      )}
    </nav>
  );
}
