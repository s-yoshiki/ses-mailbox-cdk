import type { Me } from '@repo/api-contract';
import { Link, useNavigate } from '@tanstack/react-router';
import { logout } from '../lib/auth';
import { FOLDER_LABELS } from '../lib/format';

type Props = {
  me: Me;
  tenantId: string;
  mailboxId?: string | undefined;
  folder?: string | undefined;
};

export function Sidebar({ me, tenantId, mailboxId, folder }: Props) {
  const navigate = useNavigate();
  const tenant = me.tenants.find((entry) => entry.tenantId === tenantId);
  const canAdmin = tenant && tenant.role !== 'member';
  return (
    <nav className="sidebar" aria-label="メールボックス">
      {me.tenants.length > 1 && (
        <select
          aria-label="テナント"
          value={tenantId}
          onChange={(event) => {
            const next = me.tenants.find((entry) => entry.tenantId === event.target.value);
            const first = next?.mailboxes[0];
            if (next && first) {
              void navigate({
                to: '/t/$tenantId/m/$mailboxId/$folder',
                params: { tenantId: next.tenantId, mailboxId: first.id, folder: 'inbox' },
                search: {},
              });
            }
          }}
        >
          {me.tenants.map((entry) => (
            <option key={entry.tenantId} value={entry.tenantId}>
              {entry.name}
            </option>
          ))}
        </select>
      )}
      {tenant?.mailboxes.map((mailbox) => (
        <div key={mailbox.id} className="mailbox">
          <strong title={mailbox.address}>{mailbox.name}</strong>
          {mailbox.id === mailboxId && (
            <ul>
              {(Object.keys(FOLDER_LABELS) as Array<keyof typeof FOLDER_LABELS>).map((name) => (
                <li key={name}>
                  <Link
                    to="/t/$tenantId/m/$mailboxId/$folder"
                    params={{ tenantId, mailboxId: mailbox.id, folder: name }}
                    search={{}}
                    className={name === folder ? 'active' : undefined}
                  >
                    {FOLDER_LABELS[name]}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {mailbox.id !== mailboxId && (
            <Link
              to="/t/$tenantId/m/$mailboxId/$folder"
              params={{ tenantId, mailboxId: mailbox.id, folder: 'inbox' }}
              search={{}}
            >
              開く
            </Link>
          )}
        </div>
      ))}
      <div className="sidebar-footer">
        {canAdmin && (
          <Link to="/t/$tenantId/settings/$tab" params={{ tenantId, tab: 'mailboxes' }}>
            設定
          </Link>
        )}
        <span className="muted">{me.email}</span>
        <button onClick={() => void logout()}>サインアウト</button>
      </div>
    </nav>
  );
}
