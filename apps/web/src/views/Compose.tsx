import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { callApi, ApiRequestError } from '../lib/api';
import { looksLikeAddress, parseAddressList, quoteBody, replySubject } from '../lib/addresses';
import { personLabel } from '../lib/format';
import { keys } from '../lib/queries';

type Props = { tenantId: string; mailboxId: string; replyTo?: string | undefined };

export function Compose({ tenantId, mailboxId, replyTo }: Props) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const original = useQuery({
    queryKey: keys.message(tenantId, mailboxId, replyTo ?? ''),
    queryFn: () => callApi('getMessage', { params: { tenantId, mailboxId, id: replyTo! } }),
    enabled: replyTo !== undefined,
  });

  // A reply starts from the message it answers, once that has loaded.
  const [seededFor, setSeededFor] = useState<string | undefined>();
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  if (original.data && seededFor !== original.data.id) {
    setSeededFor(original.data.id);
    setTo(original.data.from?.address ?? '');
    setSubject(replySubject(original.data.subject));
    setText(
      quoteBody(original.data.text, personLabel(original.data.from), original.data.receivedAt),
    );
  }

  const send = useMutation({
    mutationFn: () =>
      callApi('sendMessage', {
        params: { tenantId, mailboxId },
        body: {
          to: parseAddressList(to),
          cc: parseAddressList(cc),
          bcc: parseAddressList(bcc),
          subject,
          text,
          ...(replyTo ? { inReplyTo: replyTo } : {}),
        },
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['messages', tenantId, mailboxId] });
      if (result.skipped.length > 0) {
        alert(
          `次の宛先は過去にバウンスまたは苦情があったため送信しませんでした:\n${result.skipped.join('\n')}`,
        );
      }
      close();
    },
  });

  const close = () =>
    void navigate({ to: '.', search: (previous) => ({ ...previous, compose: undefined }) });

  const recipients = [...parseAddressList(to), ...parseAddressList(cc), ...parseAddressList(bcc)];
  const invalid = recipients.filter((address) => !looksLikeAddress(address));
  const canSend = parseAddressList(to).length > 0 && invalid.length === 0 && !send.isPending;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (canSend) send.mutate();
  }

  return (
    <form className="compose" onSubmit={submit} aria-label="メールを書く">
      <h2>{replyTo ? '返信' : '新規メール'}</h2>
      <label>
        宛先
        <input
          value={to}
          onChange={(event) => setTo(event.target.value)}
          autoFocus
          placeholder="a@example.com, b@example.com"
        />
      </label>
      <label>
        Cc
        <input value={cc} onChange={(event) => setCc(event.target.value)} />
      </label>
      <label>
        Bcc
        <input value={bcc} onChange={(event) => setBcc(event.target.value)} />
      </label>
      <label>
        件名
        <input value={subject} onChange={(event) => setSubject(event.target.value)} />
      </label>
      <textarea
        aria-label="本文"
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={14}
      />
      {invalid.length > 0 && (
        <p className="warning">メールアドレスの形式が正しくありません: {invalid.join(', ')}</p>
      )}
      {send.error && (
        <p className="warning" role="alert">
          {send.error instanceof ApiRequestError ? errorText(send.error) : String(send.error)}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={!canSend}>
          {send.isPending ? '送信中…' : '送信'}
        </button>
        <button type="button" onClick={close}>
          破棄
        </button>
      </div>
    </form>
  );
}

function errorText(error: ApiRequestError): string {
  switch (error.code) {
    case 'domain_not_verified':
      return 'このメールボックスのドメインはまだ検証されていません。設定の「ドメイン」を確認してください。';
    case 'all_recipients_suppressed':
      return 'すべての宛先が、過去のバウンスまたは苦情により送信停止されています。';
    default:
      return error.message;
  }
}
