import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Dialog } from '@base-ui/react/dialog';
import { X, Send, ChevronDown, Trash2 } from 'lucide-react';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { callApi, ApiRequestError } from '../lib/api';
import { looksLikeAddress, parseAddressList, quoteBody, replySubject } from '../lib/addresses';
import { personLabel } from '../lib/format';
import { keys } from '../lib/queries';
import styles from './compose.module.css';

type Props = {
  tenantId: string;
  mailboxId: string;
  replyTo?: string | undefined;
  onSent: () => void;
};
type RecipientField = 'to' | 'cc' | 'bcc';

export function Compose({ tenantId, mailboxId, replyTo, onSent }: Props) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const original = useQuery({
    queryKey: keys.message(tenantId, mailboxId, replyTo ?? ''),
    queryFn: () => callApi('getMessage', { params: { tenantId, mailboxId, id: replyTo! } }),
    enabled: replyTo !== undefined,
  });
  const [seededFor, setSeededFor] = useState<string | undefined>();
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [draft, setDraft] = useState<Record<RecipientField, string>>({ to: '', cc: '', bcc: '' });
  const [showCopies, setShowCopies] = useState(false);
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  if (original.data && seededFor !== original.data.id) {
    setSeededFor(original.data.id);
    setTo(original.data.from?.address ? [original.data.from.address] : []);
    setSubject(replySubject(original.data.subject));
    setText(
      quoteBody(original.data.text, personLabel(original.data.from), original.data.receivedAt),
    );
  }

  const close = () =>
    void navigate({ to: '.', search: (previous) => ({ ...previous, compose: undefined }) });
  const recipients = {
    to: [...to, ...parseAddressList(draft.to)],
    cc: [...cc, ...parseAddressList(draft.cc)],
    bcc: [...bcc, ...parseAddressList(draft.bcc)],
  };
  const send = useMutation({
    mutationFn: () =>
      callApi('sendMessage', {
        params: { tenantId, mailboxId },
        body: { ...recipients, subject, text, ...(replyTo ? { inReplyTo: replyTo } : {}) },
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['messages', tenantId, mailboxId] });
      onSent();
      if (result.skipped.length) {
        window.alert(
          `送信を完了しました。次の宛先には送信されませんでした（バウンスまたは苦情履歴）:\n${result.skipped.join('\n')}`,
        );
      }
      close();
    },
  });

  const allRecipients = [...to, ...cc, ...bcc];
  const invalid = allRecipients.filter((address) => !looksLikeAddress(address));
  const canSend =
    recipients.to.length > 0 &&
    Object.values(recipients).flat().every(looksLikeAddress) &&
    !send.isPending &&
    !original.isLoading &&
    !original.error;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (canSend) send.mutate();
  }
  function addRecipient(field: RecipientField, value = draft[field]) {
    const entries = parseAddressList(value);
    if (!entries.length) return;
    const setter = field === 'to' ? setTo : field === 'cc' ? setCc : setBcc;
    setter((current) => [...current, ...entries]);
    setDraft((current) => ({ ...current, [field]: '' }));
  }
  function recipientKeyDown(event: KeyboardEvent<HTMLInputElement>, field: RecipientField) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
      event.preventDefault();
      addRecipient(field);
    } else if (event.key === 'Backspace' && !draft[field]) {
      const setter = field === 'to' ? setTo : field === 'cc' ? setCc : setBcc;
      setter((current) => current.slice(0, -1));
    }
  }
  const dirty = Boolean(
    to.length || cc.length || bcc.length || subject || text || draft.to || draft.cc || draft.bcc,
  );

  function dismiss() {
    if (!send.isPending) {
      if (dirty) setConfirmDiscard(true);
      else close();
    }
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.window} aria-label="メールを書く">
          <form
            className={styles.compose}
            inert={send.isPending || original.isLoading}
            onSubmit={submit}
          >
            <header className={styles.header}>
              <div>
                <Dialog.Title className={styles.title}>
                  {replyTo ? '返信' : '新規メール'}
                </Dialog.Title>
                <Dialog.Description className={styles.subtitle}>
                  送信先と内容を確認してから送信してください。
                </Dialog.Description>
              </div>
              <div className={styles.headerActions}>
                <button type="button" aria-label="破棄" onClick={dismiss}>
                  <X size={18} />
                </button>
              </div>
            </header>
            <div className={styles.fields}>
              <div className={styles.recipientRow}>
                <span className={styles.fieldName}>宛先</span>
                <RecipientInput
                  field="to"
                  values={to}
                  draft={draft.to}
                  onDraft={(value) => setDraft((s) => ({ ...s, to: value }))}
                  onKeyDown={recipientKeyDown}
                  onAdd={addRecipient}
                  onRemove={(i) => setTo((list) => list.filter((_, index) => index !== i))}
                />
                <button
                  type="button"
                  className={styles.copyToggle}
                  onClick={() => setShowCopies((shown) => !shown)}
                  aria-expanded={showCopies}
                >
                  Cc / Bcc{' '}
                  {!showCopies && cc.length + bcc.length > 0 && `(${cc.length + bcc.length})`}{' '}
                  <ChevronDown size={14} />
                </button>
              </div>
              {showCopies && (
                <>
                  <div className={styles.recipientRow}>
                    <span className={styles.fieldName}>Cc</span>
                    <RecipientInput
                      field="cc"
                      values={cc}
                      draft={draft.cc}
                      onDraft={(value) => setDraft((s) => ({ ...s, cc: value }))}
                      onKeyDown={recipientKeyDown}
                      onAdd={addRecipient}
                      onRemove={(i) => setCc((list) => list.filter((_, index) => index !== i))}
                    />
                  </div>
                  <div className={styles.recipientRow}>
                    <span className={styles.fieldName}>Bcc</span>
                    <RecipientInput
                      field="bcc"
                      values={bcc}
                      draft={draft.bcc}
                      onDraft={(value) => setDraft((s) => ({ ...s, bcc: value }))}
                      onKeyDown={recipientKeyDown}
                      onAdd={addRecipient}
                      onRemove={(i) => setBcc((list) => list.filter((_, index) => index !== i))}
                    />
                  </div>
                </>
              )}
              <label className={styles.subjectRow}>
                <span className={styles.fieldName}>件名</span>
                <input
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                  placeholder="件名を入力"
                />
              </label>
            </div>
            {original.isLoading && <p className={styles.loading}>返信元を読み込んでいます…</p>}
            {original.error && (
              <p className="warning" role="alert">
                返信元を読み込めませんでした: {String(original.error)}
              </p>
            )}
            {invalid.length > 0 && (
              <p className="warning" role="alert">
                メールアドレスの形式を確認してください: {invalid.join(', ')}
              </p>
            )}
            {send.error && (
              <p className="warning" role="alert">
                {send.error instanceof ApiRequestError ? errorText(send.error) : String(send.error)}
              </p>
            )}
            <textarea
              className={styles.body}
              aria-label="本文"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="メッセージを入力…"
            />
            <footer className={styles.footer}>
              <div className={styles.footerLeft}>
                <button className="primary" type="submit" disabled={!canSend}>
                  <Send size={15} />
                  {send.isPending ? '送信中…' : '送信'}
                </button>
                <span className={styles.sendHint}>
                  送信先 {Object.values(recipients).flat().length} 件
                </span>
              </div>
              <div className={styles.footerRight}>
                <button
                  type="button"
                  className={styles.discard}
                  aria-label="下書きを破棄"
                  onClick={dismiss}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </footer>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
      <Dialog.Root open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <Dialog.Portal>
          <Dialog.Backdrop className={styles.confirmBackdrop} />
          <Dialog.Popup className={styles.confirm}>
            <Dialog.Title className={styles.confirmTitle}>下書きを破棄しますか？</Dialog.Title>
            <Dialog.Description className={styles.confirmText}>
              {dirty ? '作成中の内容は保存されません。' : 'この画面を閉じます。'}
            </Dialog.Description>
            <div className={styles.confirmActions}>
              <button type="button" onClick={() => setConfirmDiscard(false)}>
                続けて編集
              </button>
              <button
                type="button"
                className="warning"
                onClick={() => {
                  setConfirmDiscard(false);
                  close();
                }}
              >
                破棄する
              </button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </Dialog.Root>
  );
}

function RecipientInput({
  field,
  values,
  draft,
  onDraft,
  onKeyDown,
  onAdd,
  onRemove,
}: {
  field: RecipientField;
  values: string[];
  draft: string;
  onDraft: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>, field: RecipientField) => void;
  onAdd: (field: RecipientField, value?: string) => void;
  onRemove: (index: number) => void;
}) {
  return (
    <div className={styles.recipientBox}>
      {values.map((value, index) => (
        <span className={styles.chip} key={`${value}-${index}`} title={value}>
          {value}
          <button type="button" aria-label={`${value}を削除`} onClick={() => onRemove(index)}>
            <X size={12} />
          </button>
        </span>
      ))}
      <input
        aria-label={field === 'to' ? '宛先' : field === 'cc' ? 'Cc' : 'Bcc'}
        value={draft}
        onChange={(event) => {
          const value = event.target.value;
          if (/[,;\n]/.test(value)) onAdd(field, value);
          else onDraft(value);
        }}
        onKeyDown={(event) => onKeyDown(event, field)}
        onBlur={() => draft.trim() && onAdd(field)}
        placeholder={values.length ? '' : 'メールアドレスを入力'}
      />
    </div>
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
