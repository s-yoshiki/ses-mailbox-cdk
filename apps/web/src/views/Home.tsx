import { Navigate } from '@tanstack/react-router';
import { useMe } from '../lib/queries';

/** Opens the first mailbox the user may use. */
export function Home() {
  const { data, error } = useMe();
  if (error) return <p className="notice">読み込めませんでした: {String(error)}</p>;
  if (!data) return <p className="notice">読み込み中…</p>;
  const tenant = data.tenants.find((entry) => entry.mailboxes.length > 0) ?? data.tenants[0];
  const mailbox = tenant?.mailboxes[0];
  if (tenant && mailbox) {
    return (
      <Navigate
        to="/t/$tenantId/m/$mailboxId/$folder"
        params={{ tenantId: tenant.tenantId, mailboxId: mailbox.id, folder: 'inbox' }}
        search={{}}
        replace
      />
    );
  }
  if (tenant) {
    return (
      <Navigate
        to="/t/$tenantId/settings/$tab"
        params={{ tenantId: tenant.tenantId, tab: 'mailboxes' }}
        replace
      />
    );
  }
  return (
    <p className="notice">
      このアカウントにはまだメールボックスが割り当てられていません。管理者に連絡してください。
    </p>
  );
}
